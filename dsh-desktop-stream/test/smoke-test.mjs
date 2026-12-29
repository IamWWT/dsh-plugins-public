#!/usr/bin/env node

import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { DesktopStreamService, StreamError, registerRoutes, SETTINGS_DEFAULTS } from '../lib/index.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const fakeVnc = path.join(here, 'fixtures', 'fake-x11vnc.mjs')

const fakeFfmpeg = path.join(here, 'fixtures', 'fake-ffmpeg.mjs')

let passed = 0

async function test(name, fn) {
  try {
    await fn()
    passed += 1
    console.log(`  ✓ ${name}`)
  } catch (error) {
    console.error(`  ✗ ${name}`)
    throw error
  }
}

async function workdir(tag) {
  return fs.mkdtemp(path.join(os.tmpdir(), `dss-${tag}-`))
}

async function startHost(options) {
  const captured = { route: null, upgrades: new Map() }
  const ctx = {
    webServer: {
      register(route) { captured.route = route; return () => { captured.route = null } },
      registerUpgrade(route) {
        captured.upgrades.set(route.path, route)
        return () => { captured.upgrades.delete(route.path) }
      },
    },
    effect(setup) { const dispose = setup(); return dispose },
  }
  const rejection = () => {
    const value = options.rejection
    return typeof value === 'function' ? value() : value
  }
  const admit = (route) => (route.auth === 'required' ? rejection() : undefined)
  const deps = {
    service: options.service,
    readSettings: () => options.settings(),
  }
  registerRoutes(ctx, deps)
  assert.ok(captured.route !== null, 'HTTP 路由未注册')
  assert.equal(captured.route.auth, 'required', 'HTTP 路由必须显式声明 auth: required')
  assert.ok(captured.upgrades.size >= 2, `升级路由未全部注册（实际 ${captured.upgrades.size} 条，应为 /ws 与 /h264）`)
  for (const route of captured.upgrades.values()) {
    assert.equal(route.auth, 'required', `升级路由 ${route.path} 必须显式声明 auth: required`)
  }
  const server = http.createServer((req, res) => {
    if ((req.url ?? '').startsWith('/api/desktop-stream')) {
      const denied = admit(captured.route)
      if (denied !== undefined) {
        res.writeHead(denied, { 'content-type': 'text/plain' }).end(denied === 401 ? 'unauthorized' : 'forbidden')
        return
      }
      void captured.route.handler(req, res)
      return
    }
    res.writeHead(404).end('nope')
  })
  server.on('upgrade', (req, socket, head) => {

    const pathname = new URL(req.url ?? '/', 'http://desktop-stream.invalid').pathname
    const route = captured.upgrades.get(pathname)
    if (route === undefined) {
      socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n')
      return
    }
    const denied = admit(route)
    if (denied !== undefined) {
      socket.end(`HTTP/1.1 ${denied} ${denied === 401 ? 'Unauthorized' : 'Forbidden'}\r\nConnection: close\r\n\r\n`)
      return
    }
    void route.handler(req, socket, head)
  })
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const port = server.address().port

  const upgraded = new Set()
  server.on('upgrade', (req, socket) => {
    upgraded.add(socket)
    socket.once('close', () => { upgraded.delete(socket) })
  })
  return {
    base: `http://127.0.0.1:${port}`,
    wsBase: `ws://127.0.0.1:${port}`,
    async close() {
      for (const socket of upgraded) {
        try {
          socket.destroy()
        } catch {

        }
      }
      upgraded.clear()
      await new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => { resolve() }) })
    },
  }
}

async function readAudit(logPath) {
  try {
    const text = await fs.readFile(logPath, 'utf8')
    return text.split('\n').filter((line) => line !== '').map((line) => JSON.parse(line))
  } catch {
    return []
  }
}

function rawGet(base, path, headers = {}) {
  const url = new URL(path, base)
  return new Promise((resolve, reject) => {
    const request = http.request({
      host: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      method: 'GET',
      headers,
      setHost: false,
    }, (response) => {
      const chunks = []
      response.on('data', (chunk) => { chunks.push(chunk) })
      response.on('end', () => { resolve({ status: response.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }) })
    })
    request.on('error', reject)

    if (headers.host === undefined) request.setHeader('host', url.host)
    request.end()
  })
}

function rawPost(base, path, body, headers = {}) {
  const url = new URL(path, base)
  const text = JSON.stringify(body ?? {})
  return new Promise((resolve, reject) => {
    const request = http.request({
      host: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text), ...headers },
      setHost: false,
    }, (response) => {
      const chunks = []
      response.on('data', (chunk) => { chunks.push(chunk) })
      response.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8')
        let parsed = null
        try {
          parsed = raw === '' ? null : JSON.parse(raw)
        } catch {
          parsed = raw
        }
        resolve({ status: response.statusCode ?? 0, body: parsed })
      })
    })
    request.on('error', reject)
    if (headers.host === undefined) request.setHeader('host', url.host)
    request.end(text)
  })
}

async function waitFor(check, timeoutMs = 8000, label = '条件') {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (await check()) return
    if (Date.now() > deadline) throw new Error(`等待超时：${label}`)
    await new Promise((resolve) => { setTimeout(resolve, 80) })
  }
}

console.log('[smoke] 1) 前置缺失降级')
await test('x11vnc 缺失：status 降级 + 可操作文案 + start 明确失败', async () => {
  const dir = await workdir('missing')
  const cfg = {
    vncBinary: 'definitely-not-x11vnc-xyz',
    display: 'test-host:0',
    stateDir: dir,
    auditLog: path.join(dir, 'audit.log'),
    emptyStopMs: 0,
    reconnectGraceMs: 1000,
  }
  const service = new DesktopStreamService({ cfg, readSettings: () => SETTINGS_DEFAULTS, version: '0.0.0-test' })
  try {
    const status = await service.status()
    assert.equal(status.environment.x11vnc.available, false)
    assert.match(status.environment.x11vnc.reason, /找不到 x11vnc/)
    assert.match(status.environment.x11vnc.hint, /apt install x11vnc/)
    assert.equal(status.environment.ready, false)
    assert.equal(status.running, false)
    assert.ok(status.notices.some((n) => /x11vnc/.test(n)), '状态里必须给出可操作提示')
    await assert.rejects(() => service.start(true), (error) => {
      assert.ok(error instanceof StreamError)
      assert.equal(error.status, 503)
      assert.match(error.message, /x11vnc/)
      return true
    })
  } finally {
    await service.dispose()
    await fs.rm(dir, { recursive: true, force: true })
  }
})

console.log('[smoke] 2) start/stop 幂等 · 密码文件生命周期 · argv 不变量')
await test('带替身进程的完整启停（含幂等与密码文件清理）', async () => {
  const dir = await workdir('lifecycle')
  const argvLog = path.join(dir, 'argv.log')
  process.env.FAKE_X11VNC_ARGV_LOG = argvLog
  const cfg = {
    vncBinary: fakeVnc,
    display: 'test-host:0',
    stateDir: dir,
    auditLog: path.join(dir, 'audit.log'),
    emptyStopMs: 0,
    reconnectGraceMs: 1000,
  }
  const service = new DesktopStreamService({ cfg, readSettings: () => SETTINGS_DEFAULTS, version: '0.0.0-test' })
  try {
    const first = await service.start(true)
    assert.equal(first.started, true)
    assert.equal(first.running, true)
    assert.equal(first.viewOnly, true)
    assert.equal(typeof first.password, 'string')
    assert.equal(first.password.length, 8)

    const second = await service.start(true)
    assert.equal(second.started, false, '同模式重复 start 必须幂等（不重启进程）')

    const files = (await fs.readdir(dir)).filter((name) => name.startsWith('rfbauth-'))
    assert.equal(files.length, 1, `应只有一个临时 rfbauth 文件，实际 ${files.join(',')}`)
    const passPath = path.join(dir, files[0])
    const mode = (await fs.stat(passPath)).mode & 0o777
    assert.equal(mode, 0o600, 'rfbauth 必须 0600')
    const content = await fs.readFile(passPath, 'utf8')
    assert.equal(content, `FAKE-RFBAUTH:${first.password}`)

    const firstArgv = JSON.parse((await fs.readFile(argvLog, 'utf8')).trim().split('\n')[0])
    for (const flag of ['-localhost', '-noipv6', '-shared', '-forever', '-noxdamage', '-rfbauth', '-rfbport', '-wait', '-defer', '-speeds']) {
      assert.ok(firstArgv.includes(flag), `argv 缺少 ${flag}`)
    }
    assert.ok(firstArgv.includes('-viewonly'), '只读模式必须带 -viewonly')
    assert.ok(!firstArgv.some((item) => item === first.password), '口令不得出现在 argv 里')
    const ra = firstArgv.indexOf('-rfbauth')
    assert.equal(firstArgv[ra + 1], passPath, '-rfbauth 必须指向临时密码文件')

    const control = await service.start(false)
    assert.equal(control.restarted, true)
    assert.equal(control.viewOnly, false)
    assert.equal(control.controllable, true)
    const argvLines = (await fs.readFile(argvLog, 'utf8')).trim().split('\n')
    const controlArgv = JSON.parse(argvLines.at(-1))
    assert.ok(!controlArgv.includes('-viewonly'), '控制模式不得带 -viewonly')

    const stop1 = await service.stop('test')
    assert.equal(stop1.stopped, true)
    assert.equal(stop1.status.running, false)
    const stop2 = await service.stop('test')
    assert.equal(stop2.stopped, false, '重复 stop 必须幂等')
    const left = (await fs.readdir(dir)).filter((name) => name.startsWith('rfbauth-'))
    assert.deepEqual(left, [], 'stop 后不得残留密码文件')

    const audit = await readAudit(cfg.auditLog)
    const actions = audit.map((entry) => entry.action)
    assert.ok(actions.includes('start'), '审计缺 start')
    assert.ok(actions.includes('restart'), '审计缺 restart（模式切换）')
    assert.ok(actions.includes('stop'), '审计缺 stop')
    const startEntry = audit.find((entry) => entry.action === 'start')
    assert.equal(startEntry.viewOnly, true)
  } finally {
    await service.dispose()
    delete process.env.FAKE_X11VNC_ARGV_LOG
    await fs.rm(dir, { recursive: true, force: true })
  }
})

