import { strict as assert } from 'node:assert'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')

const { resolveConfig, expandHome } = await import(resolve(root, 'src/host/config.ts'))
const { normalizeUrl } = await import(resolve(root, 'src/host/tools.ts'))
const { pickPasswordField, pickUsernameField, pickSubmit } = await import(resolve(root, 'src/host/session.ts'))
const { RingBuffer } = await import(resolve(root, 'src/host/buffer.ts'))
const { redactUrl, redactPairs, SENSITIVE_KEY } = await import(resolve(root, 'src/host/redact.ts'))
const {
  buildSnapshotId,
  parseSnapshotId,
  validateSnapshotState,
  shouldAutoDismissDialog,
  pickActiveFallback,
  pickAutoCloseCandidate,
} = await import(resolve(root, 'src/host/session.ts'))
const {
  TOOL_NAMES,
  CONSOLE_BUFFER_LIMIT,
  NETWORK_BUFFER_LIMIT,
  PAGE_SIZE_DEFAULT,
  PAGE_SIZE_MAX,
  UPLOAD_MAX_BYTES,
  MAX_TABS_DEFAULT,
} = await import(resolve(root, 'src/shared/constants.ts'))

let passed = 0
const failures = []

function test(name, body) {
  try {
    body()
    passed += 1
    console.log(`  ✓ ${name}`)
  } catch (error) {
    failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`)
    console.error(`  ✗ ${name}`)
    console.error(`    ${error instanceof Error ? error.message : String(error)}`)
  }
}

console.log('[unit] 配置归一')
test('默认不开凭据共享', () => {
  const cfg = resolveConfig({})
  assert.equal(cfg.shareCredentials, false, 'shareCredentials 默认必须 false')
  assert.equal(cfg.usernameEnv, 'DSH_BROWSER_USERNAME')
  assert.equal(cfg.passwordEnv, 'DSH_BROWSER_PASSWORD')
})
test('默认持久 profile 目录', () => {
  const cfg = resolveConfig({})
  assert.equal(cfg.profileDir, resolve(process.env.HOME ?? '', '.dsh/agent-browser-profile'))
  assert.equal(cfg.headless, true)
})
test('显式开启凭据共享并可改环境变量名', () => {
  const cfg = resolveConfig({ shareCredentials: true, usernameEnv: 'U', passwordEnv: 'P' })
  assert.equal(cfg.shareCredentials, true)
  assert.equal(cfg.usernameEnv, 'U')
  assert.equal(cfg.passwordEnv, 'P')
})
test('非法类型回落到默认值', () => {
  const cfg = resolveConfig({ headless: 'yes', windowWidth: -3, extraChromeArgs: ['--a', 5, ''] })
  assert.equal(cfg.headless, true)
  assert.equal(cfg.windowWidth, 1280)
  assert.deepEqual(cfg.extraChromeArgs, ['--a'])
})
test('~ 展开为家目录', () => {
  assert.equal(expandHome('~/.dsh/x'), resolve(process.env.HOME ?? '', '.dsh/x'))
  assert.equal(expandHome('/abs/path'), '/abs/path')
})
test('弹窗兜底默认 2000ms，0 是合法值（关闭兜底）', () => {
  assert.equal(resolveConfig({}).dialogAutoDismissMs, 2000, '缺省必须是 2000')
  assert.equal(resolveConfig({ dialogAutoDismissMs: 0 }).dialogAutoDismissMs, 0, '0 必须被当成「关闭兜底」而不是回落默认值')
  assert.equal(resolveConfig({ dialogAutoDismissMs: -5 }).dialogAutoDismissMs, 2000, '负数应回落默认')
  assert.equal(resolveConfig({ dialogAutoDismissMs: 'x' }).dialogAutoDismissMs, 2000, '非数字应回落默认')
  assert.equal(resolveConfig({ dialogAutoDismissMs: 999_999 }).dialogAutoDismissMs, 60_000, '超上限应钳到 60000')
})
test('maxTabs 默认 8，越界钳到 1–16（SAD-001 §D.15）', () => {
  assert.equal(resolveConfig({}).maxTabs, MAX_TABS_DEFAULT, '缺省必须是 8')
  assert.equal(resolveConfig({ maxTabs: 3 }).maxTabs, 3)
  assert.equal(resolveConfig({ maxTabs: 0 }).maxTabs, 1, '0 应钳到下界 1（不能变成无上限）')
  assert.equal(resolveConfig({ maxTabs: -4 }).maxTabs, 1, '负数应钳到下界 1')
  assert.equal(resolveConfig({ maxTabs: 999 }).maxTabs, 16, '超上限应钳到 16')
  assert.equal(resolveConfig({ maxTabs: 'x' }).maxTabs, 8, '非数字应回落默认')
})

console.log('[unit] URL 白名单')
test('补全协议', () => {
  assert.equal(normalizeUrl('127.0.0.1:9500/login'), 'http://127.0.0.1:9500/login')
  assert.equal(normalizeUrl('example.com/a'), 'https://example.com/a')
})
test('拒绝 javascript: 与空串', () => {
  assert.throws(() => normalizeUrl('javascript:alert(1)'), /不支持的协议/)
  assert.throws(() => normalizeUrl('   '), /不能为空/)
})

console.log('[unit] 登录表单定位')
const snapshot = {
  url: 'http://127.0.0.1:9500/login',
  title: '智能体平台 · Agent Platform',
  text: '',
  textTruncated: false,
  elementsTruncated: false,
  elementCount: 4,
  viewport: { width: 1280, height: 900 },
  readyState: 'complete',
  forms: 1,
  passwordFields: 1,
  elements: [
    { selector: 'input[name="username"]', tag: 'input', role: 'textbox', type: 'text', name: '用户名', placeholder: '请输入用户名' },
    { selector: 'input[name="password"]', tag: 'input', role: 'password', type: 'password', name: '密码', placeholder: '请输入密码' },
    { selector: 'button[type="submit"]', tag: 'button', role: 'button', type: 'submit', name: '登录', text: '登录' },
    { selector: 'a[href="/register"]', tag: 'a', role: 'link', name: '注册', text: '注册' },
  ],
}
test('选出密码框', () => {
  assert.equal(pickPasswordField(snapshot), 'input[name="password"]')
})
test('选出用户名框（语义命中）', () => {
  assert.equal(pickUsernameField(snapshot, 'input[name="password"]'), 'input[name="username"]')
})
test('选出提交按钮（文案命中）', () => {
  assert.equal(pickSubmit(snapshot), 'button[type="submit"]')
})
test('没有密码框时返回 undefined', () => {
  assert.equal(pickPasswordField({ ...snapshot, elements: [] }), undefined)
})

console.log('[unit] 环形缓冲（ADR-105）')
test('满则淘汰最旧，长度不超过容量', () => {
  const buf = new RingBuffer(3)
  buf.push('a'); buf.push('b'); buf.push('c')
  assert.equal(buf.length, 3)
  buf.push('d')
  assert.equal(buf.length, 3, '容量必须硬上限')
  assert.deepEqual(buf.page(0, 10).items, ['d', 'c', 'b'], '最旧的 a 应被淘汰')
})
test('分页最新在前，pageIdx=0 是最新一条', () => {
  const buf = new RingBuffer(10)
  for (const item of ['1', '2', '3', '4', '5']) buf.push(item)
  const first = buf.page(0, 2)
  assert.deepEqual(first.items, ['5', '4'])
  assert.equal(first.total, 5)
  assert.equal(first.hasMore, true)
  assert.deepEqual(buf.page(1, 2).items, ['3', '2'])
  assert.deepEqual(buf.page(2, 2).items, ['1'])
  assert.equal(buf.page(2, 2).hasMore, false)
})
test('pageIdx 越界给空而不抛错', () => {
  const buf = new RingBuffer(5)
  buf.push('only')
  assert.deepEqual(buf.page(9, 2).items, [], '越界页应空')
  assert.equal(buf.page(9, 2).hasMore, false)
  assert.deepEqual(buf.page(-1, 2).items, [], '负页号应空')
  assert.deepEqual(buf.page(0, 0).items, [], '页长 0 应空')
})
test('clear 清空但保留容量', () => {
  const buf = new RingBuffer(2)
  buf.push('a'); buf.push('b')
  buf.clear()
  assert.equal(buf.length, 0)
  assert.equal(buf.capacity, 2)
})
test('console 缓冲容量是代码常量 200（不进配置）', () => {
  assert.equal(CONSOLE_BUFFER_LIMIT, 200)
  assert.equal(NETWORK_BUFFER_LIMIT, 300, 'network 缓冲容量必须是 300（ADR-105）')
  assert.equal(PAGE_SIZE_DEFAULT, 50)
  assert.equal(PAGE_SIZE_MAX, 100)
  assert.equal(UPLOAD_MAX_BYTES, 50 * 1024 * 1024, '上传上限必须是 50MB')
  assert.equal(resolveConfig({}).consoleBufferLimit, undefined, '缓冲容量不得进配置项')
  assert.equal(resolveConfig({}).networkBufferLimit, undefined, 'network 缓冲容量不得进配置项')
  assert.equal(resolveConfig({}).uploadMaxBytes, undefined, '上传上限不得进配置项')
})

console.log('[unit] URL 脱敏（ADR-108 / §D.10）')
test('userinfo 被打码，host 与 path 保留', () => {
  assert.equal(
    redactUrl('https://alice:secretpw@example.com/a/b?x=1'),
    'https://***@example.com/a/b?x=1',
  )
})
test('敏感 query 键的值换成 ***，表外键名原样通过', () => {
  const out = redactUrl('https://h/p?a=1&token=***&access_token=abc&apiKey=k&visible=keep')
  assert.equal(out, 'https://h/p?a=1&token=***&access_token=***&apiKey=***&visible=keep')
  assert.ok(!out.includes('secret123'), 'token 值不能出现在结果里')
})
test('正例：凭据类键名一律打码（甲支自身收尾 + 乙支「凭据词+id」）', () => {
  for (const key of ['oauth_token', 'access_token', 'refresh_token', 'authToken', 'accessToken',
    'password', 'passwd', 'pass', 'client_secret', 'api_key', 'apiKey', 'X-API-Key',
    'signature', 'sig', 'sid', 'user_sid', 'xtoken', 'otp', 'code',
    'ticket', 'nonce', 'code_verifier', 'saml_assertion', 'jwt']) {
    assert.ok(SENSITIVE_KEY.test(key), `甲支漏了凭据键：${key}`)
  }
  for (const key of ['sessionId', 'session_id', 'sessionid', 'authId', 'auth_id',
    'accessId', 'access_id', 'refreshId', 'refresh_id', 'apiId', 'api_id',
    'ticketId', 'ticket_id', 'nonceId', 'nonce_id']) {
    assert.ok(SENSITIVE_KEY.test(key), `乙支漏了「凭据词+id」键：${key}`)
  }
  assert.equal(
    redactUrl('https://h/p?sessionId=***&code_verifier=***&ticket=***&nonce=***&jwt=***&state=xyz'),
    'https://h/p?sessionId=***&code_verifier=***&ticket=***&nonce=***&jwt=***&state=xyz',
    '凭据值没被打码，或把刻意保留的 state 一起打了',
  )
  const leaked = redactUrl('https://h/p?sessionId=***&ticket=***')
  assert.ok(!leaked.includes('***s3cr3t***'), `明文漏出去了：${leaked}`)
  assert.ok(!leaked.includes('***t0k***'), `明文漏出去了：${leaked}`)
})
test('反例：非凭据键不打码（防过宽；这批比正例更重要）', () => {
  assert.ok(!SENSITIVE_KEY.test('uuid'), 'uuid 被打码 = 加了裸 id$ 支，过宽')
  assert.ok(!SENSITIVE_KEY.test('oid'))
  assert.ok(!SENSITIVE_KEY.test('client_id'), 'client_id 被打码 = 乙支误加了 client，净损失')
  assert.ok(!SENSITIVE_KEY.test('clientId'))
  assert.ok(!SENSITIVE_KEY.test('tokenabc'), 'tokenabc 被打码 = $ 锚丢了')
  assert.ok(!SENSITIVE_KEY.test('token_abc'))
  assert.ok(!SENSITIVE_KEY.test('mytokenvalue'))
  assert.ok(!SENSITIVE_KEY.test('state'), 'state 是防 CSRF 随机串、不是凭据，刻意保留')
  assert.ok(!SENSITIVE_KEY.test('redirect_uri'))
  assert.ok(!SENSITIVE_KEY.test('mode'))
  assert.ok(!SENSITIVE_KEY.test('lang'))
  assert.ok(!SENSITIVE_KEY.test('credentials'), '复数 credentials 现状不命中（已披露残余）')
  assert.ok(!SENSITIVE_KEY.test('sessions'))
  assert.ok(!SENSITIVE_KEY.test('secrets'))
  assert.ok(!SENSITIVE_KEY.test('tokens'))
  assert.ok(!SENSITIVE_KEY.test('keys'))
  for (const key of ['rapid', 'notion_id', 'solid', 'audio', 'video', 'status', 'codes', 'sids']) {
    assert.ok(!SENSITIVE_KEY.test(key), `误伤了语义无关的键：${key}`)
  }
  assert.equal(
    redactUrl('https://h/p?client_id=app1&state=xyz&uuid=u1&mode=dark&lang=zh'),
    'https://h/p?client_id=app1&state=xyz&uuid=u1&mode=dark&lang=zh',
    '非凭据键的值被打码了（过宽）',
  )
  assert.equal(
    redactUrl('https://h/p?credentials=plain'),
    'https://h/p?credentials=plain',
    '复数键的值现状原样通过（残余风险，不是遗漏）',
  )
})
test('fragment 里含 = 的段按 query 同规则处理', () => {
  assert.equal(
    redactUrl('https://h/cb#access_token=***&state=xyz'),
    'https://h/cb#access_token=***&state=xyz',
  )
})
test('没有 query/fragment 的 URL 与怪输入都不抛错', () => {
  assert.equal(redactUrl('https://h/a/b'), 'https://h/a/b')
  assert.equal(redactUrl(''), '')
  assert.equal(redactUrl('not a url at all'), 'not a url at all')
  assert.equal(redactUrl('data:text/plain,hello'), 'data:text/plain,hello')
  assert.equal(redactPairs(''), '')
})

console.log('[unit] 多标签纯判据（ADR-102 / §D.12 / §D.15）')
test('关闭后活动页落 lastActiveAt 最大的剩余页；无剩余置空', () => {
  const records = [
    { tabKey: 't1', lastActiveAt: 100 },
    { tabKey: 't2', lastActiveAt: 300 },
    { tabKey: 't3', lastActiveAt: 200 },
  ]
  assert.equal(pickActiveFallback(records, 't2'), 't3', 't2 已关，剩余 t1=100 / t3=200 → 取 MRU 的 t3')
  assert.equal(pickActiveFallback(records, 't1'), 't2', 't1 已关 → 取 t2')
  assert.equal(pickActiveFallback([], 't1'), '', '没有剩余页时应置空')
})
test('超限自动关「最旧的非 active owned」；foreign 永不进候选', () => {
  const records = [
    { tabKey: 't1', lastActiveAt: 500, owned: true },
    { tabKey: 't2', lastActiveAt: 100, owned: true },
    { tabKey: 't3', lastActiveAt: 50, owned: false },
  ]
  assert.equal(pickAutoCloseCandidate(records, 't1'), 't2', 't3 最旧但是 foreign，不能选')
  assert.equal(pickAutoCloseCandidate(records, 't3'), 't2', 'foreign 是 active 时，仍只关 owned')
  assert.equal(
    pickAutoCloseCandidate([{ tabKey: 't1', lastActiveAt: 1, owned: false }], ''),
    undefined,
    '全是 foreign 时无可关对象（调用方应拒绝并列清单）',
  )
  assert.equal(
    pickAutoCloseCandidate([{ tabKey: 't1', lastActiveAt: 1, owned: true }], 't1'),
    undefined,
    '只有活动页时也不能自动关它自己',
  )
})

console.log('[unit] 快照新鲜度守卫（ADR-101）')
const freshState = { docEpoch: 3, lastSnapshot: { snapshotId: 't1.3.7', docEpoch: 3, seq: 7 } }
test('snapshotId 拼装与解析', () => {
  assert.equal(buildSnapshotId('t1', 3, 7), 't1.3.7')
  assert.deepEqual(parseSnapshotId('t1.3.7'), { tabKey: 't1', docEpoch: 3, seq: 7 })
  assert.equal(parseSnapshotId('t1.3'), undefined, '段数不对应解析失败')
  assert.equal(parseSnapshotId('t1.x.7'), undefined, 'docEpoch 非整数应解析失败')
})
test('不传 snapshotId：从未快照 → NO_SNAPSHOT_YET', () => {
  const verdict = validateSnapshotState({ docEpoch: 0, lastSnapshot: undefined }, undefined)
  assert.equal(verdict.ok, false)
  assert.equal(verdict.code, 'NO_SNAPSHOT_YET')
})
test('不传 snapshotId：快照后导航过 → SNAPSHOT_STALE', () => {
  const verdict = validateSnapshotState({ docEpoch: 4, lastSnapshot: { snapshotId: 't1.3.7', docEpoch: 3, seq: 7 } }, undefined)
  assert.equal(verdict.ok, false)
  assert.equal(verdict.code, 'SNAPSHOT_STALE')
})
test('不传 snapshotId：快照后没导航 → 放行', () => {
  assert.equal(validateSnapshotState(freshState, undefined).ok, true)
})
test('传 snapshotId：不是最近一次快照 → SNAPSHOT_STALE', () => {
  const verdict = validateSnapshotState(freshState, 't1.3.6')
  assert.equal(verdict.ok, false)
  assert.equal(verdict.code, 'SNAPSHOT_STALE')
})
test('传 snapshotId：是最近快照但文档已变 → SNAPSHOT_STALE', () => {
  const verdict = validateSnapshotState({ docEpoch: 9, lastSnapshot: { snapshotId: 't1.3.7', docEpoch: 3, seq: 7 } }, 't1.3.7')
  assert.equal(verdict.ok, false)
  assert.equal(verdict.code, 'SNAPSHOT_STALE')
})
test('传 snapshotId：格式解析失败也按 SNAPSHOT_STALE（不另立错误码）', () => {
  const verdict = validateSnapshotState({ docEpoch: 1, lastSnapshot: { snapshotId: 'garbage', docEpoch: 1, seq: 1 } }, 'garbage')
  assert.equal(verdict.ok, false)
  assert.equal(verdict.code, 'SNAPSHOT_STALE')
})
test('传 snapshotId：正确且文档未变 → 放行', () => {
  assert.equal(validateSnapshotState(freshState, 't1.3.7').ok, true)
})

console.log('[unit] 弹窗自动 dismiss 时序（ADR-106）')
test('关闭兜底（0）时永不自动 dismiss', () => {
  assert.equal(shouldAutoDismissDialog(true, 0, 99_999), false, '0 = 关闭兜底，绝不能自动处理')
})
test('没弹窗时不 dismiss', () => {
  assert.equal(shouldAutoDismissDialog(false, 2000, 99_999), false)
})
test('未到阈值不 dismiss，到阈值才 dismiss', () => {
  assert.equal(shouldAutoDismissDialog(true, 2000, 1999), false, '差 1ms 也不该动')
  assert.equal(shouldAutoDismissDialog(true, 2000, 2000), true)
  assert.equal(shouldAutoDismissDialog(true, 2000, 5000), true)
})
console.log('[unit] 构建产物契约')
const hostPath = resolve(root, 'lib/index.js')
const clientPath = resolve(root, 'lib/client.js')
test('Host/Client 产物存在', () => {
  assert.ok(existsSync(hostPath), 'lib/index.js 缺失（先 node build.mjs）')
  assert.ok(existsSync(clientPath), 'lib/client.js 缺失（先 node build.mjs）')
})
test('Client 产物自包含（无顶层 import/export + __ModuleLoader__）', () => {
  const body = readFileSync(clientPath, 'utf8')
  assert.ok(body.includes('__ModuleLoader__'), '缺少 __ModuleLoader__ 注册约定')
  assert.ok(body.includes('"dsh-agent-browser"'), '缺少插件 id')
  assert.ok(/^\s*window\.__ModuleLoader__\.load\(/.test(body), '产物必须是 __ModuleLoader__ 立即调用形态')
  assert.ok(!/^\s*(import|export)\s/m.test(body), '产物不得含顶层 import/export')
})
test('Client 产物含页签注册与 500ms 轮询接线', () => {
  const body = readFileSync(clientPath, 'utf8')
  for (const marker of ['sidebar.right.pane.tab', 'sidebarRight', 'agent-browser', '/api/agent-browser.state']) {
    assert.ok(body.includes(marker), `缺少标记：${marker}`)
  }
  assert.ok(body.includes('500'), '轮询间隔常量应出现在产物中')
})
test('未引入 bsk / Playwright', () => {
  const host = readFileSync(hostPath, 'utf8')
  const client = readFileSync(clientPath, 'utf8')
  for (const [label, body] of [['host', host], ['client', client]]) {
    for (const banned of ['playwright', 'bsk']) {
      assert.ok(!new RegExp(`["'][^"']*${banned}[^"']*["']`).test(body), `${label} 产物引用了 ${banned}`)
    }
  }
  const hostSource = readFileSync(resolve(root, 'src/index.ts'), 'utf8')
  assert.ok(!hostSource.includes('playwright'), 'src/index.ts 引用了 playwright')
})

