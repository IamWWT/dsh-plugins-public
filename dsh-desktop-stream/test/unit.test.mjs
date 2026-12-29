#!/usr/bin/env node

import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import {
  acceptKey, FrameReader, encodeFrame, encodeBinary, encodeClose, negotiateHandshake, OPCODE,
  frameArgs, qualitySpeeds, mergeSettings, resolveConfig, isLoopbackAuthority, randomPassword,
  createAuditor, sourceIp, SETTINGS_DEFAULTS, SESSION_DEFAULTS, buildVncArgs, computeSameDisplaySelf, targetLabel,
  parseWindowIds, parseGeometryShell, parseWmClass, parseRootWindowId, isLikelySelf, normalizeWindows,
  validateWindowId, createWindowProbe, parseTarget, parseSessionPatch, XDOTOOL_MISSING,
  qualityArgs, snapScale, downgradeQuality, downgradeScale, resolveEffectiveSettings, streamKeyOf, STREAM_SCALES,
  PRESET_IDS, QUALITY_PRESETS, PRESET_INDEX, CLEAR_INDEX, presetById, presetIndexForScale, presetResolution,
  presetLabelText, presetOfParams, adaptRungs, ceilingIndexForScale, qualityRank,
  createAdaptState, decideAdaptation, summarizeSamples, classifyStats, withLock, clearLock,
  resolveAdaptTuning, DEFAULT_ADAPT_TUNING, ADAPT_CONFIG_DEFAULTS,
  parseAdaptPatch, parseDisplayGeometry, parseXdpyinfoDimensions,

  AnnexBSplitter, H264_PROTOCOL_VERSION, H264_MAX_DECODE_QUEUE, H264_FRAME_MAGIC, H264_PRESETS, H264_DEFAULTS,
  STREAM_CHANNELS, WS_H264_PATH, nalUnitType, isVclNal, firstMbInSlice, findStartCode, trimTrailingZeros,
  codecStringFromSps, encodeFrameMessage, decodeFrameMessage, encodeControlMessage, decodeControlMessage,
  decodeClientMessage, planFrameDelivery, mapCanvasPointToStream, normalizeGrabRegion, evenDown, grabInput,
  checkWebCodecs, bytesToBase64, base64ToBytes, buildH264Args, h264StreamKey, parseFfmpegCapabilities,
  parseH264Target, H264_MIN_FPS, H264_MAX_FPS,

  parseH264Control, parseInputBatch, buildXdotoolArgs, isAllowedKeysym, isShellSafeToken, keysymFromKey,
  wheelTicksFromDelta, isInsideRegion, INPUT_BUTTONS, KEY_SYMBOL_ALLOWED, INPUT_MAX_BATCH, INPUT_MAX_COORD,
  INPUT_MAX_EVENTS_PER_SEC, INPUT_MOVE_COALESCE_MS, InputInjector, emptyCounters,
  classifyResponse, gatewayMessage, READ_RETRY_PLAN, retryDelay, nextPollDelay, requestJson, GATEWAY_STATUS,
  H264_HEARTBEAT_MS, H264_HEARTBEAT_TIMEOUT_MS, isHeartbeatExpired, shouldSendHeartbeat,
} from '../lib/index.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')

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

function clientFrame(opcode, payload, { fin = true, mask = [1, 2, 3, 4] } = {}) {
  const length = payload.length
  const head = []
  head.push((fin ? 0x80 : 0x00) | opcode)
  if (length < 126) head.push(0x80 | length)
  else if (length < 65536) head.push(0x80 | 126, (length >> 8) & 0xff, length & 0xff)
  else {
    head.push(0x80 | 127, 0, 0, 0, 0, (length >>> 24) & 0xff, (length >> 16) & 0xff, (length >> 8) & 0xff, length & 0xff)
  }
  const masked = Buffer.alloc(length)
  for (let i = 0; i < length; i += 1) masked[i] = payload[i] ^ mask[i % 4]
  return Buffer.concat([Buffer.from(head), Buffer.from(mask), masked])
}

console.log('[unit] WebSocket 握手与帧编解码')
await test('acceptKey 命中 RFC 6455 官方样例', () => {
  assert.equal(acceptKey('dGhlIHNhbXBsZSBub25jZQ=='), 's3pPLMBiTxaQ9kYGzzhZRbK+xOo=')
})
await test('握手成功回 101 + Accept + 回显子协议', () => {
  const result = negotiateHandshake({
    method: 'GET',
    headers: {
      upgrade: 'websocket',
      'sec-websocket-version': '13',
      'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
      'sec-websocket-protocol': 'binary, base64',
    },
  })
  assert.equal(result.ok, true)
  assert.match(result.response, /^HTTP\/1\.1 101 Switching Protocols/)
  assert.match(result.response, /Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK\+xOo=/)
  assert.match(result.response, /Sec-WebSocket-Protocol: binary/)
})
await test('非 GET / 缺 key / 错版本都被拒', () => {
  assert.equal(negotiateHandshake({ method: 'POST', headers: {} }).ok, false)
  assert.equal(negotiateHandshake({ method: 'GET', headers: { upgrade: 'websocket', 'sec-websocket-version': '13' } }).status, 400)
  assert.equal(negotiateHandshake({ method: 'GET', headers: { upgrade: 'websocket', 'sec-websocket-version': '8', 'sec-websocket-key': 'x' } }).status, 426)
})
await test('服务端帧长度编码（<126 / 16 位 / 64 位）', () => {
  const small = encodeFrame(OPCODE.binary, Buffer.alloc(5, 7))
  assert.equal(small[1], 5)
  const mid = encodeBinary(Buffer.alloc(300, 1))
  assert.equal(mid[1], 126)
  assert.equal(mid.readUInt16BE(2), 300)
  const big = encodeBinary(Buffer.alloc(70000, 1))
  assert.equal(big[1], 127)
  assert.equal(Number(big.readBigUInt64BE(2)), 70000)
})
await test('解析掩码客户端帧（含 16 位长度与多处 TCP 分片）', () => {
  const payload = Buffer.from('hello-rfb')
  const frame = clientFrame(OPCODE.binary, payload)
  const reader = new FrameReader()
  assert.deepEqual(reader.push(frame.subarray(0, 3)), [])
  const frames = reader.push(frame.subarray(3))
  assert.equal(frames.length, 1)
  assert.equal(frames[0].opcode, OPCODE.binary)
  assert.equal(frames[0].payload.toString(), 'hello-rfb')

  const long = Buffer.alloc(400, 9)
  const longFrame = clientFrame(OPCODE.binary, long)
  const reader2 = new FrameReader()
  const parsed = reader2.push(longFrame)
  assert.equal(parsed.length, 1)
  assert.equal(parsed[0].payload.byteLength, 400)
})
await test('分片消息按 continuation 合并', () => {
  const reader = new FrameReader()
  const first = reader.push(clientFrame(OPCODE.binary, Buffer.from('ab'), { fin: false }))
  assert.deepEqual(first, [])
  const rest = reader.push(clientFrame(OPCODE.continuation, Buffer.from('cd'), { fin: true }))
  assert.equal(rest.length, 1)
  assert.equal(rest[0].payload.toString(), 'abcd')
})
await test('未掩码客户端帧被拒（协议违规 1002）', () => {
  const reader = new FrameReader()
  const unmasked = Buffer.from([0x82, 0x03, 0x61, 0x62, 0x63])
  assert.throws(() => reader.push(unmasked), /masked/)
})
await test('超大帧被拒（1009）', () => {
  const reader = new FrameReader(16)
  const payload = Buffer.alloc(64, 1)
  assert.throws(() => reader.push(clientFrame(OPCODE.binary, payload)), /too large/)
})
await test('close 帧编码带状态码', () => {
  const frame = encodeClose(1000, 'bye')
  assert.equal(frame[0] & 0x0f, OPCODE.close)
  assert.equal(frame.readUInt16BE(2), 1000)
})

console.log('[unit] 配置与参数映射')
await test('帧率映射到 -wait/-defer（夹在 20..200ms）', () => {
  assert.deepEqual(frameArgs(12), { wait: 83, defer: 30 })
  assert.deepEqual(frameArgs(1), { wait: 200, defer: 30 })
  assert.deepEqual(frameArgs(30), { wait: 33, defer: 17 })
  assert.deepEqual(frameArgs(999), { wait: 33, defer: 17 })
})
await test('画质档位 → -speeds', () => {
  assert.equal(qualitySpeeds('low'), '0.4')
  assert.equal(qualitySpeeds('balanced'), '0.7')
  assert.equal(qualitySpeeds('high'), '1.0')
})
await test('mergeSettings 收敛越界值与缺失键', () => {
  assert.deepEqual(mergeSettings(undefined), SETTINGS_DEFAULTS)
  const merged = mergeSettings({ frameRate: 999, quality: 'nope', allowLan: true, idleTimeoutMinutes: 0, auditRetain: 1 })
  assert.equal(merged.frameRate, 30)
  assert.equal(merged.quality, SETTINGS_DEFAULTS.quality)
  assert.equal(merged.allowLan, true)
  assert.equal(merged.idleTimeoutMinutes, 1)
  assert.equal(merged.auditRetain, 20)
})
await test('安全默认值：只读优先、局域网默认关闭、允许控制但需确认', () => {
  assert.equal(SETTINGS_DEFAULTS.allowLan, false)
  assert.equal(SETTINGS_DEFAULTS.allowControl, true)
  assert.equal(SETTINGS_DEFAULTS.idleTimeoutMinutes, 5)
})
await test('resolveConfig 用 DSH_HOME 推导审计路径、展开 ~', () => {
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = '/tmp/fake-dsh-home'
  try {
    const cfg = resolveConfig({ vncBinary: 'x11vnc', display: ':0' })
    assert.equal(cfg.auditLog, '/tmp/fake-dsh-home/desktop-stream/audit.log')
    assert.equal(cfg.display, ':0')
    const custom = resolveConfig({ stateDir: '~/my-stream' })
    assert.equal(custom.stateDir, path.join(os.homedir(), 'my-stream'))
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
  }
})
await test('回环判定（IPv4/IPv6/端口/域名）', () => {
  assert.equal(isLoopbackAuthority('127.0.0.1:3082'), true)
  assert.equal(isLoopbackAuthority('127.1.2.3'), true)
  assert.equal(isLoopbackAuthority('[::1]:3082'), true)
  assert.equal(isLoopbackAuthority('localhost:3082'), true)
  assert.equal(isLoopbackAuthority('remote.example.com'), false)
  assert.equal(isLoopbackAuthority('192.168.0.127:3082'), false)
  assert.equal(isLoopbackAuthority(undefined), false)
})
await test('随机口令 8 位且每次不同', () => {
  const first = randomPassword()
  assert.equal(first.length, 8)
  assert.match(first, /^[A-Za-z0-9]{8}$/)
  assert.notEqual(first, randomPassword())
})
await test('来源 IP 优先 Cloudflare 头', () => {
  assert.equal(sourceIp({ 'cf-connecting-ip': '1.2.3.4', 'x-forwarded-for': '9.9.9.9' }), '1.2.3.4')
  assert.equal(sourceIp({ 'x-forwarded-for': '9.9.9.9, 8.8.8.8' }), '9.9.9.9')
  assert.equal(sourceIp({}), undefined)
})