console.log('[smoke] 3) 崩溃自愈')
await test('子进程异常退出 → 状态归零 + crash 审计', async () => {
  const dir = await workdir('crash')
  process.env.FAKE_X11VNC_CRASH_AFTER_MS = '250'
  const cfg = {
    vncBinary: fakeVnc,
    display: 'test-host:0',
    stateDir: dir,
    auditLog: path.join(dir, 'audit.log'),
    emptyStopMs: 0,
    reconnectGraceMs: 1000,
  }
  const service = new DesktopStreamService({ cfg, readSettings: () => SETTINGS_DEFAULTS, version: '0.0.0-test' })
  try {
    await service.start(true)
    await waitFor(async () => (await service.status()).running === false, 6000, '崩溃后状态归零')
    const audit = await readAudit(cfg.auditLog)
    assert.ok(audit.some((entry) => entry.action === 'crash'), '审计缺 crash')
    const files = (await fs.readdir(dir)).filter((name) => name.startsWith('rfbauth-'))
    assert.deepEqual(files, [], '崩溃后也必须删掉密码文件')
  } finally {
    delete process.env.FAKE_X11VNC_CRASH_AFTER_MS
    await service.dispose()
    await fs.rm(dir, { recursive: true, force: true })
  }
})

console.log('[smoke] 4) 鉴权拒绝 + 局域网闸门')
await test('未登录（401）→ webserver 在 handler 前拒掉 HTTP 与 WS（插件不再记 auth-reject）', async () => {
  const dir = await workdir('auth')
  const cfg = {
    vncBinary: fakeVnc, display: 'test-host:0', stateDir: dir,
    auditLog: path.join(dir, 'audit.log'), emptyStopMs: 0, reconnectGraceMs: 1000,
  }
  const service = new DesktopStreamService({ cfg, readSettings: () => SETTINGS_DEFAULTS, version: '0.0.0-test' })
  const host = await startHost({ service, settings: () => SETTINGS_DEFAULTS, rejection: 401 })
  try {
    const response = await fetch(`${host.base}/api/desktop-stream/status`)
    assert.equal(response.status, 401)
    assert.match(await response.text(), /unauthorized/, '未登录由 webserver admission 直接拒绝')

    const upgradeResult = await new Promise((resolve) => {
      const socket = new WebSocket(`${host.wsBase}/api/desktop-stream/ws`)
      socket.addEventListener('open', () => { resolve('opened') })
      socket.addEventListener('error', () => { resolve('rejected') })
      setTimeout(() => { resolve('timeout') }, 3000)
    })
    assert.equal(upgradeResult, 'rejected', '未登录时 WS 升级必须失败')

    const audit = await readAudit(cfg.auditLog)
    assert.equal(audit.some((entry) => entry.action === 'auth-reject'), false, '插件不应再记录 auth-reject')
  } finally {
    await host.close()
    await service.dispose()
    await fs.rm(dir, { recursive: true, force: true })
  }
})
await test('allowLan=false 时非回环 Host 403 并记 lan-reject；开启后放行', async () => {
  const dir = await workdir('lan')
  const cfg = {
    vncBinary: fakeVnc, display: 'test-host:0', stateDir: dir,
    auditLog: path.join(dir, 'audit.log'), emptyStopMs: 0, reconnectGraceMs: 1000,
  }
  let allowLan = false
  const settings = () => ({ ...SETTINGS_DEFAULTS, allowLan })
  const service = new DesktopStreamService({ cfg, readSettings: settings, version: '0.0.0-test' })
  const host = await startHost({ service, settings, rejection: undefined })
  try {
    const denied = await rawGet(host.base, '/api/desktop-stream/status', { host: 'remote.example.com' })
    assert.equal(denied.status, 403)
    assert.match(JSON.parse(denied.body).error, /允许局域网访问/)
    await waitFor(async () => (await readAudit(cfg.auditLog)).some((entry) => entry.action === 'lan-reject'), 3000, 'lan-reject 审计')

    allowLan = true
    const allowed = await rawGet(host.base, '/api/desktop-stream/status', { host: 'remote.example.com' })
    assert.equal(allowed.status, 200)
    const payload = JSON.parse(allowed.body)
    assert.equal(payload.ok, true)
    assert.equal(payload.settings.allowLan, true)
  } finally {
    await host.close()
    await service.dispose()
    await fs.rm(dir, { recursive: true, force: true })
  }
})

console.log('[smoke] 5) WS ↔ TCP 代理（真实 WebSocket 客户端 + 替身回显）')
await test('代理双向转码 + 连接/断开审计 + 断开后停流', async () => {
  const dir = await workdir('proxy')
  const cfg = {
    vncBinary: fakeVnc, display: 'test-host:0', stateDir: dir,
    auditLog: path.join(dir, 'audit.log'), emptyStopMs: 0, reconnectGraceMs: 300,
  }
  const service = new DesktopStreamService({ cfg, readSettings: () => SETTINGS_DEFAULTS, version: '0.0.0-test' })
  const host = await startHost({ service, settings: () => SETTINGS_DEFAULTS, rejection: undefined })
  try {
    const started = await service.start(true)
    assert.equal(started.running, true)
    const received = []
    const socket = new WebSocket(`${host.wsBase}/api/desktop-stream/ws`)
    socket.binaryType = 'arraybuffer'
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true })
      socket.addEventListener('error', () => { reject(new Error('WS 升级失败')) }, { once: true })
    })
    socket.addEventListener('message', (event) => { received.push(Buffer.from(event.data)) })

    await waitFor(() => received.length > 0, 4000, '收到 RFB banner')
    assert.equal(Buffer.concat(received).toString('utf8').trim(), 'RFB 003.008')

    socket.send(new TextEncoder().encode('ping-through-proxy'))
    await waitFor(() => Buffer.concat(received).toString('utf8').includes('ping-through-proxy'), 4000, '回显往返')
    await waitFor(async () => (await service.status()).clients.length === 1, 2000, '在册 1 个客户端')
    socket.close()
    await waitFor(async () => (await service.status()).clients.length === 0, 4000, '客户端注销')

    await waitFor(async () => {
      const audit = await readAudit(cfg.auditLog)
      return audit.some((entry) => entry.action === 'connect') && audit.some((entry) => entry.action === 'disconnect')
    }, 4000, 'connect + disconnect 审计')
    const audit = await readAudit(cfg.auditLog)
    assert.equal(audit.find((entry) => entry.action === 'connect').viewOnly, true)
    const closed = audit.find((entry) => entry.action === 'disconnect')
    assert.equal(typeof closed.durationMs, 'number')
    assert.match(closed.detail, /frames=\d+/)

    await waitFor(async () => (await service.status()).running === false, 6000, '宽限后自动停流')
  } finally {
    await host.close()
    await service.dispose()
    await fs.rm(dir, { recursive: true, force: true })
  }
})