console.log('[unit] 工具名门禁（CMP §2.9 / 事故 0003）')
test('全部注册工具名匹配 ^[a-zA-Z0-9_-]+$', () => {
  const names = Object.values(TOOL_NAMES)
  assert.equal(names.length, 18, `0.2.0 三批合计应有 18 个工具，实际 ${names.length}`)
  for (const expected of ['browser_tabs', 'browser_network', 'browser_upload']) {
    assert.ok(names.includes(expected), `第 2/3 批工具缺失：${expected}`)
  }
  for (const name of names) {
    assert.match(name, /^[a-zA-Z0-9_-]+$/, `非法工具名：${name}（点号/空格/中文会让会话每轮 400）`)
  }
  assert.equal(new Set(names).size, names.length, '工具名不得重复')
})
test('build.mjs 真的有工具名探针（不是只在单测里查）', () => {
  const buildSrc = readFileSync(resolve(root, 'build.mjs'), 'utf8')
  assert.ok(buildSrc.includes('TOOL_NAME_PATTERN'), 'build.mjs 缺工具名正则探针')
  assert.ok(buildSrc.includes('工具名门禁失败'), 'build.mjs 缺工具名门禁的失败文案')
})
test('18 个工具名都出现在 host 产物里', () => {
  const host = readFileSync(hostPath, 'utf8')
  for (const name of Object.values(TOOL_NAMES)) {
    assert.ok(host.includes(name), `产物里找不到工具名 ${name}`)
  }
})
test('新增 3 个工具名都出现在 host 产物里（esbuild 真的把它们打进去了）', () => {
  const host = readFileSync(hostPath, 'utf8')
  for (const name of ['browser_tabs', 'browser_network', 'browser_upload']) {
    assert.ok(host.includes(`"${name}"`) || host.includes(`'${name}'`) || host.includes(name), `产物里找不到 ${name}`)
  }
})