console.log('[unit] 窗口模式：窗口列表解析')
await test('parseWindowIds 只留十进制 id，去重且忽略噪声行', () => {
  const stdout = '476\n6370426\n\n 6370426 \nnot-a-number\n0x61347a\n125829183\n'
  assert.deepEqual(parseWindowIds(stdout), ['476', '6370426', '125829183'])
})
await test('parseGeometryShell 解析真实 --shell 输出（含负坐标）', () => {
  const sample = 'WINDOW=50333355\nX=69\nY=101\nWIDTH=1851\nHEIGHT=1016\nSCREEN=0\n'
  assert.deepEqual(parseGeometryShell(sample), { x: 69, y: 101, width: 1851, height: 1016 })
  const offset = 'WINDOW=6291464\nX=-100\nY=-100\nWIDTH=1\nHEIGHT=1\n'
  assert.deepEqual(parseGeometryShell(offset), { x: -100, y: -100, width: 1, height: 1 })
  assert.equal(parseGeometryShell('WINDOW=5\n'), undefined)
})
await test('parseWmClass 解析 xprop WM_CLASS（含 not found）', () => {
  assert.equal(parseWmClass('WM_CLASS(STRING) = "google-chrome", "Google-chrome"\n'), 'google-chrome / Google-chrome')
  assert.equal(parseWmClass('WM_CLASS:  not found.\n'), undefined)
  assert.equal(parseWmClass(''), undefined)
})
await test('parseRootWindowId 解析 root 窗口（root 不能当可选窗口）', () => {
  assert.equal(parseRootWindowId('xwininfo: Window id: 0x1dc (the root window) (has no name)\n'), '476')
  assert.equal(parseRootWindowId('nonsense'), undefined)
})
await test('isLikelySelf：浏览器/DSH 页面判为「我自己」，普通 App 不判', () => {
  assert.equal(isLikelySelf('Agent 平台 - Google Chrome'), true)
  assert.equal(isLikelySelf('随便什么标题', 'Navigator / firefox'), true)
  assert.equal(isLikelySelf('DSH 工作台'), true)
  assert.equal(isLikelySelf('Viewing 127.0.0.1:3082'), true)
  assert.equal(isLikelySelf('wwt@ubuntu: ~'), false)
  assert.equal(isLikelySelf('DBeaver 26.0.2 - veinmap.db', 'DBeaver / Dbeaver'), false)
})
await test('normalizeWindows 剔除 root/哨兵/噪声/无名窗口，likelySelf 排最后', () => {
  const raw = [
    { id: '476', title: '', geometry: { x: 0, y: 0, width: 1920, height: 1080 } },
    { id: '6291464', title: '', geometry: { x: -100, y: -100, width: 1, height: 1 } },
    { id: '6291472', title: 'mutter guard window', geometry: { x: 0, y: 0, width: 1920, height: 1080 } },
    { id: '700', title: '', geometry: { x: 0, y: 0, width: 800, height: 600 } },
    { id: '801', title: 'wwt@ubuntu: ~', class: 'xterm / XTerm', geometry: { x: 0, y: 0, width: 900, height: 500 } },
    { id: '802', title: 'Agent 平台 - Google Chrome', class: 'google-chrome / Google-chrome', geometry: { x: 69, y: 101, width: 1851, height: 1016 } },
    { id: '803', title: 'DBeaver 26.0.2', geometry: { x: 0, y: 0, width: 1400, height: 900 } },
  ]
  const out = normalizeWindows(raw, { rootId: '476' })
  assert.deepEqual(out.map((item) => item.id), ['803', '801', '802'], '非浏览器在前（面积降序），浏览器排最后')
  assert.equal(out[0].likelySelf, false)
  assert.equal(out[2].likelySelf, true)
  assert.equal(out.find((item) => item.id === '476'), undefined, 'root 必须剔除')
  assert.equal(out.find((item) => item.id === '6291464'), undefined, '1×1 哨兵窗口剔除')
  assert.equal(out.find((item) => item.id === '700'), undefined, '无标题无 class 的窗口剔除')
  assert.equal(out[1].title, 'wwt@ubuntu: ~')
})
await test('validateWindowId 只放行纯数字/0x，挡住 argv 注入', () => {
  assert.equal(validateWindowId('1234'), '1234')
  assert.equal(validateWindowId(1234), '1234')
  assert.equal(validateWindowId('0x1f'), '31')
  for (const bad of ['', '  ', '12 34', '1234 -localhost', '-id', '-viewonly', '1234;rm -rf /', '1e5', null, undefined, {}, []]) {
    assert.equal(validateWindowId(bad), undefined, `必须拒绝 ${JSON.stringify(bad)}`)
  }
})
await test('createWindowProbe：缺 xdotool 时降级（available=false + 可操作文案）', async () => {
  const probe = createWindowProbe({ display: ':0', tooling: {}, run: async () => ({ ok: false, code: 127, stdout: '', stderr: '' }) })
  assert.equal(probe.available(), false)
  const report = await probe.list()
  assert.equal(report.available, false)
  assert.match(report.reason, /xdotool/)
  assert.match(String(report.hint), /apt install xdotool/)
  assert.deepEqual(report.windows, [])
  assert.equal(probe.unavailable()?.reason, XDOTOOL_MISSING.reason)
  assert.equal(await probe.exists('1234'), false)
})
await test('createWindowProbe：完整枚举（root 剔除、活动窗口、browser 标注）', async () => {
  const calls = []
  const run = async (file, args) => {
    calls.push(args.join(' '))
    const key = args.join(' ')
    if (key === 'search --onlyvisible --name ') return { ok: true, code: 0, stdout: '476\n801\n802\n', stderr: '' }
    if (key === 'getactivewindow') return { ok: true, code: 0, stdout: '801\n', stderr: '' }
    if (key === 'getwindowgeometry --shell 476') return { ok: true, code: 0, stdout: 'WINDOW=476\nX=0\nY=0\nWIDTH=1920\nHEIGHT=1080\n', stderr: '' }
    if (key === 'getwindowgeometry --shell 801') return { ok: true, code: 0, stdout: 'WINDOW=801\nX=0\nY=0\nWIDTH=900\nHEIGHT=500\n', stderr: '' }
    if (key === 'getwindowgeometry --shell 802') return { ok: true, code: 0, stdout: 'WINDOW=802\nX=69\nY=101\nWIDTH=1851\nHEIGHT=1016\n', stderr: '' }
    if (key === 'getwindowname 801') return { ok: true, code: 0, stdout: 'wwt@ubuntu: ~\n', stderr: '' }
    if (key === 'getwindowname 802') return { ok: true, code: 0, stdout: 'Agent 平台 - Google Chrome\n', stderr: '' }
    if (key === 'getwindowname 476') return { ok: true, code: 0, stdout: '\n', stderr: '' }
    if (key === '-root') return { ok: true, code: 0, stdout: 'xwininfo: Window id: 0x1dc (the root window)\n', stderr: '' }
    if (key.startsWith('-id 802 WM_CLASS')) return { ok: true, code: 0, stdout: 'WM_CLASS(STRING) = "google-chrome", "Google-chrome"\n', stderr: '' }
    if (key.startsWith('-id ')) return { ok: false, code: 1, stdout: '', stderr: 'not found' }
    return { ok: false, code: 1, stdout: '', stderr: 'unexpected' }
  }
  const probe = createWindowProbe({
    display: ':0',
    run,
    tooling: { xdotool: '/usr/bin/xdotool', xprop: '/usr/bin/xprop', xwininfo: '/usr/bin/xwininfo' },
  })
  assert.equal(probe.available(), true)
  const report = await probe.list()
  assert.equal(report.available, true)
  assert.deepEqual(report.windows.map((item) => item.id), ['801', '802'], '非浏览器窗口在前（area 降序），浏览器排最后')
  assert.equal(report.windows.find((item) => item.id === '802').likelySelf, true)
  assert.equal(report.windows.find((item) => item.id === '801').likelySelf, false)
  assert.equal(report.likelySelfCount, 1)
  assert.equal(report.activeWindowId, '801')
  assert.deepEqual(report.tool, { xdotool: true, xprop: true })
  assert.ok(calls.includes('search --onlyvisible --name '))
})

console.log('[unit] 窗口模式：x11vnc 参数不变量')
await test('buildVncArgs：整屏不带 -id，窗口模式追加 -id <id>', () => {
  const base = {
    display: ':0',
    port: 45678,
    passFile: '/tmp/home/desktop-stream/rfbauth-abc.tmp',
    viewOnly: true,
    settings: { frameRate: 12, quality: 'balanced', scale: 0.5 },
  }
  const screen = buildVncArgs(base)
  assert.equal(screen.includes('-id'), false, '整屏模式不得带 -id')
  const windowed = buildVncArgs({ ...base, windowId: '50333355' })
  const index = windowed.indexOf('-id')
  assert.ok(index >= 0, '窗口模式必须带 -id')
  assert.equal(windowed[index + 1], '50333355', '-id 后必须紧跟窗口 id（单个 argv 元素）')

  for (const args of [screen, windowed]) {
    for (const flag of ['-localhost', '-noipv6', '-rfbauth', '-rfbport', '-wait', '-defer', '-speeds', '-shared', '-forever', '-noxdamage']) {
      assert.ok(args.includes(flag), `argv 缺少 ${flag}`)
    }
    assert.equal(args[args.indexOf('-rfbauth') + 1], base.passFile)
    assert.ok(args.includes('-viewonly'), '只读模式必须带 -viewonly')
  }
  assert.ok(!buildVncArgs({ ...base, viewOnly: false, windowId: '9' }).includes('-viewonly'))
})

console.log('[unit] 0.3.0 编码细化：-scale / -encodings / -quality / -compress')

function flagValue(argv, flag) {
  const index = argv.indexOf(flag)
  return index === -1 ? undefined : argv[index + 1]
}

await test('画质档位 → speeds + JPEG 质量 + 压缩级别（三档都降）', () => {
  assert.deepEqual(qualityArgs('low'), { speeds: '0.4', encodings: 'tight', jpegQuality: 4, compress: 6 })
  assert.deepEqual(qualityArgs('balanced'), { speeds: '0.7', encodings: 'tight', jpegQuality: 6, compress: 3 })
  assert.deepEqual(qualityArgs('high'), { speeds: '1.0', encodings: 'tight', jpegQuality: 8, compress: 1 })
})

await test('snapScale 只落到三档；降档 = ×0.75 再吸附（最低流畅 0.5）', () => {
  assert.deepEqual([...STREAM_SCALES], [0.5, 0.75, 1])
  assert.equal(snapScale(0.5), 0.5)
  assert.equal(snapScale(0.375), 0.5, '0.5×0.75 = 0.375 吸附到最低档 0.5（不再有 0.4）')
  assert.equal(snapScale(0.6), 0.5)
  assert.equal(snapScale(0.74), 0.75)
  assert.equal(snapScale(1.2), 1)
  assert.equal(snapScale(0.1), 0.5)
  assert.equal(downgradeScale(0.5), 0.5)
  assert.equal(downgradeScale(0.75), 0.5)
  assert.equal(downgradeScale(1), 0.75)
  assert.equal(downgradeQuality('high'), 'balanced')
  assert.equal(downgradeQuality('balanced'), 'low')
  assert.equal(downgradeQuality('low'), 'low')
})

await test('buildVncArgs：-scale 始终下发（整屏 0.5 / 窗口 1 都不缩放成 0）', () => {
  const base = {
    display: ':0',
    port: 45678,
    passFile: '/tmp/x/rfbauth-abc.tmp',
    viewOnly: true,
    settings: { frameRate: 12, quality: 'balanced', scale: 0.5 },
  }
  const screen = buildVncArgs(base)
  assert.equal(flagValue(screen, '-scale'), '0.5', '整屏默认档位必须进 argv')
  const windowed = buildVncArgs({ ...base, windowId: '801', settings: { ...base.settings, scale: 1 } })
  assert.equal(flagValue(windowed, '-scale'), '1', '窗口模式默认 1（显式下发，便于诊断对照）')

  for (const args of [screen, windowed]) {
    for (const flag of ['-localhost', '-noipv6', '-rfbauth', '-rfbport', '-wait', '-defer', '-speeds']) {
      assert.ok(args.includes(flag), `argv 缺少 ${flag}`)
    }
  }
})

await test('buildVncArgs：-encodings/-quality/-compress 只在探测到支持时出现', () => {
  const base = {
    display: ':0',
    port: 45678,
    passFile: '/tmp/x/rfbauth-abc.tmp',
    viewOnly: true,
    settings: { frameRate: 12, quality: 'balanced', scale: 0.5 },
  }

  for (const args of [buildVncArgs(base), buildVncArgs({ ...base, encoderFlags: false })]) {
    for (const flag of ['-encodings', '-quality', '-compress']) {
      assert.equal(args.includes(flag), false, `不支持时不得下发 ${flag}（x11vnc 会 unrecognized option 退出）`)
    }
    assert.equal(flagValue(args, '-speeds'), '0.7', '不支持时仍按 -speeds 降档')
  }

  const supported = buildVncArgs({ ...base, encoderFlags: true })
  assert.equal(flagValue(supported, '-encodings'), 'tight')
  assert.equal(flagValue(supported, '-quality'), '6')
  assert.equal(flagValue(supported, '-compress'), '3')
  const low = buildVncArgs({ ...base, encoderFlags: true, settings: { ...base.settings, quality: 'low' } })
  assert.equal(flagValue(low, '-quality'), '4')
  assert.equal(flagValue(low, '-compress'), '6')
  const high = buildVncArgs({ ...base, encoderFlags: true, settings: { ...base.settings, quality: 'high' } })
  assert.equal(flagValue(high, '-quality'), '8')
  assert.equal(flagValue(high, '-compress'), '1')
})

