#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const root = new URL('..', import.meta.url).pathname
const { buildIndex, loadCards, writeCheck, recordDrop, dropStats, buildStatus } = await import(join(root, 'lib/core.js'))

const vault = mkdtempSync(join(tmpdir(), 'dsh-kb-mem-vault-'))
const auditRoot = mkdtempSync(join(tmpdir(), 'dsh-kb-mem-audit-'))
const recoveryRoot = mkdtempSync(join(tmpdir(), 'dsh-kb-mem-rec-'))

function w(rel, text) {
  const abs = join(vault, rel)
  mkdirSync(join(abs, '..'), { recursive: true })
  writeFileSync(abs, text, 'utf8')
}
const fm = (title, type, extra = '') => `---\ntitle: ${title}\ntype: ${type}\n${extra}---\n\n`

mkdirSync(join(vault, '.obsidian'), { recursive: true })
w('README.md', `# 库根\n\n- [[00-索引/README|索引]]\n`)
w('00-索引/README.md', `# 索引\n\n- [[01-偏好/工作方式]]\n`)
w('01-偏好/README.md', `# 偏好\n\n- [[01-偏好/工作方式]]\n- [[01-偏好/决策习惯]]\n`)
w('01-偏好/工作方式.md', `${fm('工作方式', 'preference')}# 工作方式\n\n${'偏好正文A'.repeat(200)}\n`)
w('01-偏好/决策习惯.md', `${fm('决策习惯', 'preference')}# 决策习惯\n\n先给结论再给依据。\n`)
w('02-项目/README.md', `# 项目\n\n- [[02-项目/dsh-kb]]\n- [[02-项目/别的项目]]\n`)
w('02-项目/dsh-kb.md', `${fm('dsh-kb 记忆核心', 'project')}# dsh-kb 记忆核心\n\n把 dsh-kb 收窄成记忆库核心。\n`)
w('02-项目/别的项目.md', `${fm('别的项目', 'project')}# 别的项目\n\n与本主题无关。\n`)
w('03-收集箱/README.md', `# 收集箱\n`)
w('06-沉淀/README.md', `# 沉淀\n\n只放可复用结论。\n`)
w('06-沉淀/最新揭坑.md', `${fm('最新揭坑', 'pitfall')}# 最新揭坑\n\nglibc 兼容问题。\n`)
w('06-沉淀/次新揭坑.md', `${fm('次新揭坑', 'pitfall')}# 次新揭坑\n\npnpm 拦截。\n`)
w('06-沉淀/更早揭坑.md', `${fm('更早揭坑', 'pitfall')}# 更早揭坑\n\n旧结论。\n`)
w('07-领域/README.md', `# 领域\n\n- [[07-领域/学习]]\n`)
w('07-领域/学习.md', `${fm('学习', 'kb-note')}# 学习\n\n参考材料。\n`)
mkdirSync(join(vault, '07-领域/子目录'), { recursive: true })

const base = new Date('2026-11-01T00:00:00Z')
for (const [rel, iso] of [
  ['06-沉淀/最新揭坑.md', '2026-11-29T00:00:00Z'],
  ['06-沉淀/次新揭坑.md', '2026-11-20T00:00:00Z'],
  ['06-沉淀/更早揭坑.md', '2026-11-10T00:00:00Z'],
]) utimesSync(join(vault, rel), base, new Date(iso))

const index = buildIndex(vault)
const charsOf = (text) => Array.from(text).length

{
  const load = loadCards(index, {})
  assert.equal(load.budget, 2000, '默认预算 2000')
  assert.equal(load.topic, '')
  assert.equal(load.cards.length, 4, '默认装入 4 篇（2 偏好 + 最近 2 沉淀）')
  assert.deepEqual(load.cards.map((c) => c.id), [
    '01-偏好/工作方式',
    '01-偏好/决策习惯',
    '06-沉淀/最新揭坑',
    '06-沉淀/次新揭坑',
  ], '装入顺序：偏好 2 张 → 项目卡 → 最近 2 篇沉淀')
  for (const card of load.cards) {
    assert.ok(card.chars <= 600, `${card.id} 单篇不得超过 600 字`)
    assert.equal(card.chars, charsOf(card.excerpt), `${card.id} chars 要等于摘要字符数`)
    assert.ok(card.path.endsWith('.md'), `${card.id} 要带原始路径`)
  }
  const first = load.cards[0]
  assert.equal(first.chars, 600, '超长正文截断到 600 字')
  assert.ok(first.excerpt.endsWith('…'), '截断要有省略号')
  assert.equal(load.used, load.cards.reduce((n, c) => n + c.chars, 0), 'used = 各卡字符数之和')
  assert.ok(load.used <= load.budget, 'used 不得超过预算')
  assert.deepEqual(load.skipped, [], '默认预算足够，不跳卡')
}

