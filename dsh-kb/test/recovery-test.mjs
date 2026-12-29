#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const root = new URL('..', import.meta.url).pathname
const core = await import(join(root, 'lib/core.js'))
const { buildIndex, forgetDoc, restoreDoc, listRecoveries, buildStatus, resolveRecoveryRoot, recordDrop, dropStats } = core

const vault = mkdtempSync(join(tmpdir(), 'dsh-kb-life-vault-'))
const recovery = mkdtempSync(join(tmpdir(), 'dsh-kb-life-rec-'))
const SECRET = '这是一段只应存在于正文里的机密标记-7f3a9c'

function w(rel, text) {
  const abs = join(vault, rel)
  mkdirSync(join(abs, '..'), { recursive: true })
  writeFileSync(abs, text, 'utf8')
}
mkdirSync(join(vault, '.obsidian'), { recursive: true })
const original = `---\ntitle: 待遗忘的坑点\ntype: pitfall\ntags: [git]\n---\n\n# 待遗忘的坑点\n\n${SECRET}\n`
w('00-索引/Home.md', '---\ntitle: 首页\n---\n\n- [[06-沉淀/坑点]]\n')
w('06-沉淀/坑点.md', original)
w('02-项目/保留.md', '---\ntitle: 保留\ntype: project\n---\n\n正常文档。\n')

{
  assert.equal(resolveRecoveryRoot('/tmp/xx-rec'), '/tmp/xx-rec')
  const envBackup = process.env.DSH_KB_RECOVERY_ROOT
  process.env.DSH_KB_RECOVERY_ROOT = '/tmp/env-rec'
  assert.equal(resolveRecoveryRoot(), '/tmp/env-rec', '环境变量优先于默认值')
  delete process.env.DSH_KB_RECOVERY_ROOT
  assert.match(resolveRecoveryRoot(), /\.dsh-kb[/\\]audit[/\\]recovery$/, '默认 ~/.dsh-kb/audit/recovery')
  if (envBackup !== undefined) process.env.DSH_KB_RECOVERY_ROOT = envBackup
}

let recoveryId
{
  const index = buildIndex(vault)
  const before = readFileSync(join(vault, '06-沉淀/坑点.md'), 'utf8')
  const result = forgetDoc(index, '06-沉淀/坑点', { reason: '内容已被新方案取代', recoveryRoot: recovery })
  recoveryId = result.recoveryId
  assert.equal(result.id, '06-沉淀/坑点')
  assert.equal(result.sha256, createHash('sha256').update(before).digest('hex'))
  assert.equal(existsSync(join(vault, '06-沉淀/坑点.md')), false, 'forget 后库内文件应消失')
  assert.ok(existsSync(result.recordPath), 'recovery 记录应存在')
  assert.match(recoveryId, /^\d{8}T\d{9}Z-06-沉淀__坑点$/, `recovery id 形如 <timestamp>-<flattened id>：${recoveryId}`)
  assert.equal(result.recordPath, join(recovery, `${recoveryId}.json`), '记录落在 recovery 根下')

  const record = JSON.parse(readFileSync(result.recordPath, 'utf8'))
  assert.equal(record.version, 1)
  assert.equal(record.id, '06-沉淀/坑点')
  assert.equal(record.rel, '06-沉淀/坑点.md')
  assert.equal(record.absPath, join(vault, '06-沉淀/坑点.md'))
  assert.equal(record.reason, '内容已被新方案取代')
  assert.equal(record.state, 'forgotten')
  assert.equal(record.raw, before, '记录里要有原文')
  assert.equal(record.frontmatter, '---\ntitle: 待遗忘的坑点\ntype: pitfall\ntags: [git]\n---')
  assert.equal(record.bytes, Buffer.byteLength(before))
  assert.ok(!Number.isNaN(Date.parse(record.at)), 'at 应是可解析时间')
  assert.equal(record.recoveryId, recoveryId)
  assert.ok(record.mode > 0)
}

{
  const index = buildIndex(vault)
  assert.throws(() => forgetDoc(index, '02-项目/保留', { reason: '  ', recoveryRoot: recovery }), /--reason/, '空 reason 要拒绝')
  for (const bad of ['../etc/passwd', '../../02-项目/保留', '/etc/passwd', '..', '02-项目/../../agent-platform-suite.md']) {
    assert.throws(
      () => forgetDoc(index, bad, { reason: '越界测试', recoveryRoot: recovery }),
      /越界|找不到|id 有歧义/,
      `应拒绝越界 id：${bad}`,
    )
  }
  assert.ok(existsSync(join(vault, '02-项目/保留.md')), '越界尝试不能动到库内文件')
  assert.equal(readdirSync(recovery).length, 1, '越界尝试不能写记录')
}

{
  const result = restoreDoc(vault, recoveryId, { recoveryRoot: recovery })
  assert.equal(result.id, '06-沉淀/坑点')
  assert.equal(result.overwritten, false)
  assert.equal(readFileSync(join(vault, '06-沉淀/坑点.md'), 'utf8'), original, '恢复内容必须逐字节一致')
  const recForMode = JSON.parse(readFileSync(join(recovery, `${recoveryId}.json`), 'utf8'))
  assert.equal(statSync(join(vault, '06-沉淀/坑点.md')).mode & 0o777, recForMode.mode & 0o777, '恢复后权限位与记录一致')
  const record = JSON.parse(readFileSync(join(recovery, `${recoveryId}.json`), 'utf8'))
  assert.equal(record.state, 'restored')
  assert.ok(record.restoredAt, '要记录恢复时间')
  assert.throws(() => restoreDoc(vault, recoveryId, { recoveryRoot: recovery }), /已恢复过/)
}

