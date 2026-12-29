import { strict as assert } from 'node:assert'
import { copyFile, mkdir, mkdtemp, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startTestSite, TEST_PASSWORD, TEST_USER } from './helpers/test-site.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const pkgVersion = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).version

const { resolveConfig } = await import(resolve(root, 'src/host/config.ts'))
const { BrowserSession } = await import(resolve(root, 'src/host/session.ts'))
const { registerRoutes } = await import(resolve(root, 'src/host/routes.ts'))
const { registerTools } = await import(resolve(root, 'src/host/tools.ts'))
const { ROUTES, TOOL_NAMES } = await import(resolve(root, 'src/shared/constants.ts'))

const TARGET = 'http://127.0.0.1:9500/login?redirect=/skills?tab=terminal'
const workDir = await mkdtemp(join(tmpdir(), 'dsh-agent-browser-wiring-'))
const evidenceDir = process.env.DSH_AB_EVIDENCE_DIR

function createFakeContext() {
  const routes = new Map()
  const tools = []
  const disposers = []
  const ctx = {
    connection: {
      fetch: {
        register(route) {
          routes.set(route.path, route)
          return () => { routes.delete(route.path) }
        },
      },
    },
    tools: {
      register(definition) {
        tools.push({ definition, disposer: () => undefined })
        return () => undefined
      },
    },
    effect(setup, label) {
      const disposer = setup()
      disposers.push({ label, disposer })
      return () => { if (typeof disposer === 'function') disposer() }
    },
  }
  return { ctx, routes, tools, disposers }
}

const config = resolveConfig({
  profileDir: join(workDir, 'profile'),
  dataDir: join(workDir, 'shots'),
  headless: true,
  navigationTimeoutMs: 25_000,
})
const session = new BrowserSession(config)
const { ctx, routes, tools } = createFakeContext()
const failures = []
let passed = 0
const BATCH1_TOOLS = ['browser_dialog', 'browser_console', 'browser_evaluate', 'browser_hover', 'browser_drag', 'browser_wait_for_text', 'browser_navigate_history']
const BATCH23_TOOLS = ['browser_network', 'browser_upload', 'browser_tabs']
let site

function check(name, body) {
  try {
    body()
    passed += 1
    console.log(`  ✓ ${name}`)
  } catch (error) {
    failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`)
    console.error(`  ✗ ${name}：${error instanceof Error ? error.message : String(error)}`)
  }
}

async function acheck(name, body) {
  try {
    await body()
    passed += 1
    console.log(`  ✓ ${name}`)
  } catch (error) {
    failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`)
    console.error(`  ✗ ${name}：${error instanceof Error ? error.message : String(error)}`)
  }
}

async function expectThrow(fn, fragment) {
  let message = ''
  try {
    await fn()
  } catch (error) {
    message = error instanceof Error ? error.message : String(error)
  }
  assert.ok(message !== '', `预期抛错但没有：应含「${fragment}」`)
  assert.ok(message.includes(fragment), `错误文案缺「${fragment}」，实际：${message}`)
  return message
}

function pngSize(buffer) {
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
}