{
  const load = loadCards(index, { topic: 'dsh' })
  assert.equal(load.topic, 'dsh')
  assert.equal(load.cards.length, 4, '最多 4 篇')
  assert.deepEqual(load.cards.map((c) => c.id), [
    '01-偏好/工作方式',
    '01-偏好/决策习惯',
    '02-项目/dsh-kb',
    '06-沉淀/最新揭坑',
  ], 'topic 命中的项目卡排在偏好卡之后、沉淀之前')
  assert.equal(load.skipped.length, 1)
  assert.equal(load.skipped[0].id, '06-沉淀/次新揭坑')
  assert.ok(load.skipped[0].reason.includes('上限'), '超上限要写原因')

  const other = loadCards(index, { topic: '无关主题词' })
  assert.ok(!other.cards.some((c) => c.id.startsWith('02-项目/')), 'topic 不匹配时不装项目卡')
}

{
  const tight = loadCards(index, { budget: 200 })
  assert.equal(tight.budget, 200)
  assert.ok(tight.used <= 200, 'used 不得超过收紧后的预算')
  assert.equal(tight.cards[0].id, '01-偏好/工作方式', '预算够最小长度就截断装入，不整篇丢弃')
  assert.ok(tight.cards[0].chars <= 200, '截断到剩余预算')
  assert.ok(tight.cards[0].excerpt.endsWith('…'), '截断要有省略号')
  assert.ok(tight.skipped.some((s) => s.reason.includes('预算')), '后续装不下的仍要写原因')
  assert.equal(tight.used, tight.cards.reduce((n, c) => n + c.chars, 0))

  const tiny = loadCards(index, { budget: 80 })
  assert.ok(tiny.cards.length <= 1 && tiny.used <= 80, '极小预算只装一张截断卡')
  const none = loadCards(index, { budget: 10 })
  assert.equal(none.cards.length, 0, '低于最小长度就整篇跳过')
  assert.ok(none.skipped.every((s) => s.reason.includes('预算')), '跳过要写原因')
}

{
  const body = `${fm('新坑点', 'pitfall')}# 新坑点\n\n引用 [[06-沉淀/最新揭坑]]。\n`
  const ok = writeCheck(index, { target: '06-沉淀/新坑点', body })
  assert.equal(ok.ok, true, '合规草稿 ok=true')
  assert.equal(ok.path, '06-沉淀/新坑点.md', 'path 归一化成带扩展名的库相对路径')
  assert.deepEqual(ok.violations, [])
  assert.deepEqual(ok.warnings, [])

  const absInside = writeCheck(index, { target: join(vault, '06-沉淀/另一种写法'), body })
  assert.equal(absInside.ok, true, '库内绝对路径也接受')
  const outside = writeCheck(index, { target: '/tmp/库外.md', body })
  assert.equal(outside.ok, false, '库外绝对路径不该写')
  assert.ok(outside.violations[0].includes('不在知识库根内'))
}

{
  const body = `${fm('某卡', 'pitfall')}# 某卡\n\n正文。\n`
  const v = (target, b = body) => writeCheck(index, { target, body: b }).violations.join('\n')

  assert.ok(v('03-收集箱/草稿').includes('目录不在允许写清单'), '03-收集箱 不在允许写清单')
  assert.equal(v('06-沉淀/2026-11-30-某坑'), '', '06-沉淀 允许文件名带日期')
  assert.ok(v('07-领域/2026-11-30-某卡').includes('文件名带日期'), '非流水账目录文件名带日期要拦')
  assert.ok(v('06-沉淀/某坑-v2').includes('文件名带版本号'), '文件名带版本号')
  assert.ok(v('06-沉淀/某坑-final').includes('final/new/copy'), '文件名带 final')
  assert.ok(v('07-领域/子目录/新卡').includes('目录缺 README：07-领域/子目录'), '子目录缺 README')
  assert.ok(v('06-沉淀/最新揭坑').includes('与现有文档同名'), '与现有文档同名')
  assert.ok(v('06-沉淀/最新揭坑.html').includes('与现有文档同名'), 'md/html 同 id 也算撞车')
  assert.ok(v('06-沉淀/无标题', `${fm('', 'pitfall')}# 无标题\n`).includes('frontmatter 缺 title'), '缺 title')
  assert.ok(v('06-沉淀/无类型', `${fm('无类型', 'note').replace('type: note\n', '')}# 无类型\n`).includes('frontmatter 缺 type'), '缺 type')
  assert.ok(v('06-沉淀/坏类型', `---\ntitle: 坏类型\ntype: Bad Type\n---\n\n正文\n`).includes('type 非法'), 'type 大写/空格非法')
  const unknown = writeCheck(index, { target: '06-沉淀/陌生类型', body: `---\ntitle: 陌生类型\ntype: bogus\n---\n\n正文\n` })
  assert.equal(unknown.violations.length, 0, '未登记的 type 不拦写入（旧文档兼容）')
  assert.ok(unknown.warnings.join('\n').includes('未登记'), '未登记的 type 要给 warning')
  assert.ok(v('06-沉淀/未闭合', `---\ntitle: 未闭合\ntype: pitfall\n\n正文\n`).includes('frontmatter 未闭合'), 'frontmatter 未闭合')
}

