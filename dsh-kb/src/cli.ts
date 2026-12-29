import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { recordDrop, resolveAuditRoot } from './core/drop.ts'
import { buildIndex, getDoc } from './core/index-build.ts'
import { initVault } from './core/init.ts'
import { hardCount, lintVault, safeDir } from './core/lint.ts'
import { loadCards } from './core/load.ts'
import { brokenLinks, flatList, linksOf, listTree } from './core/list.ts'
import { assertVault, looksLikeVault, resolveRoot } from './core/path.ts'
import { buildStatus, forgetDoc, resolveRecoveryRoot, restoreDoc } from './core/recovery.ts'
import {
  bold,
  dim,
  green,
  red,
  renderDoc,
  renderDrop,
  renderHits,
  renderLint,
  renderLoad,
  renderStatus,
  renderTree,
  renderWriteCheck,
  yellow,
} from './core/render.ts'
import { searchVault } from './core/search.ts'
import { writeCheck } from './core/write-check.ts'

const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version as string

interface Flags {
  root?: string
  topic?: string
  budget?: number
  bodyFile?: string
  id?: string
  reason?: string
  recoveryRoot?: string
  dir?: string
  depth?: number
  type?: string
  tag?: string
  status?: string
  limit?: number
  staleDays?: number
  json: boolean
  quiet: boolean
  full: boolean
  flat: boolean
  broken: boolean
  force: boolean
  version: boolean
  help: boolean
}

const FLAG_ALIAS: Record<string, keyof Flags> = {
  '-h': 'help',
  '--help': 'help',
  '-V': 'version',
  '--version': 'version',
  '--root': 'root',
  '--topic': 'topic',
  '--budget': 'budget',
  '--body-file': 'bodyFile',
  '--id': 'id',
  '--reason': 'reason',
  '--recovery-root': 'recoveryRoot',
  '--dir': 'dir',
  '--depth': 'depth',
  '--type': 'type',
  '--tag': 'tag',
  '--status': 'status',
  '--limit': 'limit',
  '--stale-days': 'staleDays',
  '--json': 'json',
  '--quiet': 'quiet',
  '--full': 'full',
  '--flat': 'flat',
  '--broken': 'broken',
  '--force': 'force',
}

const NUMERIC = new Set<keyof Flags>(['depth', 'limit', 'staleDays', 'budget'])

function parse(argv: string[]): { cmd: string; pos: string[]; flags: Flags; error?: string } {
  const flags: Flags = {
    json: false,
    quiet: false,
    full: false,
    flat: false,
    broken: false,
    force: false,
    version: false,
    help: false,
  }
  const pos: string[] = []
  let cmd = ''
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--') {
      pos.push(...argv.slice(i + 1))
      break
    }
    if (a.startsWith('-') && a !== '-') {
      const [rawKey, inline] = a.split('=', 2)
      const key = FLAG_ALIAS[rawKey]
      if (!key) return { cmd, pos, flags, error: `未知选项：${rawKey}（kb -h 看用法）` }
      const BOOLEAN_KEYS: Array<keyof Flags> = ['json', 'quiet', 'full', 'flat', 'broken', 'force', 'version', 'help']
      if (BOOLEAN_KEYS.includes(key)) {
        ;(flags[key] as boolean) = true
        continue
      }
      const value = inline ?? argv[++i]
      if (value === undefined) return { cmd, pos, flags, error: `${rawKey} 缺少取值` }
      if (NUMERIC.has(key)) {
        const n = Number(value)
        if (!Number.isFinite(n) || n < 0) return { cmd, pos, flags, error: `${rawKey} 需要非负数字：${value}` }
        ;(flags[key] as number) = n
      } else {
        ;(flags[key] as string) = value
      }
      continue
    }
    if (!cmd) cmd = a
    else pos.push(a)
  }
  return { cmd, pos, flags }
}

const ROOT_NOTE = `知识库根解析顺序：--root → $DSH_KB_ROOT → $DASH_KB_HOME → ~/.dsh-kb/data（默认）→ $DEEPSEEK_ROOT/data/dsh-kb → ~/dsh-kb
判据：目录下存在 .obsidian/ 或 00-索引/。`