console.log('[unit] 0.3.0 生效参数：默认档位 / 远程自动降档 / 手动覆盖')
await test('默认档位：整屏 streamScale=0.5、窗口 windowScale=1、autoDowngrade=on', () => {
  assert.equal(SETTINGS_DEFAULTS.streamScale, 0.5)
  assert.equal(SETTINGS_DEFAULTS.windowScale, 1)
  assert.equal(SETTINGS_DEFAULTS.autoDowngrade, true)
  assert.equal(SETTINGS_DEFAULTS.frameRate, 12)
  assert.equal(SETTINGS_DEFAULTS.quality, 'balanced')
  assert.equal(SESSION_DEFAULTS.manual, false)
})

await test('回环来源：按设置值，不降档', () => {
  const loopbackScreen = resolveEffectiveSettings({ settings: SETTINGS_DEFAULTS, target: 'screen', loopback: true })
  assert.equal(loopbackScreen.frameRate, 12)
  assert.equal(loopbackScreen.quality, 'balanced')
  assert.equal(loopbackScreen.scale, 0.5, '整屏用 streamScale')
  assert.equal(loopbackScreen.autoDowngraded, false)
  assert.equal(loopbackScreen.source, 'loopback')
  assert.equal(loopbackScreen.note, undefined)
  assert.equal(loopbackScreen.jpegQuality, 6)
  assert.equal(loopbackScreen.compress, 3)

  const loopbackWindow = resolveEffectiveSettings({ settings: SETTINGS_DEFAULTS, target: 'window', loopback: true })
  assert.equal(loopbackWindow.scale, 1, '窗口模式用 windowScale（默认不缩放）')
})

await test('非回环来源：帧率 12→8、画质降一档、缩放 ×0.75，并给出文案', () => {
  const remote = resolveEffectiveSettings({ settings: SETTINGS_DEFAULTS, target: 'screen', loopback: false })
  assert.equal(remote.frameRate, 8)
  assert.equal(remote.quality, 'low', 'balanced → low')
  assert.equal(remote.scale, 0.5, '0.5 × 0.75 = 0.375 → 吸附到最低档 0.5（流畅）')
  assert.equal(remote.autoDowngraded, true)
  assert.equal(remote.source, 'remote')
  assert.match(String(remote.note), /已按远程访问自动降档/)

  const high = resolveEffectiveSettings({
    settings: { ...SETTINGS_DEFAULTS, quality: 'high', streamScale: 1 },
    target: 'screen',
    loopback: false,
  })
  assert.equal(high.quality, 'balanced', 'high → balanced')
  assert.equal(high.scale, 0.75)
  assert.equal(high.frameRate, 8)
})

await test('autoDowngrade 关掉后远程也按设置值（用户可关）', () => {
  const remote = resolveEffectiveSettings({
    settings: { ...SETTINGS_DEFAULTS, autoDowngrade: false },
    target: 'screen',
    loopback: false,
  })
  assert.equal(remote.autoDowngraded, false)
  assert.equal(remote.frameRate, 12)
  assert.equal(remote.quality, 'balanced')
  assert.equal(remote.scale, 0.5)
  assert.equal(remote.note, undefined)
})

await test('手动覆盖胜过自动降档（覆盖后本会话生效，不改默认值）', () => {
  const overridden = resolveEffectiveSettings({
    settings: SETTINGS_DEFAULTS,
    target: 'screen',
    loopback: false,
    session: { manual: true, frameRate: 15, quality: 'high', scale: 1 },
  })
  assert.equal(overridden.frameRate, 15)
  assert.equal(overridden.quality, 'high')
  assert.equal(overridden.scale, 1)
  assert.equal(overridden.autoDowngraded, false, '手动覆盖后不再算自动降档')
  assert.match(String(overridden.note), /手动档位生效/)
  assert.equal(SETTINGS_DEFAULTS.frameRate, 12, '设置默认值不得被会话覆盖改动')
})

await test('encoderFlags 透传 + streamKey 指纹只认进 argv 的字段', () => {
  const without = resolveEffectiveSettings({ settings: SETTINGS_DEFAULTS, target: 'screen', loopback: true })
  assert.equal(without.encoderFlags, false)
  const withFlags = resolveEffectiveSettings({ settings: SETTINGS_DEFAULTS, target: 'screen', loopback: true, encoderFlags: true })
  assert.equal(withFlags.encoderFlags, true)
  assert.notEqual(streamKeyOf(without), streamKeyOf(withFlags))
  assert.equal(
    streamKeyOf(without),
    streamKeyOf(resolveEffectiveSettings({ settings: SETTINGS_DEFAULTS, target: 'screen', loopback: true })),
    '同参数 → 同指纹（start 才会幂等，不白重启 x11vnc）',
  )
})

await test('mergeSettings：缩放吸附到三档、autoDowngrade 收敛', () => {
  const merged = mergeSettings({ streamScale: 0.6, windowScale: 0.55, autoDowngrade: false })
  assert.equal(merged.streamScale, 0.5)
  assert.equal(merged.windowScale, 0.5)
  assert.equal(merged.autoDowngrade, false)
  assert.equal(mergeSettings(undefined).streamScale, 0.5)
})

await test('parseSessionPatch：白名单字段、非法档位 400、越界帧率夹紧', () => {
  assert.deepEqual(parseSessionPatch({ manual: true }), { manual: true })
  assert.deepEqual(parseSessionPatch({ manual: false }), { manual: false })
  assert.deepEqual(parseSessionPatch({ frameRate: 999 }), { frameRate: 30 })
  assert.deepEqual(parseSessionPatch({ quality: 'low' }), { quality: 'low' })
  assert.deepEqual(parseSessionPatch({ scale: 0.6 }), { scale: 0.5 }, '缩放吸附到验证过的档位')
  assert.deepEqual(parseSessionPatch({ scale: 0.75, unknown: 'x' }), { scale: 0.75 }, '白名单外的键被忽略')
  assert.throws(() => parseSessionPatch({ quality: 'ultra' }), /quality/)
  assert.throws(() => parseSessionPatch({ scale: 'big' }), /scale/)
  assert.throws(() => parseSessionPatch({ frameRate: 'many' }), /frameRate/)
  assert.throws(() => parseSessionPatch(null), /JSON 对象/)
})

console.log('[unit] 0.4.2 「更多」菜单入口（图标渲染 + 产物注册断言）')
await test('panelMenuIcon：16×16 / viewBox 0 0 24 24 / stroke-width 1.7；注册 sidebar.panellist.actions 且不再注册一级入口', async () => {
  const req = createRequire(`${root}/x.js`)
  const React = req('react')
  const server = req('react-dom/server')
  const code = await fs.readFile(path.join(root, 'lib/client.js'), 'utf8')

  let factory
  const sandbox = {
    window: { __ModuleLoader__: { load: (spec) => { factory = spec.factory } }, addEventListener() {}, removeEventListener() {} },
    document: {
      createElement: () => ({ style: {}, getContext: () => null, addEventListener() {} }),
      addEventListener() {},
      removeEventListener() {},
      documentElement: { style: {} },
    },
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    performance,
    navigator: { userAgent: 'node' },
    location: { protocol: 'http:', host: '127.0.0.1:3097' },
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    MutationObserver: class { observe() {} disconnect() {} takeRecords() { return [] } },
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail } },
    HTMLElement: class {},
    Image: class {},
    Event: class {},
    WebSocket: class {},
    AbortController: class { abort() {} get signal() { return {} } },
    fetch: async () => ({ ok: true, text: async () => '{}' }),
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
  }
  vm.createContext(sandbox)
  new vm.Script(code, { filename: 'lib/client.js' }).runInContext(sandbox)
  assert.equal(typeof factory, 'function', 'lib/client.js 必须注册 __ModuleLoader__ 工厂')

  const MenuItemButton = (props) => React.createElement('button', { type: 'button' }, props.children)
  const mod = factory((name) => {
    if (name === 'react') return React
    if (name === 'react/jsx-runtime') return req('react/jsx-runtime')
    if (name === '@deepseek-ai/dsh-client-ui-primitives') return { MenuItemButton }
    throw new Error(`产物 require 了未预期的模块：${name}`)
  })

  const icon = server.renderToStaticMarkup(React.createElement(mod.panelMenuIcon))
  assert.match(icon, /viewBox="0 0 24 24"/)
  assert.match(icon, /width="16"/)
  assert.match(icon, /height="16"/)
  assert.match(icon, /stroke="currentColor"/)
  assert.match(icon, /stroke-width="1.7"/)
  assert.match(icon, /stroke-linecap="round"/)
  assert.match(icon, /stroke-linejoin="round"/)
  assert.match(icon, /aria-hidden="true"/)

  assert.match(icon, /<rect/)
  assert.equal((icon.match(/<path/g) ?? []).length, 2)

  assert.match(icon, /^<svg/)

  assert.ok(code.includes('sidebar.panellist.actions'), '产物必须注册 sidebar.panellist.actions')
  assert.equal(code.includes("sidebar.panellist'"), false, '产物不得再注册 sidebar.panellist 一级入口')
  assert.equal(code.includes('"sidebar.panellist"'), false, '产物不得再注册 sidebar.panellist 一级入口')
  assert.equal(code.includes('sidebar.footer.action'), false, '产物不得再注册 sidebar.footer.action')
  assert.ok(code.includes('dsh-client-ui-primitives'), '产物必须 require @deepseek-ai/dsh-client-ui-primitives')
})

console.log('[unit] 同屏镜像判定（sameDisplaySelf）')
await test('回环 + 整屏 = true；窗口模式或非回环 = false', () => {
  const screen = { kind: 'screen' }
  const window = { kind: 'window', windowId: '801' }
  assert.equal(computeSameDisplaySelf({ loopback: true, running: true, target: screen }), true)
  assert.equal(computeSameDisplaySelf({ loopback: true, running: true, target: window }), false)
  assert.equal(computeSameDisplaySelf({ loopback: false, running: true, target: screen }), false)
  assert.equal(computeSameDisplaySelf({ loopback: true, running: false, target: screen }), false)
  assert.equal(targetLabel(screen), '整屏')
  assert.equal(targetLabel(window), '窗口 #801')
  assert.equal(targetLabel({ kind: 'window', windowId: '801', title: 'wwt@ubuntu: ~' }), '窗口「wwt@ubuntu: ~」')
})
await test('parseTarget：缺省整屏、数字/0x 走窗口、非法 400', () => {
  assert.deepEqual(parseTarget(undefined), { kind: 'screen' })
  assert.deepEqual(parseTarget(null), { kind: 'screen' })
  assert.deepEqual(parseTarget(''), { kind: 'screen' })
  assert.deepEqual(parseTarget('801'), { kind: 'window', windowId: '801' })
  assert.deepEqual(parseTarget(801), { kind: 'window', windowId: '801' })
  assert.throws(() => parseTarget('801 -viewonly'), /windowId 非法/)
  assert.throws(() => parseTarget('-localhost'), /windowId 非法/)
})
await test('默认目标改成窗口模式，mergeSettings 收敛非法值', () => {
  assert.equal(SETTINGS_DEFAULTS.defaultTarget, 'window')
  assert.equal(mergeSettings({ defaultTarget: 'screen' }).defaultTarget, 'screen')
  assert.equal(mergeSettings({ defaultTarget: 'bogus' }).defaultTarget, 'window')
})

console.log('[unit] 审计落盘')
await test('追加 / 尾读 / 按条数裁剪', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dss-audit-'))
  const logPath = path.join(dir, 'audit.log')
  const auditor = createAuditor(logPath, () => 20)
  for (let i = 0; i < 80; i += 1) {
    await auditor.write({ action: 'input', detail: `n=${i}` })
  }
  const tail = await auditor.tail(5)
  assert.equal(tail.length, 5)
  assert.equal(tail.at(-1).detail, 'n=79')
  const text = await fs.readFile(logPath, 'utf8')
  const lines = text.split('\n').filter((line) => line !== '')
  assert.ok(lines.length <= 30, `裁剪后应接近保留条数，实际 ${lines.length}`)
  const mode = (await fs.stat(logPath)).mode & 0o777
  assert.equal(mode, 0o600, '审计文件必须是 0600')
  await fs.rm(dir, { recursive: true, force: true })
})