{
  const broken = writeCheck(index, {
    target: '06-沉淀/带断链',
    body: `${fm('带断链', 'pitfall')}# 带断链\n\n[[不存在的笔记]] 与 [[06-沉淀/最新揭坑]]。\n`,
  })
  assert.equal(broken.ok, true, '断链只是 warning，不阻塞')
  assert.ok(broken.warnings.some((w) => w.includes('[[不存在的笔记]]')), 'wikilink 断链要提示')
  assert.equal(broken.warnings.filter((w) => w.includes('最新揭坑')).length, 0, '存在的链接不提示')

  const longTitle = '这'.repeat(45)
  const title = writeCheck(index, { target: '06-沉淀/长标题', body: `${fm(longTitle, 'pitfall')}# 正文\n` })
  assert.equal(title.ok, true)
  assert.ok(title.warnings.some((w) => w.includes('超过 40 字')), 'title 超长要提示')

  const noBody = writeCheck(index, { target: '06-沉淀/无正文' })
  assert.equal(noBody.ok, true, '没有正文时只校验目录与命名')
  assert.ok(noBody.warnings.some((w) => w.includes('未提供正文')), '要说明跳过了哪些校验')
}

let at0 = ''
{
  const target = join(vault, '06-沉淀/最新揭坑.md')
  const before = readFileSync(target, 'utf8')
  const at = new Date()
  at0 = at.toISOString()
  const first = recordDrop({ id: '06-沉淀/最新揭坑', reason: '本轮已不需要', at, auditRoot })
  assert.equal(first.duplicate, false)
  assert.match(first.path, /context-drop[/\\]\d{4}-\d{2}-\d{2}\.jsonl$/, '一天一个 jsonl')
  assert.ok(existsSync(first.path), '审计文件已落盘')
  const lines = readFileSync(first.path, 'utf8').trim().split(/\r?\n/)
  assert.equal(lines.length, 1)
  const record = JSON.parse(lines[0])
  assert.deepEqual(record, { id: '06-沉淀/最新揭坑', reason: '本轮已不需要', at: at.toISOString() })

  const again = recordDrop({ id: '06-沉淀/最新揭坑', reason: '重复调用', at, auditRoot })
  assert.equal(again.duplicate, true, '同 id 同日只记一次')
  assert.equal(readFileSync(first.path, 'utf8').trim().split(/\r?\n/).length, 1, '不追加重复行')

  const second = recordDrop({ id: '另一个上下文', reason: '上下文太大', at, auditRoot })
  assert.equal(second.duplicate, false)
  assert.equal(readFileSync(first.path, 'utf8').trim().split(/\r?\n/).length, 2, '不同 id 追加新行')

  assert.equal(readFileSync(target, 'utf8'), before, 'drop 不删也不改库内容')
  assert.deepEqual(readdirSync(recoveryRoot), [], 'drop 不碰 recovery')
  assert.throws(() => recordDrop({ id: 'x', reason: '   ', auditRoot }), /drop 需要 --reason/, '缺原因要拒绝')

  const stats = dropStats({ auditRoot, at })
  assert.equal(stats.droppedToday, 2, '今日丢弃按 id 去重计数')
  assert.equal(stats.lastDropAt, at.toISOString(), '最近一次丢弃时间')
}

{
  const indexNow = buildIndex(vault)
  const report = buildStatus(indexNow, { recoveryRoot, auditRoot, at: new Date() })
  assert.equal(report.load.droppedToday, 2, '今日两个不同 id')
  assert.equal(report.load.lastDropAt, at0, '最近丢弃时间取审计记录里的 at')
  assert.ok(!('evault' in report) && !('runtime' in report), 'status 不再有 EngiVault/运行时段')
  assert.ok(!JSON.stringify(report).includes('本轮已不需要'), 'status 不带丢弃原因')
}