const GLOBAL_HELP = `${bold('kb')} — dsh-kb 记忆库命令行

${bold('用法')}
  kb <命令> [参数] [选项]

${bold('读命令（只读）')}
  load           读闸门：按预算装入偏好卡 + 项目卡 + 最近沉淀（--topic 选主题）
  list           列目录树（默认展开一级；--flat 平铺）
  search         本地检索：标题/路径/标签/type/正文加权，多词为 AND
  get            读一篇：frontmatter + 正文 + 双向链接（id 建议写全路径）
  links          只看链接关系：谁引用我 / 我引用谁 / 我的断链
  lint           体检：断链、孤儿、过期、缺 README、目录越界、basename 重名
  write-check    写前校验：目录白名单 / README / frontmatter / 命名 / 同名
  root           输出当前解析到的知识库根（诊断路径用）
  status         汇总：库根 / 文档数 / lint 硬问题 / recovery / 读闸门审计

${bold('维护命令')}
  init           初始化新 vault（目录规范 + Agent 入口 + 记忆架构 + 全量基础模板）
  forget <id>    把一篇移进 recovery（--reason 必填；不删除，可 restore）
  restore <id>   按 recovery id 原子移回（目标已存在则拒绝，不覆盖）
  drop           记一条上下文丢弃（--id + --reason；只进审计，不删库内容）
  help           显示帮助；kb help <命令> 看单项

${bold('检索委托')}
  本插件只做本地精确检索。需要语义 / 跨库召回时直接用 mcp__engivault__evault_search
  （vault 参数可选库）；dsh-kb 不建索引、不注册定时任务、不调 evault CLI。

${bold('全局选项')}
  --root <dir>           指定知识库根（默认 ~/.dsh-kb/data，见下）
  --recovery-root <dir>  指定 recovery 根（默认 ~/.dsh-kb/audit/recovery）
  --json                 机器可读输出（脚本/管道用）
  -V, --version          显示版本
  -h, --help             帮助

${bold('退出码')}
  0  正常
  1  lint 发现硬问题（断链 / frontmatter 未闭合），或 write-check 判定不该写
  2  用法错误 / 路径不可用 / 维护命令被拒绝

${bold('环境变量')}
  DSH_KB_ROOT                    首选；一次导出，全局一致（推荐）
  DASH_KB_HOME                   兼容旧名，优先级低于 DSH_KB_ROOT
  DEEPSEEK_ROOT                  管理根；回落 <DEEPSEEK_ROOT>/data/dsh-kb
  DSH_KB_RECOVERY_ROOT           recovery 根；默认 ~/.dsh-kb/audit/recovery
  DSH_KB_AUDIT_ROOT              审计根；默认 ~/.dsh-kb/audit（drop 记录在其下 context-drop/）
  NO_COLOR                       设为任意值关闭颜色

${bold('id 规则')}
  id = 相对路径去扩展名，如 02-项目/agent-platform-suite
  get/links 可直接用唯一 basename，但重名必须写全路径。

${bold('快速开始')}
  kb init --root /data/dsh-kb    # 新建企业库；不带 --root 固定 ~/.dsh-kb/data
  kb load                        # 读闸门：按预算装入记忆卡片
  kb list --depth 1              # 看目录
  kb search 关键词                # 本地检索
  kb get 02-项目/xxx              # 读一篇
  kb lint --quiet                # 体检
  kb help <命令>                  # 看该命令的全部参数
  kb <命令> -h                    # 同上（如 kb search -h）

${bold('示例')}
  kb load --topic dsh-kb
  kb list --dir 06-沉淀 --flat
  kb search glibc --dir 06-沉淀
  kb search 部署 --type project --limit 5
  kb write-check 06-沉淀/新坑点 --body-file /tmp/draft.md
  kb drop --id 06-沉淀/过期草稿 --reason "已被新方案取代"
  kb lint --stale-days 90 --quiet
  kb lint --json > /tmp/kb.json

${dim(ROOT_NOTE)}`