console.log('[smoke] 6) 空闲自动退回只读（宿主侧守卫，两条分支）')
await test('控制模式无输入超时：有客户端 → 重启为只读；无客户端 → 直接停流', async () => {
  const dir = await workdir('idle')
  const argvLog = path.join(dir, 'argv.log')
  process.env.FAKE_X11VNC_ARGV_LOG = argvLog
  const cfg = {
    vncBinary: fakeVnc, display: 'test-host:0', stateDir: dir,
    auditLog: path.join(dir, 'audit.log'), emptyStopMs: 0, reconnectGraceMs: 100_000,
  }
  const settings = () => ({ ...SETTINGS_DEFAULTS, idleTimeoutMinutes: 1 })
  const service = new DesktopStreamService({ cfg, readSettings: settings, version: '0.0.0-test' })
  const host = await startHost({ service, settings, rejection: undefined })
  try {
    await service.start(false)
    assert.equal((await service.status()).viewOnly, false)

    const socket = new WebSocket(`${host.wsBase}/api/desktop-stream/ws`)
    socket.binaryType = 'arraybuffer'
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true })
      socket.addEventListener('error', () => { reject(new Error('WS 升级失败')) }, { once: true })
    })
    await waitFor(async () => (await service.status()).clients.length === 1, 3000, '客户端在册')

    service.lastInputAtMs = Date.now() - 61_000
    await waitFor(async () => {
      const status = await service.status()
      return status.running === true && status.viewOnly === true
    }, 12_000, '自动退回只读（有客户端）')
    const argvLines = (await fs.readFile(argvLog, 'utf8')).trim().split('\n')
    assert.ok(JSON.parse(argvLines.at(-1)).includes('-viewonly'), '退回只读后进程必须带 -viewonly')
    assert.equal((await service.status()).controllable, false)

    socket.close()
    await waitFor(async () => (await service.status()).clients.length === 0, 4000, '客户端注销')
    await service.start(false)
    service.lastInputAtMs = Date.now() - 61_000
    await waitFor(async () => {
      const status = await service.status()
      return status.running === false && status.viewOnly === true
    }, 14_000, '空闲且无客户端 → 停流并标记只读')

    const audit = await readAudit(cfg.auditLog)
    assert.ok(audit.filter((entry) => entry.action === 'auto-revoke').length >= 2, '审计缺 auto-revoke')
  } finally {
    delete process.env.FAKE_X11VNC_ARGV_LOG
    await host.close()
    await service.dispose()
    await fs.rm(dir, { recursive: true, force: true })
  }
})

console.log('[smoke] 7) 设置项持久化契约')
await test('volatile settings 组可读可写（路径 settings.<field>），越界值被 schema 拒绝', async () => {
  const { Config } = await import('../lib/index.js')
  const parsed = Config({})
  assert.equal(typeof parsed.settings?.get, 'function', 'settings 必须是 volatile 引用（可运行期 .get()）')
  assert.deepEqual(parsed.settings.get(), SETTINGS_DEFAULTS, '默认值必须与共享默认值一致（单一事实源）')

  assert.throws(() => Config({ settings: { frameRate: 0 } }))
  assert.throws(() => Config({ settings: { quality: 'ultra' } }))
  const ok = Config({ settings: { frameRate: 20, allowLan: true, auditRetain: 100 } })
  assert.deepEqual(
    { frameRate: ok.settings.get().frameRate, allowLan: ok.settings.get().allowLan, auditRetain: ok.settings.get().auditRetain },
    { frameRate: 20, allowLan: true, auditRetain: 100 },
  )
})

console.log('[smoke] 8) 窗口模式（-id · /windows · 窗口消失自动停流）')

function fakeWindows({ available = true, alive = true, activeWindowId = '801', title = 'wwt@ubuntu: ~' } = {}) {
  const state = { available, alive, activeWindowId, title, listCalls: 0 }
  return {
    state,
    probe: {
      available: () => state.available,
      unavailable: () => (state.available ? undefined : { reason: '找不到 xdotool，窗口模式不可用（整屏模式仍可用）', hint: 'sudo apt install xdotool' }),
      list: async () => {
        state.listCalls += 1
        return {
          available: state.available,
          tool: { xdotool: state.available, xprop: true },
          windows: state.available
            ? [
              { id: '802', title: 'Agent 平台 - Google Chrome', class: 'google-chrome / Google-chrome', geometry: { x: 69, y: 101, width: 1851, height: 1016 }, likelySelf: true },
              { id: '801', title: state.title, class: 'xterm / XTerm', geometry: { x: 0, y: 0, width: 900, height: 500 }, likelySelf: false },
            ]
            : [],
          likelySelfCount: state.available ? 1 : 0,
          ...(state.activeWindowId === undefined ? {} : { activeWindowId: state.activeWindowId }),
        }
      },
      exists: async () => state.alive,
      title: async () => state.title,
      geometry: async () => ({ x: 0, y: 0, width: 900, height: 500 }),
      screen: async () => ({ width: 1920, height: 1080 }),
    },
  }
}

await test('窗口模式：argv 带 -id、GET /windows 可用、窗口消失自动停流并给文案', async () => {
  const dir = await workdir('window')
  const argvLog = path.join(dir, 'argv.log')
  process.env.FAKE_X11VNC_ARGV_LOG = argvLog
  const cfg = {
    vncBinary: fakeVnc, display: 'test-host:0', stateDir: dir,
    auditLog: path.join(dir, 'audit.log'), emptyStopMs: 0, reconnectGraceMs: 100_000,
  }
  const fake = fakeWindows()
  const service = new DesktopStreamService({
    cfg,
    readSettings: () => SETTINGS_DEFAULTS,
    version: '0.0.0-test',
    windows: fake.probe,
    windowWatchMs: 120,
  })
  const host = await startHost({ service, settings: () => SETTINGS_DEFAULTS, rejection: undefined })
  try {

    const listed = await fetch(`${host.base}/api/desktop-stream/windows`)
    assert.equal(listed.status, 200)
    const windowsBody = await listed.json()
    assert.equal(windowsBody.ok, true)
    assert.equal(windowsBody.available, true)
    assert.equal(windowsBody.windows.length, 2)
    assert.equal(windowsBody.likelySelfCount, 1)
    assert.equal(windowsBody.activeWindowId, '801')

    const started = await service.start(true, { kind: 'window', windowId: '801' }, { loopback: true })
    assert.equal(started.running, true)
    assert.equal(started.target.kind, 'window')
    assert.equal(started.target.windowId, '801')
    assert.equal(started.target.title, 'wwt@ubuntu: ~')
    const argv = JSON.parse((await fs.readFile(argvLog, 'utf8')).trim().split('\n').at(-1))
    const idIndex = argv.indexOf('-id')
    assert.ok(idIndex >= 0, '窗口模式 argv 必须带 -id')
    assert.equal(argv[idIndex + 1], '801', '-id 后必须紧跟窗口 id')
    for (const flag of ['-localhost', '-noipv6', '-rfbauth']) assert.ok(argv.includes(flag), `argv 缺少 ${flag}`)
    assert.ok(!argv.some((item) => item === started.password), '口令不得出现在 argv 里')

    fake.state.alive = false
    await waitFor(async () => (await service.status()).running === false, 8000, '窗口消失后自动停流')
    const after = await service.status()
    assert.equal(after.target.kind, 'window', '停流后仍要记住上次目标（面板据此提示重选）')
    assert.equal(after.windowGone.windowId, '801')
    assert.match(after.windowGone.message, /已关闭，串流已自动停止/)
    const audit = await readAudit(cfg.auditLog)
    assert.ok(audit.some((entry) => entry.action === 'window-gone'), '审计缺 window-gone')
    assert.ok(!audit.some((entry) => entry.action === 'crash'), '窗口关闭不是 crash，不得写 crash 审计')
    const passLeft = (await fs.readdir(dir)).filter((name) => name.startsWith('rfbauth-'))
    assert.deepEqual(passLeft, [], '窗口消失停流后不得残留密码文件')

    await assert.rejects(() => service.start(true, { kind: 'window', windowId: '999' }), (error) => {
      assert.ok(error instanceof StreamError)
      assert.equal(error.status, 409)
      assert.match(error.message, /目标窗口不存在/)
      return true
    })

    const injected = await fetch(`${host.base}/api/desktop-stream/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ viewOnly: true, windowId: '801 -localhost' }),
    })
    assert.equal(injected.status, 400)
    assert.match((await injected.json()).error, /windowId 非法/)
  } finally {
    delete process.env.FAKE_X11VNC_ARGV_LOG
    await host.close()
    await service.dispose()
    await fs.rm(dir, { recursive: true, force: true })
  }
})

console.log('[smoke] 9) 同屏镜像检测（sameDisplaySelf）')
await test('回环 + 整屏 = true；窗口目标 = false；非回环 = false', async () => {
  const dir = await workdir('mirror')
  const cfg = {
    vncBinary: fakeVnc, display: 'test-host:0', stateDir: dir,
    auditLog: path.join(dir, 'audit.log'), emptyStopMs: 0, reconnectGraceMs: 100_000,
  }
  const fake = fakeWindows()
  let allowLan = true
  const settings = () => ({ ...SETTINGS_DEFAULTS, allowLan })
  const service = new DesktopStreamService({
    cfg, readSettings: settings, version: '0.0.0-test', windows: fake.probe, windowWatchMs: 120,
  })
  const host = await startHost({ service, settings, rejection: undefined })
  try {

    await fetch(`${host.base}/api/desktop-stream/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ viewOnly: true }),
    })
    const loopbackStatus = await (await fetch(`${host.base}/api/desktop-stream/status`)).json()
    assert.equal(loopbackStatus.target.kind, 'screen')
    assert.equal(loopbackStatus.sameDisplaySelf, true, '回环 + 整屏必须判为"在看自己"')
    assert.ok(loopbackStatus.notices.some((line) => /镜像套娃/.test(line)), '状态 notices 里要给镜像提示')

    const remote = JSON.parse((await rawGet(host.base, '/api/desktop-stream/status', { host: 'remote.example.com' })).body)
    assert.equal(remote.sameDisplaySelf, false, '非回环来源不得判为"在同一块屏幕上"')

    const windowed = await (await fetch(`${host.base}/api/desktop-stream/start`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ viewOnly: true, windowId: '801' }),
    })).json()
    assert.equal(windowed.target.kind, 'window')
    assert.equal(windowed.sameDisplaySelf, false, '窗口模式不得判为"在看自己"')
    assert.ok(!windowed.notices.some((line) => /镜像套娃/.test(line)), '窗口模式不得再出现镜像提示')
    allowLan = false
  } finally {
    await host.close()
    await service.dispose()
    await fs.rm(dir, { recursive: true, force: true })
  }
})