const cli = join(root, 'lib/cli.js')
const run = (args, allowFail = false, env = {}) => {
  try {
    return { code: 0, out: execFileSync(process.execPath, [cli, ...args], { encoding: 'utf8', env: { ...process.env, ...env } }) }
  } catch (e) {
    if (!allowFail) throw e
    return { code: e.status, out: `${e.stdout ?? ''}${e.stderr ?? ''}` }
  }
}
const env = { DSH_KB_AUDIT_ROOT: auditRoot }

{
  const load = JSON.parse(run(['load', '--root', vault, '--json'], false, env).out)
  assert.deepEqual(Object.keys(load).sort(), ['budget', 'cards', 'skipped', 'topic', 'used'], 'load --json 字段')
  assert.deepEqual(Object.keys(load.cards[0]).sort(), ['chars', 'excerpt', 'id', 'path', 'title', 'type'], 'card 字段')

  const loadText = run(['load', '--root', vault]).out
  assert.ok(loadText.includes('已用'), '人读输出末尾给预算用量')
  assert.ok(loadText.includes('预算 2000 字'), '人读输出带预算')

  const tight = JSON.parse(run(['load', '--root', vault, '--budget', '200', '--json'], false, env).out)
  assert.equal(tight.budget, 200)
  assert.ok(tight.used <= 200 && tight.skipped.length > 0, '--budget 生效且超预算进 skipped')

  const zeroBudget = run(['load', '--root', vault, '--budget', '0', '--json'], true, env)
  assert.equal(zeroBudget.code, 2, 'budget=0 报错退出 2，不悄悄回默认值')

  const draft = join(vault, 'draft.md')
  writeFileSync(draft, `${fm('新坑点', 'pitfall')}# 新坑点\n\n引用 [[06-沉淀/最新揭坑]]。\n`, 'utf8')
  const okRun = run(['write-check', '06-沉淀/新坑点', '--body-file', draft, '--root', vault, '--json'], false, env)
  assert.equal(okRun.code, 0, 'ok=true 退出 0')
  assert.equal(JSON.parse(okRun.out).ok, true)

  const badRun = run(['write-check', '02-项目/2026-11-30-旧卡', '--root', vault, '--json'], true, env)
  assert.equal(badRun.code, 1, 'ok=false 退出 1')
  assert.equal(JSON.parse(badRun.out).ok, false)

  const missingBody = run(['write-check', '06-沉淀/新坑点', '--root', vault, '--json'], false, env)
  assert.ok(JSON.parse(missingBody.out).warnings.some((w) => w.includes('未提供正文')))

  const forgetOut = JSON.parse(
    run(
      ['forget', '06-沉淀/最新揭坑', '--reason', 'CLI 测试遗忘', '--root', vault, '--recovery-root', recoveryRoot, '--json'],
      false,
      env,
    ).out,
  )
  const byDoc = run(['restore', '06-沉淀/最新揭坑', '--root', vault, '--recovery-root', recoveryRoot, '--json'], false, env)
  assert.equal(byDoc.code, 0, 'restore 也能用文档 id')
  assert.equal(JSON.parse(byDoc.out).recoveryId, forgetOut.recoveryId, '命中同一条记录')

  const drop = JSON.parse(run(['drop', '--id', 'CLI-上下文', '--reason', 'CLI 测试丢弃', '--json'], false, env).out)
  assert.equal(drop.duplicate, false)
  assert.ok(existsSync(drop.path))
  const dropAgain = JSON.parse(run(['drop', '--id', 'CLI-上下文', '--reason', '重复', '--json'], false, env).out)
  assert.equal(dropAgain.duplicate, true)
  const dropNoReason = run(['drop', '--id', 'CLI-上下文', '--json'], true, env)
  assert.equal(dropNoReason.code, 2, '缺 --reason 退出 2')

  const status = JSON.parse(run(['status', '--root', vault, '--recovery-root', recoveryRoot, '--json'], false, env).out)
  assert.equal(status.load.droppedToday, 3, 'status.load 计入今日不同 id')
  assert.equal(typeof status.load.lastDropAt, 'string')
  assert.ok(!('evault' in status) && !('runtime' in status))

  const forgot = JSON.parse(
    run(['forget', '07-领域/学习', '--reason', '记忆核心测试', '--root', vault, '--recovery-root', recoveryRoot, '--json'], false, env).out,
  )
  assert.equal(forgot.id, '07-领域/学习')
  assert.ok(existsSync(join(recoveryRoot, `${forgot.recoveryId}.json`)))
}

rmSync(vault, { recursive: true, force: true })
rmSync(auditRoot, { recursive: true, force: true })
rmSync(recoveryRoot, { recursive: true, force: true })
console.log('memory-core-test 通过：load 预算/截断/跳过、write-check 全规则、drop 去重不删内容、status load 段、CLI 契约')