const LIST_HELP = `${bold('kb list')} — 列目录树

${bold('用法')}
  kb list [--dir <前缀>] [--depth <n>] [--flat] [--limit <n>] [--json]

${bold('选项')}
  --dir <前缀>   只看某个目录，如 06-沉淀 或 07-领域/学习
  --depth <n>    展开层数，默认 1（0 = 只列本级文档）
  --flat         不展开树，直接平铺文档 id
  --limit <n>    配合 --flat 截断
  --json         JSON 输出

${bold('示例')}
  kb list
  kb list --dir 02-项目 --depth 2
  kb list --dir 06-沉淀 --flat --limit 30`

const SEARCH_HELP = `${bold('kb search')} — 本地检索

${bold('用法')}
  kb search <关键词...> [--dir <前缀>] [--type <t>] [--tag <t>] [--status <s>] [--limit <n>] [--json]

${bold('说明')}
  多词按 AND 匹配；权重 标题 12 / 路径 6 / 标签 5 / type 4 / 正文 1；标题完全命中额外 +20。
  空查询 = 按最近更新倒序。结果每条带原始路径与分数分解；--json 输出命中数组（不是信封）。
  只有本地加权子串匹配，没有语义 / 向量召回。

${bold('语义 / 跨库召回（委托）')}
  需要换措辞命中、语义相似或跨库召回时，改用 mcp__engivault__evault_search
  （vault 参数可选库）。dsh-kb 不建索引、不调 evault CLI、不复制其索引。

${bold('选项')}
  --dir <前缀>   限定目录
  --type <t>     精确匹配 frontmatter.type（大小写不敏感）
  --tag <t>      标签包含（去掉前导 #）
  --status <s>   精确匹配 frontmatter.status
  --limit <n>    默认 20

${bold('示例')}
  kb search glibc
  kb search pnpm supply-chain --dir 06-沉淀
  kb search 部署 --type project
  kb search "" --limit 5        # 空查询 = 最近更新`

const LOAD_HELP = `${bold('kb load')} — 记忆读闸门（只读）

${bold('用法')}
  kb load [--topic <关键词>] [--budget <n>] [--json]

${bold('装入顺序')}
  1. 01-偏好/工作方式
  2. 01-偏好/决策习惯
  3. 与 topic 匹配的 02-项目/*.md 卡（按 mtime 倒序）
  4. 最近 2 篇 06-沉淀/*.md

${bold('硬约束')}
  最多 4 篇；单篇正文截断 ≤ 600 字；总字符 ≤ budget（默认 2000）。
  超出上限或预算的卡进 skipped[] 并带原因 —— 不静默丢卡、不悄悄超预算。
  topic 为空时不装项目卡（偏好卡与最近沉淀照装）。

${bold('选项')}
  --topic <关键词>  主题词（多词 AND，匹配标题 / id / 正文）
  --budget <n>      总字符预算，默认 2000
  --json            { topic, budget, used, cards[], skipped[] }；人读输出末行给预算用量

${bold('示例')}
  kb load
  kb load --topic dsh-kb --budget 3000
  kb load --json`

const WRITE_CHECK_HELP = `${bold('kb write-check')} — 写前校验（只读）

${bold('用法')}
  kb write-check <目标路径|id> [--body-file <文件>] [--json]

${bold('violations（ok=false，就不该写）')}
  目录缺 README（父目录链上缺哪层就报哪层）
  目录不在允许写清单（00-索引 / 01-偏好 / 02-项目 / 06-沉淀 / 07-领域）
  frontmatter 缺 title / 缺 type / 未闭合
  type 非法（需小写连字符 slug，且在当前允许清单内）
  文件名带日期 / 版本号 / final·new·copy 类批次标记
  与现有文档同名，或去扩展名后 id 相同（md 与 html 同 id 也算撞车）

${bold('warnings（提醒，不阻塞）')}
  正文 wikilink 指向不存在的文档
  title 超过 40 字
  未提供正文（只校验目录与命名）

${bold('选项')}
  --body-file <文件>  待写正文；缺省读目标现有文件（新文件必须给，否则跳过 frontmatter 校验）
  --json              { ok, path, violations[], warnings[] }

${bold('退出码')}
  0 可以写 · 1 不该写（ok=false） · 2 用法错误

${bold('示例')}
  kb write-check 06-沉淀/新坑点 --body-file /tmp/draft.md
  kb write-check 02-项目/agent-platform-suite
  kb write-check 06-沉淀/2026-11-30-某坑 --json`