console.log('[unit] 画质档位（预设档）与分辨率文案')
await test('三档预设 ↔ scale/fps/quality 映射是唯一事实源', () => {
  assert.deepEqual(PRESET_IDS, ['smooth', 'balanced', 'clear'])
  assert.deepEqual(
    QUALITY_PRESETS.map((preset) => [preset.id, preset.scale, preset.frameRate, preset.quality]),
    [
      ['smooth', 0.5, 8, 'low'],
      ['balanced', 0.75, 12, 'balanced'],
      ['clear', 1, 12, 'balanced'],
    ],
  )
  assert.equal(PRESET_INDEX.clear, 2)
  assert.equal(CLEAR_INDEX, 2)
  assert.equal(presetById('smooth').scale, 0.5)
  assert.equal(presetIndexForScale(0.75), 1)

  assert.equal(presetOfParams(0.5, 8, 'low'), 'smooth')
  assert.equal(presetOfParams(0.5, 12, 'balanced'), undefined)
  assert.equal(qualityRank('low') < qualityRank('balanced'), true)
})

await test('分辨率文案按**当前目标几何**换算，不写死 1920×1080', () => {
  const screen = { width: 1920, height: 1080 }
  assert.equal(presetLabelText(presetById('smooth'), screen), '流畅 0.5×（960×540·8fps）')
  assert.equal(presetLabelText(presetById('balanced'), screen), '均衡 0.75×（1440×810·12fps）')
  assert.equal(presetLabelText(presetById('clear'), screen), '清晰 1×（1920×1080·12fps）')

  assert.equal(presetLabelText(presetById('smooth'), { width: 700, height: 460 }), '流畅 0.5×（350×230·8fps）')
  assert.equal(presetResolution(presetById('smooth'), { width: 2560, height: 1440 }), '1280×720')
  assert.equal(presetResolution(presetById('clear'), { width: 1366, height: 768 }), '1366×768')

  assert.equal(presetLabelText(presetById('smooth')), '流畅 0.5×（8fps）')
  assert.equal(presetResolution(presetById('smooth'), undefined), null)
})

await test('自动档位空间：严格低于设置档，且永不把「清晰」当目标', () => {

  assert.deepEqual(adaptRungs(0.5).rungs.map((preset) => preset.id), [])
  assert.equal(adaptRungs(0.5).ceilingIndex, -1)

  assert.deepEqual(adaptRungs(1).rungs.map((preset) => preset.id), ['smooth', 'balanced'])
  assert.equal(adaptRungs(1).ceilingIndex, 1)
  assert.equal(adaptRungs(1).rungs.some((preset) => preset.id === 'clear'), false)

  assert.deepEqual(adaptRungs(0.75).rungs.map((preset) => preset.id), ['smooth'])
  assert.equal(adaptRungs(0.75).ceilingIndex, 0)
  assert.equal(ceilingIndexForScale(0.5), -1)
})

console.log('[unit] 网络自适应滞回决策')
const TUNE = { ...DEFAULT_ADAPT_TUNING, windowMs: 1000, cooldownMs: 15000, lockMs: 60000 }

const WEAK = { samples: 6, bandwidthKBps: 12, rttMs: 900, frameLatencyMs: 20 }

const WEAK_FRAME = { samples: 6, bandwidthKBps: 90, rttMs: 80, frameLatencyMs: 800 }

const GOOD = { samples: 6, bandwidthKBps: 40, rttMs: 40, frameLatencyMs: 5 }

function step(state, stats, nowMs, options = {}) {
  return decideAdaptation({
    state,
    stats,
    ceilingIndex: options.ceilingIndex ?? 0,
    nowMs,
    tuning: options.tuning ?? TUNE,
    enabled: options.enabled ?? true,
  })
}

await test('连续 2 个弱窗口 → 降一档；只 1 个窗口不动', () => {
  let now = 1_000_000
  let result = step(createAdaptState(), WEAK, now)
  assert.equal(result.changed, false, '第一窗弱不立刻降档（滞回）')
  assert.equal(result.state.weakWindows, 1)
  result = step(result.state, WEAK, now + 6000)
  assert.equal(result.changed, true)
  assert.equal(result.direction, 'down')
  assert.equal(result.state.level, 0)
  assert.match(result.state.reason, /网络偏弱，已自动降为 流畅/)
  assert.equal(result.state.lastChangeMs, now + 6000)

  now += 20_000
  result = step(result.state, WEAK, now)
  result = step(result.state, WEAK, now + 1000)
  assert.equal(result.changed, false)
  assert.equal(result.state.level, 0)
})

await test('帧延迟（WS 写阻塞）也是弱网证据', () => {
  assert.equal(classifyStats(WEAK_FRAME, TUNE), 'weak')
  assert.equal(classifyStats(WEAK, TUNE), 'weak')
  assert.equal(classifyStats(GOOD, TUNE), 'surplus')

  assert.equal(classifyStats({ samples: 4, bandwidthKBps: 0.5, rttMs: 20, frameLatencyMs: 2 }, TUNE), 'surplus')

  assert.equal(classifyStats({ samples: 2, bandwidthKBps: 30, rttMs: null, frameLatencyMs: null }, TUNE), 'neutral')
})

await test('连续 3 个富余窗口 → 升一档；只 2 个窗口不动', () => {
  const t0 = 2_000_000
  let state = { ...createAdaptState(), level: 0, lastChangeMs: t0 }
  let result = step(state, GOOD, t0 + 15_000, { ceilingIndex: 1 })
  assert.equal(result.changed, false)
  assert.equal(result.state.surplusWindows, 1)
  result = step(result.state, GOOD, t0 + 16_000, { ceilingIndex: 1 })
  assert.equal(result.changed, false, '两窗富余还不够（要求 3 窗）')
  assert.equal(result.state.surplusWindows, 2)
  result = step(result.state, GOOD, t0 + 17_000, { ceilingIndex: 1 })
  assert.equal(result.changed, true)
  assert.equal(result.direction, 'up')
  assert.equal(result.state.level, 1)
  assert.match(result.state.reason, /网络恢复，已升为 均衡/)
})

await test('升档永不越过设置默认档（「清晰」不会被自动选中）', () => {
  const t0 = 3_000_000

  let state = { ...createAdaptState(), level: 1, lastChangeMs: t0 }
  let now = t0 + 15_000
  let result = step(state, GOOD, now, { ceilingIndex: 1 })
  result = step(result.state, GOOD, now + 1000, { ceilingIndex: 1 })
  result = step(result.state, GOOD, now + 2000, { ceilingIndex: 1 })
  assert.equal(result.changed, true)
  assert.equal(result.direction, 'up')
  assert.equal(result.state.level, null)
  assert.match(result.state.reason, /已回到设置默认档/)

  let top = createAdaptState()
  let at = now + 30_000
  for (let index = 0; index < 5; index += 1) {
    const outcome = step(top, GOOD, at, { ceilingIndex: 1 })
    top = outcome.state
    assert.equal(outcome.changed, false)
    at += 1000
  }
  assert.equal(top.level, null)
})

await test('两次调整之间冷却 ≥15 秒（冷却内不再调）', () => {
  const t0 = 4_000_000
  let result = step(createAdaptState(), WEAK, t0, { ceilingIndex: 2 })
  assert.equal(result.changed, false)
  result = step(result.state, WEAK, t0 + 1000, { ceilingIndex: 2 })
  assert.equal(result.changed, true, '第 2 个弱窗立刻降档')
  assert.equal(result.state.level, 2)
  const changedAt = result.state.lastChangeMs

  let state = result.state
  for (const offset of [1000, 2000, 3000]) {
    const outcome = step(state, WEAK, changedAt + offset, { ceilingIndex: 2 })
    assert.equal(outcome.changed, false, `冷却 ${offset}ms 内不许再调`)
    assert.equal(outcome.state.level, 2)
    state = outcome.state
  }

  const after = step(state, WEAK, changedAt + 15_000, { ceilingIndex: 2 })
  assert.equal(after.changed, true)
  assert.equal(after.state.level, 1)
  assert.equal(after.state.lastChangeMs - changedAt >= TUNE.cooldownMs, true)
})

await test('用户手动选档后锁定 60 秒：锁定期内不调，解锁后恢复', () => {
  const t0 = 5_000_000
  let state = withLock(createAdaptState(), t0, TUNE.lockMs)
  assert.equal(state.lockUntilMs, t0 + 60_000)
  let now = t0 + 1000
  for (let index = 0; index < 4; index += 1) {
    const outcome = step(state, WEAK, now, { ceilingIndex: 2 })
    assert.equal(outcome.changed, false, '锁定期内绝不自动改档')
    assert.equal(outcome.state.level, null)
    assert.equal(outcome.state.weakWindows, 0, '锁定期内不累积证据')
    state = outcome.state
    now += 1000
  }

  let after = step(state, WEAK, t0 + 60_001, { ceilingIndex: 2 })
  after = step(after.state, WEAK, t0 + 61_001, { ceilingIndex: 2 })
  assert.equal(after.changed, true)
  assert.equal(after.state.level, 2)

  assert.equal(clearLock(after.state).lockUntilMs, null)
})

await test('autoAdapt=false 完全不调（连计数都不积累）', () => {
  let state = { ...createAdaptState(), level: 0 }
  let now = 6_000_000
  for (let index = 0; index < 10; index += 1) {
    const outcome = step(state, WEAK, now, { ceilingIndex: 2, enabled: false })
    assert.equal(outcome.changed, false)
    assert.equal(outcome.state.level, 0)
    assert.equal(outcome.state.weakWindows, 0)
    assert.equal(outcome.state.surplusWindows, 0)
    state = outcome.state
    now += 6000
  }

  const outcome = step({ ...createAdaptState(), level: 1 }, GOOD, now, { ceilingIndex: 2, enabled: false })
  assert.equal(outcome.changed, false)
  assert.equal(outcome.state.level, 1)
})

await test('窗口聚合取中位数（抗单次抖动）', () => {
  const samples = [
    { atMs: 1, bandwidthKBps: 10, rttMs: 900, frameLatencyMs: 5 },
    { atMs: 2, bandwidthKBps: 30, rttMs: 40, frameLatencyMs: 5 },
    { atMs: 3, bandwidthKBps: 20, rttMs: 60, frameLatencyMs: 5 },
  ]
  const stats = summarizeSamples(samples)
  assert.equal(stats.samples, 3)
  assert.equal(stats.bandwidthKBps, 20)
  assert.equal(stats.rttMs, 60)
  assert.equal(summarizeSamples([]), null)
})

await test('调参下限是硬约束（冷却 ≥15s / 锁定 ≥60s）', () => {
  const tuning = resolveAdaptTuning({ cooldownSeconds: 1, lockSeconds: 5, windowSeconds: 2, sampleMs: 10 })
  assert.equal(tuning.cooldownMs, 15_000)
  assert.equal(tuning.lockMs, 60_000)
  assert.equal(tuning.windowMs, 2000)
  assert.equal(tuning.sampleMs, 100)
  assert.equal(DEFAULT_ADAPT_TUNING.cooldownMs >= 15_000, true)
  assert.equal(DEFAULT_ADAPT_TUNING.lockMs, 60_000)
  assert.equal(DEFAULT_ADAPT_TUNING.windowMs >= 5000 && DEFAULT_ADAPT_TUNING.windowMs <= 8000, true)
  assert.equal(resolveAdaptTuning(undefined).windowMs, ADAPT_CONFIG_DEFAULTS.windowSeconds * 1000)
})

console.log('[unit] 自适应与既有语义不打架')
await test('adaptPreset 只降不升，且被手动覆盖压过', () => {
  const base = { settings: { ...SETTINGS_DEFAULTS }, target: 'screen', loopback: true }
  const adapted = resolveEffectiveSettings({ ...base, session: { manual: false, adaptPreset: 'smooth' } })
  assert.equal(adapted.scale, 0.5)
  assert.equal(adapted.frameRate, 8)
  assert.equal(adapted.quality, 'low')
  assert.equal(adapted.preset, 'smooth')
  assert.match(adapted.note, /已按网络自适应降为「流畅」/)

  const remote = resolveEffectiveSettings({
    settings: { ...SETTINGS_DEFAULTS }, target: 'screen', loopback: false,
    session: { manual: false, adaptPreset: 'balanced' },
  })
  assert.equal(remote.scale, 0.5)
  assert.equal(remote.frameRate, 8)

  const manual = resolveEffectiveSettings({
    ...base,
    session: { manual: true, scale: 0.75, frameRate: 12, quality: 'high', adaptPreset: 'smooth' },
  })
  assert.equal(manual.scale, 0.75)
  assert.equal(manual.quality, 'high')
})

