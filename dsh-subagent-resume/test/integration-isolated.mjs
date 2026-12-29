#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { classify, dedupeKeyOf, failureSignature, lastTurnEndIn, isSubagentSession } from '../lib/index.js'

const MODE_PREPARE = process.argv.includes('--prepare')
const MODE_RUN = process.argv.includes('--run')
const ALLOW_RUN = process.env.DSH_SUBAGENT_RESUME_INTEGRATION === '1'
const WINDOW_DAYS = Number(process.env.DSR_WINDOW_DAYS ?? 7)
const HOME = process.env.DSR_SCAN_HOME ?? process.env.DSH_HOME ?? join(homedir(), '.dsh')
const DAY = 24 * 60 * 60 * 1000

function hasZstd() {
  try {
    execFileSync('zstd', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

function readSessionFile(file) {
  const raw = execFileSync('zstd', ['-dc', file], { maxBuffer: 512 * 1024 * 1024 }).toString('utf8')
  const lines = raw.split('\n')
  let header
  let lastTurnEnd
  for (const line of lines) {
    const trimmed = line.trim()
    if (trimmed === '') continue
    if (header === undefined) {
      try { header = JSON.parse(trimmed) } catch {}
      if (header !== undefined) continue
    }
    if (!trimmed.includes('"type":"turn/end"')) continue
    try { lastTurnEnd = JSON.parse(trimmed) } catch {}
  }
  return { header, lastTurnEnd }
}

function scanCorpus() {
  const sessionsRoot = join(HOME, 'sessions')
  if (!existsSync(sessionsRoot)) {
    console.log(`[scan] 会话根不存在：${sessionsRoot}（用 DSR_SCAN_HOME / DSH_HOME 指定）`)
    return 1
  }
  if (!hasZstd()) {
    console.log('[scan] 缺 zstd：无法解压会话日志（apt install zstd）')
    return 1
  }
  const now = Date.now()
  const cutoff = now - WINDOW_DAYS * DAY
  let scanned = 0
  let subagent = 0
  let inWindow = 0
  let abnormal = 0
  let failedRead = 0
  const byReason = {}
  const keys = new Set()
  const samples = []

  for (const workspace of readdirSync(sessionsRoot)) {
    const workspaceDir = join(sessionsRoot, workspace)
    let entries = []
    try { entries = readdirSync(workspaceDir) } catch { continue }
    for (const entry of entries) {
      const file = join(workspaceDir, entry, 'session.v4.jsonl.zstd')
      if (!existsSync(file)) continue
      scanned += 1
      let mtime
      try { mtime = statSync(file).mtimeMs } catch { continue }
      if (mtime < cutoff) continue
      inWindow += 1
      let parsed
      try { parsed = readSessionFile(file) } catch { failedRead += 1; continue }
      const header = parsed.header ?? {}
      const session = { id: header.id ?? entry, header }
      if (!isSubagentSession(session)) continue
      subagent += 1
      const events = parsed.lastTurnEnd === undefined ? [] : [parsed.lastTurnEnd]
      const facts = lastTurnEndIn(String(session.id), header.parentSession, events)
      if (facts === undefined) continue
      if (facts.stopReason === undefined || facts.stopReason === 'completed' || facts.stopReason === 'forked') continue
      abnormal += 1
      const verdict = classify({
        ...(facts.stopReason === undefined ? {} : { stopReason: facts.stopReason }),
        ...(facts.errorCode === undefined ? {} : { errorCode: facts.errorCode }),
        ...(facts.errorStatus === undefined ? {} : { errorStatus: facts.errorStatus }),
        ...(facts.errorMessage === undefined ? {} : { errorMessage: facts.errorMessage }),
        ...(facts.cancelCauseKind === undefined ? {} : { cancelCauseKind: facts.cancelCauseKind }),
      })
      if (!verdict.failure) continue
      const sig = failureSignature({
        ...(facts.stopReason === undefined ? {} : { stopReason: facts.stopReason }),
        ...(facts.errorCode === undefined ? {} : { errorCode: facts.errorCode }),
        ...(facts.errorMessage === undefined ? {} : { errorMessage: facts.errorMessage }),
      })
      const key = dedupeKeyOf(String(session.id), sig, facts.seq)
      keys.add(key)
      byReason[verdict.reasonCode] = (byReason[verdict.reasonCode] ?? 0) + 1
      if (samples.length < 8) {
        samples.push({
          child: String(session.id).slice(0, 24),
          parent: String(header.parentSession ?? '-').slice(0, 24),
          stopReason: facts.stopReason,
          code: facts.errorCode ?? 'none',
          reasonCode: verdict.reasonCode,
          action: verdict.action,
        })
      }
    }
  }

  console.log(`[scan] home=${HOME} window=${WINDOW_DAYS}d cutoff=${new Date(cutoff).toISOString()}`)
  console.log(`[scan] sessions_on_disk=${scanned} in_window_by_mtime=${inWindow} subagent_in_window=${subagent} abnormal_last_turn=${abnormal} failed_read=${failedRead}`)
  console.log(`[scan] 可重建台账记录=${keys.size} byReason=${JSON.stringify(byReason)}`)
  for (const sample of samples) {
    console.log(`[scan] sample child=${sample.child} parent=${sample.parent} stop=${sample.stopReason} code=${sample.code} -> ${sample.reasonCode} action=${sample.action}`)
  }
  return 0
}

function printRecipe() {
  const tmpHome = '/tmp/dsh-subagent-resume-test'
  const port = 3085
  console.log(`# ── 隔离实例（临时 home + 端口 ${port}；不碰 3082）────────────────────────────`)
  console.log(`# 0) 预置：先由 release 把包装进这个临时 profile（本脚本不装、不写 ~/.dsh）`)
  console.log(`export DSH_HOME=${tmpHome}`)
  console.log(`# 1) 起实例（需宿主 CLI：DSH_CLI 指向 dsh 可执行文件）`)
  console.log(`DEEPSEEK_BASE_URL=http://127.0.0.1:8000/v1 DEEPSEEK_API_KEY=mock-key \\`)
  console.log(`  DSH_HOME=${tmpHome} "$DSH_CLI" web --port ${port}`)
  console.log(`# 2) 桩：上游自带 llm-mock-server，rate_limit 行为连发 6 次（默认 maxRetries=5）`)
  console.log('#    cd <deepseek-harness> && pnpm run mock:llm --port 8000 --api-key mock-key \\')
  console.log('#      --sequence rate_limit,rate_limit,rate_limit,rate_limit,rate_limit,rate_limit,success --retry-after-ms 100')
  console.log('')
  console.log('# ── 判据 A：续跑不新增子会话（同一 childSessionId）────────────────────────')
  console.log(`SESS=${tmpHome}/sessions ; WS='--home-wwt-Downloads-aigc-proj-deepseek--' ; PARENT='<parentSessionId>'`)
  console.log(`list_children() { for d in "$SESS/$WS"/*/; do f="$d/session.v4.jsonl.zstd"; [ -f "$f" ] || continue; zstd -dc "$f" 2>/dev/null | head -1 | grep -q "\\"parentSession\\":\\"$PARENT\\"" && basename "$d"; done | sort; }`)
  console.log('list_children > /tmp/children.before ; # …触发续跑… ; list_children > /tmp/children.after')
  console.log('diff /tmp/children.before /tmp/children.after && echo "PASS: 未新增子会话"')
  console.log('# 反证：让父 agent 新开一个子代理 → diff 必须出现 ">" 行')
  console.log('')
  console.log('# ── 判据 B：subagent/descriptor 计数不增（续跑走 resume，不 append 描述符）──')
  console.log(`zstd -dc "$SESS/$WS/$PARENT/session.v4.jsonl.zstd" | grep -c '"type":"subagent/descriptor"')
`)
  console.log('# 反证：新开一个 → 计数 +1')
  console.log('')
  console.log('# ── 判据 C：换模型后路由确实变了（子会话第二条 model/selection）──────────')
  console.log(`CHILD='<childSessionId>'`)
  console.log(`zstd -dc "$SESS/$WS/$CHILD/session.v4.jsonl.zstd" | grep -o '"type":"model/selection".*' | cut -c1-200`)
  console.log(`zstd -dc "$SESS/$WS/$CHILD/session.v4.jsonl.zstd" | grep -o '"type":"request/header".*' | tail -1 | grep -o '"config":{[^}]*}'`)
  console.log(`zstd -dc "$SESS/$WS/$PARENT/session.v4.jsonl.zstd" | grep -o '"type":"request/header".*' | tail -1 | grep -o '"config":{[^}]*}'`)
  console.log('')
  console.log('# ── 判据 D：原因码可机检（计数应 == 台账非 suppressed 记录数）────────────')
  console.log(`zstd -dc "$SESS/$WS/$PARENT/session.v4.jsonl.zstd" \\`)
  console.log(`  | grep -o '【子代理续跑】[^"]*' \\`)
  console.log(`  | grep -cE '^【子代理续跑】 child=[^ ]+ name=\\S* class=\\S+ code=\\S+ action=(continue|switch-model|new-allowed|escalate) err=\\S+ at=\\S+'`)
  console.log('# 反证：删掉 err= 后该计数必须归零')
  console.log('')
  console.log('# ── 判据 E：并发限流桩确实生效（PI_AI_ERROR 支靠单测 + 真实语料）────────')
  console.log(`zstd -dc "$SESS/$WS/$CHILD/session.v4.jsonl.zstd" | grep -o '"type":"llm/retry[^"]*"' | sort | uniq -c`)
  console.log(`zstd -dc "$SESS/$WS/$CHILD/session.v4.jsonl.zstd" | grep -o '"type":"turn/end".*' | tail -1`)
  console.log('# 期望：含 "code":"RATE_LIMIT"')
  console.log('')
  console.log('# ── 判据 F：autoResume=false 时零动作（负向）─────────────────────────────')
  console.log(`zstd -dc "$SESS/$WS/$CHILD/session.v4.jsonl.zstd" | grep -c '"type":"model/selection"'   # 期望 1`)
  console.log(`grep -c 'action=notify-only' /tmp/dsh-subagent-resume-test/instance.log                 # 期望 >=1`)
  console.log('')
  console.log('# ── 只读复核：把隔离实例的语料按本脚本的扫描口径复算一次 ──────────────────')
  console.log(`DSR_SCAN_HOME=${tmpHome} node test/integration-isolated.mjs`)
  console.log('')
  console.log('# ── 收尾：只终止自己启动的进程（先核对 DSH_HOME）───────────────────────')
  console.log('# for pid in <pid…>; do tr \'\\0\' \'\\n\' < /proc/$pid/environ | grep -q "^DSH_HOME=/tmp/dsh-subagent-resume-test$" && kill "$pid"; done')
}

if (MODE_PREPARE) {
  printRecipe()
  process.exit(0)
}

if (MODE_RUN && !ALLOW_RUN) {
  console.log('[run] 拒绝执行：需要显式设置 DSH_SUBAGENT_RESUME_INTEGRATION=1（本脚本默认只做只读扫描）')
  console.log('[run] 先看配方：node test/integration-isolated.mjs --prepare')
  process.exit(2)
}

if (MODE_RUN) {
  console.log('[run] 隔离实例模式尚未自动化：请按 --prepare 的配方手工执行，并用 scan 模式复算。')
  process.exit(0)
}

process.exit(scanCorpus())