const DROP_HELP = `${bold('kb drop')} — 记一条上下文丢弃（只审计）

${bold('用法')}
  kb drop --id <id> --reason <文本> [--json]

${bold('说明')}
  追加到 ~/.dsh-kb/audit/context-drop/YYYY-MM-DD.jsonl（每行 {id, reason, at}）。
  同日同 id 只记一条（重复调用幂等）。不改知识库内容、不删文件、不碰 recovery。
  审计根可用 DSH_KB_AUDIT_ROOT 覆盖。

${bold('选项')}
  --id <id>        要丢弃的上下文或文档 id
  --reason <文本>  必填：为什么丢弃
  --json           { duplicate, path, record }

${bold('示例')}
  kb drop --id 06-沉淀/过期草稿 --reason "内容已被新方案取代"
  kb status                  # 看今日丢弃条数与最近时间`

const GET_HELP = `${bold('kb get')} — 读一篇

${bold('用法')}
  kb get <id> [--full] [--json]

${bold('选项')}
  --full    输出全文（默认截断 40 行）
  --json    JSON 输出（含 meta/body/links）

${bold('示例')}
  kb get 02-项目/agent-platform-suite
  kb get agent-platform-suite           # 唯一 basename 可省略路径
  kb get 06-沉淀/2026-10-08-git行尾与编码-CRLF致bash工具链失效 --full`

const LINKS_HELP = `${bold('kb links')} — 链接关系

${bold('用法')}
  kb links <id> [--json]              单篇：入链/出链/断链
  kb links --broken [--dir <前缀>]    全库或目录内断链归集

${bold('示例')}
  kb links 02-项目/agent-platform-suite
  kb links --broken
  kb links --broken --dir 05-总结`

const LINT_HELP = `${bold('kb lint')} — 体检

${bold('用法')}
  kb lint [--stale-days <n>] [--quiet] [--json]

${bold('检查项')}
  断链（wikilink / 相对 md 链接）
  孤儿（无入链；03/04/90/索引/README 豁免，07-领域 只提示）
  过期（reviewed/updated 超阈值；仅 01/02/06/07/09，status=done/deprecated/archived 跳过）
  缺 README（前三级要求）
  顶层目录越界（编号契约 00-09 + 90-模板 + attachments）
  basename 重名（会让 wikilink 指错）

${bold('选项')}
  --stale-days <n>  过期阈值，默认 90
  --quiet           只打分组标题，不列明细
  --json            JSON 输出（含完整 issues）

${bold('退出码')}
  0 无硬问题；1 有硬问题（断链 / frontmatter 未闭合）`

const INIT_HELP = `${bold('kb init')} — 初始化一个新的知识库

${bold('用法')}
  kb init [--root <dir>] [--force] [--json]

${bold('说明')}
  创建编号目录契约、根 README、目录规范、Agent 工作入口、记忆架构、目标总览与全量基础模板（含 90-模板 下所有模板）。
  已存在的文件不覆盖；目录非空时需 --force 才补齐缺失文件。
  不带 --root 时固定用 ~/.dsh-kb/data（不受 DSH_KB_ROOT 影响）；企业新库请显式 --root。

${bold('示例')}
  kb init --root /data/dsh-kb
  kb init --root /data/dsh-kb --force
  kb init --root /data/dsh-kb --json`

const ROOT_HELP = `${bold('kb root')} — 输出当前知识库根

${bold('用法')}
  kb root [--root <dir>] [--json]

${bold('说明')}
  只解析并输出当前查询根的路径，不要求目录存在；用于诊断“为什么读到了旧库”。
  注意：init 不带 --root 时固定写 ~/.dsh-kb/data，不跟随 DSH_KB_ROOT。
  --json 输出 { root, exists, looksLikeVault }。

${bold('示例')}
  kb root
  kb root --json
  kb root --root ~/.dsh-kb/data`

