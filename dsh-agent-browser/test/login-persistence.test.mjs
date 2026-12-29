import { strict as assert } from 'node:assert'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startTestSite, TEST_PASSWORD, TEST_USER } from './helpers/test-site.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')

const { resolveConfig } = await import(resolve(root, 'src/host/config.ts'))
const { BrowserSession } = await import(resolve(root, 'src/host/session.ts'))

const workDir = await mkdtemp(join(tmpdir(), 'dsh-agent-browser-login-'))
const sharedProfile = join(workDir, 'profile-shared')
const otherProfile = join(workDir, 'profile-other')
const failures = []
let passed = 0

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

function makeSession(profileDir, extra = {}) {
  return new BrowserSession(resolveConfig({
    profileDir,
    dataDir: join(workDir, `shots-${Date.now()}-${Math.round(Math.random() * 1e6)}`),
    headless: true,
    navigationTimeoutMs: 20_000,
    ...extra,
  }))
}

const site = await startTestSite()
console.log(`[login] 测试站点：${site.url}`)

try {
  console.log('[login] A. 持久 profile 复用登录态')
  const first = makeSession(sharedProfile)
  await first.open(`${site.url}/`)
  const firstText = (await first.snapshot()).value.text
  console.log(`[login] 会话①写入：${firstText.split('\n').join(' / ')}`)
  check('会话①写入了 cookie 与 localStorage', () => {
    assert.ok(firstText.includes('已写入'), '首页脚本未执行')
  })
  await first.close()

  const second = makeSession(sharedProfile)
  await second.open(`${site.url}/probe`)
  const probeText = (await second.snapshot()).value.text
  console.log(`[login] 会话②（同一 profile）读到：${probeText.split('\n').join(' / ')}`)
  check('重启浏览器后 cookie 与 localStorage 仍在（profile 复用登录态）', () => {
    assert.ok(probeText.includes('cookie=1'), `cookie 未复用：${probeText}`)
    assert.ok(probeText.includes('ls=1'), `localStorage 未复用：${probeText}`)
  })
  await second.close()

  const isolated = makeSession(otherProfile)
  await isolated.open(`${site.url}/probe`)
  const isolatedText = (await isolated.snapshot()).value.text
  await isolated.close()
  console.log(`[login] 换 profile 目录后读到：${isolatedText.split('\n').join(' / ')}`)
  check('换 profile 目录读不到（证明确实来自持久 profile 磁盘）', () => {
    assert.ok(isolatedText.includes('cookie=0'), `隔离 profile 竟然有 cookie：${isolatedText}`)
  })

  console.log('[login] B. 环境变量凭据登录（shareCredentials=true）')
  const USER_ENV = 'DSH_AB_TEST_USERNAME'
  const PASS_ENV = 'DSH_AB_TEST_PASSWORD'
  process.env[USER_ENV] = TEST_USER
  process.env[PASS_ENV] = TEST_PASSWORD
  const loginSession = makeSession(join(workDir, 'profile-login'), {
    shareCredentials: true,
    usernameEnv: USER_ENV,
    passwordEnv: PASS_ENV,
  })
  const loginResult = await loginSession.login({ url: `${site.url}/login` })
  const after = (await loginSession.snapshot()).value
  const loginJson = JSON.stringify(loginResult.value)
  console.log(`[login] 登录结果：submitted=${String(loginResult.value.submitted)} passwordFieldPresent=${String(loginResult.value.passwordFieldPresent)} urlAfter=${loginResult.value.urlAfter}`)
  console.log(`[login] 提交后页面文本：${after.text.split('\n').join(' / ')}`)
  check('browser_login 提交一次并离开登录页', () => {
    assert.equal(loginResult.value.submitted, true)
    assert.equal(loginResult.value.passwordFieldPresent, false, '提交后仍停留在含密码框的表单上')
    assert.ok(loginResult.value.urlAfter.endsWith('/welcome'), `未落到 /welcome：${loginResult.value.urlAfter}`)
    assert.ok(after.text.includes('欢迎回来'), `页面不是已登录态：${after.text}`)
  })
  check('登录结果不含用户名/密码明文', () => {
    assert.ok(!loginJson.includes(TEST_PASSWORD), '返回值泄漏了密码')
    assert.ok(!loginJson.includes(TEST_USER), '返回值泄漏了用户名')
    assert.ok(loginJson.includes('"usernameFilled":true'))
    assert.ok(loginJson.includes('"passwordFilled":true'))
  })
  check('站点只收到一次登录 POST（不重试、不爆破）', () => {
    const posts = site.hits.filter(hit => hit === 'POST /api/login').length
    assert.equal(posts, 1, `登录提交次数应恰好 1，实际 ${posts}`)
  })
  await loginSession.close()

  console.log('[login] C. shareCredentials 开关语义')
  const closedSession = makeSession(join(workDir, 'profile-guard'))
  let guardError = ''
  try {
    await closedSession.login({ url: `${site.url}/login` })
  } catch (error) {
    guardError = error instanceof Error ? error.message : String(error)
  }
  console.log(`[login] shareCredentials=false：${guardError}`)
  check('关闭时拒绝并指向开关', () => {
    assert.ok(guardError.includes('shareCredentials'), guardError)
  })
  await closedSession.close()

  const missingSession = makeSession(join(workDir, 'profile-missing'), {
    shareCredentials: true,
    usernameEnv: 'DSH_AB_NOT_SET_USER',
    passwordEnv: 'DSH_AB_NOT_SET_PASS',
  })
  let missingError = ''
  try {
    await missingSession.login({ url: `${site.url}/login` })
  } catch (error) {
    missingError = error instanceof Error ? error.message : String(error)
  }
  console.log(`[login] 环境变量为空：${missingError}`)
  check('变量缺失时点名缺哪个，且不回显值', () => {
    assert.ok(missingError.includes('DSH_AB_NOT_SET_USER'), missingError)
    assert.ok(missingError.includes('DSH_AB_NOT_SET_PASS'), missingError)
  })
  await missingSession.close()

  delete process.env[USER_ENV]
  delete process.env[PASS_ENV]
} catch (error) {
  failures.push(`未捕获异常：${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  console.error(`[login] 异常：${error instanceof Error ? error.stack ?? error.message : String(error)}`)
} finally {
  await site.close()
  await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  console.log('[login] 测试站点已关闭，临时 profile 已删除')
}

console.log('')
if (failures.length > 0) {
  console.error(`[login] 失败 ${failures.length} 项：`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}
console.log(`[login] 全部通过：${passed} 项`)