console.log('[unit] 三条明文纪律（SAD-001 §D.9）')
test('host 产物含三条纪律关键词', () => {
  const host = readFileSync(hostPath, 'utf8')
  for (const keyword of ['偷换工具', '验证码', '不重放']) {
    assert.ok(host.includes(keyword), `产物缺纪律关键词：${keyword}`)
  }
})
test('纪律①措辞可自识别：先陈述「同时挂着两套」再给动作（防退回旧措辞）', () => {
  const host = readFileSync(hostPath, 'utf8')
  assert.ok(host.includes('本会话同时挂着两套浏览器工具'), '纪律①缺「同时挂着两套」这个事实陈述')
  assert.ok(host.includes('外部 MCP 浏览器工具集'), '纪律①缺对外部工具集的指代')
  assert.ok(host.includes('不得切换到另一套重来'), '纪律①缺「不得切换到另一套」这个动作')
  assert.ok(!host.includes('mcp__playwright__'), '纪律①在 host 产物里写了被禁依赖的真名')
  assert.ok(!/["'][^"']*playwright[^"']*["']/.test(host), 'host 产物出现了含 playwright 的引号字符串（依赖门禁）')
})
test('README 有「三条纪律」小节且三条齐全', () => {
  const readme = readFileSync(resolve(root, 'README.md'), 'utf8')
  assert.ok(readme.includes('三条纪律'), 'README 缺「三条纪律」小节')
  assert.ok(readme.includes('偷换工具'), 'README 纪律 1 缺失')
  assert.ok(readme.includes('验证码'), 'README 纪律 2 缺失')
  assert.ok(readme.includes('不重放'), 'README 纪律 3 缺失')
  assert.ok(readme.includes('mcp__playwright__'), 'README 纪律 1 应点名同时挂载的 MCP 浏览器工具')
})
test('browser_evaluate 描述写明安全边界（不得提取凭据）', () => {
  const host = readFileSync(hostPath, 'utf8')
  assert.ok(host.includes('不得用于提取凭据'), 'evaluate 的安全边界文案没进产物')
})
test('browser_upload 描述如实写明「宿主无法验证授权」（不假装能验证）', () => {
  const host = readFileSync(hostPath, 'utf8')
  assert.ok(host.includes('无法验证'), 'upload 的纪律边界文案没进产物')
  assert.ok(host.includes('不得枚举或试探目录内容'), 'upload 缺「不得枚举目录」约束')
})
test('browser_network 描述写明不返回响应体与 header', () => {
  const host = readFileSync(hostPath, 'utf8')
  assert.ok(host.includes('不返回响应体，也不返回任何响应 header'), 'network 的能力边界文案没进产物')
})
test('网络事件采集真的接进了 host 产物（Network.enable / setFileInputFiles）', () => {
  const host = readFileSync(hostPath, 'utf8')
  for (const marker of ['Network.enable', 'Network.requestWillBeSent', 'Network.responseReceived', 'Network.loadingFailed', 'DOM.setFileInputFiles']) {
    assert.ok(host.includes(marker), `产物里找不到 CDP 调用：${marker}（新模块没被接线？）`)
  }
  assert.ok(!/["']Network\.getResponseBody["']/.test(host), '产物里把 Network.getResponseBody 当命令发了（违反 ADR-108）')
  assert.ok(!/["']Network\.takeResponseBodyAsStream["']/.test(host), '产物里把 takeResponseBodyAsStream 当命令发了（违反 ADR-108）')
})
test('多标签：产物里有 tab 生命周期与页面表', () => {
  const host = readFileSync(hostPath, 'utf8')
  for (const marker of ['Target.setDiscoverTargets', 'Target.targetCreated', 'Target.targetClosed', 'TAB_NOT_OWNED', 'TAB_LIMIT_REACHED']) {
    assert.ok(host.includes(marker), `产物里找不到多标签接线：${marker}`)
  }
})

console.log('')
if (failures.length > 0) {
  console.error(`[unit] 失败 ${failures.length} 项：`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log(`[unit] 全部通过：${passed} 项`)