const FORGET_HELP = `${bold('kb forget')} — 把一篇移进 recovery（不删除）

${bold('用法')}
  kb forget <id> --reason <原因> [--recovery-root <dir>] [--json]

${bold('说明')}
  先把原文（含 frontmatter、sha256、时间、原因、原路径）原子写入
  <recovery 根>/<时间戳>-<id>.json，再移除库内文件；任一步失败都不会丢正文。
  recovery 根默认 ~/.dsh-kb/audit/recovery（DSH_KB_RECOVERY_ROOT 可覆盖）。
  路径必须在库根内：越界 id、软链指向库外的文件一律拒绝。

${bold('选项')}
  --reason <文本>        必填：为什么遗忘（进审计记录）
  --recovery-root <dir>  recovery 根
  --json                 JSON 输出

${bold('示例')}
  kb forget 06-沉淀/过期草稿 --reason "内容已被新方案取代"
  kb forget 过期草稿 --reason "重复笔记" --json`

const RESTORE_HELP = `${bold('kb restore')} — 按 recovery id 原子移回

${bold('用法')}
  kb restore <recovery-id> [--recovery-root <dir>] [--json]

${bold('说明')}
  校验记录里的 sha256 后原子写回原相对路径（同目录临时文件 + rename）。
  目标已存在 → 拒绝，不覆盖人工重新写过的内容；已恢复过的记录 → 拒绝，不复执行。

${bold('选项')}
  --recovery-root <dir>  recovery 根
  --json                 JSON 输出

${bold('示例')}
  kb restore 20261128T173015123Z-06-沉淀__过期草稿
  kb status                     # 先看有哪些待恢复记录`

const STATUS_HELP = `${bold('kb status')} — 汇总当前库与读闸门审计

${bold('用法')}
  kb status [--recovery-root <dir>] [--stale-days <n>] [--json]

${bold('汇总项')}
  库根、文档数（md/html）、lint 硬问题与提示计数
  recovery 根、待恢复/已恢复条数、最近 5 条（不带正文）
  读闸门：今日丢弃条数（按 id 去重）与最近一次丢弃时间（来自 ~/.dsh-kb/audit/context-drop/）
  不含 EngiVault 的索引 / 策略 / 运行时字段：语义检索归 mcp__engivault__*。

${bold('选项')}
  --recovery-root <dir>  recovery 根
  --stale-days <n>        过期阈值，默认 90
  --json                  JSON 输出

${bold('退出码')}
  0 正常（硬问题只报不退出非 0；要门禁用 kb lint）`

const HELP_BY_CMD: Record<string, string> = {
  load: LOAD_HELP,
  list: LIST_HELP,
  search: SEARCH_HELP,
  get: GET_HELP,
  links: LINKS_HELP,
  lint: LINT_HELP,
  'write-check': WRITE_CHECK_HELP,
  root: ROOT_HELP,
  status: STATUS_HELP,
  init: INIT_HELP,
  forget: FORGET_HELP,
  restore: RESTORE_HELP,
  drop: DROP_HELP,
}

const SEARCH_HINT = dim('需要语义/跨库召回时改用 mcp__engivault__evault_search（vault 参数可选库）')

function usageError(msg: string): never {
  process.stderr.write(`${msg}\n`)
  process.exit(2)
}

function out(lines: string[]): void {
  process.stdout.write(`${lines.join('\n')}\n`)
}