console.log('[smoke] 10) 无 xdotool 降级（窗口模式禁用但不静默）')
await test('缺 xdotool：status.environment.windows 给原因 + 窗口模式 start 503 带 hint，整屏仍可跑', async () => {
  const dir = await workdir('noxdo')
  const cfg = {
    vncBinary: fakeVnc, display: 'test-host:0', stateDir: dir,
    auditLog: path.join(dir, 'audit.log'), emptyStopMs: 0, reconnectGraceMs: 100_000,
  }
  const fake = fakeWindows({ available: false })
  const service = new DesktopStreamService({
    cfg, readSettings: () => SETTINGS_DEFAULTS, version: '0.0.0-test', windows: fake.probe,
  })
  try {
    const status = await service.status()
    assert.equal(status.environment.windows.available, false)
    assert.match(status.environment.windows.reason, /xdotool/)
    assert.match(String(status.environment.windows.hint), /apt install xdotool/)
    assert.ok(status.notices.some((line) => /xdotool/.test(line)), '状态里必须给出可操作提示')
    assert.equal(status.environment.ready, true, '整屏串流的前置不受 xdotool 影响')

    await assert.rejects(() => service.start(true, { kind: 'window', windowId: '801' }), (error) => {
      assert.ok(error instanceof StreamError)
      assert.equal(error.status, 503)
      assert.match(String(error.hint), /xdotool/)
      return true
    })

    const screen = await service.start(true, { kind: 'screen' })
    assert.equal(screen.running, true)
    assert.equal(screen.target.kind, 'screen')
  } finally {
    await service.dispose()
    await fs.rm(dir, { recursive: true, force: true })
  }
})

console.log('[smoke] 11) 0.3.0 编码细化：-scale 与编码 flag 门控')
await test('整屏默认 -scale 0.5、窗口默认 1；不支持编码 flag 时一个都不下发（进程照常起）', async () => {
  const dir = await workdir('scale')
  const argvLog = path.join(dir, 'argv.log')
  process.env.FAKE_X11VNC_ARGV_LOG = argvLog
  delete process.env.FAKE_X11VNC_OPTS
  const cfg = {
    vncBinary: fakeVnc, display: 'test-host:0', stateDir: dir,
    auditLog: path.join(dir, 'audit.log'), emptyStopMs: 0, reconnectGraceMs: 100_000,
  }
  const fake = fakeWindows()
  const service = new DesktopStreamService({
    cfg, readSettings: () => SETTINGS_DEFAULTS, version: '0.0.0-test', windows: fake.probe,
  })
  try {
    const started = await service.start(true, { kind: 'screen' }, { loopback: true })
    assert.equal(started.running, true, '不支持编码 flag 的 x11vnc 必须照常能起（否则整条串流废掉）')
    assert.equal(started.effective.scale, 0.5, '整屏默认档位 0.5')
    assert.equal(started.effective.encoderFlags, false)
    const argv = JSON.parse((await fs.readFile(argvLog, 'utf8')).trim().split('\n')[0])
    assert.equal(argv[argv.indexOf('-scale') + 1], '0.5', '整屏必须按 0.5 缩放（像素量与带宽约 1/4）')
    for (const flag of ['-encodings', '-quality', '-compress']) {
      assert.equal(argv.includes(flag), false, `探测到不支持时不得下发 ${flag}（x11vnc 会直接退出）`)
    }

    const windowed = await service.start(true, { kind: 'window', windowId: '801' }, { loopback: true })
    assert.equal(windowed.effective.scale, 1, '窗口模式默认 1（窗口本来就小）')
    const last = JSON.parse((await fs.readFile(argvLog, 'utf8')).trim().split('\n').at(-1))
    assert.equal(last[last.indexOf('-scale') + 1], '1')
  } finally {
    await service.dispose()
    await fs.rm(dir, { recursive: true, force: true })
  }
})

await test('x11vnc 支持编码 flag 时三个一起下发（-encodings tight + quality/compress 随档位）', async () => {
  const dir = await workdir('encflags')
  const argvLog = path.join(dir, 'argv.log')
  process.env.FAKE_X11VNC_ARGV_LOG = argvLog
  process.env.FAKE_X11VNC_OPTS = '-display -rfbport -localhost -scale -speeds -encodings -quality -compress'
  const cfg = {
    vncBinary: fakeVnc, display: 'test-host:0', stateDir: dir,
    auditLog: path.join(dir, 'audit.log'), emptyStopMs: 0, reconnectGraceMs: 100_000,
  }
  const settings = { ...SETTINGS_DEFAULTS, quality: 'low' }
  const service = new DesktopStreamService({ cfg, readSettings: () => settings, version: '0.0.0-test' })
  try {
    const started = await service.start(true, { kind: 'screen' }, { loopback: true })
    assert.equal(started.effective.encoderFlags, true, '替身声明支持 → 应当下发编码 flag')
    const argv = JSON.parse((await fs.readFile(argvLog, 'utf8')).trim().split('\n')[0])
    assert.equal(argv[argv.indexOf('-encodings') + 1], 'tight')
    assert.equal(argv[argv.indexOf('-quality') + 1], '4', 'low 档 JPEG 质量 4')
    assert.equal(argv[argv.indexOf('-compress') + 1], '6', 'low 档压缩级别 6')
    assert.equal(argv[argv.indexOf('-speeds') + 1], '0.4')
  } finally {
    delete process.env.FAKE_X11VNC_OPTS
    await service.dispose()
    await fs.rm(dir, { recursive: true, force: true })
  }
})