await test('parseSessionPatch 接受 preset/unlock，非法档位 400', () => {
  assert.equal(parseSessionPatch({ preset: 'smooth' }).preset, 'smooth')
  assert.equal(parseSessionPatch({ preset: null }).preset, null)
  assert.equal(parseSessionPatch({ preset: '' }).preset, null)
  assert.equal(parseSessionPatch({ unlock: true }).unlock, true)
  assert.throws(() => parseSessionPatch({ preset: 'ultra' }), /preset 只接受/)
})

await test('parseAdaptPatch 只接受注入形状', () => {
  assert.deepEqual(parseAdaptPatch({ inject: null }), { inject: null })
  assert.deepEqual(parseAdaptPatch({ inject: { rttMs: 600 } }), { inject: { rttMs: 600 } })
  assert.throws(() => parseAdaptPatch({}), /缺少 inject/)
  assert.throws(() => parseAdaptPatch({ inject: { rttMs: 'x' } }), /必须是数字/)
  assert.throws(() => parseAdaptPatch({ inject: {} }), /没有任何有效字段/)
})

await test('autoAdapt 默认开；设置收敛', () => {
  assert.equal(SETTINGS_DEFAULTS.autoAdapt, true)
  assert.equal(mergeSettings(undefined).autoAdapt, true)
  assert.equal(mergeSettings({ autoAdapt: false }).autoAdapt, false)
  assert.equal(mergeSettings({ autoAdapt: 'no' }).autoAdapt, true)
})

await test('屏幕/窗口几何解析（分辨率文案的数据源）', () => {
  assert.deepEqual(parseDisplayGeometry('1920 1080\n'), { width: 1920, height: 1080 })
  assert.deepEqual(parseDisplayGeometry('2560 1440'), { width: 2560, height: 1440 })
  assert.equal(parseDisplayGeometry('nope'), undefined)
  assert.deepEqual(parseXdpyinfoDimensions('  dimensions:    1366x768 pixels (361x203 millimeters)'), { width: 1366, height: 768 })
  assert.equal(parseXdpyinfoDimensions('no dimensions here'), undefined)
})

console.log('[unit] H.264 通道：Annex B 切分与参数集提取')

function nal(bytes) {
  return Uint8Array.from(bytes)
}

function annexB(nalUnits, startCodeLength = 4) {
  const parts = []
  for (const unit of nalUnits) {
    parts.push(Uint8Array.from(startCodeLength === 4 ? [0, 0, 0, 1] : [0, 0, 1]))
    parts.push(unit)
  }
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) { out.set(part, offset); offset += part.byteLength }
  return out
}

const SPS = nal([0x67, 0x64, 0x00, 0x1e, 0xac, 0xb4, 0x05, 0x01, 0xed, 0x08, 0x00, 0x00, 0x03, 0x00, 0x30, 0x00, 0x00, 0x0b, 0x34, 0x78, 0xb1, 0x75])
const PPS = nal([0x68, 0xef, 0x0f, 0xcb])
const IDR = nal([0x65, 0x88, 0x84, 0x00, 0x0a, 0xfe, 0xf6, 0xc0])
const SLICE = nal([0x41, 0x9a, 0x00, 0x11, 0x00, 0x02, 0x00])

const SLICE_2 = nal([0x41, 0x1c, 0x00, 0x11, 0x00, 0x02, 0x00])
const AUD = nal([0x09, 0xf0])

await test('NAL 类型 / VCL 判定 / first_mb_in_slice（ue(v) 解码）', () => {
  assert.equal(nalUnitType(SPS), 7)
  assert.equal(nalUnitType(PPS), 8)
  assert.equal(nalUnitType(IDR), 5)
  assert.equal(nalUnitType(SLICE), 1)
  assert.equal(nalUnitType(AUD), 9)
  assert.equal(isVclNal(1), true)
  assert.equal(isVclNal(5), true)
  assert.equal(isVclNal(7), false)
  assert.equal(firstMbInSlice(IDR), 0)
  assert.equal(firstMbInSlice(SLICE), 0)
  assert.equal(firstMbInSlice(SLICE_2), 13, '第二个 slice 的 first_mb_in_slice 必须解成非 0')
  assert.equal(firstMbInSlice(nal([0x41])), undefined, '数据不足必须返回 undefined（不抛）')
})

await test('findStartCode 认 3/4 字节 start code；trimTrailingZeros 裁尾部零', () => {
  assert.deepEqual(findStartCode(Uint8Array.from([0, 0, 0, 1, 9])), { index: 0, length: 4 })
  assert.deepEqual(findStartCode(Uint8Array.from([9, 0, 0, 1, 9])), { index: 1, length: 3 })
  assert.equal(findStartCode(Uint8Array.from([0, 0])), undefined, '不足 3 字节不算 start code')
  assert.deepEqual([...trimTrailingZeros(Uint8Array.from([1, 2, 0, 0]))], [1, 2])
})

await test('跨 chunk 切分：逐字节喂入也能切出正确 AU（start code 会跨 chunk）', () => {
  const stream = annexB([SPS, PPS, IDR, SLICE])
  const splitter = new AnnexBSplitter()
  const units = []

  for (const byte of stream) units.push(...splitter.push(Uint8Array.from([byte])))
  units.push(...splitter.flush())
  assert.equal(units.length, 2, `应切出 2 个 AU（IDR + 非 IDR），实际 ${units.length}`)
  assert.equal(units[0].keyframe, true)
  assert.deepEqual(units[0].nalTypes, [7, 8, 5], '参数集与 IDR 同属第一个 AU')
  assert.equal(units[1].keyframe, false)
  assert.deepEqual(units[1].nalTypes, [1])

  assert.deepEqual([...units[0].data.slice(0, 4)], [0, 0, 0, 1])
  const sets = splitter.parameterSets()
  assert.deepEqual([...sets.sps], [...SPS], 'SPS 必须原样提取')
  assert.deepEqual([...sets.pps], [...PPS], 'PPS 必须原样提取')
})

await test('混合 3 字节 start code + 首个 start code 前的垃圾字节被丢弃', () => {
  const splitter = new AnnexBSplitter()
  const junk = Uint8Array.from([0xff, 0xfe])
  const stream = annexB([SPS, PPS, IDR, SLICE], 3)
  const units = [...splitter.push(junk), ...splitter.push(stream), ...splitter.flush()]
  assert.equal(splitter.skipped, 2, '首个 start code 之前的垃圾要被计数并丢弃')
  assert.equal(units.length, 2)
  assert.deepEqual([...splitter.parameterSets().sps], [...SPS])
})

await test('AUD 分组：有 AUD 时按 AUD 切帧（不依赖 slice 头）', () => {
  const splitter = new AnnexBSplitter()
  const units = [...splitter.push(annexB([SPS, PPS, AUD, IDR, AUD, SLICE])), ...splitter.flush()]
  assert.equal(units.length, 2)
  assert.deepEqual(units[0].nalTypes, [7, 8, 9, 5], 'AUD 属于它后面那一帧')
  assert.equal(units[0].keyframe, true)
  assert.deepEqual(units[1].nalTypes, [9, 1])
  assert.equal(units[1].keyframe, false)
})

await test('slice 分组：同一帧的第二 slice（first_mb≠0）不被拆成新帧', () => {
  const splitter = new AnnexBSplitter()
  const units = [...splitter.push(annexB([SPS, PPS, IDR, SLICE_2, SLICE])), ...splitter.flush()]
  assert.equal(units.length, 2, '两个 VCL NAL 但第二个是同帧 slice → 只有 2 帧')
  assert.deepEqual(units[0].nalTypes, [7, 8, 5, 1], '同帧的两个 slice 必须在同一个 AU 里')
  assert.deepEqual(units[1].nalTypes, [1])
})

await test('reset() 清掉参数集（进程重启后不许复用旧 SPS）', () => {
  const splitter = new AnnexBSplitter()
  splitter.push(annexB([SPS, PPS, IDR]))
  assert.ok(splitter.parameterSets().sps !== undefined)
  splitter.reset()
  assert.equal(splitter.parameterSets().sps, undefined)
  assert.equal(splitter.parameterSets().pps, undefined)
})

await test('codecStringFromSps：从 SPS 推 avc1.640028，缺 SPS 回落 baseline', () => {
  assert.equal(codecStringFromSps(SPS), 'avc1.64001E', '真实 ffmpeg 样本：High profile / level 3.0')
  assert.equal(codecStringFromSps(undefined), 'avc1.42E01E')
  assert.equal(codecStringFromSps(nal([0x67, 0x42])), 'avc1.42E01E', 'SPS 太短不许崩')
})

console.log('[unit] H.264 通道：帧/控制协议编解码')
await test('二进制帧消息：往返一致（keyframe/flags/pts 微秒，含 > 2^32 的值）', () => {
  const payload = annexB([SPS, IDR])
  for (const frame of [
    { keyframe: true, ptsMicros: 0 },
    { keyframe: false, ptsMicros: 16_667 },
    { keyframe: true, ptsMicros: 5_000_000_123 },
  ]) {
    const encoded = encodeFrameMessage({ ...frame, data: payload })
    assert.equal(encoded[0], H264_FRAME_MAGIC)
    assert.equal(encoded[1], H264_PROTOCOL_VERSION)
    const decoded = decodeFrameMessage(encoded)
    assert.equal(decoded.keyframe, frame.keyframe)
    assert.equal(decoded.ptsMicros, frame.ptsMicros)
    assert.deepEqual([...decoded.data], [...payload])
  }
})

await test('二进制帧消息：坏输入一律 undefined（不抛）', () => {
  const encoded = encodeFrameMessage({ keyframe: true, ptsMicros: 1000, data: annexB([IDR]) })
  assert.equal(decodeFrameMessage(Uint8Array.from([0x00, ...encoded.slice(1)])), undefined, '魔数不对')
  assert.equal(decodeFrameMessage(encoded.slice(0, 11)), undefined, '只有头没有数据')
  assert.equal(decodeFrameMessage(encoded.slice(0, 5)), undefined, '截断')
  const wrongVersion = Uint8Array.from(encoded)
  wrongVersion[1] = 99
  assert.equal(decodeFrameMessage(wrongVersion), undefined, '版本不匹配')
})

await test('控制消息：ready/stats/error/restart 往返一致', () => {
  const sps64 = bytesToBase64(SPS)
  const pps64 = bytesToBase64(PPS)
  assert.deepEqual([...base64ToBytes(sps64)], [...SPS], 'base64 往返')

  const ready = encodeControlMessage({
    v: H264_PROTOCOL_VERSION, type: 'ready', codec: 'avc1.640028', width: 960, height: 540, fps: 60,
    preset: 'veryfast', sps: sps64, pps: pps64,
    geometry: { x: 10, y: 20, width: 960, height: 540 }, target: 'window',
  })
  const decodedReady = decodeControlMessage(ready)
  assert.equal(decodedReady.type, 'ready')
  assert.equal(decodedReady.codec, 'avc1.640028')
  assert.deepEqual(decodedReady.geometry, { x: 10, y: 20, width: 960, height: 540 })
  assert.equal(decodedReady.target, 'window')

  const stats = decodeControlMessage(encodeControlMessage({
    v: H264_PROTOCOL_VERSION, type: 'stats', fps: 59.9, kbps: 290, frames: 1234, bytes: 987654,
    restarts: 1, clients: 2, pid: 4321,
  }))
  assert.equal(stats.type, 'stats')
  assert.equal(stats.fps, 59.9)
  assert.equal(stats.pid, 4321)

  const error = decodeControlMessage(encodeControlMessage({
    v: H264_PROTOCOL_VERSION, type: 'error', message: 'boom', hint: '再试', fatal: true,
  }))
  assert.equal(error.fatal, true)
  assert.equal(error.hint, '再试')

  const restart = decodeControlMessage(encodeControlMessage({ v: H264_PROTOCOL_VERSION, type: 'restart', reason: 'window-moved' }))
  assert.equal(restart.reason, 'window-moved')
})

