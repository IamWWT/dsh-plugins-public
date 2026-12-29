import { strict as assert } from 'node:assert'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')

const { resolveConfig } = await import(resolve(root, 'src/host/config.ts'))
const { BrowserSession } = await import(resolve(root, 'src/host/session.ts'))

const TARGET = 'http://127.0.0.1:9500/login?redirect=/skills?tab=terminal'
const evidence = {}
let session

console.log(`[live] 目标页：${TARGET}`)
const workDir = await mkdtemp(join(tmpdir(), 'dsh-agent-browser-live-'))
const config = resolveConfig({
  profileDir: join(workDir, 'profile'),
  dataDir: join(workDir, 'shots'),
  headless: true,
  windowWidth: 1280,
  windowHeight: 900,
  navigationTimeoutMs: 25_000,
})
console.log(`[live] 临时 profile：${config.profileDir}（用完即删，不碰 ~/.dsh/agent-browser-profile）`)

try {
  session = new BrowserSession(config)

  const endOpen = session.begin('打开登录页')
  const opened = await session.open(TARGET)
  endOpen()
  evidence.open = { url: opened.url, title: opened.title, settled: opened.value.settled, elapsedMs: opened.value.elapsedMs }
  console.log(`[live] 打开：url=${opened.url}`)
  console.log(`[live] 标题：${opened.title}（settled=${String(opened.value.settled)}，${opened.value.elapsedMs}ms）`)

  const snap = await session.snapshot()
  const snapshot = snap.value
  const passwordField = snapshot.elements.find(item => item.tag === 'input' && item.type === 'password')
  const usernameField = snapshot.elements.find(item => item.tag === 'input' && (item.type === 'text' || item.type === 'email'))
  const loginButton = snapshot.elements.find(item => /登录|login|sign in/i.test(`${item.name} ${item.text ?? ''}`))
  evidence.snapshot = {
    url: snapshot.url,
    title: snapshot.title,
    readyState: snapshot.readyState,
    forms: snapshot.forms,
    passwordFields: snapshot.passwordFields,
    elementCount: snapshot.elementCount,
    textPreview: snapshot.text.slice(0, 300),
    username: usernameField === undefined ? null : { selector: usernameField.selector, name: usernameField.name, placeholder: usernameField.placeholder ?? null },
    password: passwordField === undefined ? null : { selector: passwordField.selector, name: passwordField.name, value: passwordField.value },
    loginButton: loginButton === undefined ? null : { selector: loginButton.selector, name: loginButton.name, text: loginButton.text ?? null, disabled: loginButton.disabled === true },
  }
  console.log(`[live] 快照：readyState=${snapshot.readyState} 表单=${snapshot.forms} 密码框=${snapshot.passwordFields} 可交互元素=${snapshot.elementCount}`)
  console.log(`[live] 用户名框：${usernameField === undefined ? '未找到' : usernameField.selector}（${usernameField?.name ?? ''}）`)
  console.log(`[live] 密码框：${passwordField === undefined ? '未找到' : passwordField.selector}（name=${passwordField?.name ?? ''}，值回显=${String(passwordField?.value)}）`)
  console.log(`[live] 登录按钮：${loginButton === undefined ? '未找到' : `${loginButton.selector}（${loginButton.text ?? loginButton.name}）`}`)

  assert.ok(snapshot.title.trim() !== '', '标题为空')
  assert.ok(/Agent|智能体/.test(snapshot.title), `标题不符合预期：${snapshot.title}`)
  assert.ok(passwordField !== undefined, '页面上没找到密码框')
  assert.ok(loginButton !== undefined, '页面上没找到登录按钮')
  assert.ok(snapshot.passwordFields >= 1, 'passwordFields 统计为 0')

  const shot = await session.screenshot()
  const shotStat = await stat(shot.path)
  const head = (await readFile(shot.path)).subarray(0, 8)
  evidence.screenshot = { path: shot.path, bytes: shotStat.size, rev: shot.rev, pngMagic: head.toString('hex') }
  console.log(`[live] 截图：${shot.path}（${shotStat.size} 字节，rev=${shot.rev}，magic=${head.toString('hex')}）`)
  assert.equal(head[0], 0x89, 'PNG 魔数不符')
  assert.ok(shotStat.size > 10_000, `截图过小：${shotStat.size} 字节`)

  await session.click(passwordField.selector)
  const focusCheck = await session.snapshot()
  evidence.pointerClick = {
    clicked: passwordField.selector,
    activeTag: focusCheck.value.elements.find(item => item.selector === passwordField.selector)?.tag ?? null,
    urlUnchanged: focusCheck.value.url === snapshot.url,
  }
  console.log(`[live] 点密码框后 URL 未跳转=${String(focusCheck.value.url === snapshot.url)}`)

  const buttonBefore = await session.hitTest(loginButton.selector)
  evidence.buttonBeforeFill = buttonBefore.value
  console.log(`[live] 按钮命中测试（表单不完整）：clickable=${String(buttonBefore.value.clickable)} disabled=${String(buttonBefore.value.disabled)} 命中=${String(buttonBefore.value.hitSelector)}`)

  const fakeUser = 'dsh-agent-browser-probe'
  const fakePassword = 'probe-not-a-credential-0x42'
  if (usernameField !== undefined) {
    const filledUser = await session.fill(usernameField.selector, fakeUser)
    evidence.fillUsername = { selector: filledUser.value.target.selector, length: filledUser.value.length }
    console.log(`[live] 填用户名：${filledUser.value.target.selector} → 长度 ${filledUser.value.length}`)
    assert.equal(filledUser.value.length, fakeUser.length, '用户名填写长度不符')
  }
  const filledPassword = await session.fill(passwordField.selector, fakePassword)
  evidence.fillPassword = { selector: filledPassword.value.target.selector, length: filledPassword.value.length, echoed: JSON.stringify(filledPassword.value.target) }
  console.log(`[live] 填密码：${filledPassword.value.target.selector} → 长度 ${filledPassword.value.length}（回显=${JSON.stringify(filledPassword.value.target.value)}）`)
  assert.equal(filledPassword.value.length, fakePassword.length, '密码填写长度不符')
  assert.equal(filledPassword.value.target.value, '***', '密码值必须被脱敏为 ***')

  const buttonAfter = await session.hitTest(loginButton.selector)
  evidence.buttonAfterFill = buttonAfter.value
  console.log(`[live] 按钮命中测试（表单填好后）：clickable=${String(buttonAfter.value.clickable)} disabled=${String(buttonAfter.value.disabled)} 命中=${String(buttonAfter.value.hitSelector)}`)
  assert.equal(buttonAfter.value.inViewport, true, '登录按钮不在视口内')
  assert.equal(buttonAfter.value.clickable, true, '登录按钮填好表单后仍不可点（被遮挡或仍 disabled）')

  const afterFill = (await session.snapshot()).value
  const passwordAfter = afterFill.elements.find(item => item.tag === 'input' && item.type === 'password')
  evidence.afterFill = { passwordValue: passwordAfter?.value, url: afterFill.url, title: afterFill.title }
  assert.equal(passwordAfter?.value, '***', '快照里密码值必须恒为 ***')
  assert.ok(!JSON.stringify(afterFill).includes(fakePassword), '快照里出现了明文密码')
  console.log('[live] 快照复核：密码值仍为 ***，明文未出现在快照 JSON 中')

  const state = session.state()
  evidence.panelState = { running: state.running, url: state.url, title: state.title, rev: state.rev, busy: state.busy, activeAt: state.activeAt > 0, lastAction: state.lastAction, profileDir: state.profileDir, shareCredentials: state.shareCredentials }
  console.log(`[live] 面板状态：running=${String(state.running)} url=${state.url} rev=${state.rev} busy=${state.busy} shareCredentials=${String(state.shareCredentials)}`)
  assert.equal(state.running, true, '会话状态未标记 running')
  assert.equal(state.busy, 0, '操作结束后 busy 应归零')
  assert.equal(state.activeAt > 0, true, 'activeAt 未刷新（右侧栏自动展开依赖它）')
  assert.equal(state.rev > 0, true, '截图代数未增长')
  assert.equal(state.shareCredentials, false, '凭据共享默认必须 false')

  const pressed = await session.press('Tab')
  evidence.press = pressed.value
  console.log(`[live] 按键：${pressed.value.key}（code=${pressed.value.code}）`)
} catch (error) {
  console.error(`[live] 失败：${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  process.exitCode = 1
} finally {
  if (session !== undefined) {
    await session.close().catch(() => undefined)
    session.stop?.()
  }
  await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  console.log('[live] 临时 profile 已删除')
}

if (process.exitCode === 1) {
  console.error('[live] 结果：失败')
} else {
  console.log('[live] 结果：全部通过')
  console.log('[live] 证据（JSON）：')
  console.log(JSON.stringify(evidence, null, 2))
}