try {
  const routeCount = registerRoutes(ctx, session)
  const toolCount = await registerTools(ctx, session)
  console.log(`[wiring] 路由 ${routeCount} 条、工具 ${toolCount} 个`)
  check('注册 3 条 exact 路由', () => {
    assert.equal(routeCount, 3)
    assert.deepEqual([...routes.keys()].sort(), [ROUTES.health, ROUTES.screenshot, ROUTES.state].sort())
  })
  check('注册 18 个 browser_* 工具（基线 8 + 第 1 批 7 + 第 2/3 批 3）', () => {
    assert.equal(toolCount, 18)
    const names = tools.map(item => item.definition.name).sort()
    assert.deepEqual(names, Object.values(TOOL_NAMES).sort())
  })
  check('基线 8 个工具仍在（向后兼容：只增不改）', () => {
    const names = tools.map(item => item.definition.name)
    for (const baseline of ['browser_open', 'browser_snapshot', 'browser_click', 'browser_fill', 'browser_press', 'browser_screenshot', 'browser_login', 'browser_close']) {
      assert.ok(names.includes(baseline), `基线工具丢失：${baseline}`)
    }
    for (const added of BATCH1_TOOLS) assert.ok(names.includes(added), `第 1 批工具未注册：${added}`)
    for (const added of BATCH23_TOOLS) assert.ok(names.includes(added), `第 2/3 批工具未注册：${added}`)
  })
  check('18 个工具描述都标注了来源（SAD-001 §C.3：本次补齐 tabs/network/upload 与 open/login/close）', () => {
    const tag = 'agent-browser 插件（CDP 直控持久 profile）'
    const missing = tools
      .filter(item => !String(item.definition.description).includes(tag))
      .map(item => item.definition.name)
    assert.deepEqual(missing, [], `以下工具描述没标来源：${missing.join('、')}`)
  })
  check('SAD-001 §D.9 点名的 6 个位置都带纪律摘要（click/fill/press/upload/evaluate/network）', () => {
    const marker = '纪律①失败不得偷换工具'
    const required = ['browser_click', 'browser_fill', 'browser_press', 'browser_upload', 'browser_evaluate', 'browser_network']
    const missing = required.filter(name => {
      const item = tools.find(entry => entry.definition.name === name)
      return item === undefined || !String(item.definition.description).includes(marker)
    })
    assert.deepEqual(missing, [], `以下工具描述缺纪律摘要：${missing.join('、')}`)
    for (const item of tools) {
      assert.ok(!String(item.definition.description).includes('mcp__playwright__'), `${item.definition.name} 描述里写了被禁依赖真名`)
    }
  })
  check('工具名符合 ^[a-zA-Z0-9_-]+$', () => {
    for (const item of tools) assert.match(item.definition.name, /^[a-zA-Z0-9_-]+$/, `非法工具名：${item.definition.name}`)
  })
  check('每个工具都有 description/parameters/output/execute', () => {
    for (const item of tools) {
      const def = item.definition
      assert.equal(typeof def.description, 'string')
      assert.ok(def.description.length > 10, `${def.name} 描述过短`)
      assert.equal(typeof def.execute, 'function')
      assert.ok(def.output !== undefined && typeof def.output.render === 'function', `${def.name} 缺 output.render`)
      assert.equal(typeof def.parameters, 'object')
    }
  })

  check('18 个工具的 parameters 都过宿主 schema 校验（模拟 defineTool，不只断言是对象）', () => {
    const ANNOTATION_KEYS = ['description', 'title', 'default', 'examples']
    const SCALAR_KEYS = ['enum', 'const']
    const TYPE_KEYS = {
      string: SCALAR_KEYS,
      number: SCALAR_KEYS,
      integer: SCALAR_KEYS,
      boolean: SCALAR_KEYS,
      null: [],
      array: ['items'],
      object: ['properties', 'additionalProperties'],
      json: [],
    }
    const isRecord = value => typeof value === 'object' && value !== null && !Array.isArray(value)
    const problems = []
    const visit = (node, path) => {
      if (!isRecord(node)) {
        problems.push(`${path} must be a value schema object（实际是 ${typeof node}）`)
        return
      }
      if (Object.hasOwn(node, 'required') && node.required !== true) {
        problems.push(`${path}.required 出现时必须是 true（可选参数不写 required，不是写 false）`)
      }
      if (Object.hasOwn(node, 'oneOf')) {
        if (Object.hasOwn(node, 'type')) problems.push(`${path} 不能同时声明 type 与 oneOf`)
        return
      }
      const type = Object.hasOwn(node, 'type') ? node.type : undefined
      if (!Object.hasOwn(TYPE_KEYS, type)) {
        problems.push(`${path}.type 必须是 ${Object.keys(TYPE_KEYS).join('/')} 或用 oneOf（实际 ${JSON.stringify(type)}）`)
        return
      }
      const allowed = [...ANNOTATION_KEYS, 'required', 'type', ...TYPE_KEYS[type]]
      for (const key of Object.keys(node)) {
        if (!allowed.includes(key)) problems.push(`${path}.${key} 不在该 type 允许的键里`)
      }
      if (type === 'object' && (typeof node.additionalProperties !== 'boolean')) {
        problems.push(`${path}.additionalProperties 必须显式 true/false`)
      }
      if (type === 'array' && Object.hasOwn(node, 'items')) visit(node.items, `${path}.items`)
      if (type === 'object' && Object.hasOwn(node, 'properties')) visitPropertyMap(node.properties, `${path}.properties`)
    }
    const visitPropertyMap = (map, path) => {
      if (!isRecord(map)) {
        problems.push(`${path} must be an object of value schemas`)
        return
      }
      for (const [key, value] of Object.entries(map)) visit(value, `${path}.${key}`)
    }
    assert.equal(tools.length, 18, '工具数变了，先更新这条门禁的期望')
    for (const item of tools) visitPropertyMap(item.definition.parameters, `${item.definition.name}.parameters`)
    assert.deepEqual(problems, [], `以下参数表过不了宿主校验：\n  ${problems.join('\n  ')}`)
  })

  check('tab 参数是嵌套定义、不是被摊进 parameters 顶层（0.2.1 回归钉子）', () => {
    const isTabParameter = value => typeof value === 'object' && value !== null
      && value.type === 'string' && typeof value.description === 'string' && value.description.length > 0
    const offenders = tools
      .filter(item => !['browser_close', 'browser_tabs'].includes(item.definition.name))
      .filter(item => !isTabParameter(item.definition.parameters?.tab))
      .map(item => item.definition.name)
    assert.deepEqual(offenders, [], `以下工具缺合法的 tab 参数：${offenders.join('、')}`)
    for (const item of tools) {
      for (const [key, value] of Object.entries(item.definition.parameters)) {
        assert.ok(typeof value === 'object' && value !== null, `${item.definition.name}.parameters.${key} 的值不是对象（像被 ...摊开了）`)
      }
    }
    assert.equal(typeof tools.find(item => item.definition.name === 'browser_tabs').definition.parameters.tab.type, 'string')
    assert.deepEqual(Object.keys(tools.find(item => item.definition.name === 'browser_close').definition.parameters), [])
  })

  const tool = name => {
    const found = tools.find(item => item.definition.name === name)
    if (found === undefined) throw new Error(`工具未注册：${name}`)
    return found.definition
  }

  let health = await routes.get(ROUTES.health).fetch(new Request(`http://127.0.0.1${ROUTES.health}`))
  let healthBody = await health.json()
  console.log(`[wiring] /health：version=${healthBody.version} profile=${healthBody.profileDir} headless=${String(healthBody.headless)} shareCredentials=${String(healthBody.shareCredentials)}`)
  check('/health 报告版本与凭据开关默认值', () => {
    assert.equal(health.status, 200)
    assert.equal(healthBody.ok, true)
    assert.equal(healthBody.version, pkgVersion, '版本应与 package.json 一致')
    assert.equal(healthBody.shareCredentials, false, 'shareCredentials 默认必须关闭')
  })

  let stateResponse = await routes.get(ROUTES.state).fetch(new Request(`http://127.0.0.1${ROUTES.state}`))
  let stateBody = await stateResponse.json()
  check('未启动时 /state 返回 running=false', () => {
    assert.equal(stateBody.ok, true)
    assert.equal(stateBody.running, false)
    assert.equal(stateBody.busy, 0)
    assert.equal(stateBody.sessionId, '', '未发生工具调用时 activeSessionId 为空')
  })
  const emptyShot = await routes.get(ROUTES.screenshot).fetch(new Request(`http://127.0.0.1${ROUTES.screenshot}`))
  const emptyShotBody = await emptyShot.json()
  console.log(`[wiring] 未截图时 /screenshot：status=${emptyShot.status} body=${emptyShotBody.error}`)
  check('未截图时 /screenshot 返回 404 + 人话文案', () => {
    assert.equal(emptyShot.status, 404)
    assert.equal(emptyShotBody.ok, false)
    assert.ok(String(emptyShotBody.error).includes('browser_open'), `文案没给出下一步：${emptyShotBody.error}`)
  })

  const openResult = JSON.parse(await tool('browser_open').execute({ url: TARGET }, {}))
  console.log(`[wiring] browser_open → url=${openResult.url} title=${openResult.title} settled=${String(openResult.settled)}`)
  check('browser_open 打开 9500 登录页', () => {
    assert.equal(openResult.ok, true)
    assert.ok(openResult.url.startsWith('http://127.0.0.1:9500/login'), `意外 URL：${openResult.url}`)
    assert.ok(/Agent|智能体/.test(openResult.title), `意外标题：${openResult.title}`)
    assert.equal(openResult.settled, true)
    assert.ok(openResult.screenshot.endsWith('.png'), 'open 之后应自动截图')
  })

  stateResponse = await routes.get(ROUTES.state).fetch(new Request(`http://127.0.0.1${ROUTES.state}`))
  stateBody = await stateResponse.json()
  console.log(`[wiring] /state：running=${String(stateBody.running)} url=${stateBody.url} rev=${stateBody.rev} busy=${stateBody.busy} activeAt=${stateBody.activeAt} lastAction=${stateBody.lastAction}`)
  check('/state 反映运行态、截图代数与活动时间', () => {
    assert.equal(stateBody.running, true)
    assert.ok(stateBody.url.includes('9500/login'))
    assert.ok(stateBody.rev >= 1, '截图代数应 ≥ 1')
    assert.equal(stateBody.busy, 0, '操作结束后 busy 应归零')
    assert.ok(stateBody.activeAt > 0, 'activeAt 应被刷新（右侧栏自动展开依赖它）')
    assert.ok(stateBody.lastAction.length > 0)
    assert.equal(stateBody.shareCredentials, false)
  })

  const shotResponse = await routes.get(ROUTES.screenshot).fetch(new Request(`http://127.0.0.1${ROUTES.screenshot}`))
  const shotBuffer = Buffer.from(await shotResponse.arrayBuffer())
  console.log(`[wiring] /screenshot：status=${shotResponse.status} bytes=${shotBuffer.byteLength} rev=${shotResponse.headers.get('x-agent-browser-rev')}`)
  check('/screenshot 返回 PNG 且带 rev 头', () => {
    assert.equal(shotResponse.status, 200)
    assert.equal(shotResponse.headers.get('content-type'), 'image/png')
    assert.equal(shotBuffer.subarray(0, 4).toString('hex'), '89504e47')
    assert.ok(shotBuffer.byteLength > 10_000)
    assert.ok(Number(shotResponse.headers.get('x-agent-browser-rev')) >= 1)
  })
  if (evidenceDir !== undefined) {
    const target = resolve(evidenceDir, '9500-login.png')
    await copyFile(openResult.screenshot, target)
    const copied = await stat(target)
    console.log(`[wiring] 证据截图已复制：${target}（${copied.size} 字节）`)
  }

  const snap = JSON.parse(await tool('browser_snapshot').execute({ limit: 20 }, {}))
  const password = snap.elements.find(item => item.tag === 'input' && item.type === 'password')
  const username = snap.elements.find(item => item.tag === 'input' && (item.type === 'text' || item.type === 'email'))
  const submit = snap.elements.find(item => /登录|login/i.test(`${item.name} ${item.text ?? ''}`))
  console.log(`[wiring] browser_snapshot：passwordFields=${snap.passwordFields} elementCount=${snap.elementCount} 密码框=${password?.selector} 登录按钮=${submit?.selector}`)
  check('快照给出 URL/标题/可见文本/可交互元素', () => {
    assert.ok(snap.url.includes('9500/login'))
    assert.ok(snap.text.length > 0)
    assert.ok(Array.isArray(snap.elements) && snap.elements.length > 0)
    assert.ok(password !== undefined, '缺密码框')
    assert.ok(submit !== undefined, '缺登录按钮')
    assert.equal(password.value, '***', '密码值必须脱敏')
  })

  const fillUser = JSON.parse(await tool('browser_fill').execute({ selector: username.selector, text: 'dsh-agent-browser-probe' }, {}))
  const fillPass = JSON.parse(await tool('browser_fill').execute({ selector: password.selector, text: 'probe-not-a-credential' }, {}))
  console.log(`[wiring] browser_fill：username len=${fillUser.filledLength} password len=${fillPass.filledLength} 密码回显=${JSON.stringify(fillPass.target.value)}`)
  check('browser_fill 写入但不回显内容，密码恒 ***', () => {
    assert.equal(fillUser.ok, true)
    assert.equal(fillUser.filledLength, 'dsh-agent-browser-probe'.length)
    assert.equal(fillPass.filledLength, 'probe-not-a-credential'.length)
    assert.equal(fillPass.target.value, '***')
    assert.ok(!JSON.stringify({ fillUser, fillPass }).includes('probe-not-a-credential'))
  })

  const pressed = JSON.parse(await tool('browser_press').execute({ key: 'Tab' }, {}))
  console.log(`[wiring] browser_press：key=${pressed.key} code=${pressed.code}`)
  check('browser_press 走真实键盘事件', () => {
    assert.equal(pressed.ok, true)
    assert.equal(pressed.key, 'Tab')
  })

  let loginError = ''
  try {
    await tool('browser_login').execute({ url: TARGET }, {})
  } catch (error) {
    loginError = error instanceof Error ? error.message : String(error)
  }
  console.log(`[wiring] browser_login（shareCredentials=false）：${loginError}`)
  check('shareCredentials=false 时 browser_login 明确拒绝', () => {
    assert.ok(loginError.includes('shareCredentials'), `错误信息未提到 shareCredentials：${loginError}`)
    assert.ok(loginError.includes('false'), '错误信息应说明默认关闭')
  })

  const shotTool = JSON.parse(await tool('browser_screenshot').execute({}, {}))
  console.log(`[wiring] browser_screenshot：rev=${shotTool.rev} bytes=${shotTool.bytes} path=${shotTool.path}`)
  check('browser_screenshot 落盘并推进代数', () => {
    assert.equal(shotTool.ok, true)
    assert.ok(shotTool.bytes > 10_000)
    assert.ok(shotTool.rev >= 2)
  })

  site = await startTestSite()
  console.log(`[wiring] 自建测试站点：${site.url}`)

  await tool('browser_close').execute({}, {})
  const guardOpen = JSON.parse(await tool('browser_open').execute({ url: `${site.url}/` }, {}))
  assert.ok(guardOpen.ok, '打开自建站点首页失败')
  await acheck('导航后未快照就 click → NO_SNAPSHOT_YET 拒绝（不静默执行）', async () => {
    const message = await expectThrow(
      () => tool('browser_click').execute({ selector: '#done' }, {}),
      'NO_SNAPSHOT_YET',
    )
    assert.ok(message.includes('browser_snapshot'), `文案没给出下一步：${message}`)
  })
  const snapBefore = JSON.parse(await tool('browser_snapshot').execute({}, {}))
  await acheck('browser_snapshot 返回 snapshotId / docEpoch / tabKey', () => {
    assert.equal(typeof snapBefore.snapshotId, 'string')
    assert.ok(/^t1\.\d+\.\d+$/.test(snapBefore.snapshotId), `snapshotId 格式不对：${snapBefore.snapshotId}`)
    assert.equal(typeof snapBefore.docEpoch, 'number')
    assert.equal(snapBefore.tabKey, 't1')
  })
  assert.ok(JSON.parse(await tool('browser_open').execute({ url: `${site.url}/probe` }, {})).ok)
  await acheck('导航后用旧 snapshotId 调 click → SNAPSHOT_STALE（不是静默成功）', async () => {
    const message = await expectThrow(
      () => tool('browser_click').execute({ selector: '#cookie', snapshotId: snapBefore.snapshotId }, {}),
      'SNAPSHOT_STALE',
    )
    assert.ok(message.includes('不可重试'), `文案未标「不可重试」：${message}`)
  })
  await acheck('导航后不传 snapshotId 调 click → 同样 SNAPSHOT_STALE（导航守卫）', async () => {
    await expectThrow(() => tool('browser_click').execute({ selector: '#cookie' }, {}), 'SNAPSHOT_STALE')
  })
  await acheck('重新快照后带正确 snapshotId 的 click 放行且 snapshotVerified=true', async () => {
    const fresh = JSON.parse(await tool('browser_snapshot').execute({}, {}))
    const result = JSON.parse(await tool('browser_click').execute({ selector: '#cookie', snapshotId: fresh.snapshotId }, {}))
    assert.equal(result.ok, true)
    assert.equal(result.snapshotVerified, true)
  })
  await acheck('向后兼容：不传 snapshotId 的 click 在快照后照常放行', async () => {
    await tool('browser_open').execute({ url: `${site.url}/` }, {})
    await tool('browser_snapshot').execute({}, {})
    const result = JSON.parse(await tool('browser_click').execute({ selector: '#done' }, {}))
    assert.equal(result.ok, true)
    assert.equal(result.snapshotVerified, true)
  })
  await acheck('向后兼容：不传 snapshotId 的 fill 在快照后照常放行', async () => {
    await tool('browser_open').execute({ url: `${site.url}/login` }, {})
    const snap = JSON.parse(await tool('browser_snapshot').execute({}, {}))
    const user = snap.elements.find(item => item.tag === 'input' && (item.type === 'text' || item.type === undefined))
    assert.ok(user !== undefined, '登录页缺用户名框')
    const result = JSON.parse(await tool('browser_fill').execute({ selector: user.selector, text: 'probe' }, {}))
    assert.equal(result.ok, true)
    assert.equal(result.filledLength, 5)
  })

  await acheck('弹窗：延迟 alert 能被 browser_dialog status 看到并显式 dismiss', async () => {
    await tool('browser_open').execute({ url: `${site.url}/dialog` }, {})
    await tool('browser_evaluate').execute({ expression: 'setTimeout(function(){ alert("弹窗探针：延迟 alert"); }, 60); "scheduled"' }, {})
    await new Promise(r => setTimeout(r, 250))
    const status = JSON.parse(await tool('browser_dialog').execute({ action: 'status' }, {}))
    assert.equal(status.pending, true, `应看到待处理弹窗：${JSON.stringify(status)}`)
    assert.equal(status.type, 'alert')
    assert.ok(status.message.includes('弹窗探针'), `弹窗正文不对：${status.message}`)
    assert.equal(status.handled, false)
    const handled = JSON.parse(await tool('browser_dialog').execute({ action: 'dismiss' }, {}))
    assert.equal(handled.handled, true)
    assert.equal(handled.pending, false)
    const after = await expectThrow(() => tool('browser_dialog').execute({ action: 'status' }, {}), 'DIALOG_NONE')
    assert.ok(after.includes('DIALOG_NONE'), after)
  })
  await acheck('弹窗：同步 alert 不再干等到超时（自动 dismiss 兜底 + 留痕 + 计数）', async () => {
    await tool('browser_open').execute({ url: `${site.url}/dialog` }, {})
    await tool('browser_snapshot').execute({}, {})
    const started = Date.now()
    const result = JSON.parse(await tool('browser_click').execute({ selector: '#sync-alert' }, {}))
    const elapsed = Date.now() - started
    assert.equal(result.ok, true, '点同步 alert 按钮应正常返回')
    assert.ok(elapsed < 10_000, `干等到接近超时了：${elapsed}ms（actionTimeoutMs=15000）`)
    console.log(`[wiring] 同步 alert 点击耗时 ${elapsed}ms（含 2s 自动 dismiss 兜底）`)
    const observation = session.dialogObservation()
    assert.ok(observation !== undefined, '拿不到弹窗观测面')
    assert.ok(observation.autoDismissCount >= 1, `自动 dismiss 计数应 ≥1，实际 ${observation.autoDismissCount}`)
    const logs = JSON.parse(await tool('browser_console').execute({ kind: 'all', pageSize: 100 }, {}))
    const dialogRecords = logs.items.filter(item => item.kind === 'dialog')
    assert.ok(dialogRecords.length >= 2, `弹窗留痕应至少 2 条（到达 + 自动 dismiss），实际 ${dialogRecords.length}`)
    assert.ok(dialogRecords.some(item => item.text.includes('弹窗到达')), '缺「弹窗到达」留痕')
    assert.ok(dialogRecords.some(item => item.text.includes('已自动 dismiss')), '缺「已自动 dismiss」留痕')
  })
  await acheck('弹窗：confirm 显式 accept 生效（accept=true 路径没写坏）', async () => {
    await tool('browser_open').execute({ url: `${site.url}/dialog` }, {})
    await tool('browser_evaluate').execute({ expression: 'setTimeout(function(){ document.getElementById("confirm-btn").click(); }, 60); "scheduled"' }, {})
    await new Promise(r => setTimeout(r, 250))
    const status = JSON.parse(await tool('browser_dialog').execute({ action: 'status' }, {}))
    assert.equal(status.pending, true, `应看到 confirm 弹窗：${JSON.stringify(status)}`)
    assert.equal(status.type, 'confirm')
    const handled = JSON.parse(await tool('browser_dialog').execute({ action: 'accept' }, {}))
    assert.equal(handled.handled, true)
    await new Promise(r => setTimeout(r, 200))
    const result = JSON.parse(await tool('browser_evaluate').execute({ expression: 'document.getElementById("result").textContent' }, {}))
    assert.equal(result.value, 'confirm=true', `accept 后页面应记到 confirm=true，实际：${result.value}`)
  })
  await acheck('弹窗：prompt 显式 dismiss 不写入文本（兜底与手动都不代填）', async () => {
    await tool('browser_open').execute({ url: `${site.url}/dialog` }, {})
    await tool('browser_evaluate').execute({ expression: 'setTimeout(function(){ document.getElementById("prompt-btn").click(); }, 60); "scheduled"' }, {})
    await new Promise(r => setTimeout(r, 250))
    const status = JSON.parse(await tool('browser_dialog').execute({ action: 'status' }, {}))
    assert.equal(status.type, 'prompt')
    assert.equal(status.defaultPromptText, '默认值', '应能看到 prompt 的默认输入（只读展示）')
    await tool('browser_dialog').execute({ action: 'dismiss' }, {})
    await new Promise(r => setTimeout(r, 200))
    const result = JSON.parse(await tool('browser_evaluate').execute({ expression: 'document.getElementById("result").textContent' }, {}))
    assert.equal(result.value, 'prompt=null', `dismiss 后 prompt 应返回 null，实际：${result.value}`)
  })

  const slowConfig = resolveConfig({
    profileDir: join(workDir, 'profile-dialog-slow'),
    dataDir: join(workDir, 'shots-dialog-slow'),
    headless: true,
    dialogAutoDismissMs: 8_000,
    navigationTimeoutMs: 25_000,
  })
  const slowSession = new BrowserSession(slowConfig)
  const slowCtx = createFakeContext()
  await registerTools(slowCtx.ctx, slowSession)
  const slowTool = name => {
    const found = slowCtx.tools.find(item => item.definition.name === name)
    if (found === undefined) throw new Error(`工具未注册：${name}`)
    return found.definition
  }
  try {
    await acheck('弹窗兜底可配（一）：dialogAutoDismissMs=8000 时跨过 2000ms 仍不自动 dismiss', async () => {
      assert.equal(slowConfig.dialogAutoDismissMs, 8_000, '配置没透传到 session')
      await slowTool('browser_open').execute({ url: `${site.url}/dialog` }, {})
      await slowTool('browser_evaluate').execute({ expression: 'setTimeout(function(){ document.getElementById("sync-alert").click(); }, 60); "scheduled"' }, {})
      await new Promise(r => setTimeout(r, 250))
      const early = JSON.parse(await slowTool('browser_dialog').execute({ action: 'status' }, {}))
      assert.equal(early.pending, true, `应看到待处理弹窗：${JSON.stringify(early)}`)
      assert.equal(early.type, 'alert')
      for (let attempt = 0; attempt < 40; attempt += 1) {
        if (Date.now() - early.openedAt > 2_500) break
        await new Promise(r => setTimeout(r, 200))
      }
      const late = JSON.parse(await slowTool('browser_dialog').execute({ action: 'status' }, {}))
      const elapsed = Date.now() - early.openedAt
      assert.ok(elapsed > 2_000, `取样太早，还没跨过默认 2000ms 兜底线：${elapsed}ms`)
      assert.ok(elapsed < 8_000, `等太久反而跨过 8000ms 配置值了，本例判据失效：${elapsed}ms`)
      assert.equal(late.pending, true, `配了 8000ms 却在 ${elapsed}ms 被自动关掉了：${JSON.stringify(late)}`)
      assert.equal(late.autoDismissCount, 0, `不该自动处理：autoDismissCount=${late.autoDismissCount}`)
      console.log(`[wiring] dialogAutoDismissMs=8000：挂起 ${elapsed}ms 后仍 pending，自动 dismiss 计数 0`)
      const handled = JSON.parse(await slowTool('browser_dialog').execute({ action: 'dismiss' }, {}))
      assert.equal(handled.handled, true, '显式 dismiss 应生效')
      assert.equal(handled.autoDismissCount, 0, '显式 dismiss 不该让自动计数变成非 0')
    })
  } finally {
    await slowSession.close().catch(() => undefined)
    slowSession.stop()
  }

  const offConfig = resolveConfig({
    profileDir: join(workDir, 'profile-dialog-off'),
    dataDir: join(workDir, 'shots-dialog-off'),
    headless: true,
    dialogAutoDismissMs: 0,
    navigationTimeoutMs: 25_000,
  })
  const offSession = new BrowserSession(offConfig)
  const offCtx = createFakeContext()
  await registerTools(offCtx.ctx, offSession)
  const offTool = name => {
    const found = offCtx.tools.find(item => item.definition.name === name)
    if (found === undefined) throw new Error(`工具未注册：${name}`)
    return found.definition
  }
  try {
    await acheck('弹窗兜底可配（二）：dialogAutoDismissMs=0 关闭兜底——不自动处理，显式 dismiss 仍有效', async () => {
      assert.equal(offConfig.dialogAutoDismissMs, 0, '0 应被当成「关闭兜底」原样透传，而不是回落 2000')
      await offTool('browser_open').execute({ url: `${site.url}/dialog` }, {})
      await offTool('browser_evaluate').execute({ expression: 'setTimeout(function(){ document.getElementById("sync-alert").click(); }, 60); "scheduled"' }, {})
      await new Promise(r => setTimeout(r, 250))
      const early = JSON.parse(await offTool('browser_dialog').execute({ action: 'status' }, {}))
      assert.equal(early.pending, true, `应看到待处理弹窗：${JSON.stringify(early)}`)
      assert.equal(early.autoDismissCount, 0, '弹窗刚到时不该已经有自动计数')
      for (let attempt = 0; attempt < 40; attempt += 1) {
        if (Date.now() - early.openedAt > 2_500) break
        await new Promise(r => setTimeout(r, 200))
      }
      const late = JSON.parse(await offTool('browser_dialog').execute({ action: 'status' }, {}))
      const elapsed = Date.now() - early.openedAt
      assert.ok(elapsed > 2_000, `取样太早：${elapsed}ms`)
      assert.equal(late.pending, true, `关闭兜底后弹窗不该被自动处理（挂起 ${elapsed}ms）：${JSON.stringify(late)}`)
      assert.equal(late.autoDismissCount, 0, `autoDismissCount 应恒为 0，实际 ${late.autoDismissCount}`)
      const observation = offSession.dialogObservation()
      assert.ok(observation !== undefined, '拿不到弹窗观测面')
      assert.equal(observation.autoDismissCount, 0, '观测面上的自动计数也必须是 0')
      const handled = JSON.parse(await offTool('browser_dialog').execute({ action: 'dismiss' }, {}))
      assert.equal(handled.handled, true, `关闭兜底不该让显式 dismiss 失效：${JSON.stringify(handled)}`)
      assert.equal(handled.autoDismissCount, 0)
      const pageText = JSON.parse(await offTool('browser_evaluate').execute({ expression: 'document.getElementById("result").textContent' }, {}))
      assert.equal(pageText.value, 'sync-alert 已返回', `dismiss 后页面应继续执行：${pageText.value}`)
      console.log(`[wiring] dialogAutoDismissMs=0：挂起 ${elapsed}ms 未被自动处理，显式 dismiss 生效`)
    })
  } finally {
    await offSession.close().catch(() => undefined)
    offSession.stop()
  }

  const LOGIN_USER_ENV = 'DSH_AB_WIRING_USERNAME'
  const LOGIN_PASS_ENV = 'DSH_AB_WIRING_PASSWORD'
  process.env[LOGIN_USER_ENV] = TEST_USER
  process.env[LOGIN_PASS_ENV] = TEST_PASSWORD
  const loginConfig = resolveConfig({
    profileDir: join(workDir, 'profile-login-nosnap'),
    dataDir: join(workDir, 'shots-login-nosnap'),
    headless: true,
    shareCredentials: true,
    usernameEnv: LOGIN_USER_ENV,
    passwordEnv: LOGIN_PASS_ENV,
    navigationTimeoutMs: 25_000,
  })
  const loginSession = new BrowserSession(loginConfig)
  const loginCtx = createFakeContext()
  await registerTools(loginCtx.ctx, loginSession)
  const loginTool = name => {
    const found = loginCtx.tools.find(item => item.definition.name === name)
    if (found === undefined) throw new Error(`工具未注册：${name}`)
    return found.definition
  }
  try {
    await acheck('browser_login 全程不调 browser_snapshot 也能登录成功（快照守卫不拦 login）', async () => {
      const before = loginSession.snapshotGuardState()
      assert.equal(before.lastSnapshot, undefined, `用例前置就被污染了：${JSON.stringify(before)}`)
      const result = JSON.parse(await loginTool('browser_login').execute({ url: `${site.url}/login` }, {}))
      assert.equal(result.ok, true, `无快照登录应成功：${JSON.stringify(result)}`)
      assert.equal(result.submitted, true, 'login 没提交')
      assert.equal(result.passwordFieldPresent, false, '提交后仍停留在含密码框的表单上')
      assert.ok(String(result.url).endsWith('/welcome'), `未落到 /welcome：${result.url}`)
      const guard = loginSession.snapshotGuardState()
      assert.equal(guard.lastSnapshot, undefined, 'login 的内部快照不该登记成会话最新快照')
      console.log(`[wiring] 无快照 browser_login：ok=${String(result.ok)} submitted=${String(result.submitted)} url=${result.url}（全程未调 browser_snapshot）`)
    })
    await acheck('登录后直接 click → NO_SNAPSHOT_YET（缺的是「模型自己看过」这一步，是设计不是缺陷）', async () => {
      const message = await expectThrow(() => loginTool('browser_click').execute({ selector: '#who' }, {}), 'NO_SNAPSHOT_YET')
      console.log(`[wiring] 登录后直接 click：${message}`)
      await loginTool('browser_snapshot').execute({}, {})
      const clicked = JSON.parse(await loginTool('browser_click').execute({ selector: '#who' }, {}))
      assert.equal(clicked.ok, true, `补快照后仍点不动：${JSON.stringify(clicked)}`)
    })
  } finally {
    delete process.env[LOGIN_USER_ENV]
    delete process.env[LOGIN_PASS_ENV]
    await loginSession.close().catch(() => undefined)
    loginSession.stop()
  }

  await acheck('控制台：页面 console.error 与运行时 throw 都能读到', async () => {
    await tool('browser_open').execute({ url: `${site.url}/console` }, {})
    await new Promise(r => setTimeout(r, 400))
    const all = JSON.parse(await tool('browser_console').execute({ kind: 'all', pageSize: 100 }, {}))
    const errored = all.items.find(item => item.kind === 'console' && item.level === 'error')
    assert.ok(errored !== undefined, '读不到 console.error 条目')
    assert.ok(errored.text.includes('console探针：error 一条'), `条目内容不对：${errored?.text}`)
    const exceptions = all.items.filter(item => item.kind === 'exception')
    assert.ok(exceptions.length >= 1, '读不到运行时异常')
    assert.ok(exceptions.some(item => item.text.includes('console探针：运行时异常')), '异常文案不对')
    assert.equal(exceptions.find(item => item.text.includes('运行时异常')).level, 'exception')
    console.log(`[wiring] 控制台条目 total=${all.total}（exception ${exceptions.length} 条）`)
  })
  await acheck('控制台：kind/level 过滤与 total 一致', async () => {
    const onlyErrors = JSON.parse(await tool('browser_console').execute({ kind: 'console', level: 'error', pageSize: 100 }, {}))
    assert.ok(onlyErrors.items.length >= 1)
    for (const item of onlyErrors.items) {
      assert.equal(item.kind, 'console', 'kind=console 却混进了异常')
      assert.equal(item.level, 'error')
    }
    assert.equal(onlyErrors.total, onlyErrors.items.length, 'total 与实际条数应一致')
  })
  await acheck('控制台：分页参数非法直接报错（不是静默给空）', async () => {
    await expectThrow(() => tool('browser_console').execute({ pageIdx: -1 }, {}), 'pageIdx')
    await expectThrow(() => tool('browser_console').execute({ pageSize: 999 }, {}), 'pageSize')
  })

  await acheck('browser_evaluate 返回按值序列化的结果与 valueType', async () => {
    await tool('browser_open').execute({ url: `${site.url}/drag` }, {})
    const result = JSON.parse(await tool('browser_evaluate').execute({ expression: '({ n: document.querySelectorAll(".item").length, t: document.title })' }, {}))
    assert.equal(result.ok, true)
    assert.equal(result.value.n, 2)
    assert.equal(result.valueType, 'object')
  })
  await acheck('browser_evaluate 异常抛人话错误，且描述写明安全边界', async () => {
    await expectThrow(() => tool('browser_evaluate').execute({ expression: 'throw new Error("探针异常")' }, {}), '页面脚本异常')
    const definition = tool('browser_evaluate')
    assert.ok(definition.description.includes('不得用于提取凭据'), '描述缺安全边界文案')
  })
  await acheck('browser_hover 只移不按，页面收到 mouseover', async () => {
    await tool('browser_snapshot').execute({}, {})
    const result = JSON.parse(await tool('browser_hover').execute({ selector: '#item-b' }, {}))
    assert.equal(result.ok, true)
    assert.equal(result.snapshotVerified, true)
    await new Promise(r => setTimeout(r, 150))
    const hover = JSON.parse(await tool('browser_evaluate').execute({ expression: 'window.__hoverLog' }, {}))
    assert.ok(Array.isArray(hover.value) && hover.value.includes('item-b'), `hover 未被页面收到：${JSON.stringify(hover.value)}`)
  })
  await acheck('browser_drag 发出完整鼠标序列（down → move → up 落在终点）', async () => {
    const result = JSON.parse(await tool('browser_drag').execute({ fromSelector: '#item-a', toSelector: '#item-b' }, {}))
    assert.equal(result.ok, true)
    assert.equal(result.snapshotVerified, true)
    await new Promise(r => setTimeout(r, 200))
    const logs = JSON.parse(await tool('browser_evaluate').execute({ expression: 'window.__mouseLog' }, {}))
    const sequence = Array.isArray(logs.value) ? logs.value : []
    console.log(`[wiring] 拖拽鼠标序列：${sequence.join(' → ')}`)
    assert.ok(sequence.some(item => item === 'down:item-a'), `缺起点按下：${sequence}`)
    assert.ok(sequence.some(item => item.startsWith('move:')), `缺中间移动：${sequence}`)
    assert.ok(sequence.some(item => item === 'up:item-b'), `缺终点抬起：${sequence}`)
  })

  await acheck('截图扩展：零参数仍是视口 PNG（向后兼容）', async () => {
    const plain = JSON.parse(await tool('browser_screenshot').execute({}, {}))
    assert.equal(plain.ok, true)
    assert.equal(plain.format, 'png')
    const head = readFileSync(plain.path).subarray(0, 4)
    assert.equal(head.toString('hex'), '89504e47', '零参数截图必须是 PNG')
    assert.ok(plain.path.endsWith('.png'))
  })
  await acheck('截图扩展：fullPage 高度超过视口高（/tall）', async () => {
    await tool('browser_open').execute({ url: `${site.url}/tall` }, {})
    const full = JSON.parse(await tool('browser_screenshot').execute({ fullPage: true }, {}))
    const size = pngSize(readFileSync(full.path))
    const plain = JSON.parse(await tool('browser_screenshot').execute({}, {}))
    const viewportSize = pngSize(readFileSync(plain.path))
    console.log(`[wiring] fullPage=${size.width}×${size.height} 视口=${viewportSize.width}×${viewportSize.height}`)
    assert.ok(size.height > viewportSize.height * 2, `fullPage 高度应 > 2× 视口：${size.height} vs ${viewportSize.height}`)
  })
  await acheck('截图扩展：selector 元素级裁剪 + clipped 标记', async () => {
    const shot = JSON.parse(await tool('browser_screenshot').execute({ selector: '#bottom-mark' }, {}))
    assert.equal(shot.ok, true)
    assert.ok(shot.elementRect !== undefined, '元素截图应回报矩形')
    assert.ok(shot.elementRect.width > 0 && shot.elementRect.height > 0)
  })
  await acheck('截图扩展：jpeg 魔数 FFD8、webp 为 RIFF....WEBP', async () => {
    const jpeg = JSON.parse(await tool('browser_screenshot').execute({ format: 'jpeg', quality: 60 }, {}))
    assert.equal(jpeg.format, 'jpeg')
    assert.ok(jpeg.path.endsWith('.jpg'), 'jpeg 落盘应为 .jpg')
    assert.equal(readFileSync(jpeg.path).subarray(0, 2).toString('hex'), 'ffd8', 'jpeg 魔数不对')
    const webp = JSON.parse(await tool('browser_screenshot').execute({ format: 'webp' }, {}))
    const head = readFileSync(webp.path)
    assert.equal(head.subarray(0, 4).toString('ascii'), 'RIFF', 'webp 缺 RIFF 头')
    assert.equal(head.subarray(8, 12).toString('ascii'), 'WEBP', 'webp 缺 WEBP 标识')
    const webpRoute = await routes.get(ROUTES.screenshot).fetch(new Request(`http://127.0.0.1${ROUTES.screenshot}`))
    assert.equal(webpRoute.headers.get('content-type'), 'image/webp', `路由 content-type 应随格式：${webpRoute.headers.get('content-type')}`)
    await tool('browser_screenshot').execute({}, {})
    const pngRoute = await routes.get(ROUTES.screenshot).fetch(new Request(`http://127.0.0.1${ROUTES.screenshot}`))
    assert.equal(pngRoute.headers.get('content-type'), 'image/png')
  })
  await acheck('截图扩展：selector 与 fullPage 同传报错；format 非法报错', async () => {
    await expectThrow(() => tool('browser_screenshot').execute({ selector: '#bottom-mark', fullPage: true }, {}), 'SHOT_PARAM_CONFLICT')
    await expectThrow(() => tool('browser_screenshot').execute({ format: 'gif' }, {}), 'format')
  })

  await acheck('browser_wait_for_text：延迟文本出现 → found=true 且 waitedMs>0', async () => {
    await tool('browser_open').execute({ url: `${site.url}/delay` }, {})
    const result = JSON.parse(await tool('browser_wait_for_text').execute({ texts: '延迟文本已到达-DelayToken42', timeoutMs: 6000 }, {}))
    console.log(`[wiring] 等文本：found=${String(result.found)} matched=${result.matchedText} waitedMs=${result.waitedMs}`)
    assert.equal(result.ok, true)
    assert.equal(result.found, true)
    assert.equal(result.matchedText, '延迟文本已到达-DelayToken42')
    assert.ok(result.waitedMs > 0)
  })
  await acheck('browser_wait_for_text：超时**不抛错**，found=false 且 textSample 非空', async () => {
    const result = JSON.parse(await tool('browser_wait_for_text').execute({ texts: '永远不存在的文本-ZZZ999', timeoutMs: 600 }, {}))
    assert.equal(result.found, false)
    assert.equal(typeof result.textSample, 'string')
    assert.ok(result.textSample.length > 0, '超时应带回当前文本样本')
    assert.ok(result.hint.includes('browser_snapshot'), '提示应指向观察现状')
  })
  await acheck('browser_wait_for_text：texts 支持换行分隔多候选', async () => {
    const result = JSON.parse(await tool('browser_wait_for_text').execute({ texts: '不存在A\n初始文本\n不存在B', timeoutMs: 2000 }, {}))
    assert.equal(result.found, true)
    assert.equal(result.matchedText, '初始文本')
  })

  await acheck('历史：back/forward URL 正确，越界报 HISTORY_EDGE，reload 返回 settled', async () => {
    await tool('browser_open').execute({ url: `${site.url}/` }, {})
    await tool('browser_open').execute({ url: `${site.url}/probe` }, {})
    const back = JSON.parse(await tool('browser_navigate_history').execute({ action: 'back' }, {}))
    assert.equal(back.ok, true)
    assert.ok(back.url.endsWith('/'), `back 后应回到首页：${back.url}`)
    assert.equal(back.settled, true)
    const forward = JSON.parse(await tool('browser_navigate_history').execute({ action: 'forward' }, {}))
    assert.ok(forward.url.endsWith('/probe'), `forward 应回到 /probe：${forward.url}`)
    let edgeMessage = ''
    for (let index = 0; index < 30; index += 1) {
      try {
        await tool('browser_navigate_history').execute({ action: 'back' }, {})
      } catch (error) {
        edgeMessage = error instanceof Error ? error.message : String(error)
        console.log(`[wiring] 后退 ${index} 次后到顶：${edgeMessage}`)
        break
      }
    }
    assert.ok(edgeMessage.includes('HISTORY_EDGE'), `后退到顶应报 HISTORY_EDGE，实际：${edgeMessage || '30 次都没到头'}`)
    const reloaded = JSON.parse(await tool('browser_navigate_history').execute({ action: 'reload', ignoreCache: true }, {}))
    assert.equal(reloaded.ok, true)
    assert.equal(reloaded.action, 'reload')
    assert.equal(typeof reloaded.settled, 'boolean')
    await expectThrow(() => tool('browser_navigate_history').execute({ action: 'sideways' }, {}), 'action')
  })
  await acheck('历史跳转后旧快照失效（docEpoch 递增）', async () => {
    await tool('browser_open').execute({ url: `${site.url}/` }, {})
    const snap = JSON.parse(await tool('browser_snapshot').execute({}, {}))
    await tool('browser_navigate_history').execute({ action: 'reload' }, {})
    await expectThrow(() => tool('browser_click').execute({ selector: '#done', snapshotId: snap.snapshotId }, {}), 'SNAPSHOT_STALE')
  })

  await acheck('网络：/net 发出的 404 请求能在列表里读到，且带 status=404', async () => {
    await tool('browser_open').execute({ url: `${site.url}/net` }, {})
    await new Promise(r => setTimeout(r, 900))
    const result = JSON.parse(await tool('browser_network').execute({ pageSize: 100 }, {}))
    const missing = result.items.find(item => item.url.includes('definitely-missing-net-probe'))
    console.log(`[wiring] 网络条目 total=${result.total}；404 条目=${missing === undefined ? '未读到' : `${missing.method} ${missing.status} ${missing.state}`}`)
    assert.equal(result.ok, true)
    assert.ok(result.total >= 1, '一条网络请求都没读到')
    assert.ok(missing !== undefined, '读不到那条 404 请求')
    assert.equal(missing.status, 404, `404 请求的 status 不对：${missing.status}`)
    assert.equal(missing.state, 'done', '收到响应后 state 应为 done')
    assert.equal(missing.method, 'GET')
    assert.ok(typeof missing.resourceType === 'string' && missing.resourceType !== '', '缺 resourceType')
  })
  await acheck('网络：URL 脱敏生效（token 值被打码，secret123 不出现在返回值里）', async () => {
    const result = JSON.parse(await tool('browser_network').execute({ pageSize: 100 }, {}))
    const tokenEntry = result.items.find(item => item.url.includes('net-data.json'))
    assert.ok(tokenEntry !== undefined, '读不到带 token 的那条请求')
    console.log(`[wiring] 脱敏后的 URL：${tokenEntry.url}`)
    assert.ok(tokenEntry.url.includes('token=***'), `token 未脱敏：${tokenEntry.url}`)
    assert.ok(!JSON.stringify(result).includes('secret123'), '返回值里泄漏了 token 明文')
    assert.ok(tokenEntry.url.includes('page=2'), '非敏感 query 键应原样保留')
  })
  await acheck('网络：只回摘要，返回体里没有任何 body / header 字段', async () => {
    const result = JSON.parse(await tool('browser_network').execute({ pageSize: 100 }, {}))
    assert.equal(result.includesResponseBody, false)
    assert.equal(result.includesResponseHeaders, false)
    for (const item of result.items) {
      const keys = Object.keys(item)
      for (const banned of ['body', 'headers', 'responseHeaders', 'responseBody', 'postData', 'content']) {
        assert.ok(!keys.includes(banned), `条目里出现了 ${banned} 字段：${keys.join(',')}`)
      }
    }
  })
  await acheck('网络：resourceType / state 过滤与分页参数校验', async () => {
    const byType = JSON.parse(await tool('browser_network').execute({ resourceType: 'Fetch', pageSize: 100 }, {}))
    for (const item of byType.items) assert.equal(item.resourceType.toLowerCase(), 'fetch')
    const failed = JSON.parse(await tool('browser_network').execute({ state: 'failed', pageSize: 100 }, {}))
    for (const item of failed.items) assert.equal(item.state, 'failed')
    await expectThrow(() => tool('browser_network').execute({ pageIdx: -1 }, {}), 'pageIdx')
    await expectThrow(() => tool('browser_network').execute({ pageSize: 999 }, {}), 'pageSize')
    await expectThrow(() => tool('browser_network').execute({ state: 'weird' }, {}), 'state')
  })

  const uploadFile = join(workDir, 'upload-probe.txt')
  await writeFile(uploadFile, 'dsh-agent-browser upload probe\n')
  await acheck('上传：/upload 的 input[type=file] 能收到本地文件（页面回显文件名）', async () => {
    await tool('browser_open').execute({ url: `${site.url}/upload` }, {})
    const snap = JSON.parse(await tool('browser_snapshot').execute({}, {}))
    const fileInput = snap.elements.find(item => item.tag === 'input' && item.type === 'file')
    assert.ok(fileInput !== undefined, `快照里没有 file input：${JSON.stringify(snap.elements.map(item => item.selector))}`)
    const result = JSON.parse(await tool('browser_upload').execute({ selector: fileInput.selector, filePath: uploadFile, snapshotId: snap.snapshotId }, {}))
    console.log(`[wiring] 上传：fileName=${result.fileName} bytes=${result.bytes}`)
    assert.equal(result.ok, true)
    assert.equal(result.fileName, 'upload-probe.txt')
    assert.ok(result.bytes > 0)
    await new Promise(r => setTimeout(r, 200))
    const echo = JSON.parse(await tool('browser_evaluate').execute({ expression: 'document.getElementById("echo").textContent' }, {}))
    assert.ok(String(echo.value).includes('upload-probe.txt'), `页面没收到文件：${echo.value}`)
  })
  await acheck('上传：非 file input 的选择器被机械检查拒绝（UPLOAD_REJECTED）', async () => {
    await tool('browser_open').execute({ url: `${site.url}/upload` }, {})
    const snap = JSON.parse(await tool('browser_snapshot').execute({}, {}))
    await tool('browser_fill').execute({ selector: 'input[name="upload"]', text: 'x' }, {}).catch(() => undefined)
    const message = await expectThrow(
      () => tool('browser_upload').execute({ selector: '#echo', filePath: uploadFile, snapshotId: snap.snapshotId }, {}),
      'UPLOAD_REJECTED',
    )
    assert.ok(message.includes('不是文件输入框'), `文案没点名原因：${message}`)
  })
  await acheck('上传：不存在的路径被拒绝；相对路径被拒绝（UPLOAD_REJECTED）', async () => {
    await tool('browser_open').execute({ url: `${site.url}/upload` }, {})
    const snap = JSON.parse(await tool('browser_snapshot').execute({}, {}))
    const fileInput = snap.elements.find(item => item.tag === 'input' && item.type === 'file')
    const missingPath = await expectThrow(
      () => tool('browser_upload').execute({ selector: fileInput.selector, filePath: join(workDir, 'no-such-file.txt'), snapshotId: snap.snapshotId }, {}),
      'UPLOAD_REJECTED',
    )
    assert.ok(missingPath.includes('不存在'), `文案没点名路径问题：${missingPath}`)
    const relative = await expectThrow(
      () => tool('browser_upload').execute({ selector: fileInput.selector, filePath: 'relative/probe.txt', snapshotId: snap.snapshotId }, {}),
      'UPLOAD_REJECTED',
    )
    assert.ok(relative.includes('绝对路径'), `文案没要求绝对路径：${relative}`)
  })
  await acheck('上传：没快照就上传 → NO_SNAPSHOT_YET（不静默上传）', async () => {
    await tool('browser_close').execute({}, {})
    await tool('browser_open').execute({ url: `${site.url}/upload` }, {})
    await expectThrow(() => tool('browser_upload').execute({ selector: 'input[name="upload"]', filePath: uploadFile }, {}), 'NO_SNAPSHOT_YET')
  })

  await tool('browser_close').execute({}, {})
  await acheck('tabs list：启动后有一个 owned 页且是活动页（tabKey=t1）', async () => {
    await tool('browser_open').execute({ url: `${site.url}/` }, {})
    const listed = JSON.parse(await tool('browser_tabs').execute({ action: 'list' }, {}))
    console.log(`[wiring] tabs list：activeTab=${listed.activeTab} tabs=${JSON.stringify(listed.tabs.map(item => `${item.tabKey}/owned=${String(item.owned)}`))}`)
    assert.equal(listed.ok, true)
    assert.equal(listed.activeTab, 't1')
    assert.equal(listed.tabs.length, 1)
    assert.equal(listed.tabs[0].tabKey, 't1')
    assert.equal(listed.tabs[0].owned, true, '插件自己拉起的 Chrome，初始页应是 owned')
    assert.equal(listed.tabs[0].active, true)
  })
  let secondTab = ''
  await acheck('tabs new：新建页成为活动页；带 tab 的业务调用**不**切活动页', async () => {
    const created = JSON.parse(await tool('browser_tabs').execute({ action: 'new', url: `${site.url}/probe` }, {}))
    secondTab = created.tab.tabKey
    console.log(`[wiring] tabs new → ${secondTab}，activeTab=${created.activeTab}`)
    assert.equal(created.ok, true)
    assert.equal(created.activeTab, secondTab, 'new 成功后新页应为活动页')
    assert.equal(created.tab.url.includes('/probe'), true)
    const onFirst = JSON.parse(await tool('browser_evaluate').execute({ expression: 'location.pathname', tab: 't1' }, {}))
    assert.equal(onFirst.value, '/', `tab 参数没路由到 t1：${onFirst.value}`)
    const listed = JSON.parse(await tool('browser_tabs').execute({ action: 'list' }, {}))
    assert.equal(listed.activeTab, secondTab, '带 tab 的业务调用不该改变活动页')
    assert.equal(listed.tabs.length, 2)
  })
  await acheck('tabs switch：切回 t1 后，不带 tab 的调用就作用在 t1', async () => {
    const switched = JSON.parse(await tool('browser_tabs').execute({ action: 'switch', tab: 't1' }, {}))
    assert.equal(switched.activeTab, 't1')
    const snap = JSON.parse(await tool('browser_snapshot').execute({}, {}))
    assert.equal(snap.tabKey, 't1', '不带 tab 的快照应落在活动页')
    assert.match(snap.snapshotId, /^t1\.\d+\.\d+$/, `snapshotId 格式变了：${snap.snapshotId}`)
  })
  await acheck('switch 之后 Chrome 前台真的跟过来（后台页没有表面 → 截图会卡满 15s 超时）', async () => {
    const visibility = async tab => {
      const result = JSON.parse(await tool('browser_evaluate').execute({ expression: 'document.visibilityState', tab }, {}))
      return String(result.value ?? '')
    }
    const listed = JSON.parse(await tool('browser_tabs').execute({ action: 'list' }, {}))
    const other = listed.tabs.find(item => item.tabKey !== 't1')
    assert.ok(other !== undefined, '缺一个非活动页可供对照')
    await tool('browser_tabs').execute({ action: 'switch', tab: other.tabKey }, {})
    await new Promise(r => setTimeout(r, 600))
    assert.equal(await visibility(other.tabKey), 'visible', `切过去的页没被带到 Chrome 前台（other=${other.tabKey} 实际=${await visibility(other.tabKey)}）`)
    await tool('browser_tabs').execute({ action: 'switch', tab: 't1' }, {})
    await new Promise(r => setTimeout(r, 600))
    assert.equal(await visibility('t1'), 'visible', `switch 之后目标页没被带到 Chrome 前台（实际=${await visibility('t1')}）`)
    assert.equal(await visibility(other.tabKey), 'hidden', '对照页应该已经不在前台了')
    const shot = JSON.parse(await tool('browser_screenshot').execute({}, {}))
    assert.ok(shot.bytes > 0, '前台页截图没出图')
  })
  await acheck('向后兼容：既有工具不传 tab 时行为与单页版一致', async () => {
    await tool('browser_open').execute({ url: `${site.url}/` }, {})
    await tool('browser_snapshot').execute({}, {})
    const clicked = JSON.parse(await tool('browser_click').execute({ selector: '#done' }, {}))
    assert.equal(clicked.ok, true)
    assert.equal(clicked.snapshotVerified, true)
    const shot = JSON.parse(await tool('browser_screenshot').execute({}, {}))
    assert.equal(shot.format, 'png', '零参数截图仍须是视口 PNG')
  })
  await acheck('tabs close：关掉非活动页后活动页不变、该页消失', async () => {
    const closed = JSON.parse(await tool('browser_tabs').execute({ action: 'close', tab: secondTab }, {}))
    console.log(`[wiring] tabs close ${secondTab} → activeTab=${closed.activeTab} 剩余=${closed.tabs.length}`)
    assert.equal(closed.ok, true)
    assert.equal(closed.closedTab, secondTab)
    assert.equal(closed.activeTab, 't1')
    assert.equal(closed.tabs.length, 1)
  })
  await acheck('tabs close：关掉活动页后 active 落剩余 MRU；关不存在的 tab 报 TAB_NOT_FOUND', async () => {
    const created = JSON.parse(await tool('browser_tabs').execute({ action: 'new', url: `${site.url}/probe` }, {}))
    assert.equal(created.activeTab, created.tab.tabKey)
    const closed = JSON.parse(await tool('browser_tabs').execute({ action: 'close', tab: created.tab.tabKey }, {}))
    assert.equal(closed.activeTab, 't1', '关掉活动页后应落到剩余页（这里只剩 t1）')
    await expectThrow(() => tool('browser_tabs').execute({ action: 'close', tab: 't9' }, {}), 'TAB_NOT_FOUND')
    await expectThrow(() => tool('browser_snapshot').execute({ tab: 't9' }, {}), 'TAB_NOT_FOUND')
  })
  await acheck('tabKey 不回收：关掉的 key 不会被下一个新页复用（BRD-001 R10 / CHANGELOG 0.2.0 的对外承诺）', async () => {
    const numericKey = key => Number(String(key).replace(/^t/, ''))
    const newTabKey = async () => {
      const created = JSON.parse(await tool('browser_tabs').execute({ action: 'new', url: `${site.url}/probe` }, {}))
      return String(created.tab.tabKey)
    }
    const before = JSON.parse(await tool('browser_tabs').execute({ action: 'list' }, {})).tabs.map(item => item.tabKey)
    const first = await newTabKey()
    await tool('browser_tabs').execute({ action: 'close', tab: first }, {})
    const second = await newTabKey()
    const third = await newTabKey()
    console.log(`[wiring] tabKey 序列：既有=${JSON.stringify(before)} 关掉=${first} 之后新建=${second}/${third}`)
    assert.notEqual(second, first, `关掉的 tabKey ${first} 被下一个新页复用了`)
    assert.notEqual(third, second, `连续新建的两个 tabKey 撞号：${second}/${third}`)
    assert.notEqual(third, first, `关掉的 tabKey ${first} 在第二轮又被复用`)
    assert.ok(
      numericKey(second) > numericKey(first) && numericKey(third) > numericKey(second),
      `tabKey 应单调递增，实测 ${first} → ${second} → ${third}`,
    )
    await expectThrow(() => tool('browser_tabs').execute({ action: 'close', tab: first }, {}), 'TAB_NOT_FOUND')
    await tool('browser_tabs').execute({ action: 'close', tab: second }, {})
    await tool('browser_tabs').execute({ action: 'close', tab: third }, {})
    const after = JSON.parse(await tool('browser_tabs').execute({ action: 'list' }, {})).tabs.map(item => item.tabKey)
    assert.deepEqual(after, before, '本用例结束后应回到开跑前的页面集合')
  })
  await acheck('tabs 参数校验：action 非法、switch/close 缺 tab 都报错', async () => {
    await expectThrow(() => tool('browser_tabs').execute({ action: 'rename' }, {}), 'action')
    await expectThrow(() => tool('browser_tabs').execute({ action: 'switch' }, {}), 'tab')
    await expectThrow(() => tool('browser_tabs').execute({ action: 'close' }, {}), 'tab')
  })

  await acheck('/state 加法扩展：新增 activeTab/tabs[]，旧字段仍是活动页镜像', async () => {
    await tool('browser_tabs').execute({ action: 'new', url: `${site.url}/probe` }, {})
    const response = await routes.get(ROUTES.state).fetch(new Request(`http://127.0.0.1${ROUTES.state}`))
    const body = await response.json()
    console.log(`[wiring] /state：activeTab=${body.activeTab} tabs=${body.tabs.length} 旧字段 url=${body.url}`)
    assert.equal(response.status, 200)
    assert.ok(Array.isArray(body.tabs), '缺 tabs[]（新 client 靠它画页签条）')
    assert.equal(typeof body.activeTab, 'string')
    assert.equal(body.tabs.length, 2)
    for (const legacy of ['ok', 'version', 'running', 'url', 'title', 'activeAt', 'busy', 'sessionId', 'rev', 'shotAt', 'lastAction', 'lastError', 'profileDir', 'shareCredentials']) {
      assert.ok(legacy in body, `旧字段丢失：${legacy}`)
    }
    const activeSummary = body.tabs.find(item => item.active)
    assert.ok(activeSummary !== undefined, 'tabs[] 里缺活动页标记')
    assert.equal(activeSummary.tabKey, body.activeTab)
    assert.equal(body.url, activeSummary.url, '旧 url 字段应等于活动页的 url')
    assert.equal(body.title, activeSummary.title, '旧 title 字段应等于活动页的 title')
    assert.equal(body.rev, activeSummary.rev)
  })
  await acheck('/screenshot?tab= 生效；未知 tab 回 404 人话', async () => {
    const listed = JSON.parse(await tool('browser_tabs').execute({ action: 'list' }, {}))
    const other = listed.tabs.find(item => !item.active)
    assert.ok(other !== undefined, '缺一个非活动页可用于 ?tab= 断言')
    const scoped = await routes.get(ROUTES.screenshot).fetch(new Request(`http://127.0.0.1${ROUTES.screenshot}?rev=1&tab=${other.tabKey}`))
    console.log(`[wiring] /screenshot?tab=${other.tabKey} → ${scoped.status} ${scoped.headers.get('content-type')}`)
    assert.equal(scoped.status, 200)
    assert.ok(String(scoped.headers.get('content-type')).startsWith('image/'))
    const unknown = await routes.get(ROUTES.screenshot).fetch(new Request(`http://127.0.0.1${ROUTES.screenshot}?tab=t9`))
    assert.equal(unknown.status, 404)
    const body = await unknown.json()
    assert.ok(String(body.error).includes('t9'), `404 文案没点名 tab：${body.error}`)
  })

  await acheck('截图落 shots/<tabKey>/，每目录 ≤10 张', async () => {
    const activeKey = JSON.parse(await tool('browser_tabs').execute({ action: 'list' }, {})).activeTab
    assert.ok(activeKey !== '', '没有活动页可截图')
    const tabDir = join(config.dataDir, 'shots', activeKey)
    await rm(tabDir, { recursive: true, force: true })
    for (let index = 0; index < 12; index += 1) {
      await tool('browser_screenshot').execute({}, {})
    }
    await new Promise(r => setTimeout(r, 400))
    const files = await readdir(tabDir)
    console.log(`[wiring] shots/${activeKey}/ 文件数=${files.length}（示例 ${files[0]}）`)
    assert.ok(files.length > 0, '截图没落进 tab 子目录')
    assert.ok(files.every(name => name.startsWith('shot-')), '文件名不符合 shot-* 约定')
    assert.ok(files.length <= 10, `每个 tab 目录最多 10 张，实际 ${files.length}`)
    assert.ok(files.length >= 9, `应保留最近 10 张（留了 ${files.length} 张）`)
  })
  await acheck('owned tab 关闭即删它的截图目录', async () => {
    const created = JSON.parse(await tool('browser_tabs').execute({ action: 'new', url: `${site.url}/` }, {}))
    const dir = join(config.dataDir, 'shots', created.tab.tabKey)
    await tool('browser_screenshot').execute({ tab: created.tab.tabKey }, {})
    assert.ok(existsSync(dir), '新页截图没落进它自己的目录')
    await tool('browser_tabs').execute({ action: 'close', tab: created.tab.tabKey }, {})
    await new Promise(r => setTimeout(r, 200))
    assert.equal(existsSync(dir), false, 'owned 页关闭后截图目录应被删除')
  })

  await acheck('window.open 产生的 target → owned=false，close 拒绝（TAB_NOT_OWNED）', async () => {
    await tool('browser_open').execute({ url: `${site.url}/popup` }, {})
    await tool('browser_snapshot').execute({}, {})
    await tool('browser_click').execute({ selector: '#open-popup' }, {})
    let foreign = undefined
    for (let attempt = 0; attempt < 20; attempt += 1) {
      await new Promise(r => setTimeout(r, 250))
      const listed = JSON.parse(await tool('browser_tabs').execute({ action: 'list' }, {}))
      foreign = listed.tabs.find(item => !item.owned)
      if (foreign !== undefined) break
    }
    console.log(`[wiring] popup 页签：${foreign === undefined ? '未出现' : `${foreign.tabKey} owned=${String(foreign.owned)} url=${foreign.url}`}`)
    assert.ok(foreign !== undefined, 'window.open 的新页没出现在 tabs[] 里（Target 发现未接线？）')
    assert.equal(foreign.owned, false, '页面行为打开的页必须标 foreign')
    assert.ok(foreign.url.startsWith('http'), `foreign 页地址是空的（tabs[] 簿记没补 url）：${foreign.url}`)
    const message = await expectThrow(() => tool('browser_tabs').execute({ action: 'close', tab: foreign.tabKey }, {}), 'TAB_NOT_OWNED')
    assert.ok(message.includes('不代关'), `文案没说明不代关：${message}`)
    await tool('browser_evaluate').execute({ expression: 'window.close(); "closing"', tab: foreign.tabKey }, {}).catch(() => undefined)
    let gone = false
    for (let attempt = 0; attempt < 20; attempt += 1) {
      await new Promise(r => setTimeout(r, 250))
      const listed = JSON.parse(await tool('browser_tabs').execute({ action: 'list' }, {}))
      if (!listed.tabs.some(item => item.tabKey === foreign.tabKey)) { gone = true; break }
    }
    assert.equal(gone, true, 'window.close() 后该页仍留在 tabs[] 里（Target.targetClosed 未接线？）')
  })

  const closed = JSON.parse(await tool('browser_close').execute({}, {}))
  console.log(`[wiring] browser_close：running=${String(closed.running)} profileDir=${closed.profileDir}`)
  check('browser_close 关掉浏览器且保留 profile 路径', () => {
    assert.equal(closed.ok, true)
    assert.equal(closed.running, false)
    assert.ok(closed.profileDir.length > 0)
  })
  await acheck('关闭后 /state running=false', async () => {
    const afterClose = await routes.get(ROUTES.state).fetch(new Request(`http://127.0.0.1${ROUTES.state}`))
    const body = await afterClose.json()
    assert.equal(body.running, false)
  })

  const limitConfig = resolveConfig({
    profileDir: join(workDir, 'profile-limit'),
    dataDir: join(workDir, 'shots-limit'),
    headless: true,
    maxTabs: 2,
    navigationTimeoutMs: 25_000,
  })
  const limitSession = new BrowserSession(limitConfig)
  const limitCtx = createFakeContext()
  await registerTools(limitCtx.ctx, limitSession)
  const limitTool = name => {
    const found = limitCtx.tools.find(item => item.definition.name === name)
    if (found === undefined) throw new Error(`工具未注册：${name}`)
    return found.definition
  }
  try {
    await acheck('启动清扫：7 天前的截图目录被清掉（不会无限涨）', async () => {
      const staleDir = join(limitConfig.dataDir, 'shots', 't-stale')
      const freshDir = join(limitConfig.dataDir, 'shots', 't-fresh')
      await mkdir(staleDir, { recursive: true })
      await mkdir(freshDir, { recursive: true })
      const old = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000)
      await utimes(staleDir, old, old)
      await limitTool('browser_open').execute({ url: `${site.url}/` }, {})
      for (let attempt = 0; attempt < 30; attempt += 1) {
        if (!existsSync(staleDir)) break
        await new Promise(r => setTimeout(r, 100))
      }
      assert.equal(existsSync(staleDir), false, '8 天前的截图目录没被启动清扫清掉')
      assert.equal(existsSync(freshDir), true, '没到龄的截图目录被误清了')
      await rm(freshDir, { recursive: true, force: true })
    })
    await acheck('超限先自动关「最旧的非 active owned 页」（不是拒绝、更不是关 foreign）', async () => {
      await limitTool('browser_open').execute({ url: `${site.url}/` }, {})
      await limitTool('browser_tabs').execute({ action: 'new', url: `${site.url}/probe` }, {})
      const before = JSON.parse(await limitTool('browser_tabs').execute({ action: 'list' }, {}))
      assert.equal(before.tabs.length, 2, `上限 2 时应正好两页：${before.tabs.length}`)
      const oldest = before.tabs.map(item => item.tabKey).sort()[0]
      const after = JSON.parse(await limitTool('browser_tabs').execute({ action: 'new', url: `${site.url}/` }, {}))
      const afterListed = JSON.parse(await limitTool('browser_tabs').execute({ action: 'list' }, {}))
      console.log(`[wiring] 超限自动关：${oldest} 被关，现有 ${afterListed.tabs.map(item => item.tabKey).join('、')}`)
      assert.equal(afterListed.tabs.length, 2, '自动回收后仍应是上限张数')
      assert.equal(afterListed.tabs.some(item => item.tabKey === oldest), false, `最旧的非活动 owned 页（${oldest}）应被自动关掉`)
      assert.equal(afterListed.tabs.every(item => item.owned), true, '自动回收不该动 foreign 页')
      assert.ok(after.activeTab !== '', '自动回收后仍要有活动页')
    })
    await acheck('无可关对象（活动页 + foreign 占满）→ TAB_LIMIT_REACHED 并列出清单', async () => {
      const listed0 = JSON.parse(await limitTool('browser_tabs').execute({ action: 'list' }, {}))
      for (const item of listed0.tabs) {
        if (item.tabKey === listed0.activeTab || !item.owned) continue
        await limitTool('browser_tabs').execute({ action: 'close', tab: item.tabKey }, {})
      }
      const cleared = JSON.parse(await limitTool('browser_tabs').execute({ action: 'list' }, {}))
      assert.equal(cleared.tabs.length, 1, `清场后应只剩活动页：${cleared.tabs.length}`)
      await limitTool('browser_open').execute({ url: `${site.url}/popup` }, {})
      await limitTool('browser_snapshot').execute({}, {})
      await limitTool('browser_click').execute({ selector: '#open-popup' }, {})
      let foreign = undefined
      for (let attempt = 0; attempt < 20; attempt += 1) {
        await new Promise(r => setTimeout(r, 250))
        const listed = JSON.parse(await limitTool('browser_tabs').execute({ action: 'list' }, {}))
        foreign = listed.tabs.find(item => !item.owned)
        if (foreign !== undefined) break
      }
      assert.ok(foreign !== undefined, '没造出 foreign 页，无法验拒绝路径')
      const filled = JSON.parse(await limitTool('browser_tabs').execute({ action: 'list' }, {}))
      assert.equal(filled.tabs.length, 2, `上限 2 时应是「活动页 + foreign」两页：${filled.tabs.length}`)
      const message = await expectThrow(() => limitTool('browser_tabs').execute({ action: 'new', url: `${site.url}/` }, {}), 'TAB_LIMIT_REACHED')
      console.log(`[wiring] 上限拒绝文案：${message}`)
      assert.ok(message.includes('不会自动关闭'), '文案应说明 foreign 页不会自动关')
      assert.ok(message.includes(foreign.tabKey), '清单里应列出 foreign 页')
      const listed = JSON.parse(await limitTool('browser_tabs').execute({ action: 'list' }, {}))
      assert.ok(listed.tabs.some(item => item.tabKey === foreign.tabKey), '拒绝路径把 foreign 页关掉了')
    })
  } finally {
    await limitSession.close().catch(() => undefined)
    limitSession.stop()
  }
} catch (error) {
  failures.push(`未捕获异常：${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  console.error(`[wiring] 异常：${error instanceof Error ? error.stack ?? error.message : String(error)}`)
} finally {
  await session.close().catch(() => undefined)
  session.stop()
  await site?.close().catch(() => undefined)
  await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  console.log('[wiring] 自建测试站点已关闭，临时 profile 已删除')
}

console.log('')
if (failures.length > 0) {
  console.error(`[wiring] 失败 ${failures.length} 项：`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log(`[wiring] 全部通过：${passed} 项`)