await test('控制消息：坏 JSON / 未知 type / 版本不符 / 字段缺失一律 undefined', () => {
  assert.equal(decodeControlMessage('not json'), undefined)
  assert.equal(decodeControlMessage('null'), undefined)
  assert.equal(decodeControlMessage(JSON.stringify({ v: 1, type: 'nope' })), undefined)
  assert.equal(decodeControlMessage(JSON.stringify({ v: 99, type: 'restart', reason: 'x' })), undefined)
  assert.equal(decodeControlMessage(JSON.stringify({ v: 1, type: 'ready', codec: 'avc1.42E01E' })), undefined, 'ready 缺 sps/geometry')
  assert.equal(decodeControlMessage(JSON.stringify({ v: 1, type: 'error' })), undefined, 'error 缺 message')

  const stats = decodeControlMessage(JSON.stringify({ v: 1, type: 'stats' }))
  assert.equal(stats.fps, 0)
  assert.equal(stats.kbps, 0)
})

await test('客户端消息：只认 request-keyframe', () => {
  assert.deepEqual(decodeClientMessage(JSON.stringify({ v: 1, type: 'request-keyframe' })), { v: 1, type: 'request-keyframe' })
  assert.equal(decodeClientMessage(JSON.stringify({ type: 'exec', cmd: 'xterm' })), undefined, '不允许任意指令透传')
  assert.equal(decodeClientMessage('{'), undefined)
})

console.log('[unit] H.264 通道：背压丢帧与坐标映射')
await test('背压：队列 > 8 丢非关键帧；关键帧永远解码', () => {
  assert.deepEqual(planFrameDelivery(0, false), { action: 'decode' })
  assert.deepEqual(planFrameDelivery(H264_MAX_DECODE_QUEUE, false), { action: 'decode' }, '等于上限仍解码')
  assert.deepEqual(planFrameDelivery(H264_MAX_DECODE_QUEUE + 1, false), { action: 'drop', reason: 'backpressure' })
  assert.deepEqual(planFrameDelivery(H264_MAX_DECODE_QUEUE + 5, true), { action: 'decode' }, '关键帧不许丢（否则永远对不齐）')
  assert.deepEqual(planFrameDelivery(Number.NaN, false), { action: 'decode' }, '坏值按 0 处理')
  assert.deepEqual(planFrameDelivery(-3, false), { action: 'decode' })
})

await test('坐标映射（contain）：黑边外的点判 inside=false，中心点对齐几何中心', () => {
  const geometry = { x: 0, y: 0, width: 1920, height: 1080 }
  const canvas = { width: 800, height: 450 }
  assert.deepEqual(mapCanvasPointToStream({ x: 400, y: 225 }, canvas, geometry), { x: 960, y: 540, inside: true })
  assert.deepEqual(mapCanvasPointToStream({ x: 0, y: 0 }, canvas, geometry), { x: 0, y: 0, inside: true })

  const wide = { width: 1000, height: 500 }
  const center = mapCanvasPointToStream({ x: 500, y: 250 }, wide, geometry)
  assert.deepEqual([center.x, center.y], [960, 540])
  const leftGutter = mapCanvasPointToStream({ x: 10, y: 250 }, wide, geometry)
  assert.equal(leftGutter.inside, false, '黑边上的点不算落在画面里')
  assert.equal(leftGutter.x, 0, 'x 被夹到抓取区域左边界')

  const offset = mapCanvasPointToStream({ x: 0, y: 0 }, canvas, { x: 100, y: 200, width: 1920, height: 1080 })
  assert.deepEqual([offset.x, offset.y], [100, 200])
})

await test('坐标映射（fill）：横纵各自拉伸并按几何换算', () => {
  const mapped = mapCanvasPointToStream({ x: 500, y: 250 }, { width: 1000, height: 500 }, { x: 0, y: 0, width: 1920, height: 1080 }, 'fill')
  assert.deepEqual([mapped.x, mapped.y, mapped.inside], [960, 540, true])

  assert.deepEqual(mapCanvasPointToStream({ x: 1, y: 1 }, { width: 0, height: 0 }, { x: 5, y: 6, width: 10, height: 10 }), { x: 5, y: 6, inside: false })
})

console.log('[unit] H.264 通道：抓取区域归一与 ffmpeg argv')
await test('evenDown：libx264+yuv420p 要求偶数（奇数向下取到偶数）', () => {
  assert.equal(evenDown(1851), 1850)
  assert.equal(evenDown(1016), 1016)
  assert.equal(evenDown(1), 0)

  assert.equal(evenDown(-3), -2)
})

await test('normalizeGrabRegion：夹进屏幕、宽高取偶数、太小返回 undefined', () => {
  const screen = { width: 1920, height: 1080 }

  assert.deepEqual(
    normalizeGrabRegion({ x: 69, y: 101, width: 1851, height: 1016 }, screen),
    { x: 69, y: 101, width: 1850, height: 978 },
  )

  assert.deepEqual(
    normalizeGrabRegion({ x: -30, y: -20, width: 800, height: 600 }, screen),
    { x: 0, y: 0, width: 770, height: 580 },
  )

  assert.deepEqual(normalizeGrabRegion({ x: 1800, y: 1000, width: 800, height: 600 }, screen), { x: 1800, y: 1000, width: 120, height: 80 })
  assert.equal(normalizeGrabRegion({ x: 0, y: 0, width: 10, height: 10 }, screen), undefined, '过小的区域直接拒绝')
  assert.equal(normalizeGrabRegion({ x: 0, y: 0, width: 0, height: 0 }), undefined)
})

await test('grabInput 拼 x11grab 输入串（:0 → :0.0+X,Y）', () => {
  assert.equal(grabInput(':0', { x: 100, y: 200, width: 800, height: 600 }), ':0.0+100,200')
  assert.equal(grabInput(':1.0', { x: 0, y: 0, width: 800, height: 600 }), ':1.0+0,0')
  assert.equal(grabInput('', { x: 1, y: 2, width: 800, height: 600 }), ':0.0+1,2')
})

await test('buildH264Args：软编 libx264 + zerolatency + 1s GOP + yuv420p + Annex B 到 stdout', () => {
  const args = buildH264Args({
    display: ':0', region: { x: 100, y: 200, width: 1920, height: 1080 }, frameRate: 60, preset: 'veryfast',
  })
  const joined = args.join(' ')
  assert.ok(joined.includes('-f x11grab'), '必须用 x11grab 抓屏')
  assert.ok(joined.includes('-video_size 1920x1080'))
  assert.ok(joined.includes('-i :0.0+100,200'), '输入串带偏移（窗口模式只抓那一块）')
  assert.ok(joined.includes('-c:v libx264'), '用户明确要软编：必须是 libx264，不是 h264_nvenc')
  assert.equal(joined.includes('nvenc'), false)
  assert.ok(joined.includes('-preset veryfast'))
  assert.ok(joined.includes('-tune zerolatency'))
  assert.ok(joined.includes('-g 60'), 'GOP = fps（1 秒一个 IDR，丢帧/重连 1s 内自愈）')
  assert.ok(joined.includes('-bf 0'), '不用 B 帧（零延迟 + 逐帧喂解码器）')
  assert.ok(joined.includes('keyint=60:min-keyint=60:scenecut=0:rc-lookahead=0:sync-lookahead=0'))
  assert.ok(joined.includes('-pix_fmt yuv420p'), 'x11grab 是 bgr0，不转 yuv420p 浏览器解不了')
  assert.deepEqual(args.slice(-3), ['-f', 'h264', '-'], '裸 Annex B 输出到 stdout')
})