console.log('[smoke] 12) 远程自动降档 · 会话覆盖（POST /session）')
await test('非回环来源自动降档一次；回环不降；autoDowngrade=false 可关', async () => {
  const dir = await workdir('downgrade')
  process.env.FAKE_X11VNC_ARGV_LOG = path.join(dir, 'argv.log')
  const cfg = {
    vncBinary: fakeVnc, display: 'test-host:0', stateDir: dir,
    auditLog: path.join(dir, 'audit.log'), emptyStopMs: 0, reconnectGraceMs: 100_000,
  }
  let settings = { ...SETTINGS_DEFAULTS, allowLan: true }
  const service = new DesktopStreamService({ cfg, readSettings: () => settings, version: '0.0.0-test' })
  const host = await startHost({ service, settings: () => settings, rejection: undefined })
  try {

    const local = await rawPost(host.base, '/api/desktop-stream/start', { viewOnly: true })
    assert.equal(local.body.effective.frameRate, 12)
    assert.equal(local.body.effective.quality, 'balanced')
    assert.equal(local.body.effective.scale, 0.5)
    assert.equal(local.body.effective.autoDowngraded, false)
    assert.equal(local.body.effective.source, 'loopback')

    const remote = await rawPost(host.base, '/api/desktop-stream/start', { viewOnly: true }, { host: 'remote.example.com' })
    assert.equal(remote.status, 200)
    assert.equal(remote.body.effective.frameRate, 8, '远程帧率 12→8')
    assert.equal(remote.body.effective.quality, 'low', 'balanced→low')
    assert.equal(remote.body.effective.scale, 0.5, '0.5×0.75 = 0.375 → 吸附最低档 0.5')
    assert.equal(remote.body.effective.autoDowngraded, true)
    assert.equal(remote.body.effective.source, 'remote')
    assert.ok(
      remote.body.notices.some((line) => /已按远程访问自动降档/.test(line)),
      '工具栏/状态里要能看到降档原因',
    )

    settings = { ...settings, autoDowngrade: false }
    const off = await rawPost(host.base, '/api/desktop-stream/start', { viewOnly: true }, { host: 'remote.example.com' })
    assert.equal(off.body.effective.autoDowngraded, false)
    assert.equal(off.body.effective.frameRate, 12)
    assert.equal(off.body.effective.scale, 0.5)
  } finally {
    await host.close()
    await service.dispose()
    await fs.rm(dir, { recursive: true, force: true })
  }
})