function main(argv: string[]): number {
  const { cmd, pos, flags, error } = parse(argv)
  if (error) usageError(error)
  if (flags.version) {
    process.stdout.write(`dsh-kb ${VERSION}\n`)
    return 0
  }

  if (!cmd || cmd === 'help') {
    const topic = cmd === 'help' ? pos[0] : ''
    if (topic && HELP_BY_CMD[topic]) out([HELP_BY_CMD[topic]])
    else if (topic) usageError(`没有这个命令：${topic}\n可看：load list search get links lint write-check root status init forget restore drop`)
    else out([GLOBAL_HELP])
    return 0
  }
  if (flags.help) {
    out([HELP_BY_CMD[cmd] ?? GLOBAL_HELP])
    return 0
  }

  const root = resolveRoot(flags.root)
  if (cmd === 'init') {
    try {
      const initRoot = flags.root?.trim()
        ? resolveRoot(flags.root)
        : path.join(homedir(), '.dsh-kb', 'data')
      const result = initVault(initRoot, { force: flags.force })
      if (flags.json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
      else {
        out([`已初始化：${result.root}`, dim(`新建 ${result.created.length} 个文件，跳过 ${result.skipped.length} 个已存在文件`)])
      }
      return 0
    } catch (e) {
      usageError(e instanceof Error ? e.message : String(e))
    }
  }
  if (cmd === 'root') {
    const exists = existsSync(root)
    const valid = looksLikeVault(root)
    if (flags.json) {
      process.stdout.write(`${JSON.stringify({ root, exists, looksLikeVault: valid }, null, 2)}\n`)
      return 0
    }
    out([root])
    return 0
  }
  assertVault(root)

  switch (cmd) {
    case 'list': {
      const index = buildIndex(root)
      if (flags.flat) {
        const docs = flatList(index, { dir: flags.dir ? safeDir(root, flags.dir) : '', limit: flags.limit })
        if (flags.json) {
          process.stdout.write(`${JSON.stringify(docs.map((d) => ({ id: d.id, title: d.title, ext: d.ext })), null, 2)}\n`)
          return 0
        }
        out(docs.map((d) => `${d.id}${d.title ? dim(`  ${d.title}`) : ''}`))
        return 0
      }
      const tree = listTree(index, { dir: flags.dir ? safeDir(root, flags.dir) : '', depth: flags.depth ?? 1 })
      if (flags.json) {
        process.stdout.write(`${JSON.stringify(tree, null, 2)}\n`)
        return 0
      }
      const head = `${bold('dsh-kb')}  ${dim(root)}`
      const counts = `${index.docs.length} 篇（md ${index.counts.md} · html ${index.counts.html}）`
      out([head, dim(counts), '', ...renderTree(tree, flags.depth ?? 1)])
      return 0
    }

    case 'load': {
      const index = buildIndex(root)
      const result = loadCards(index, { topic: flags.topic, budget: flags.budget })
      if (flags.json) {
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
        return 0
      }
      out(renderLoad(result))
      return 0
    }

    case 'search': {
      if (!pos.length) usageError('search 需要关键词；想按最近更新排序就传空串：kb search "" --limit 5')
      const query = pos.join(' ').trim()
      const hits = searchVault(buildIndex(root), {
        query,
        dir: flags.dir ? safeDir(root, flags.dir) : undefined,
        type: flags.type,
        tag: flags.tag,
        status: flags.status,
        limit: flags.limit,
      })
      if (flags.json) {
        process.stdout.write(`${JSON.stringify(hits, null, 2)}\n`)
        return 0
      }
      if (!hits.length) {
        out([dim(`没有命中：${query}`), '', SEARCH_HINT])
        return 0
      }
      out([dim(`命中 ${hits.length} 篇`), '', ...renderHits(hits), '', SEARCH_HINT])
      return 0
    }

    case 'write-check': {
      const target = pos[0]
      if (!target) usageError('write-check 需要一个目标路径或 id，如 kb write-check 06-沉淀/新坑点 --body-file /tmp/draft.md')
      let body: string | undefined
      if (flags.bodyFile !== undefined) {
        const file = path.resolve(flags.bodyFile)
        if (!existsSync(file)) usageError(`--body-file 不存在：${flags.bodyFile}`)
        body = readFileSync(file, 'utf8')
      }
      const result = writeCheck(buildIndex(root), { target, body })
      if (flags.json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
      else out(renderWriteCheck(result))
      return result.ok ? 0 : 1
    }

    case 'get': {
      const id = pos[0]
      if (!id) usageError('get 需要一个 id，如 kb get 02-项目/agent-platform-suite')
      const index = buildIndex(root)
      const doc = getDoc(index, id)
      const links = linksOf(index, doc.id)
      if (flags.json) {
        process.stdout.write(`${JSON.stringify({ ...doc, links }, null, 2)}\n`)
        return 0
      }
      out(renderDoc(doc, links, flags.full))
      return 0
    }

    case 'links': {
      const index = buildIndex(root)
      if (flags.broken) {
        const list = brokenLinks(index, flags.dir ? safeDir(root, flags.dir) : undefined)
        if (flags.json) {
          process.stdout.write(`${JSON.stringify(list, null, 2)}\n`)
          return 0
        }
        if (!list.length) {
          out([dim('没有断链')])
          return 0
        }
        out([dim(`断链 ${list.length} 条`), ...list.map((r) => `${r.from}  ->  [[${r.raw}]]`)])
        return 0
      }
      const id = pos[0]
      if (!id) usageError('links 需要 id，或用 kb links --broken 归集断链')
      const doc = getDoc(index, id)
      const view = linksOf(index, doc.id)
      if (flags.json) {
        process.stdout.write(`${JSON.stringify(view, null, 2)}\n`)
        return 0
      }
      out(renderDoc({ ...doc, body: '' }, view, false))
      return 0
    }

    case 'status': {
      const index = buildIndex(root)
      const report = buildStatus(index, {
        recoveryRoot: resolveRecoveryRoot(flags.recoveryRoot),
        auditRoot: resolveAuditRoot(),
        staleDays: flags.staleDays,
      })
      if (flags.json) {
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
        return 0
      }
      out(renderStatus(report))
      return 0
    }

    case 'forget': {
      const id = pos[0]
      if (!id) usageError('forget 需要 id，如 kb forget 06-沉淀/xxx --reason "..."')
      if (!flags.reason?.trim()) usageError('forget 需要 --reason（写清为什么遗忘，进审计记录）')
      const index = buildIndex(root)
      const result = forgetDoc(index, id, {
        reason: flags.reason,
        recoveryRoot: resolveRecoveryRoot(flags.recoveryRoot),
      })
      if (flags.json) {
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
        return 0
      }
      out([
        `已移进 recovery：${bold(result.recoveryId)}`,
        dim(`原路径 ${result.path}`),
        dim(`sha256 ${result.sha256} · ${result.bytes} 字节`),
        dim(`记录 ${result.recordPath}`),
        dim(`要撤销：kb restore ${result.recoveryId}`),
      ])
      return 0
    }

    case 'restore': {
      const recoveryId = pos[0]
      if (!recoveryId) usageError('restore 需要 recovery id；先用 kb status 看有哪些待恢复记录')
      const result = restoreDoc(root, recoveryId, { recoveryRoot: resolveRecoveryRoot(flags.recoveryRoot) })
      if (flags.json) {
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
        return 0
      }
      out([
        `已恢复：${bold(result.id)}`,
        dim(`写回 ${result.path}（${result.bytes} 字节）`),
        dim(`记录 ${result.recoveryId} 已标记 restored，留作审计`),
      ])
      return 0
    }

    case 'drop': {
      const id = flags.id?.trim()
      if (!id) usageError('drop 需要 --id（要丢弃的上下文或文档 id）')
      if (!flags.reason?.trim()) usageError('drop 需要 --reason（写清为什么丢弃，进审计记录）')
      const result = recordDrop({ id, reason: flags.reason, auditRoot: resolveAuditRoot() })
      if (flags.json) {
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
        return 0
      }
      out(renderDrop(result))
      return 0
    }

    case 'lint': {
      const index = buildIndex(root)
      const report = lintVault(index, { staleDays: flags.staleDays })
      if (flags.json) {
        process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
        return hardCount(report) > 0 ? 1 : 0
      }
      out(renderLint(report, flags.quiet))
      return hardCount(report) > 0 ? 1 : 0
    }

    default:
      usageError(`没有这个命令：${cmd}\n可用：load list search get links lint write-check root status init forget restore drop help`)
  }
}

try {
  process.exitCode = main(process.argv.slice(2))
} catch (e) {
  process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`)
  process.exitCode = 2
}