await test('buildH264Args：帧率夹紧、预设白名单、argv 里没有任何用户字符串', () => {
  const high = buildH264Args({ display: ':0', region: { x: 0, y: 0, width: 640, height: 480 }, frameRate: 120, preset: 'veryfast' })
  assert.equal(high[high.indexOf('-framerate') + 1], String(H264_MAX_FPS))
  const low = buildH264Args({ display: ':0', region: { x: 0, y: 0, width: 640, height: 480 }, frameRate: 1, preset: 'veryfast' })
  assert.equal(low[low.indexOf('-framerate') + 1], String(H264_MIN_FPS))
  const bogus = buildH264Args({ display: ':0', region: { x: 0, y: 0, width: 640, height: 480 }, frameRate: 60, preset: 'h264_nvenc' })
  assert.equal(bogus[bogus.indexOf('-preset') + 1], 'veryfast', '白名单外的预设回落到默认值')
  for (const preset of H264_PRESETS) {
    const args = buildH264Args({ display: ':0', region: { x: 0, y: 0, width: 640, height: 480 }, frameRate: 60, preset })
    assert.equal(args[args.indexOf('-preset') + 1], preset)
  }

  for (const value of high) {
    assert.equal(/[;&|`$<>]/.test(value), false, `argv 里出现可疑字符：${value}`)
  }
})

await test('h264StreamKey：区域/帧率/预设/目标任一变化都要重启进程', () => {
  const base = { region: { x: 0, y: 0, width: 1920, height: 1080 }, frameRate: 60, preset: 'veryfast', target: 'screen' }
  const key = h264StreamKey(base)
  assert.equal(h264StreamKey({ ...base }), key, '同样参数 = 同一指纹（不白重启）')
  assert.notEqual(h264StreamKey({ ...base, region: { x: 1, y: 0, width: 1920, height: 1080 } }), key)
  assert.notEqual(h264StreamKey({ ...base, frameRate: 30 }), key)
  assert.notEqual(h264StreamKey({ ...base, preset: 'ultrafast' }), key)
  assert.notEqual(h264StreamKey({ ...base, target: 'window' }), key)
})

await test('parseFfmpegCapabilities：认 libx264 与 x11grab，不把 libx264rgb 当 libx264', () => {
  const encoders = [
    'Encoders:',
    ' V....D libx264              libx264 H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10 (codec h264)',
    ' V....D libx264rgb           libx264 H.264 / AVC / MPEG-4 AVC (codec h264)',
  ].join('\n')
  assert.deepEqual(parseFfmpegCapabilities(encoders, ' D  x11grab         X11 screen capture, using XCB'), { libx264: true, x11grab: true })
  assert.deepEqual(
    parseFfmpegCapabilities(' V....D libx264rgb  x', ' D  x11grab  y'),
    { libx264: false, x11grab: true },
    'libx264rgb 输出 RGB，浏览器解不了，不能当 libx264 用',
  )
  assert.deepEqual(parseFfmpegCapabilities(' V....D h264_nvenc  x', ' D  v4l2  y'), { libx264: false, x11grab: false })
})

console.log('[unit] H.264 通道：WebCodecs 能力判定与降级文案')
await test('checkWebCodecs：缺 VideoDecoder / 非安全上下文 → 不支持且有可操作文案', () => {
  assert.equal(checkWebCodecs(undefined).supported, false)
  assert.match(checkWebCodecs(undefined).reason ?? '', /WebCodecs/)
  const missing = checkWebCodecs({})
  assert.equal(missing.supported, false)
  assert.match(missing.reason ?? '', /WebCodecs/)
  assert.ok((missing.hint ?? '').length > 0, '必须给可操作建议（不是只说"不支持"）')
  assert.equal(checkWebCodecs({ VideoDecoder: function Decoder() {} }).supported, true)
  const insecure = checkWebCodecs({ VideoDecoder: function Decoder() {}, isSecureContext: false })
  assert.equal(insecure.supported, false)
  assert.match(insecure.hint ?? '', /https|127\.0\.0\.1/)
})

console.log('[unit] H.264 通道：设置/路由接线')
await test('H.264 默认设置：关闭 + 60fps + veryfast；mergeSettings 逐字段收敛', () => {
  assert.deepEqual(H264_DEFAULTS, { enabled: false, frameRate: 60, preset: 'veryfast' })
  assert.deepEqual(SETTINGS_DEFAULTS.h264, H264_DEFAULTS, '设置默认值必须与 H264_DEFAULTS 同源')
  assert.deepEqual(STREAM_CHANNELS, ['vnc', 'h264'])
  assert.equal(WS_H264_PATH, '/api/desktop-stream/h264')

  const merged = mergeSettings({ h264: { enabled: true, frameRate: 999, preset: 'nvnec' } })
  assert.equal(merged.h264.enabled, true)
  assert.equal(merged.h264.frameRate, H264_MAX_FPS, '帧率夹到上限')
  assert.equal(merged.h264.preset, 'veryfast', '预设白名单外回落默认')
  const low = mergeSettings({ h264: { enabled: false, frameRate: 1, preset: 'ultrafast' } })
  assert.equal(low.h264.frameRate, H264_MIN_FPS)
  assert.equal(low.h264.preset, 'ultrafast')
  assert.deepEqual(mergeSettings({}).h264, H264_DEFAULTS, '缺字段用默认值补齐')
  assert.deepEqual(mergeSettings({ h264: { enabled: true } }).h264.frameRate, 60)
})

await test('parseH264Target：windowId 只放行十进制/0x，screen 优先，缺省沿用当前目标', () => {
  assert.deepEqual(parseH264Target('/api/desktop-stream/h264?windowId=801'), { kind: 'window', windowId: '801' })
  assert.deepEqual(parseH264Target('/api/desktop-stream/h264?windowId=0x2d1'), { kind: 'window', windowId: '721' })
  assert.deepEqual(parseH264Target('/api/desktop-stream/h264?screen=1'), { kind: 'screen' })
  assert.deepEqual(parseH264Target('/api/desktop-stream/h264'), { kind: 'screen' })
  assert.deepEqual(
    parseH264Target('/api/desktop-stream/h264', { kind: 'window', windowId: '42' }),
    { kind: 'window', windowId: '42' },
    '切通道必须保留目标窗口',
  )
  assert.throws(() => parseH264Target('/api/desktop-stream/h264?windowId=801%20-viewonly'), /windowId 非法/)
  assert.throws(() => parseH264Target('/api/desktop-stream/h264?windowId=-id'), /windowId 非法/)
})

console.log('[unit] 0.4.1 输入注入：请求体校验与注入安全')

function rejects(body, pattern) {
  const result = parseInputBatch(body)
  assert.equal(result.ok, false, `应当被拒：${JSON.stringify(body)}`)
  assert.match(result.error, pattern)
}

await test('parseInputBatch：单条与批量都接受，批量上限 32', () => {
  const single = parseInputBatch({ type: 'move', x: 10, y: 20 })
  assert.equal(single.ok, true)
  assert.deepEqual(single.events, [{ type: 'move', x: 10, y: 20 }])

  const batch = parseInputBatch({
    events: [
      { type: 'move', x: 1, y: 2 },
      { type: 'button', action: 'down', button: 1 },
      { type: 'wheel', ticks: -3 },
      { type: 'key', action: 'press', keysym: 'Return' },
    ],
  })
  assert.equal(batch.ok, true)
  assert.equal(batch.events.length, 4)
  assert.deepEqual(batch.events[2], { type: 'wheel', ticks: -3 })

  rejects({ events: [] }, /不能为空/)
  rejects({ events: new Array(INPUT_MAX_BATCH + 1).fill({ type: 'key', action: 'press', keysym: 'a' }) }, /最多/)
  rejects({ events: {} }, /必须是数组/)
  rejects(null, /JSON 对象/)
  rejects('move', /JSON 对象/)
})

await test('注入安全：shell 元字符/命令替换/反引号一律拒绝（不拼 shell，也不给拼接留口子）', () => {
  const attacks = [
    'a; rm -rf /',
    '$(touch /tmp/pwned)',
    '`id`',
    'a && curl evil',
    'a | sh',
    'a > /tmp/x',
    "a' ; id ; '",
    'a\nid',
    'Return; rm -rf ~',
    '--clearmodifiers',
    '-rf',
    'A'.repeat(40),
  ]
  for (const keysym of attacks) {
    rejects({ type: 'key', action: 'press', keysym }, /白名单/)
  }

  for (const keysym of ['F1', 'Super_L', 'Print', 'KP_Enter', 'aa', 'AE']) {
    rejects({ type: 'key', action: 'press', keysym }, /白名单/)
  }

  for (const keysym of ['a', 'z', '0', '9', 'Return', 'Tab', 'Escape', 'BackSpace', 'Delete', 'Home', 'End',
    'Page_Up', 'Page_Down', 'Left', 'Right', 'Up', 'Down', 'space', 'Control_L', 'Alt_R', 'Shift_L', 'period']) {
    assert.equal(parseInputBatch({ type: 'key', action: 'press', keysym }).ok, true, `${keysym} 应当在白名单里`)
  }
  assert.equal(isAllowedKeysym('Return'), true)
  assert.equal(isAllowedKeysym('Return;id'), false)
  assert.equal(isShellSafeToken('Return'), true)
  assert.equal(isShellSafeToken('a b'), false)
  assert.equal(isShellSafeToken('$(id)'), false)
  assert.equal(KEY_SYMBOL_ALLOWED.includes('space'), true)
})

await test('注入安全：字段白名单严格（多一个字段就 400，不做任意透传）', () => {
  rejects({ type: 'move', x: 1, y: 2, cmd: 'rm -rf /' }, /只接受 type\/x\/y/)
  rejects({ type: 'button', action: 'click', button: 1, shell: 'sh -c id' }, /只接受 type\/action\/button/)
  rejects({ type: 'wheel', ticks: 1, repeat: 99 }, /只接受 type\/ticks/)
  rejects({ type: 'key', action: 'press', keysym: 'a', argv: ['--repeat', '999'] }, /只接受 type\/action\/keysym/)
  rejects({ type: 'tap', x: 1 }, /未知事件类型/)
  rejects({ events: [{ type: 'move', x: 1, y: 2 }], extra: true }, /只接受 events/)
})

await test('注入安全：数值域（按钮 1-5、坐标上限、滚轮 tick 上限、非零）', () => {
  rejects({ type: 'button', action: 'click', button: 0 }, /只接受 1\/2\/3\/4\/5/)
  rejects({ type: 'button', action: 'click', button: 6 }, /只接受 1\/2\/3\/4\/5/)
  rejects({ type: 'button', action: 'click', button: '1' }, /只接受 1\/2\/3\/4\/5/)
  rejects({ type: 'button', action: 'dblclick', button: 1 }, /只接受 click\/down\/up/)
  rejects({ type: 'move', x: -1, y: 0 }, /整数/)
  rejects({ type: 'move', x: 0.5, y: 0 }, /整数/)
  rejects({ type: 'move', x: INPUT_MAX_COORD + 1, y: 0 }, /整数/)
  rejects({ type: 'move', x: 'NaN', y: 0 }, /整数/)
  rejects({ type: 'wheel', ticks: 0 }, /非零整数/)
  rejects({ type: 'wheel', ticks: 11 }, /非零整数/)
  rejects({ type: 'key', action: 'hold', keysym: 'a' }, /只接受 press\/down\/up/)
  assert.deepEqual(INPUT_BUTTONS, [1, 2, 3, 4, 5])
})

await test('buildXdotoolArgs：唯一 argv 组装点，各动作的命令与参数正确', () => {
  assert.deepEqual(buildXdotoolArgs({ type: 'move', x: 12, y: 34 }), ['mousemove', '--sync', '12', '34'])
  assert.deepEqual(buildXdotoolArgs({ type: 'button', action: 'click', button: 1 }), ['click', '1'])
  assert.deepEqual(buildXdotoolArgs({ type: 'button', action: 'down', button: 3 }), ['mousedown', '3'])
  assert.deepEqual(buildXdotoolArgs({ type: 'button', action: 'up', button: 2 }), ['mouseup', '2'])

  assert.deepEqual(buildXdotoolArgs({ type: 'wheel', ticks: 3 }), ['click', '--repeat', '3', '5'])
  assert.deepEqual(buildXdotoolArgs({ type: 'wheel', ticks: -2 }), ['click', '--repeat', '2', '4'])
  assert.deepEqual(buildXdotoolArgs({ type: 'key', action: 'press', keysym: 'Return' }), ['key', 'Return'])
  assert.deepEqual(buildXdotoolArgs({ type: 'key', action: 'down', keysym: 'Shift_L' }), ['keydown', 'Shift_L'])
  assert.deepEqual(buildXdotoolArgs({ type: 'key', action: 'up', keysym: 'Shift_L' }), ['keyup', 'Shift_L'])

  const all = [
    buildXdotoolArgs({ type: 'move', x: 1, y: 2 }),
    buildXdotoolArgs({ type: 'wheel', ticks: 5 }),
    buildXdotoolArgs({ type: 'key', action: 'press', keysym: 'Control_L' }),
  ].flat()
  for (const token of all) assert.equal(/[;&|`$<>(){}[\]\\'"\s]/.test(token), false, `argv 里出现可疑字符：${token}`)
})

await test('keysymFromKey：字母/数字/符号/方向键/修饰键都映射，不认识的一律 undefined', () => {
  assert.equal(keysymFromKey({ key: 'a' }), 'a')
  assert.equal(keysymFromKey({ key: 'A' }), 'a', '大写按小写发（Shift 由修饰键自己表达）')
  assert.equal(keysymFromKey({ key: '7' }), '7')
  assert.equal(keysymFromKey({ key: ' ' }), 'space')
  assert.equal(keysymFromKey({ key: 'Enter' }), 'Return')
  assert.equal(keysymFromKey({ key: 'Backspace' }), 'BackSpace')
  assert.equal(keysymFromKey({ key: 'PageUp' }), 'Page_Up')
  assert.equal(keysymFromKey({ key: 'ArrowLeft' }), 'Left')
  assert.equal(keysymFromKey({ key: 'Shift' }), 'Shift_L')
  assert.equal(keysymFromKey({ key: 'Control' }), 'Control_L')
  assert.equal(keysymFromKey({ key: '/' }), 'slash')
  assert.equal(keysymFromKey({ key: '.' }), 'period')

  assert.equal(keysymFromKey({ key: 'F1' }), undefined)
  assert.equal(keysymFromKey({ key: '好' }), undefined)
  assert.equal(keysymFromKey({ key: 'Dead' }), undefined)
  assert.equal(keysymFromKey({ key: '' }), undefined)
})

await test('wheelTicksFromDelta / isInsideRegion：格数换算与几何复核', () => {
  assert.equal(wheelTicksFromDelta(0), 0)
  assert.equal(wheelTicksFromDelta(120), 1)
  assert.equal(wheelTicksFromDelta(-120), -1)
  assert.equal(wheelTicksFromDelta(20), 1)
  assert.equal(wheelTicksFromDelta(2000), 10, '夹到上限')
  assert.equal(wheelTicksFromDelta(-2000), -10)
  assert.equal(wheelTicksFromDelta(Number.NaN), 0)

  const window = { x: 100, y: 200, width: 800, height: 600 }
  assert.equal(isInsideRegion({ x: 100, y: 200 }, window), true)
  assert.equal(isInsideRegion({ x: 899, y: 799 }, window), true)
  assert.equal(isInsideRegion({ x: 900, y: 400 }, window), false, '右边界外一格即越界')
  assert.equal(isInsideRegion({ x: 99, y: 400 }, window), false)
  assert.equal(isInsideRegion({ x: 400, y: 800 }, window), false)
  assert.equal(isInsideRegion({ x: 1, y: 1 }, undefined), false, '几何未知时一律不允许注入')
})

console.log('[unit] 0.4.1 输入注入：宿主侧合并 / 限流 / 越界')

function makeInjector(geometry, options = {}) {
  const execCalls = []
  let now = 1_000_000
  const timers = []
  const injector = new InputInjector({
    display: ':0',
    tooling: { xdotool: '/usr/bin/xdotool' },
    env: {},
    exec: (file, argv) => { execCalls.push({ file, argv }) },
    now: () => now,
    schedule: (fn, delayMs) => { const handle = { fn, delayMs }; timers.push(handle); return handle },
    clear: (handle) => { const index = timers.indexOf(handle); if (index >= 0) timers.splice(index, 1) },
    ...options,
  })
  injector.setGeometry(geometry)
  return {
    injector,
    execCalls,

    advance(ms) { now += ms },

    flushTimers() {
      const pending = timers.splice(0, timers.length)
      for (const timer of pending) timer.fn()
    },
    get now() { return now },
  }
}

await test('move 合并：8ms 窗口内只保留最后一个位置（前面的不注入、计入 coalesced）', () => {
  const harness = makeInjector({ x: 0, y: 0, width: 1920, height: 1080 })
  harness.injector.push([
    { type: 'move', x: 10, y: 10 },
    { type: 'move', x: 20, y: 20 },
    { type: 'move', x: 30, y: 30 },
  ])
  assert.equal(harness.execCalls.length, 0, '窗口没到点之前不注入（合并中）')
  assert.equal(harness.injector.countersSnapshot().coalesced, 2)
  harness.flushTimers()
  assert.deepEqual(harness.execCalls.map((call) => call.argv), [['mousemove', '--sync', '30', '30']])
  assert.equal(harness.injector.countersSnapshot().moves, 1)
})

await test('move + click 的顺序：点击前先把在途移动刷出去（否则会点在上一个位置）', () => {
  const harness = makeInjector({ x: 0, y: 0, width: 1920, height: 1080 })
  harness.injector.push([{ type: 'move', x: 100, y: 150 }, { type: 'button', action: 'down', button: 1 }])
  assert.deepEqual(harness.execCalls.map((call) => call.argv), [
    ['mousemove', '--sync', '100', '150'],
    ['mousedown', '1'],
  ])
})

await test('速率上限 120 ev/s：超限丢弃并计数（不排队）', () => {
  const harness = makeInjector({ x: 0, y: 0, width: 1920, height: 1080 })
  const clicks = []
  for (let index = 0; index < INPUT_MAX_EVENTS_PER_SEC + 30; index += 1) {
    clicks.push({ type: 'button', action: 'click', button: 1 })
  }
  harness.injector.push(clicks)
  const counters = harness.injector.countersSnapshot()
  assert.equal(counters.clicks, INPUT_MAX_EVENTS_PER_SEC, `1 秒窗口内最多 ${INPUT_MAX_EVENTS_PER_SEC} 条`)
  assert.equal(counters.dropped, 30)

  harness.advance(1001)
  harness.injector.push([{ type: 'button', action: 'click', button: 1 }])
  assert.equal(harness.injector.countersSnapshot().clicks, INPUT_MAX_EVENTS_PER_SEC + 1)
})

await test('坐标越界：按当前抓取几何丢弃并计数（窗口模式只认那个窗口的矩形）', () => {
  const harness = makeInjector({ x: 300, y: 200, width: 800, height: 600 })
  harness.injector.push([{ type: 'move', x: 10, y: 10 }])
  harness.flushTimers()
  assert.equal(harness.execCalls.length, 0, '窗口外的坐标绝不注入')
  assert.equal(harness.injector.countersSnapshot().rejected, 1)

  harness.injector.push([{ type: 'move', x: 350, y: 250 }])
  harness.flushTimers()
  assert.deepEqual(harness.execCalls.map((call) => call.argv), [['mousemove', '--sync', '350', '250']])
  assert.equal(harness.injector.countersSnapshot().moves, 1)
})

await test('缺 xdotool：注入被计为拒绝（报告里 available=false，绝不假装在控）', () => {
  const harness = makeInjector(undefined, { tooling: {} })
  harness.injector.setGeometry({ x: 0, y: 0, width: 100, height: 100 })
  harness.injector.push([{ type: 'button', action: 'click', button: 1 }])
  assert.equal(harness.execCalls.length, 0)
  assert.equal(harness.injector.available(), false)
  assert.equal(harness.injector.countersSnapshot().rejected, 1)
  const status = harness.injector.status()
  assert.equal(status.available, false)
  assert.equal(status.active, false)
  assert.deepEqual(status.counters, harness.injector.countersSnapshot())
})

await test('计数器与审计口径：只有数量，没有任何按键内容', () => {
  const harness = makeInjector({ x: 0, y: 0, width: 1920, height: 1080 })
  harness.injector.push([
    { type: 'key', action: 'down', keysym: 'Control_L' },
    { type: 'key', action: 'press', keysym: 'a' },
    { type: 'key', action: 'up', keysym: 'Control_L' },
    { type: 'button', action: 'click', button: 1 },
    { type: 'wheel', ticks: 1 },
  ])
  const counters = harness.injector.countersSnapshot()
  assert.deepEqual(counters, { moves: 0, clicks: 2, keys: 3, dropped: 0, coalesced: 0, rejected: 0 })

  assert.deepEqual(Object.keys(counters).sort(), ['clicks', 'coalesced', 'dropped', 'keys', 'moves', 'rejected'])
  const serialized = JSON.stringify(counters)
  assert.equal(serialized.includes('Control_L'), false)
  assert.equal(serialized.includes('a"'), false)
  assert.deepEqual(emptyCounters(), counters === null ? {} : emptyCounters())
})

await test('reset()：控制会话结束时清计数与在途移动（不把上一轮的账带进下一次审计）', () => {
  const harness = makeInjector({ x: 0, y: 0, width: 1920, height: 1080 })
  harness.injector.push([{ type: 'button', action: 'click', button: 1 }])
  harness.injector.push([{ type: 'move', x: 5, y: 5 }])
  harness.injector.reset()
  harness.flushTimers()
  assert.equal(harness.execCalls.length, 1, 'reset 之后在途移动不得再注入')
  assert.deepEqual(harness.injector.countersSnapshot(), emptyCounters())
})

await test('INPUT_MOVE_COALESCE_MS 是 8ms（合并窗口的唯一口径）', () => {
  assert.equal(INPUT_MOVE_COALESCE_MS, 8)
})

console.log('[unit] 0.4.1 网关错误 / 非 JSON 响应 / 重试与退避')

await test('502 HTML：识别成「网关错误 502」+ 重试建议，文案里没有 HTML 原文', () => {
  const html = '<!DOCTYPE html><html><head><title>502 Bad Gateway</title></head><body>cloudflare</body></html>'
  const classified = classifyResponse(502, 'text/html; charset=UTF-8', html)
  assert.equal(classified.kind, 'gateway')
  assert.equal(classified.status, 502)
  assert.equal(classified.message, '网关错误 502')
  assert.match(classified.hint, /几秒后重试/)
  assert.match(classified.hint, /HTTP 502/)
  assert.match(classified.hint, /content-type text\/html/)
  assert.equal(classified.message.includes('DOCTYPE'), false)
  assert.equal(classified.hint.includes('DOCTYPE'), false)
  assert.equal(gatewayMessage(504), '网关错误 504')
  assert.deepEqual(GATEWAY_STATUS, [502, 503, 504])

  const plain = classifyResponse(500, 'text/plain', 'upstream exploded: stack trace ...')
  assert.equal(plain.kind, 'non-json')
  assert.match(plain.message, /HTTP 500/)
  assert.equal(plain.message.includes('stack trace'), false)

  assert.equal(classifyResponse(200, 'application/json', '{"ok":true}').kind, 'json')
  assert.equal(classifyResponse(204, undefined, '').kind, 'empty')
})

await test('requestJson：幂等 GET 遇 502 自动重试 2 次（共 3 次尝试），恢复后正常返回', async () => {
  let attempts = 0
  const sleeps = []
  const html = '<!DOCTYPE html><html><body>502</body></html>'
  const outcome = await requestJson({
    retry: true,
    sleep: async (ms) => { sleeps.push(ms) },
    send: async () => {
      attempts += 1
      if (attempts <= 2) return { kind: 'response', status: 502, ok: false, text: html, contentType: 'text/html' }
      return { kind: 'response', status: 200, ok: true, text: '{"ok":true,"value":42}', contentType: 'application/json' }
    },
  })
  assert.equal(attempts, 3, '首次 + 2 次重试 = 3 次尝试')
  assert.deepEqual(sleeps, [300, 800], '退避 300ms / 800ms')
  assert.equal(outcome.ok, true)
  assert.equal(outcome.value.value, 42)
})

await test('requestJson：一直 502 时重试 2 次后放弃，错误是「网关错误 502」且可重试', async () => {
  let attempts = 0
  const outcome = await requestJson({
    retry: true,
    sleep: async () => {},
    send: async () => {
      attempts += 1
      return { kind: 'response', status: 502, ok: false, text: '<!DOCTYPE html>', contentType: 'text/html' }
    },
  })
  assert.equal(attempts, 3)
  assert.equal(outcome.ok, false)
  assert.equal(outcome.failure.message, '网关错误 502')
  assert.equal(outcome.failure.retryable, true)
  assert.equal(outcome.failure.status, 502)
  assert.match(outcome.failure.hint, /几秒后重试/)
})

await test('requestJson：写请求（start/stop）不自动重试；网络错误才重试', async () => {
  let writeAttempts = 0
  const wrote = await requestJson({
    retry: false,
    sleep: async () => {},
    send: async () => { writeAttempts += 1; return { kind: 'response', status: 502, ok: false, text: '<html>', contentType: 'text/html' } },
  })
  assert.equal(writeAttempts, 1, 'POST 不允许自动重发（可能重复起进程/重复点击）')
  assert.equal(wrote.ok, false)
  assert.equal(wrote.failure.message, '网关错误 502')

  let networkAttempts = 0
  const networked = await requestJson({
    retry: true,
    sleep: async () => {},
    send: async () => { networkAttempts += 1; return { kind: 'network', message: '请求失败：/api/x', hint: '检查网络' } },
  })
  assert.equal(networkAttempts, 3, '幂等读遇网络错误也要重试 2 次')
  assert.equal(networked.ok, false)
  assert.equal(networked.failure.retryable, true)

  let businessAttempts = 0
  const business = await requestJson({
    retry: true,
    sleep: async () => {},
    send: async () => {
      businessAttempts += 1
      return { kind: 'response', status: 409, ok: false, text: '{"ok":false,"error":"当前不是控制模式","hint":"先接管控制"}', contentType: 'application/json' }
    },
  })
  assert.equal(businessAttempts, 1)
  assert.equal(business.failure.message, '当前不是控制模式')
  assert.equal(business.failure.hint, '先接管控制')
  assert.equal(business.failure.retryable, false)
})

await test('retryDelay / nextPollDelay：退避阶梯与恢复', () => {
  assert.deepEqual(READ_RETRY_PLAN.delays, [300, 800])
  assert.equal(READ_RETRY_PLAN.retries, 2)
  assert.equal(retryDelay(READ_RETRY_PLAN, 1), 300)
  assert.equal(retryDelay(READ_RETRY_PLAN, 2), 800)
  assert.equal(retryDelay(READ_RETRY_PLAN, 9), 800, '超出长度取最后一个')

  assert.equal(nextPollDelay(0, 3000), 3000)
  assert.equal(nextPollDelay(1, 3000), 5000)
  assert.equal(nextPollDelay(2, 3000), 5000)
  assert.equal(nextPollDelay(9, 3000), 5000)
  assert.equal(nextPollDelay(3, 5000), 5000)
})

console.log('[unit] 0.4.1 心跳与通道控制参数')

await test('心跳阈值：25s 间隔、2 分钟判死（同一个判据给宿主与浏览器）', () => {
  assert.equal(H264_HEARTBEAT_MS, 25_000)
  assert.equal(H264_HEARTBEAT_TIMEOUT_MS, 120_000)
  assert.ok(H264_HEARTBEAT_TIMEOUT_MS >= H264_HEARTBEAT_MS * 4, '超时至少要有 4 个心跳周期的余量')

  const t0 = 1_700_000_000_000
  assert.equal(isHeartbeatExpired(t0, t0 + 25_000), false, '刚发过心跳不算超时')
  assert.equal(isHeartbeatExpired(t0, t0 + 119_000), false)
  assert.equal(isHeartbeatExpired(t0, t0 + 121_000), true)
  assert.equal(isHeartbeatExpired(t0, t0 + 5_000, 4_000), true, '自定义阈值')
  assert.equal(isHeartbeatExpired(Number.NaN, t0), false, '坏输入不判死')

  assert.equal(shouldSendHeartbeat(t0, t0 + 24_000), false)
  assert.equal(shouldSendHeartbeat(t0, t0 + 25_000), true)
  assert.equal(shouldSendHeartbeat(t0, t0 + 60_000, 30_000), true)
})

await test('parseH264Control：只认 control=1/true（其余一律只读）', () => {
  assert.equal(parseH264Control('/api/desktop-stream/h264?control=1'), true)
  assert.equal(parseH264Control('/api/desktop-stream/h264?control=true'), true)
  assert.equal(parseH264Control('/api/desktop-stream/h264?control=0'), false)
  assert.equal(parseH264Control('/api/desktop-stream/h264?control='), false)
  assert.equal(parseH264Control('/api/desktop-stream/h264?control=yes'), false)
  assert.equal(parseH264Control('/api/desktop-stream/h264?Control=1'), false)
  assert.equal(parseH264Control('/api/desktop-stream/h264'), false)
  assert.equal(parseH264Control(undefined), false)
})

console.log(`\n[unit] 全部通过：${passed} 项`)