console.log('[smoke] 13) 0.3.1 运行期网络自适应（注入弱网 → 降一档；恢复 → 升回设置值；手动选档 → 锁定）')
await test('连续弱窗降一档只重启一次、恢复后升回设置默认档、手动选档后 60s 内不再自动改', async () => {
  const dir = await workdir('adapt')
  const argvLog = path.join(dir, 'argv.log')
  process.env.FAKE_X11VNC_ARGV_LOG = argvLog

  const tuning = {
    sampleMs: 120, windowMs: 360, cooldownMs: 600, lockMs: 60_000,
    downWindows: 2, upWindows: 3,
    rttWeakMs: 220, rttSurplusMs: 100, frameWeakMs: 400, frameSurplusMs: 120, bandwidthSurplusKBps: 600,
  }
  const cfg = {
    vncBinary: fakeVnc, display: 'test-host:0', stateDir: dir,
    auditLog: path.join(dir, 'audit.log'), emptyStopMs: 0, reconnectGraceMs: 100_000,
    adapt: tuning, adaptInject: true,
  }

  const settings = () => ({ ...SETTINGS_DEFAULTS, streamScale: 0.75 })
  const service = new DesktopStreamService({
    cfg, readSettings: settings, version: '0.0.0-test', adaptTuning: tuning, windows: fakeWindows().probe,
  })
  const host = await startHost({ service, settings, rejection: undefined })

  const attachClient = async () => {
    const socket = new WebSocket(`${host.wsBase}/api/desktop-stream/ws`)
    socket.binaryType = 'arraybuffer'
    socket.addEventListener('message', () => {  })
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true })
      socket.addEventListener('error', () => { reject(new Error('WS 升级失败')) }, { once: true })
    })
    await waitFor(async () => (await service.status()).clients.length === 1, 4000, '客户端在册')
    return socket
  }

  const inject = async (sample) => {
    const response = await fetch(`${host.base}/api/desktop-stream/adapt`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ inject: sample }),
    })
    assert.equal(response.status, 200, `注入失败：${await response.text()}`)
  }

  const auditCount = async (action) => (await readAudit(cfg.auditLog)).filter((entry) => entry.action === action).length

  const adaptSteps = async () => (await readAudit(cfg.auditLog))
    .filter((entry) => entry.action === 'adapt' && /^(降档|升档)/.test(String(entry.detail))).length

  const spawnCount = async () => {
    try {
      return (await fs.readFile(argvLog, 'utf8')).trim().split('\n').filter((line) => line !== '').length
    } catch {
      return 0
    }
  }

  try {

    const started = await service.start(true, { kind: 'screen' }, { loopback: true })
    assert.equal(started.running, true)
    assert.equal(started.effective.scale, 0.75, '初始按设置值 0.75×')
    assert.equal(started.effective.frameRate, 12)
    assert.equal(started.adapt.enabled, true, 'autoAdapt 默认开')
    assert.equal(started.adapt.level, null)
    assert.equal(started.adapt.ceiling, 'smooth', '设置 0.75× 的自动上限就是流畅（0.5×）')
    assert.deepEqual(started.targetGeometry, { width: 1920, height: 1080, source: 'screen' }, '几何来自探测（分辨率文案按它换算）')
    assert.equal(await spawnCount(), 1)

    let socket = await attachClient()

    await inject({ rttMs: 900, bandwidthKBps: 20, frameLatencyMs: 30 })
    await waitFor(async () => (await service.status()).adapt.level === 0, 8000, '自动降到流畅档')
    const dropped = await service.status()
    assert.equal(dropped.effective.scale, 0.5, '生效缩放必须真的变成 0.5')
    assert.equal(dropped.effective.frameRate, 8)
    assert.equal(dropped.effective.quality, 'low')
    assert.equal(dropped.adapt.preset, 'smooth')
    assert.match(String(dropped.adapt.reason), /网络偏弱，已自动降为/)
    assert.equal(dropped.target.kind, 'screen', '调档不换目标')

    const adaptedArgv = JSON.parse((await fs.readFile(argvLog, 'utf8')).trim().split('\n').at(-1))
    assert.equal(adaptedArgv[adaptedArgv.indexOf('-scale') + 1], '0.5')
    assert.equal(adaptedArgv[adaptedArgv.indexOf('-wait') + 1], '125', '8fps → -wait 125ms')
    assert.equal(adaptedArgv[adaptedArgv.indexOf('-speeds') + 1], '0.4', 'low 画质 → -speeds 0.4')
    assert.equal(await spawnCount(), 2, '降一档只重启一次（不是 scale/fps/quality 各重启一次）')
    assert.equal(await auditCount('restart'), 1, '审计里 restart 恰好 1 条')
    assert.equal(await adaptSteps(), 1, '审计里「降档」恰好 1 条')

    socket = await attachClient()
    await inject({ rttMs: 30, bandwidthKBps: 40, frameLatencyMs: 5 })
    await waitFor(async () => (await service.status()).adapt.level === null, 12_000, '自动升回设置默认档')
    const recovered = await service.status()
    assert.equal(recovered.effective.scale, 0.75, '升档不越过设置默认档（仍是 0.75×）')
    assert.equal(recovered.effective.frameRate, 12)
    assert.match(String(recovered.adapt.reason), /网络恢复/)
    assert.equal(await spawnCount(), 3, '升一档同样只重启一次')
    assert.equal(await auditCount('restart'), 2)

    socket = await attachClient()
    const manual = await (await fetch(`${host.base}/api/desktop-stream/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ preset: 'balanced' }),
    })).json()
    assert.equal(manual.effective.scale, 0.75)
    assert.equal(manual.session.manual, true)
    assert.equal(manual.adapt.locked, true, '手动选档后必须锁定自适应')
    assert.ok(manual.adapt.remainingLockMs > 55_000, `锁定剩余应接近 60s，实际 ${manual.adapt.remainingLockMs}`)
    assert.match(String(manual.adapt.reason), /已锁定，\d+ 秒后恢复自适应/)
    const spawnAfterManual = await spawnCount()

    await inject({ rttMs: 1200, bandwidthKBps: 10, frameLatencyMs: 900 })

    await new Promise((resolve) => { setTimeout(resolve, 2200) })
    const locked = await service.status()
    assert.equal(locked.adapt.locked, true)
    assert.equal(await spawnCount(), spawnAfterManual, '锁定期内不许有任何额外重启')
    assert.equal(locked.effective.scale, 0.75, '仍是用户手动选的档位')

    const unlocked = await (await fetch(`${host.base}/api/desktop-stream/session`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ unlock: true }),
    })).json()
    assert.equal(unlocked.adapt.locked, false, '「恢复自适应」必须立刻解锁')
    assert.equal(unlocked.session.manual, true, '解锁不改用户手动选的档位（只是允许自适应再调）')

    socket.close()
    await waitFor(async () => (await service.status()).clients.length === 0, 4000, '客户端注销')
  } finally {
    delete process.env.FAKE_X11VNC_ARGV_LOG
    await host.close()
    await service.dispose()
    await fs.rm(dir, { recursive: true, force: true })
  }
})

console.log('[smoke] 14) H.264（流畅）通道：鉴权 / 起流推帧 / 崩溃自愈 / 窗口重建 / 切通道')

function rawUpgrade(base, pathname, hostHeader) {
  const url = new URL(base)
  return new Promise((resolve, reject) => {
    const socket = net.connect({ port: Number(url.port), host: url.hostname }, () => {
      socket.write(
        `GET ${pathname} HTTP/1.1\r\nHost: ${hostHeader}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n`
        + 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n',
      )
    })
    let buffer = ''
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(buffer.split('\r\n')[0] ?? '')
    }
    socket.on('data', (chunk) => { buffer += chunk.toString('latin1') })
    socket.on('error', (error) => { if (!settled) { settled = true; reject(error) } })
    socket.on('close', done)
    setTimeout(done, 3000)
  })
}

function h264Service(dir, options = {}) {
  const cfg = {
    vncBinary: fakeVnc, display: 'test-host:0', stateDir: dir,
    auditLog: path.join(dir, 'audit.log'), emptyStopMs: 0, reconnectGraceMs: 300,
  }

  const geometry = { value: { x: 100, y: 200, width: 800, height: 600 } }
  const windows = {
    list: async () => ({ available: true, tool: { xdotool: true, xprop: false }, windows: [], likelySelfCount: 0 }),
    exists: async () => true,
    title: async () => 'FAKE-WINDOW',
    available: () => true,
    unavailable: () => undefined,
    geometry: async () => geometry.value,
  }
  const display = {
    geometry: async () => ({ width: 1920, height: 1080 }),
    region: async () => ({ x: 0, y: 0, width: 1920, height: 1080 }),
  }
  const service = new DesktopStreamService({
    cfg,
    readSettings: options.settings ?? (() => SETTINGS_DEFAULTS),
    version: '0.0.0-test',
    windows,
    display,

    h264WatchMs: 150,

    ffmpeg: { path: process.execPath, argvPrefix: [fakeFfmpeg], skipProbe: true },

    ...(options.inputExec === undefined ? {} : { inputExec: options.inputExec }),
    ...(options.inputTooling === undefined ? {} : { inputTooling: options.inputTooling }),
  })
  return { service, cfg, geometry }
}

async function openH264(host, query) {
  const socket = new WebSocket(`${host.wsBase}/api/desktop-stream/h264${query}`)
  socket.binaryType = 'arraybuffer'
  const texts = []
  const frames = []
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', () => { reject(new Error('H.264 WS 升级失败')) }, { once: true })
    setTimeout(() => { reject(new Error('H.264 WS 升级超时')) }, 5000)
  })
  socket.addEventListener('message', (event) => {
    if (typeof event.data === 'string') {
      try {
        texts.push(JSON.parse(event.data))
      } catch {
        texts.push({ type: 'unparsable', raw: event.data })
      }
      return
    }
    frames.push(Buffer.from(event.data))
  })
  return { socket, texts, frames }
}

await test('WS /h264：未登录 401 由 webserver 拒绝 / 非回环 Host 403 / 非法 windowId 400 都在升级前拒掉', async () => {
  const dir = await workdir('h264-auth')
  const { service, cfg } = h264Service(dir)
  try {

    const deniedHost = await startHost({ service, settings: () => SETTINGS_DEFAULTS, rejection: 401 })
    const outcome = await new Promise((resolve) => {
      const socket = new WebSocket(`${deniedHost.wsBase}/api/desktop-stream/h264?screen=1`)
      socket.addEventListener('open', () => { resolve('opened') })
      socket.addEventListener('error', () => { resolve('rejected') })
      setTimeout(() => { resolve('timeout') }, 3000)
    })
    assert.equal(outcome, 'rejected', '未登录时 H.264 升级必须失败')
    await deniedHost.close()
    assert.equal((await readAudit(cfg.auditLog)).some((entry) => entry.action === 'auth-reject'), false)

    const host = await startHost({ service, settings: () => SETTINGS_DEFAULTS, rejection: undefined })
    const forbidden = await rawUpgrade(host.wsBase, '/api/desktop-stream/h264?screen=1', 'remote.example.com')
    assert.match(forbidden, /^HTTP\/1\.1 403/, `非回环来源必须 403，实际：${forbidden}`)
    await waitFor(async () => (await readAudit(cfg.auditLog)).some(
      (entry) => entry.action === 'lan-reject' && String(entry.detail).startsWith('ws-h264'),
    ), 4000, 'ws-h264 lan-reject 审计')

    const bad = await rawUpgrade(host.wsBase, '/api/desktop-stream/h264?windowId=801%20-viewonly', '127.0.0.1')
    assert.match(bad, /^HTTP\/1\.1 400/, `非法 windowId 必须 400，实际：${bad}`)
    await host.close()
    assert.equal((await service.status()).h264.running, false, '被拒的升级不许留下 ffmpeg')
  } finally {
    await service.dispose()
    await fs.rm(dir, { recursive: true, force: true })
  }
})

await test('H.264：ready 带 codec/SPS/PPS/几何，二进制帧是 Annex B，断开即停流（进程立刻退出）', async () => {
  const dir = await workdir('h264-stream')
  const argvLog = path.join(dir, 'argv.log')
  process.env.FAKE_FFMPEG_ARGV_LOG = argvLog
  const { service, cfg } = h264Service(dir)
  const host = await startHost({ service, settings: () => SETTINGS_DEFAULTS, rejection: undefined })
  try {
    const client = await openH264(host, '?windowId=424242')
    await waitFor(() => client.texts.some((entry) => entry.type === 'ready'), 5000, '收到 ready')
    const ready = client.texts.find((entry) => entry.type === 'ready')
    assert.equal(ready.codec, 'avc1.64001E', 'codec 必须从真实 SPS 推出来')
    assert.deepEqual(ready.geometry, { x: 100, y: 200, width: 800, height: 600 }, '窗口模式抓的是窗口那一块')
    assert.equal(ready.target, 'window')
    assert.ok(ready.sps.length > 0 && ready.pps.length > 0, 'ready 必须带参数集（解码器重启要用）')
    assert.equal(ready.fps, 60, '默认 60fps')

    await waitFor(() => client.frames.length >= 3, 5000, '至少 3 帧')
    assert.equal(client.frames[0][0], 0x44, '二进制帧魔数')
    assert.equal(client.frames[0][1], 1, '协议版本')
    assert.equal(client.frames[0][2] & 0x01, 0x01, '第一帧必须是关键帧')
    assert.deepEqual([...client.frames[0].subarray(11, 15)], [0, 0, 0, 1], '载荷是 Annex B（4 字节 start code）')
    assert.ok(client.frames[0].readBigUInt64BE(3) >= 0n)

    const status = await service.status()
    assert.equal(status.h264.running, true)
    assert.equal(status.h264.preset, 'veryfast')
    assert.deepEqual(status.h264.geometry, { x: 100, y: 200, width: 800, height: 600 })
    const pid = status.h264.pid
    assert.equal(typeof pid, 'number')

    const firstArgv = JSON.parse((await fs.readFile(argvLog, 'utf8')).trim().split('\n')[0]).argv
    assert.ok(firstArgv.includes('-video_size'))
    assert.equal(firstArgv[firstArgv.indexOf('-video_size') + 1], '800x600')
    assert.ok(firstArgv.includes('test-host:0.0+100,200'), `输入串必须是 display+偏移，实际：${firstArgv.join(' ')}`)
    assert.ok(firstArgv.includes('libx264'))
    assert.equal(firstArgv.some((value) => value.includes('424242')), false, '窗口 id 绝不许进 argv')

    client.socket.close()
    await waitFor(async () => (await service.status()).h264.running === false, 6000, 'ffmpeg 已停')
    await waitFor(async () => {
      let alive = true
      try {
        process.kill(pid, 0)
      } catch {
        alive = false
      }
      return alive === false
    }, 4000, 'ffmpeg 进程真的退出了')
    const audit = await readAudit(cfg.auditLog)
    assert.ok(audit.some((entry) => entry.action === 'start' && String(entry.detail).includes('channel=h264')))
    assert.ok(audit.some((entry) => entry.action === 'stop' && String(entry.detail).includes('channel=h264')))
    assert.ok(audit.some((entry) => entry.action === 'disconnect' && String(entry.detail).includes('channel=h264')))
  } finally {
    delete process.env.FAKE_FFMPEG_ARGV_LOG
    await host.close()
    await service.dispose()
    await fs.rm(dir, { recursive: true, force: true })
  }
})

await test('H.264：ffmpeg 崩溃 → 自动重启并继续出帧（审计 crash + restart，客户端不重连）', async () => {
  const dir = await workdir('h264-crash')
  process.env.FAKE_FFMPEG_CRASH_ONCE = path.join(dir, 'crash.once')
  const { service, cfg } = h264Service(dir)
  const host = await startHost({ service, settings: () => SETTINGS_DEFAULTS, rejection: undefined })
  try {
    const client = await openH264(host, '?windowId=424242')

    await waitFor(() => client.texts.filter((entry) => entry.type === 'ready').length >= 2, 12_000, '重启后重新收到 ready')
    assert.ok(
      client.texts.some((entry) => entry.type === 'error' && /自动重启/.test(String(entry.message))),
      '崩溃必须给客户端一条非致命 error 文案',
    )
    const beforeRestart = client.frames.length
    await waitFor(() => client.frames.length > beforeRestart + 2, 8000, '重启后继续出帧')
    await waitFor(async () => {
      const audit = await readAudit(cfg.auditLog)
      return audit.some((entry) => entry.action === 'crash')
        && audit.some((entry) => entry.action === 'restart' && String(entry.detail).includes('崩溃自愈'))
    }, 6000, 'crash + restart 审计')
    const status = await service.status()
    assert.equal(status.h264.running, true, '自愈后必须继续在跑')
    assert.ok(status.h264.restarts >= 1)
    client.socket.close()
    await waitFor(async () => (await service.status()).h264.running === false, 6000, '断开后停流')
  } finally {
    delete process.env.FAKE_FFMPEG_CRASH_ONCE
    await host.close()
    await service.dispose()
    await fs.rm(dir, { recursive: true, force: true })
  }
})

await test('H.264：目标窗口移动/缩放 → 1s 轮询后重建抓取（argv 的 -video_size 跟着变）', async () => {
  const dir = await workdir('h264-move')
  const argvLog = path.join(dir, 'argv.log')
  process.env.FAKE_FFMPEG_ARGV_LOG = argvLog
  const { service, cfg, geometry } = h264Service(dir)
  const host = await startHost({ service, settings: () => SETTINGS_DEFAULTS, rejection: undefined })
  try {
    const client = await openH264(host, '?windowId=424242')
    await waitFor(() => client.texts.some((entry) => entry.type === 'ready'), 5000, '首次 ready')

    geometry.value = { x: 300, y: 400, width: 1000, height: 700 }
    await waitFor(async () => {
      const lines = (await fs.readFile(argvLog, 'utf8')).trim().split('\n')
      if (lines.length < 2) return false
      const latest = JSON.parse(lines.at(-1)).argv
      return latest[latest.indexOf('-video_size') + 1] === '1000x680' && latest.includes('test-host:0.0+300,400')
    }, 12_000, '重建后 argv 带上新几何')
    await waitFor(() => client.texts.some((entry) => entry.type === 'restart' && entry.reason === 'window-moved'), 6000, 'restart 消息')

    await waitFor(async () => (await readAudit(cfg.auditLog)).some(
      (entry) => entry.action === 'restart' && String(entry.detail).includes('window-moved'),
    ), 6000, 'window-moved 审计')
    client.socket.close()
    await waitFor(async () => (await service.status()).h264.running === false, 6000, '断开后停流')
  } finally {
    delete process.env.FAKE_FFMPEG_ARGV_LOG
    await host.close()
    await service.dispose()
    await fs.rm(dir, { recursive: true, force: true })
  }
})

await test('切通道：起 H.264 前停掉 x11vnc，并写 channel-switch 审计（保留目标窗口）', async () => {
  const dir = await workdir('h264-switch')
  const { service, cfg } = h264Service(dir)
  const host = await startHost({ service, settings: () => SETTINGS_DEFAULTS, rejection: undefined })
  try {

    const started = await service.start(true, { kind: 'window', windowId: '424242' })
    assert.equal(started.running, true)
    assert.equal(service.vnc.snapshot().running, true)

    const client = await openH264(host, '?windowId=424242')
    await waitFor(() => client.texts.some((entry) => entry.type === 'ready'), 6000, 'H.264 ready')

    await waitFor(async () => service.vnc.snapshot().running === false, 6000, 'x11vnc 已停')
    const audit = await readAudit(cfg.auditLog)
    assert.ok(
      audit.some((entry) => entry.action === 'channel-switch' && String(entry.detail).startsWith('vnc → h264')),
      '必须写一条 channel-switch 审计',
    )

    const status = await service.status()
    assert.equal(status.target.kind, 'window')
    assert.equal(status.target.windowId, '424242')

    await service.start(true, { kind: 'window', windowId: '424242' })
    await waitFor(async () => (await service.status()).h264.running === false, 6000, 'H.264 已停')
    await waitFor(async () => (await readAudit(cfg.auditLog)).some(
      (entry) => entry.action === 'channel-switch' && String(entry.detail).startsWith('h264 → vnc'),
    ), 5000, 'h264 → vnc 审计')
    await waitFor(async () => (await service.status()).h264.running === false, 6000, '断开后停流')
  } finally {
    await host.close()
    await service.dispose()
    await fs.rm(dir, { recursive: true, force: true })
  }
})

await test('H.264：缺 ffmpeg（探测不到 libx264/x11grab）→ 升级 503 + 状态给可操作文案，VNC 通道不受影响', async () => {
  const dir = await workdir('h264-missing')
  const cfg = {
    vncBinary: fakeVnc, display: 'test-host:0', stateDir: dir,
    auditLog: path.join(dir, 'audit.log'), emptyStopMs: 0, reconnectGraceMs: 300,
  }

  const service = new DesktopStreamService({
    cfg,
    readSettings: () => SETTINGS_DEFAULTS,
    version: '0.0.0-test',
    ffmpeg: { binary: '/bin/echo', skipProbe: false },
  })
  const host = await startHost({ service, settings: () => SETTINGS_DEFAULTS, rejection: undefined })
  try {
    const status = await service.status()
    assert.equal(status.h264.available, false, '缺 libx264 时 H.264 通道必须标记不可用')
    assert.ok(String(status.h264.reason ?? '').length > 0, '必须给原因')
    assert.ok(String(status.h264.hint ?? '').length > 0, '必须给可操作建议')
    const line = await rawUpgrade(host.wsBase, '/api/desktop-stream/h264?screen=1', '127.0.0.1')
    assert.match(line, /^HTTP\/1\.1 503/, `通道不可用时升级必须 503，实际：${line}`)

    const vnc = await service.start(true)
    assert.equal(vnc.started, true)
    await service.stop('test')
  } finally {
    await host.close()
    await service.dispose()
    await fs.rm(dir, { recursive: true, force: true })
  }
})

console.log('[smoke] 15) 0.4.1 H.264 通道的控制面（输入注入：准入 / 注入安全 / 审计 / 心跳）')

await test('只读模式的 H.264 通道：/input-event 一律 409，且**真的没有任何注入**', async () => {
  const dir = await workdir('input-readonly')
  const execCalls = []
  const { service, cfg } = h264Service(dir, {
    inputExec: (file, argv) => { execCalls.push({ file, argv }) },
    inputTooling: { xdotool: '/usr/bin/xdotool' },
  })
  const host = await startHost({ service, settings: () => SETTINGS_DEFAULTS, rejection: undefined })
  try {

    const client = await openH264(host, '?windowId=424242')
    await waitFor(() => client.texts.some((entry) => entry.type === 'ready'), 6000, 'ready')
    await waitFor(() => client.texts.some((entry) => entry.type === 'control'), 4000, 'control 状态消息')
    const control = client.texts.find((entry) => entry.type === 'control')
    assert.equal(control.viewOnly, true, '只读连接必须收到 viewOnly=true')

    const denied = await rawPost(host.base, '/api/desktop-stream/input-event', { events: [{ type: 'move', x: 200, y: 300 }] })
    assert.equal(denied.status, 409, '只读模式必须 409（不许静默忽略）')
    assert.match(String(denied.body.error), /不是控制模式/)
    assert.ok(String(denied.body.hint).length > 0, '必须给可操作建议')
    assert.deepEqual(execCalls, [], '只读模式必须**一个 xdotool 都不跑**')
    const status = await service.status()
    assert.equal(status.viewOnly, true)
    assert.equal(status.channel, 'h264')
    assert.equal(status.input.active, false)
    assert.deepEqual(status.input.counters, { moves: 0, clicks: 0, keys: 0, dropped: 0, coalesced: 0, rejected: 0 })
    client.socket.close()
    await waitFor(async () => (await service.status()).h264.running === false, 6000, '断开后停流')
  } finally {
    await host.close()
    await service.dispose()
    await fs.rm(dir, { recursive: true, force: true })
  }
})

await test('控制模式：control=1 → 注入按 argv 落地；非法输入 400；审计只有数量没有按键内容', async () => {
  const dir = await workdir('input-control')
  const execCalls = []
  const { service, cfg } = h264Service(dir, {
    inputExec: (file, argv) => { execCalls.push({ file, argv }) },
    inputTooling: { xdotool: '/usr/bin/xdotool' },
  })
  const host = await startHost({ service, settings: () => SETTINGS_DEFAULTS, rejection: undefined })
  try {
    const client = await openH264(host, '?windowId=424242&control=1')
    await waitFor(() => client.texts.some((entry) => entry.type === 'ready'), 6000, 'ready')
    await waitFor(() => client.texts.some((entry) => entry.type === 'control' && entry.viewOnly === false), 5000, 'control 状态=控制中')
    const status = await service.status()
    assert.equal(status.viewOnly, false, '控制模式下 viewOnly 必须是 false')
    assert.equal(status.controllable, true)
    assert.equal(status.input.active, true)

    const accepted = await rawPost(host.base, '/api/desktop-stream/input-event', {
      events: [
        { type: 'move', x: 300, y: 400 },
        { type: 'button', action: 'down', button: 1 },
        { type: 'button', action: 'up', button: 1 },
        { type: 'key', action: 'press', keysym: 'Return' },
      ],
    })
    assert.equal(accepted.status, 200)
    assert.equal(accepted.body.ok, true)
    assert.ok(accepted.body.accepted >= 3, `accepted 至少 3（实际 ${accepted.body.accepted}）`)

    await waitFor(() => execCalls.some((call) => call.argv[0] === 'mousemove'), 2000, 'mousemove 注入')
    const argvList = execCalls.map((call) => call.argv)
    assert.deepEqual(argvList.find((argv) => argv[0] === 'mousemove'), ['mousemove', '--sync', '300', '400'])
    assert.deepEqual(argvList.find((argv) => argv[0] === 'mousedown'), ['mousedown', '1'])
    assert.deepEqual(argvList.find((argv) => argv[0] === 'mouseup'), ['mouseup', '1'])
    assert.deepEqual(argvList.find((argv) => argv[0] === 'key'), ['key', 'Return'])
    assert.equal(execCalls.every((call) => call.file === '/usr/bin/xdotool'), true, '注入只跑 xdotool')

    const before = execCalls.length
    for (const keysym of ['a; rm -rf /', '$(id)', '`id`', 'Return && touch /tmp/x', 'F1']) {
      const bad = await rawPost(host.base, '/api/desktop-stream/input-event', { type: 'key', action: 'press', keysym })
      assert.equal(bad.status, 400, `${keysym} 必须 400`)
      assert.match(String(bad.body.error), /白名单/)
    }
    const badShape = await rawPost(host.base, '/api/desktop-stream/input-event', {
      events: [{ type: 'move', x: 1, y: 1, shell: 'sh -c id' }],
    })
    assert.equal(badShape.status, 400)
    assert.equal(execCalls.length, before, '非法请求不许产生任何注入')

    const outOfBounds = await rawPost(host.base, '/api/desktop-stream/input-event', { type: 'move', x: 5, y: 5 })
    assert.equal(outOfBounds.status, 200, '越界是"丢弃并计数"，不是 400')
    await new Promise((resolve) => { setTimeout(resolve, 60) })
    const afterOob = await service.status()
    assert.equal(afterOob.input.counters.rejected >= 1, true, '越界必须计数')

    client.socket.close()
    await waitFor(async () => {
      const audit = await readAudit(cfg.auditLog)
      return audit.some((entry) => entry.action === 'input-control' && String(entry.detail).startsWith('stop '))
    }, 6000, 'input-control stop 审计')
    const audit = await readAudit(cfg.auditLog)
    const start = audit.find((entry) => entry.action === 'input-control' && String(entry.detail).startsWith('start '))
    const stop = audit.find((entry) => entry.action === 'input-control' && String(entry.detail).startsWith('stop '))
    assert.ok(start !== undefined && stop !== undefined, '必须有控制会话的开始与结束审计')
    assert.match(String(start.detail), /channel=h264/)
    assert.match(String(stop.detail), /moves=\d+ clicks=\d+ keys=\d+ dropped=\d+ coalesced=\d+ rejected=\d+/)
    for (const entry of audit) {
      const text = String(entry.detail ?? '')
      for (const secret of ['Return', 'keysym', 'Control_L', 'rm -rf']) {
        assert.equal(text.includes(secret), false, `审计里不许出现按键内容（命中 ${secret}）：${text}`)
      }
    }
    await waitFor(async () => (await service.status()).h264.running === false, 6000, '断开后停流')
  } finally {
    await host.close()
    await service.dispose()
    await fs.rm(dir, { recursive: true, force: true })
  }
})

await test('切通道保留控制模式：VNC 控制 → H.264 仍是控制，反向也保留', async () => {
  const dir = await workdir('input-switch')
  const execCalls = []
  const { service } = h264Service(dir, {
    inputExec: (file, argv) => { execCalls.push({ file, argv }) },
    inputTooling: { xdotool: '/usr/bin/xdotool' },
  })
  const host = await startHost({ service, settings: () => SETTINGS_DEFAULTS, rejection: undefined })
  try {

    const started = await service.start(false, { kind: 'window', windowId: '424242' })
    assert.equal(started.viewOnly, false)

    const client = await openH264(host, '?windowId=424242&control=1')
    await waitFor(() => client.texts.some((entry) => entry.type === 'control' && entry.viewOnly === false), 6000, 'h264 控制态')
    const status = await service.status()
    assert.equal(status.channel, 'h264')
    assert.equal(status.viewOnly, false, '切通道不许把用户踢回只读')
    const ok = await rawPost(host.base, '/api/desktop-stream/input-event', { type: 'button', action: 'click', button: 1 })
    assert.equal(ok.status, 200)

    client.socket.close()
    await waitFor(async () => (await service.status()).h264.running === false, 6000, 'h264 已停')
    const back = await service.start(true, { kind: 'window', windowId: '424242' })
    assert.equal(back.viewOnly, true)
    const denied = await rawPost(host.base, '/api/desktop-stream/input-event', { type: 'button', action: 'click', button: 1 })
    assert.equal(denied.status, 409, 'VNC 只读时注入入口必须 409')
    assert.match(String(denied.body.error), /串流未运行|不是控制模式/)
  } finally {
    await host.close()
    await service.dispose()
    await fs.rm(dir, { recursive: true, force: true })
  }
})

await test('「允许控制」关闭时请求 control=1：降级为只读 + 明确原因 + 409（不静默放行）', async () => {
  const dir = await workdir('input-deny')
  const execCalls = []
  const settings = () => ({ ...SETTINGS_DEFAULTS, allowControl: false })
  const { service } = h264Service(dir, {
    settings,
    inputExec: (file, argv) => { execCalls.push({ file, argv }) },
    inputTooling: { xdotool: '/usr/bin/xdotool' },
  })
  const host = await startHost({ service, settings, rejection: undefined })
  try {
    const client = await openH264(host, '?windowId=424242&control=1')
    await waitFor(() => client.texts.some((entry) => entry.type === 'control'), 6000, 'control 状态消息')
    const control = client.texts.find((entry) => entry.type === 'control')
    assert.equal(control.viewOnly, true, '设置关掉时不许放行控制')
    assert.match(String(control.reason), /允许控制/)
    const denied = await rawPost(host.base, '/api/desktop-stream/input-event', { type: 'button', action: 'click', button: 1 })
    assert.equal(denied.status, 409)
    assert.deepEqual(execCalls, [])
    client.socket.close()
    await waitFor(async () => (await service.status()).h264.running === false, 6000, '停流')
  } finally {
    await host.close()
    await service.dispose()
    await fs.rm(dir, { recursive: true, force: true })
  }
})

await test('心跳：客户端 ping → 宿主回 pong（隧道保活的应用层那一半）', async () => {
  const dir = await workdir('heartbeat')
  const { service } = h264Service(dir)
  const host = await startHost({ service, settings: () => SETTINGS_DEFAULTS, rejection: undefined })
  try {
    const client = await openH264(host, '?windowId=424242')
    await waitFor(() => client.texts.some((entry) => entry.type === 'ready'), 6000, 'ready')
    client.socket.send(JSON.stringify({ v: 1, type: 'ping' }))
    await waitFor(() => client.texts.some((entry) => entry.type === 'pong'), 4000, 'pong 回执')

    client.socket.send('not json at all')
    client.socket.send(JSON.stringify({ v: 1, type: 'exec', cmd: 'id' }))
    await waitFor(() => client.frames.length > 0, 4000, '坏消息之后照常出帧')
    client.socket.close()
    await waitFor(async () => (await service.status()).h264.running === false, 6000, '断开后停流')
  } finally {
    await host.close()
    await service.dispose()
    await fs.rm(dir, { recursive: true, force: true })
  }
})

console.log(`\n[smoke] 全部通过：${passed} 项`)
