import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const clientCode = readFileSync(resolve(root, 'lib/client.js'), 'utf8')

const failures = []
let passed = 0

async function check(name, body) {
  try {
    await body()
    passed += 1
    console.log(`  ✓ ${name}`)
  } catch (error) {
    failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`)
    console.error(`  ✗ ${name}：${error instanceof Error ? error.message : String(error)}`)
  }
}

function createClock() {
  let now = 0
  let seq = 0
  const timers = new Map()
  const log = []
  const api = {
    log,
    now: () => now,
    pending: () => timers.size,
    setTimeout(fn, ms = 0, ...args) {
      const id = ++seq
      log.push(ms)
      timers.set(id, { at: now + ms, fn, args })
      return id
    },
    clearTimeout(id) { timers.delete(id) },
    setInterval(fn, ms = 0, ...args) {
      const id = ++seq
      timers.set(id, { at: now + ms, fn, args, every: ms })
      return id
    },
    clearInterval(id) { timers.delete(id) },
    advance(ms) {
      const target = now + ms
      for (;;) {
        let dueId
        let due
        for (const [id, timer] of timers) {
          if (timer.at > target) continue
          if (due === undefined || timer.at < due.at) { dueId = id; due = timer }
        }
        if (due === undefined) break
        now = due.at
        if (due.every === undefined) timers.delete(dueId)
        else due.at = now + due.every
        due.fn(...due.args)
      }
      now = target
    },
  }
  return api
}

function makeElement() {
  const children = []
  return {
    children,
    className: '',
    textContent: '',
    hidden: false,
    type: '',
    attributes: {},
    style: {},
    dataset: {},
    classList: { add() {}, remove() {}, toggle() {} },
    setAttribute(name, value) { this.attributes[name] = value },
    getAttribute(name) { return this.attributes[name] },
    append(...nodes) { children.push(...nodes) },
    appendChild(node) { children.push(node); return node },
    addEventListener() {},
    remove() {},
  }
}

function createSandbox(options) {
  const appended = []
  const clock = options.clock === true ? createClock() : undefined
  const documentStub = {
    visibilityState: 'visible',
    documentElement: { lang: 'zh-CN' },
    head: { appendChild(node) { appended.push(node) } },
    body: { appendChild(node) { appended.push(node) } },
    createElement: () => makeElement(),
    querySelectorAll: () => [],
  }
  const stateQueue = [...options.states]
  const sandbox = {
    console,
    document: documentStub,
    setTimeout: clock === undefined ? setTimeout : clock.setTimeout,
    clearTimeout: clock === undefined ? clearTimeout : clock.clearTimeout,
    setInterval: clock === undefined ? setInterval : clock.setInterval,
    clearInterval: clock === undefined ? clearInterval : clock.clearInterval,
    AbortController,
    DOMException,
    URL,
    JSON,
    fetch: async () => {
      const state = stateQueue.length > 1 ? stateQueue.shift() : stateQueue[0]
      return {
        ok: true,
        status: 200,
        json: async () => state,
      }
    },
    __loaded: undefined,
  }
  sandbox.window = sandbox
  sandbox.__clock = clock
  sandbox.window.__ModuleLoader__ = {
    load(entry) { sandbox.__loaded = entry },
  }
  sandbox.__appended = appended
  return vm.createContext(sandbox)
}

async function advanceClock(context, totalMs, stepMs = 250) {
  const clock = context.__clock
  assert.ok(clock !== undefined, '该沙箱没有虚拟时钟（需要 createSandbox({ clock: true })）')
  for (let elapsed = 0; elapsed < totalMs; elapsed += stepMs) {
    clock.advance(Math.min(stepMs, totalMs - elapsed))
    await new Promise(done => setImmediate(done))
  }
}

function loadClientModule(context) {
  new vm.Script(clientCode, { filename: 'lib/client.js' }).runInContext(context)
  const loaded = context.__loaded
  assert.ok(loaded !== undefined, '产物没有调用 window.__ModuleLoader__.load')
  const reactStub = {
    useCallback: fn => fn,
    useEffect: () => undefined,
    useMemo: fn => fn(),
    useRef: value => ({ current: value }),
    useState: initial => [initial, () => undefined],
    createElement: () => null,
    Fragment: 'Fragment',
  }
  const jsxRuntimeStub = { jsx: () => null, jsxs: () => null, Fragment: 'Fragment' }
  const requireStub = specifier => {
    if (specifier === 'react') return reactStub
    if (specifier === 'react/jsx-runtime') return jsxRuntimeStub
    throw new Error(`未知 require：${specifier}`)
  }
  return { loaded, module: loaded.factory(requireStub) }
}

function activeState(overrides = {}) {
  return {
    ok: true,
    version: '0.1.0',
    running: true,
    url: 'http://127.0.0.1:9500/login',
    title: 'Agent 平台',
    activeAt: Date.now(),
    busy: 1,
    sessionId: 'session-1',
    rev: 3,
    shotAt: Date.now(),
    lastAction: '打开 http://127.0.0.1:9500/login',
    lastError: '',
    profileDir: '/home/test/.dsh/agent-browser-profile',
    shareCredentials: false,
    ...overrides,
  }
}

console.log('[client] 1. 产物形态与页签注册')

const opened = []
const focused = []
const registeredSpecs = []
const tabDefinitions = []
let openTabsSnapshot = []

const sidebarRight = {
  mounted: { getSnapshot: () => 'session-1', subscribe: () => () => undefined },
  openTabs: { getSnapshot: () => openTabsSnapshot },
  openTab(kind) {
    opened.push(kind)
    openTabsSnapshot = [{ sessionId: 'session-1', tabId: 'tab-1', kind, contentId: 'dsh-agent-browser' }]
  },
  focus(tabId) { focused.push(tabId) },
  isExpanded: () => true,
}

const tabsRegistry = {
  register(definition) {
    tabDefinitions.push(definition)
    return () => undefined
  },
  get: kind => (kind === 'agent-browser' ? {} : undefined),
}

const slots = {
  inject(name, register) {
    const disposer = register()
    return disposer
  },
  register(spec) {
    registeredSpecs.push(spec)
    return () => undefined
  },
}

const disposers = []
function makeCtx(services) {
  return {
    slots,
    effect(setup) {
      const disposer = setup()
      disposers.push(disposer)
      return () => { if (typeof disposer === 'function') disposer() }
    },
    get(name) {
      if (name === 'sidebarRight') return services.sidebarRight
      if (name === 'sidebarRightTabs') return services.tabs
      return undefined
    },
  }
}

const context = createSandbox({ states: [activeState()] })
const { loaded, module } = loadClientModule(context)

await check('产物以 __ModuleLoader__.load 注册且带插件 id', () => {
  assert.equal(loaded.id, 'dsh-agent-browser')
  assert.equal(typeof loaded.factory, 'function')
  assert.equal(module.name, 'dsh-agent-browser')
  assert.deepEqual([...module.inject], ['slots'])
  assert.equal(typeof module.apply, 'function')
})

module.apply(makeCtx({ sidebarRight, tabs: tabsRegistry }))

await check('注册了 agent-browser 页签类型（kind/priority/标题/指南卡）', () => {
  assert.equal(tabDefinitions.length, 1)
  const definition = tabDefinitions[0]
  assert.equal(definition.id, 'dsh-agent-browser')
  assert.equal(definition.kind, 'agent-browser')
  assert.equal(definition.priority, 'extension')
  assert.equal(definition.title(), 'Agent 浏览器')
  assert.ok(Array.isArray(definition.guide) && definition.guide.length === 1)
  assert.equal(definition.guide[0].title(), 'Agent 浏览器')
  assert.equal(definition.patterns, undefined, '页面类型不应声明资源 patterns')
})

await check('注册了右侧栏 body 插槽（key = 插件 id）', () => {
  const body = registeredSpecs.find(spec => spec.name === 'sidebar.right.pane.tab')
  assert.ok(body !== undefined, '未注册 sidebar.right.pane.tab')
  assert.equal(body.key, 'dsh-agent-browser')
})

await check('自检面暴露能力判定', () => {
  const health = context.window.__dshAgentBrowserTab
  assert.ok(health !== undefined, '缺少 window.__dshAgentBrowserTab')
  assert.equal(health.registered, true)
  assert.equal(health.capability.canOpen, true)
  assert.equal(health.degraded, '')
})

await check('产物里面板根节点带 data-dsh-agent-browser 属性（样式选择器前缀生效）', () => {
  assert.ok(
    /ab-root"[^c]*"data-dsh-agent-browser":\s*"panel"/.test(clientCode),
    '面板根 div 未设置 data-dsh-agent-browser，styles.ts 的 [data-dsh-agent-browser] .ab-* 选择器全部不匹配',
  )
})

// 回归（issue 1 续）：file:// 路径里的中文/空格被编码成 %E9…%20，直接铺出来是乱码，展示前要解码。
await check('产物里对人读字段做了解码（decodeForDisplay 进了 bundle）', () => {
  assert.ok(clientCode.includes('decodeForDisplay'), '面板未对人读 URL/动作做百分号解码')
})

console.log('[client] 2. Agent 开始操作 → 自动展开并切到本页签')

// 观察者按 IDLE_POLL_MS（3s，见 src/shared/constants.ts）订阅：等 >3s 才能看到首个快照。
await new Promise(done => setTimeout(done, 4_000))

await check('轮询到忙态后调用 sidebarRight.openTab(agent-browser)', () => {
  assert.ok(opened.length >= 1, '从未自动打开页签')
  assert.equal(opened[0], 'agent-browser')
})

await check('打开后聚焦该页签（openTabs 快照里的 tabId）', () => {
  assert.ok(focused.includes('tab-1'), `未聚焦 tab-1：${JSON.stringify(focused)}`)
})

await check('同一忙期只抢一次焦点（不反复弹）', () => {
  assert.equal(opened.length, 1, `openTab 被调用 ${opened.length} 次`)
})

await check('自检面记录了自动展开时间', () => {
  assert.ok(context.window.__dshAgentBrowserTab.lastAutoOpenAt > 0)
})

console.log('[client] 3. 操作会话 ≠ 当前会话 → 不把页签弹进别人右栏（不串会话）')

// 回归（issue 2）：浏览器操作来自 session-1，但用户停在 session-2 的右栏 → 不自动弹。
const otherSessionOpened = []
let otherSnapshot = []
const sidebarRight2 = {
  mounted: { getSnapshot: () => 'session-2', subscribe: () => () => undefined },
  openTabs: { getSnapshot: () => otherSnapshot },
  openTab(kind) {
    otherSessionOpened.push(kind)
    otherSnapshot = [{ sessionId: 'session-2', tabId: 'tab-x', kind, contentId: 'dsh-agent-browser' }]
  },
  focus() {},
  isExpanded: () => true,
}
const busyFromSession1 = [activeState({ sessionId: 'session-1' })]
const ctx2 = createSandbox({ states: busyFromSession1 })
const mod2 = loadClientModule(ctx2)
mod2.module.apply(makeCtx({ sidebarRight: sidebarRight2, tabs: tabsRegistry }))
// 观察者按 IDLE_POLL_MS（3s，见 src/shared/constants.ts）订阅：等 >3s 才能看到首个快照。
await new Promise(done => setTimeout(done, 4_000))

await check('别人会话在操作浏览器时不自动展开本页签', () => {
  assert.equal(otherSessionOpened.length, 0, `串会话了：openTab 被调用了 ${JSON.stringify(otherSessionOpened)}`)
})

console.log('[client] 3b. 操作会话 == 当前会话 → 照常自动展开')

const sameOpened = []
let sameSnapshot = []
const sidebarRight3 = {
  mounted: { getSnapshot: () => 'session-9', subscribe: () => () => undefined },
  openTabs: { getSnapshot: () => sameSnapshot },
  openTab(kind) {
    sameOpened.push(kind)
    sameSnapshot = [{ sessionId: 'session-9', tabId: 'tab-9', kind, contentId: 'dsh-agent-browser' }]
  },
  focus() {},
  isExpanded: () => true,
}
const ctx3 = createSandbox({ states: [activeState({ sessionId: 'session-9' })] })
const mod3 = loadClientModule(ctx3)
mod3.module.apply(makeCtx({ sidebarRight: sidebarRight3, tabs: tabsRegistry }))
// 观察者按 IDLE_POLL_MS（3s，见 src/shared/constants.ts）订阅：等 >3s 才能看到首个快照。
await new Promise(done => setTimeout(done, 4_000))

await check('本会话操作浏览器时正常自动展开并切到本页签', () => {
  assert.equal(sameOpened.length, 1, `本会话没自动展开：${JSON.stringify(sameOpened)}`)
  assert.equal(sameOpened[0], 'agent-browser')
})

console.log('[client] 4. 两个服务都缺 → 不立即降级，走满退避预算（20 次）才提示')

// 真实现场（0.1.4 第 1 条 toast 的成因）：本插件比上游 ui-sidebar-right 先 apply，
// 那一刻 sidebarRight / sidebarRightTabs 都还不存在。虚拟时钟把 20 次退避跑完。
const deadServices = { sidebarRight: undefined, tabs: undefined }
const degradeContext = createSandbox({ states: [activeState({ busy: 0, activeAt: 0 })], clock: true })
const degraded = loadClientModule(degradeContext)
const warnings = []
const originalWarn = console.warn
console.warn = (...args) => { warnings.push(args.join(' ')) }
try {
  degraded.module.apply(makeCtx(deadServices))
  await advanceClock(degradeContext, 1_000)

  await check('服务都缺时不立即降级（0.1.4 的当场放弃已去掉）', () => {
    const health = degradeContext.window.__dshAgentBrowserTab
    assert.equal(health.degraded, '', `不该当场降级：${health.degraded}`)
    assert.equal(health.registered, false)
    assert.equal(health.capability.canOpen, false)
    assert.deepEqual(warnings, [], `不该当场 warn：${warnings.join(' | ')}`)
    const banner = degradeContext.__appended.find(node => node.getAttribute?.('data-dsh-agent-browser') === 'banner')
    assert.equal(banner, undefined, '预算未用完前不应弹降级横幅')
  })

  await advanceClock(degradeContext, 26_500) // 累计 27.5s：仍在预算内
  await check('预算用完之前（27.5s）仍不降级，退避没提前停', () => {
    assert.equal(degradeContext.window.__dshAgentBrowserTab.degraded, '')
    assert.ok(degradeContext.__clock.pending() >= 2, '退避定时器不该提前停掉')
  })

  await advanceClock(degradeContext, 1_000) // 累计 28.5s：20 次退避合计 28s，刚过线
  await check('预算耗尽后才降级，文案指认缺 sidebarRight 且带预算标记', () => {
    const health = degradeContext.window.__dshAgentBrowserTab
    assert.ok(health.degraded.includes('宿主未提供 sidebarRight 服务'), `降级原因不明确：${health.degraded}`)
    assert.ok(health.degraded.includes('退避重试预算已耗尽'), `缺预算标记：${health.degraded}`)
    assert.ok(health.degraded.includes('20 次退避'), `缺退避次数：${health.degraded}`)
    assert.equal(health.capability.canOpen, false)
  })

  await check('预算确实跑满 20 次退避（min(400+n*100, 2000)，合计 28s）', () => {
    // 退避延迟 = min(400+n*100, 2000)：500,600,…,2000,2000×4。
    // 日志里还混着三种与退避无关的定时器，剔除后逐项比对：
    //   · 500  面板轮询节奏（面板订阅者）
    //   · 3000 空闲轮询节奏（0.2.3 起观察者用 IDLE_POLL_MS，面板没挂载时只有它）
    //   · 1500 轮询请求超时 / 12000 降级横幅自动消失
    const backoffs = degradeContext.__clock.log
      .filter(ms => ms > 500 && ms !== 1_500 && ms !== 3_000 && ms !== 12_000)
    assert.deepEqual(backoffs, [600, 700, 800, 900, 1_000, 1_100, 1_200, 1_300, 1_400, 1_600, 1_700, 1_800, 1_900, 2_000, 2_000, 2_000, 2_000, 2_000])
  })

  await check('console.warn 给了人话提示', () => {
    assert.ok(warnings.some(line => line.includes('右侧栏不可用')), `没有 warn：${warnings.join(' | ')}`)
  })

  await check('页面右下角出现一次性横幅', () => {
    const banner = degradeContext.__appended.find(node => node.getAttribute?.('data-dsh-agent-browser') === 'banner')
    assert.ok(banner !== undefined, '未插入降级横幅')
    assert.ok(banner.children.some(child => String(child.textContent).includes('Agent 浏览器侧栏不可用')))
  })

  // 预算耗尽已降级后服务才到：手动 open() 必须补注册并清掉降级，不静默留在降级态。
  const recovered = []
  let recoveredSnapshot = []
  deadServices.sidebarRight = {
    mounted: { getSnapshot: () => 'session-1', subscribe: () => () => undefined },
    openTabs: { getSnapshot: () => recoveredSnapshot },
    openTab(kind) {
      recovered.push(kind)
      recoveredSnapshot = [{ sessionId: 'session-1', tabId: 'tab-r', kind, contentId: 'dsh-agent-browser' }]
    },
    focus() {},
    isExpanded: () => true,
  }
  deadServices.tabs = tabsRegistry

  await check('降级后服务才到位 → 手动 open() 补注册、清降级、真打开页签', () => {
    const health = degradeContext.window.__dshAgentBrowserTab
    assert.equal(health.open(), true)
    assert.equal(health.degraded, '')
    assert.equal(health.registered, true)
    assert.deepEqual(recovered, ['agent-browser'])
  })
} finally {
  console.warn = originalWarn
}

console.log('[client] 4b. 重试期间服务到位 → 补注册 + 清降级 + 清掉退避定时器')

const wakeServices = { sidebarRight: undefined, tabs: undefined }
const wakeCtx = createSandbox({ states: [activeState({ busy: 0, activeAt: 0 })], clock: true })
const wakeMod = loadClientModule(wakeCtx)
wakeMod.module.apply(makeCtx(wakeServices))
await advanceClock(wakeCtx, 1_500)

await check('服务未到时未注册、未降级，退避定时器在跑', () => {
  assert.equal(wakeCtx.window.__dshAgentBrowserTab.registered, false)
  assert.equal(wakeCtx.window.__dshAgentBrowserTab.degraded, '')
  assert.ok(wakeCtx.__clock.pending() >= 2, '轮询 + 退避应各有一个定时器')
})

const defsBeforeWake = tabDefinitions.length
wakeServices.sidebarRight = sidebarRight
wakeServices.tabs = tabsRegistry
await advanceClock(wakeCtx, 2_000)

await check('服务到位后补注册并清降级', () => {
  const health = wakeCtx.window.__dshAgentBrowserTab
  assert.ok(tabDefinitions.length > defsBeforeWake, '服务到位后没有补注册页签类型')
  assert.equal(health.registered, true)
  assert.equal(health.degraded, '')
  assert.equal(health.capability.canOpen, true)
})

await check('退避定时器被 clear（只剩轮询那一个，无残留）', () => {
  assert.equal(wakeCtx.__clock.pending(), 1, `残留定时器 ${wakeCtx.__clock.pending()} 个`)
})

console.log('[client] 4c. 只有 sidebarRightTabs 缺（sidebarRight 在）→ 同预算等待，文案指认注册表')

const noTabsServices = { sidebarRight, tabs: undefined }
const noTabsCtx = createSandbox({ states: [activeState({ busy: 0, activeAt: 0 })], clock: true })
const noTabsMod = loadClientModule(noTabsCtx)
noTabsMod.module.apply(makeCtx(noTabsServices))
await advanceClock(noTabsCtx, 5_000)

await check('只有注册表缺时同样不立即降级（原重试行为不回归）', () => {
  const health = noTabsCtx.window.__dshAgentBrowserTab
  assert.equal(health.degraded, '')
  assert.equal(health.registered, false)
})

await advanceClock(noTabsCtx, 25_000)
await check('耗尽后文案改为指认 sidebarRightTabs', () => {
  const health = noTabsCtx.window.__dshAgentBrowserTab
  assert.ok(health.degraded.includes('宿主未提供 sidebarRightTabs 服务'), `文案不对：${health.degraded}`)
  assert.ok(health.degraded.includes('退避重试预算已耗尽'), `缺预算标记：${health.degraded}`)
})

console.log('[client] 5. sidebarRightTabs 晚到 → 重试后注册成功，不弹降级横幅')

// 真实现场：重启后上游 ui-sidebar-browser 的注册表可能比本插件晚 apply。
// 用可变 services 模拟「先 undefined，600ms 后出现」。
const lateServices = { sidebarRight, tabs: undefined }
const lateContext = createSandbox({ states: [activeState({ busy: 0, activeAt: 0 })] })
const lateModule = loadClientModule(lateContext)
lateModule.module.apply(makeCtx(lateServices))
await new Promise(done => setTimeout(done, 600))

await check('注册表未到时先不注册，也不弹降级横幅', () => {
  const banner = lateContext.__appended.find(node => node.getAttribute?.('data-dsh-agent-browser') === 'banner')
  assert.equal(banner, undefined, '服务晚到前不应弹降级横幅')
  assert.equal(lateContext.window.__dshAgentBrowserTab.registered, false)
})

const defsBefore = tabDefinitions.length
lateServices.tabs = tabsRegistry
await new Promise(done => setTimeout(done, 2500))

await check('注册表出现后自动补注册页签类型', () => {
  assert.ok(tabDefinitions.length > defsBefore, '重试没有补注册页签类型')
  assert.equal(lateContext.window.__dshAgentBrowserTab.registered, true)
  assert.equal(lateContext.window.__dshAgentBrowserTab.degraded, '')
})

console.log('[client] 6. 多标签页签条（项 13）：state.tabs 分组渲染 + 旧 host 无 tabs 时降级单页签')

/**
 * 会建元素树的极简 React 替身。
 *
 * 为什么不用文件顶部那套（`createElement: () => null`）：那套只够验「apply 有没有注册」，
 * 渲染出来永远是 null——页签条画没画、切页签换没换图，一条都断言不了。
 * 这里给真 hook 状态 + 可重复渲染，断言落在真实元素树上。
 */
function shallowDepsEqual(a, b) {
  if (a === b) return true
  if (a === undefined || b === undefined) return false
  if (a.length !== b.length) return false
  return a.every((value, index) => value === b[index])
}

function flattenNodes(nodes, out) {
  for (const node of nodes) {
    if (node === null || node === undefined || node === false) continue
    if (Array.isArray(node)) { flattenNodes(node, out); continue }
    out.push(node)
  }
  return out
}

/** 造一个元素节点（children 统一摊平成数组）。 */
function makeNode(type, props, children) {
  const rest = { ...props }
  const inner = rest.children
  delete rest.children
  return { type, props: rest, children: flattenNodes(inner === undefined ? children : [inner, ...children], []) }
}

/** 渲染器：绑定组件后可反复 render()，hook 状态跨渲染保持。 */
function createRenderer() {
  const slots = []
  const pendingEffects = []
  const cleanups = []
  let index = 0
  let dirty = false
  let tree = undefined
  let component = undefined
  const react = {
    Fragment: 'Fragment',
    useState(initial) {
      const at = index++
      if (slots.length <= at) slots.push({ value: typeof initial === 'function' ? initial() : initial })
      const slot = slots[at]
      return [slot.value, next => {
        slot.value = typeof next === 'function' ? next(slot.value) : next
        dirty = true
      }]
    },
    useRef(value) {
      const at = index++
      if (slots.length <= at) slots.push({ current: value })
      return slots[at]
    },
    useMemo(fn, deps) {
      const at = index++
      if (slots.length <= at) slots.push({ fresh: true })
      const slot = slots[at]
      if (slot.fresh === true || deps === undefined || !shallowDepsEqual(slot.deps, deps)) {
        slot.value = fn()
        slot.deps = deps
        slot.fresh = false
      }
      return slot.value
    },
    useCallback: fn => fn,
    useEffect(fn, deps) {
      const at = index++
      if (slots.length <= at) slots.push({ fresh: true })
      const slot = slots[at]
      const changed = slot.fresh === true || deps === undefined || !shallowDepsEqual(slot.deps, deps)
      slot.deps = deps
      slot.fresh = false
      if (changed) pendingEffects.push(fn)
    },
    createElement: (type, props, ...rest) => makeNode(type, props ?? {}, rest),
  }
  const jsxRuntime = {
    jsx: (type, props) => makeNode(type, props ?? {}, []),
    jsxs: (type, props) => makeNode(type, props ?? {}, []),
    Fragment: 'Fragment',
  }
  function renderOnce() {
    index = 0
    dirty = false
    pendingEffects.length = 0
    tree = component({})
    const effects = [...pendingEffects]
    for (const fn of effects) {
      try {
        const cleanup = fn()
        if (typeof cleanup === 'function') cleanups.push(cleanup)
      } catch {
        // 单个 effect 抛错不拖垮整棵树（面板不该因为一个副作用白屏）
      }
    }
  }
  return {
    bind(fn) { component = fn },
    /** 渲染到稳定：渲染期间产生的 setState 就地重渲染（最多 20 轮，防死循环）。 */
    render() {
      assert.ok(component !== undefined, '渲染器还没绑定组件')
      for (let round = 0; round < 20; round += 1) {
        renderOnce()
        if (!dirty) break
      }
      return tree
    },
    requireStub: specifier => {
      if (specifier === 'react') return react
      if (specifier === 'react/jsx-runtime') return jsxRuntime
      throw new Error(`未知 require：${specifier}`)
    },
    /** 停掉本渲染器起过的轮询（别留定时器吊着进程）。 */
    dispose() {
      for (const cleanup of cleanups) {
        try { cleanup() } catch { /* 已清理 */ }
      }
    },
  }
}

/** 用给定 require 桩加载产物（与 loadClientModule 同形，只换 React 替身）。 */
function loadClientModuleWith(context, requireStub) {
  new vm.Script(clientCode, { filename: 'lib/client.js' }).runInContext(context)
  const loaded = context.__loaded
  assert.ok(loaded !== undefined, '产物没有调用 window.__ModuleLoader__.load')
  return { loaded, module: loaded.factory(requireStub) }
}

/** 在元素树里收满足条件的节点。 */
function findAll(node, predicate, out = []) {
  if (node === null || node === undefined || typeof node !== 'object' || !Array.isArray(node.children)) return out
  if (predicate(node)) out.push(node)
  for (const child of node.children) findAll(child, predicate, out)
  return out
}

/** 取某 className 的全部节点。 */
const byClass = (node, name) => findAll(node, item => item.props?.className === name)

/**
 * 起一个沙箱把面板真渲染出来（跑到轮询真的拿到状态为止）。
 * @param state - 宿主 /state 回什么。
 * @returns `{tree, renderer}`；调用方负责 `renderer.dispose()`。
 */
async function mountPanel(state) {
  const sandbox = createSandbox({ states: [state] })
  const renderer = createRenderer()
  const { module } = loadClientModuleWith(sandbox, renderer.requireStub)
  const registrations = []
  const cleanups = []
  module.apply({
    slots: {
      inject(name, register) { return register() },
      register(spec, component) { registrations.push({ spec, component }); return () => undefined },
    },
    effect(setup) {
      const disposer = setup()
      if (typeof disposer === 'function') cleanups.push(disposer)
      return () => { if (typeof disposer === 'function') disposer() }
    },
    get(name) {
      if (name === 'sidebarRight') return sidebarRight
      if (name === 'sidebarRightTabs') return tabsRegistry
      return undefined
    },
  })
  const registration = registrations.find(item => item.spec?.key === 'dsh-agent-browser')
  assert.ok(registration !== undefined, '没注册右侧栏 body 插槽，拿不到面板组件')
  renderer.bind(registration.component)
  renderer.render()
  // 轮询首轮在 PANEL_POLL_MS（500ms）后：等过一轮，让 state 真落到面板上。
  await new Promise(done => setTimeout(done, 900))
  const tree = renderer.render()
  for (const cleanup of cleanups) {
    try { cleanup() } catch { /* 已清理 */ }
  }
  return { tree, renderer }
}

const multiTabState = activeState({
  activeTab: 't1',
  rev: 7,
  tabs: [
    { tabKey: 't1', targetId: 'T1', url: 'http://127.0.0.1:9500/a', title: '甲页', active: true, owned: true, rev: 7, shotAt: Date.now() },
    { tabKey: 't2', targetId: 'T2', url: 'http://127.0.0.1:9500/b', title: '乙页', active: false, owned: false, rev: 4, shotAt: 0 },
  ],
})

const multi = await mountPanel(multiTabState)

await check('state.tabs 存在 → 画出页签条，一页一个按钮（按 tabId 分组）', () => {
  const strips = byClass(multi.tree, 'ab-tabs')
  assert.equal(strips.length, 1, '页签条没画出来')
  assert.equal(strips[0].props.role, 'tablist')
  const buttons = byClass(multi.tree, 'ab-tab')
  assert.equal(buttons.length, 2, `两页应画两个页签按钮，实际 ${buttons.length}`)
  assert.deepEqual(buttons.map(item => String(item.props.title).split('｜')[0]), ['t1', 't2'], '页签没按 tabs[] 一一对应')
})

await check('活动页默认选中；foreign 页在 title 里标「页面行为打开」', () => {
  const buttons = byClass(multi.tree, 'ab-tab')
  const selected = buttons.filter(item => item.props['aria-selected'] === true)
  assert.equal(selected.length, 1, `应恰好一个选中页签，实际 ${selected.length}`)
  assert.equal(String(selected[0].props.title).split('｜')[0], 't1', '选中的不是活动页')
  assert.ok(
    buttons.some(item => String(item.props.title).includes('页面行为打开')),
    'foreign 页没标「页面行为打开」',
  )
})

await check('跟随活动页时截图 URL 与 0.1.5 完全一致（不带 tab=）', () => {
  const images = byClass(multi.tree, 'ab-img')
  assert.equal(images.length, 1, '没渲染截图')
  assert.equal(images[0].props.src, '/api/agent-browser.screenshot?rev=7', `活动页 URL 多了参数：${images[0].props.src}`)
})

{
  const buttons = byClass(multi.tree, 'ab-tab')
  const other = buttons.find(item => String(item.props.title).startsWith('t2'))
  assert.ok(other !== undefined, '找不到 t2 页签按钮')
  other.props.onClick()
  const after = multi.renderer.render()
  await check('点另一个页签 → 本地预览切页：选中态、地址、截图 URL 都跟着换', () => {
    const next = byClass(after, 'ab-tab')
    const selected = next.filter(item => item.props['aria-selected'] === true)
    assert.equal(String(selected[0].props.title).split('｜')[0], 't2', '选中态没切到 t2')
    const images = byClass(after, 'ab-img')
    assert.equal(images[0].props.src, '/api/agent-browser.screenshot?rev=4&tab=t2', `切页后截图 URL 不对：${images[0].props.src}`)
    const urlBox = byClass(after, 'ab-url')[0]
    assert.equal(urlBox.props.title, 'http://127.0.0.1:9500/b', `地址栏没跟着换：${urlBox.props.title}`)
  })
  multi.renderer.dispose()
}

{
  // 旧 host：/state 里没有 tabs 字段（0.1.x）。新面板必须退回单页签，不弹错、不白屏。
  const legacy = activeState({ rev: 5 })
  delete legacy.activeTab
  delete legacy.tabs
  const single = await mountPanel(legacy)
  await check('旧 host 无 tabs 字段 → 不画页签条，旧字段照常显示（降级不报错）', () => {
    assert.equal(byClass(single.tree, 'ab-tabs').length, 0, '旧 host 上不该画页签条')
    const images = byClass(single.tree, 'ab-img')
    assert.equal(images.length, 1, '单页签模式下截图没渲染')
    assert.equal(images[0].props.src, '/api/agent-browser.screenshot?rev=5')
    const urlBox = byClass(single.tree, 'ab-url')[0]
    assert.equal(urlBox.props.title, legacy.url, '旧字段没被用作地址')
    const errors = byClass(single.tree, 'ab-error')
    assert.equal(errors.length, 0, `降级时不该报错：${errors.length}`)
    assert.equal(single.tree.props['data-dsh-agent-browser'], 'panel')
  })
  single.renderer.dispose()
}

console.log('[client] 7. 降级路径「不比旧版差」（chief 清单项 ⑫）：只证明「不报错」不够')

/**
 * 数沙箱里打了几次宿主。
 *
 * 「轮询有没有被停」是降级路径最容易被忽略的一条：停了的后果是**服务恢复后面板还挂着
 * 旧状态**，得等下一次忙态才刷新——那就是比旧版差。横幅文案承诺「不静默」，
 * 但承诺本身不是证据，得数出来。
 */
function countFetches(context) {
  const counter = { count: 0 }
  const inner = context.fetch
  context.fetch = (url, init) => {
    counter.count += 1
    return inner(url, init)
  }
  return counter
}

/** 数页面上已经弹出过几张降级横幅（`remove()` 是空实现，数组长度 = 弹过几次）。 */
const bannerCount = context => context.__appended
  .filter(node => node.getAttribute?.('data-dsh-agent-browser') === 'banner').length

{
  // ① 右栏注册表晚到：等它的这段时间里，轮询必须照常跑。
  const waitingServices = { sidebarRight, tabs: undefined }
  const waitContext = createSandbox({ states: [activeState({ busy: 0, activeAt: 0 })] })
  const waitCounter = countFetches(waitContext)
  loadClientModule(waitContext).module.apply(makeCtx(waitingServices))
  const before = waitCounter.count
  // 0.2.3 起「面板没挂载」时是 IDLE_POLL_MS（3s）的节奏，所以等待窗口要跨过一个空闲节拍：
  // 断言口径仍是「没停」——3s 内至少打到一次宿主（旧口径 1.6s/≥2 次是 500ms 阶段的）。
  await new Promise(done => setTimeout(done, 4_000))
  await check('① 右栏晚到：等待期内轮询没停（恢复后不必等下一次忙态才有新状态）', () => {
    const ticks = waitCounter.count - before
    assert.ok(ticks >= 1, `等待 4s 只打了 ${ticks} 次宿主，轮询可能被停/被拖死`)
    assert.equal(waitContext.window.__dshAgentBrowserTab.registered, false, '前置条件失效：注册表不该已经到了')
    assert.equal(waitContext.window.__dshAgentBrowserTab.degraded, '', '等待期还没到预算，不该提前降级')
  })
}

{
  // ② 两个服务都缺：横幅只弹一次 + 轮询不停。
  const deadContext = createSandbox({ states: [activeState({ busy: 0, activeAt: 0 })], clock: true })
  const deadCounter = countFetches(deadContext)
  loadClientModule(deadContext).module.apply(makeCtx({ sidebarRight: undefined, tabs: undefined }))
  await advanceClock(deadContext, 1_000)
  await advanceClock(deadContext, 90_000) // 退避预算约 28s，推到 3 倍还继续等
  await check('② 两服务都缺：降级横幅推进到 3 倍退避预算仍只弹一张（不随轮询反复弹）', () => {
    assert.equal(bannerCount(deadContext), 1, `横幅弹了 ${bannerCount(deadContext)} 张，旧版只弹一张`)
    const health = deadContext.window.__dshAgentBrowserTab
    assert.notEqual(health.degraded, '', '该降级时要如实降级，不能静默')
    assert.equal(health.registered, false)
  })
  await check('② 两服务都缺：降级期间轮询没停（服务一到位就能拿到新状态）', () => {
    assert.ok(deadCounter.count >= 5, `降级后只打了 ${deadCounter.count} 次宿主，轮询停了`)
  })
}

// 停掉轮询定时器：否则 500ms 的 setTimeout 会让进程一直活着。
for (const disposer of disposers) {
  try { if (typeof disposer === 'function') disposer() } catch { /* 已清理 */ }
}

console.log('')
if (failures.length > 0) {
  console.error(`[client] 失败 ${failures.length} 项：`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log(`[client] 全部通过：${passed} 项`)
process.exit(0)