{
  const index = buildIndex(vault)
  const second = forgetDoc(index, '06-沉淀/坑点', { reason: '第二次遗忘', recoveryRoot: recovery })
  const manual = '人工重新写的内容，不能被恢复覆盖。\n'
  writeFileSync(join(vault, '06-沉淀/坑点.md'), manual, 'utf8')
  assert.throws(() => restoreDoc(vault, second.recoveryId, { recoveryRoot: recovery }), /拒绝覆盖/)
  assert.equal(readFileSync(join(vault, '06-沉淀/坑点.md'), 'utf8'), manual, '冲突时目标内容保持人工版本')
  const record = JSON.parse(readFileSync(second.recordPath, 'utf8'))
  assert.equal(record.state, 'forgotten', '冲突失败不能把记录标成 restored')
}

{
  const forged = {
    version: 1,
    recoveryId: '20260101T000000000Z-越想越界',
    id: '越想越界',
    rel: '../../evil',
    absPath: '/tmp/evil.md',
    reason: '伪造',
    at: new Date().toISOString(),
    sha256: createHash('sha256').update('x').digest('hex'),
    bytes: 1,
    mode: 0o644,
    mtimeMs: Date.now(),
    frontmatter: '',
    raw: 'x',
    state: 'forgotten',
  }
  writeFileSync(join(recovery, `${forged.recoveryId}.json`), JSON.stringify(forged), 'utf8')
  assert.throws(() => restoreDoc(vault, forged.recoveryId, { recoveryRoot: recovery }), /越界/, 'rel 越界必须拒绝')

  const tampered = {
    ...forged,
    recoveryId: '20260101T000000001Z-被篡改',
    rel: '02-项目/被篡改.md',
    id: '02-项目/被篡改',
    raw: '正文被改过，但 sha256 还是旧的',
  }
  writeFileSync(join(recovery, `${tampered.recoveryId}.json`), JSON.stringify(tampered), 'utf8')
  assert.throws(() => restoreDoc(vault, tampered.recoveryId, { recoveryRoot: recovery }), /sha256 不匹配/)
  assert.equal(existsSync(join(vault, '02-项目/被篡改.md')), false, '校验失败不能落文件')

  assert.throws(() => restoreDoc(vault, '../外面', { recoveryRoot: recovery }), /非法/, '记录名不能带路径')
  assert.throws(() => restoreDoc(vault, '20260101T000000999Z-不存在', { recoveryRoot: recovery }), /找不到 recovery 记录/)
}

{
  const auditRoot = mkdtempSync(join(tmpdir(), 'dsh-kb-life-audit-'))
  const index = buildIndex(vault)
  const report = buildStatus(index, { recoveryRoot: recovery, auditRoot, staleDays: 90 })
  const serialized = JSON.stringify(report)

  assert.equal(report.root, vault)
  assert.equal(report.docs.total, index.docs.length)
  assert.equal(report.docs.md, index.counts.md)
  assert.equal(report.recovery.total, listRecoveries(recovery).length)
  assert.equal(report.recovery.forgotten, 3, '三条待恢复（第二次遗忘 + 两条被拒绝的伪造记录仍留在盘上）')
  assert.equal(report.recovery.restored, 1, '一条已恢复')
  assert.equal(report.load.droppedToday, 0, '没有 drop 时今日丢弃为 0')
  assert.equal(report.load.lastDropAt, null)
  assert.ok(!('evault' in report), 'status 不再输出 EngiVault 段')
  assert.ok(!('runtime' in report), 'status 不再输出运行时托管段')

  assert.ok(!serialized.includes(SECRET), 'status 不能包含正文')
  assert.ok(!serialized.includes('人工重新写的内容'), 'status 不能包含正文')
  assert.ok(!serialized.includes('待遗忘的坑点'), 'status 连标题都不带')
  assert.ok(!serialized.includes('内容已被新方案取代'), 'status 不返回遗忘原因（只在记录里）')

  const drop = recordDrop({ id: '06-沉淀/坑点', reason: '状态测试丢弃', auditRoot })
  assert.equal(drop.duplicate, false)
  assert.equal(dropStats({ auditRoot }).droppedToday, 1)
  const after = buildStatus(index, { recoveryRoot: recovery, auditRoot })
  assert.equal(after.load.droppedToday, 1, '今日丢弃条数')
  assert.equal(after.load.lastDropAt, drop.record.at, '最近丢弃时间')
  assert.ok(!JSON.stringify(after).includes('状态测试丢弃'), 'status 不带丢弃原因（只在审计文件里）')
  rmSync(auditRoot, { recursive: true, force: true })
}

{
  writeFileSync(join(recovery, 'broken.json'), '{ not json', 'utf8')
  writeFileSync(join(recovery, 'unknown-version.json'), JSON.stringify({ version: 99 }), 'utf8')
  const list = listRecoveries(recovery)
  assert.ok(list.every((r) => r.state === 'forgotten' || r.state === 'restored'))
  assert.equal(list.filter((r) => r.state === 'restored').length, 1)
  assert.ok(list.every((r) => !('raw' in r)), '摘要不得带正文')
}

{
  const leftovers = readdirSync(recovery).filter((n) => n.includes('.tmp-'))
  assert.deepEqual(leftovers, [], '不应残留临时文件')
  assert.ok(statSync(recovery).isDirectory())
}

rmSync(vault, { recursive: true, force: true })
rmSync(recovery, { recursive: true, force: true })
console.log('recovery-test 通过：forget/restore 原子性与越界拒绝、冲突不覆盖、status 带 load 审计段且不泄露正文')
