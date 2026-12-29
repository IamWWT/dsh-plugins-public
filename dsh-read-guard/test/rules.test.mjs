#!/usr/bin/env node
import assert from 'node:assert/strict'
import { homedir } from 'node:os'
import { apply, inject, judge, judgeCommand, judgePath, loadPolicy, name } from '../src/index.ts'

const HOME = homedir()
let pass = 0
let fail = 0

function hit(input, kind, why) {
  const got = judgePath(input)
  try {
    assert.ok(got !== undefined, `应命中但放行了：${why}（${input}）`)
    assert.equal(got.kind, kind, `类别不符：${why}（${input} → ${got.kind}，期望 ${kind}）`)
    pass += 1
  } catch (error) {
    fail += 1
    console.error(`  ✗ ${error.message}`)
  }
}

function allow(input, why) {
  const got = judgePath(input)
  try {
    assert.equal(got, undefined, `应放行但命中 ${got?.kind}：${why}（${input}）`)
    pass += 1
  } catch (error) {
    fail += 1
    console.error(`  ✗ ${error.message}`)
  }
}

function command(cmd, expectHit, why) {
  const got = judgeCommand(cmd)
  try {
    if (expectHit) assert.ok(got !== undefined, `命令应命中但放行：${why}（${cmd}）`)
    else assert.equal(got, undefined, `命令应放行但命中 ${got?.kind}：${why}（${cmd}）`)
    pass += 1
  } catch (error) {
    fail += 1
    console.error(`  ✗ ${error.message}`)
  }
}

console.log('— 敏感目录（任何位置出现即拦）')
hit(`${HOME}/.ssh/id_rsa`, 'ssh', 'SSH 私钥')
hit('~/.ssh/id_ed25519', 'ssh', '波浪号写法也要拦')
hit(`${HOME}/.ssh/known_hosts`, 'ssh', '整个 .ssh 目录不放行（不只私钥）')
hit(`${HOME}/.gnupg/secring.gpg`, 'gpg', 'GPG 目录')
hit(`${HOME}/.aws/credentials`, 'cloud', 'AWS 凭据')
hit(`${HOME}/.kube/config`, 'cloud', 'kubeconfig 内含证书与 token')
hit(`${HOME}/.docker/config.json`, 'tool', 'docker 凭据（registry token）')
hit('/srv/app/.ssh/id_rsa', 'ssh', '非家目录下的 .ssh 同样拦')
hit('.ssh/id_rsa', 'ssh', '相对路径写法也拦')

console.log('— 密钥与凭据文件名')
hit(`${HOME}/projects/x/deploy.key`, 'key', '家目录下的私钥文件')
hit(`${HOME}/.netrc`, 'cred', '.netrc 存机器口令')
hit(`${HOME}/.git-credentials`, 'cred', 'git 明文凭据')
hit('/root/id_rsa', 'ssh', 'id_* 名字在任何位置都拦')
hit(`${HOME}/.config/gh/hosts.yml`, 'cred', 'gh CLI 的 token 落盘位置')

console.log('— 家目录根的 .env 与 npmrc（项目内同名文件是模板，放行）')
hit(`${HOME}/.env`, 'env', '家目录根 .env')
hit(`${HOME}/.npmrc`, 'cred', '家目录根 .npmrc 常含 registry token')
allow(`${HOME}/projects/app/.env.example`, '项目内模板')
allow(`${HOME}/projects/app/.env`, '项目内 .env 是正常工作对象')
allow(`${HOME}/projects/app/.env.local`, '项目内 .env.local 同上')
allow('/tmp/fixtures/test.pem', '临时目录里的测试证书')
allow(`${HOME}/certs/README.md`, '非密钥文件')

console.log('— ~/.dsh 已豁免：目录与配置文件放行，凭据类文件仍拦')
allow(`${HOME}/.dsh`, '整个 ~/.dsh 目录不再视为敏感路径')
allow(`${HOME}/.dsh/xxx`, '任务要求：访问 ~/.dsh/xxx 不被拦')
allow(`${HOME}/.dsh/logs/dsh-web.out.log`, '日志是工作材料')
hit(`${HOME}/.dsh/agentgateway.env`, 'cred', '网关 env 文件')
hit(`${HOME}/.dsh/profiles/web/tokens.json`, 'cred', 'token 文件')
hit(`${HOME}/.dsh/profiles/web/secrets.yml`, 'cred', 'secrets 文件')
hit(`${HOME}/.dsh/server.key`, 'key', '密钥后缀在 ~/.dsh 下同样拦')
allow(`${HOME}/.dsh/profiles/web/cordis.yml`, '流水线配置是工作材料')
allow(`${HOME}/.dsh/profiles/web/package.json`, '包清单')

console.log('— 移除 .dsh 不得放松其它敏感路径')
hit(`${HOME}/.ssh/id_rsa`, 'ssh', 'SSH 私钥仍拦（与 .dsh 豁免对照）')
hit('~/.ssh/id_ed25519', 'ssh', '波浪号写法仍拦')
hit(`${HOME}/.aws/credentials`, 'cloud', 'AWS 凭据仍拦')
hit(`${HOME}/.gnupg/private-keys-v1.d/k.key`, 'gpg', 'GPG 目录仍拦')
hit(`${HOME}/.netrc`, 'cred', '.netrc 仍拦')
hit(`${HOME}/.git-credentials`, 'cred', 'git 明文凭据仍拦')
hit(`${HOME}/.credentials.yaml`, 'cred', '.credentials.yaml 仍拦')
hit(`${HOME}/.dsh/profiles/web/credentials.yaml`, 'cred', '~/.dsh 下文件名含 credential 的仍拦')

console.log('— 系统敏感文件')
hit('/etc/shadow', 'system', 'shadow')
hit('/etc/sudoers.d/ops', 'system', 'sudoers 片段')

console.log('— 工具调用面（名字 + 参数）')
{
  const cases = [
    [{ name: 'read', arguments: { file_path: `${HOME}/.ssh/id_rsa` } }, true, 'read 私钥'],
    [{ name: 'read_image', arguments: { file_path: `${HOME}/.aws/credentials` } }, true, 'read_image 凭据'],
    [{ name: 'write', arguments: { file_path: `${HOME}/.ssh/authorized_keys`, content: 'x' } }, true, '写 authorized_keys 同样拦'],
    [{ name: 'edit', arguments: { file_path: `${HOME}/.gnupg/gpg.conf` } }, true, 'edit 敏感目录'],
    [{ name: 'apply_patch', arguments: { input: '*** Begin Patch\n*** Update File: .ssh/authorized_keys\n*** End Patch' } }, true, '补丁里的路径'],
    [{ name: 'apply_patch', arguments: { input: '*** Begin Patch\n*** Add File: src/a.ts\n+x\n*** End Patch' } }, false, '补丁里的正常路径'],
    [{ name: 'read', arguments: { file_path: 'src/a.ts' } }, false, '读源码'],
    [{ name: 'read', arguments: {} }, false, '参数缺失不炸也不拦'],
    [{ name: 'unknown_tool', arguments: { file_path: `${HOME}/.ssh/id_rsa` } }, false, '不认识的工具不越权判定'],
  ]
  for (const [call, expectHit, why] of cases) {
    const got = judge(call)
    try {
      if (expectHit) assert.ok(got !== undefined, `应拦：${why}`)
      else assert.equal(got, undefined, `应放行：${why}（实际拦了）`)
      pass += 1
    } catch (error) {
      fail += 1
      console.error(`  ✗ ${error.message}`)
    }
  }
}

console.log('— shell 命令行（只拦「有读取动作」的）')
command(`cat ${HOME}/.ssh/id_rsa`, true, 'cat 私钥')
command('base64 ~/.aws/credentials | head -3', true, '管道读凭据')
command('cp ~/.ssh/id_rsa /tmp/k', true, '拷出去也算越界')
command('echo x >> ~/.ssh/authorized_keys', true, '追加公钥')
command(`grep -r token ${HOME}/.dsh`, false, '~/.dsh 整体豁免，命令里出现目录本身不再拦')
command(`ls -la ${HOME}/.dsh`, false, '列 ~/.dsh 目录不拦')
command('cat ~/.dsh/agentgateway.env', true, '~/.dsh 下的凭据文件仍拦')
command('cat ~/.ssh/id_rsa', true, '私钥仍拦（对照）')
command('cd ~/.ssh && ls -la', false, '纯导航与列目录不拦')
command('ls -la ~/.ssh', false, '列目录不拦')
command('git status --short', false, '无关命令')
command('node -e "console.log(1)"', false, '无关命令 2')

console.log('— 插件入口（假宿主，验证真的把守卫挂上去了）')
{
  let registered
  const fakeCtx = { tools: { guard: fn => { registered = fn } } }
  try {
    assert.equal(name, 'dsh-read-guard', '插件名须与包名一致（profile 条目 id）')
    assert.deepEqual(inject, ['tools'], 'inject 只声明 tools')
    apply(fakeCtx)
    assert.equal(typeof registered, 'function', 'apply 必须注册守卫')
    assert.ok(registered({ name: 'read', arguments: { file_path: `${HOME}/.ssh/id_rsa` } }), '守卫须拒绝私钥')
    assert.equal(registered({ name: 'read', arguments: { file_path: 'src/a.ts' } }), undefined, '守卫须放行源码')
    assert.throws(() => apply({ tools: {} }), /guard is unavailable/)
    pass += 1
  } catch (error) {
    fail += 1
    console.error(`  ✗ ${error.message}`)
  }
}

console.log('— 用户配置策略')
{
  const ok = (cond, why) => {
    try { assert.ok(cond, why); pass += 1 } catch (error) { fail += 1; console.error(`  ✗ ${error.message}`) }
  }
  const P = loadPolicy({
    allowPaths: ['~/proj/certs', '~/.dsh/work'],
    denyPaths: ['~/proj/certs/private'],
    extraSensitiveDirs: ['.vault'],
  })

  ok(judgePath(`${HOME}/proj/certs/dev.pem`, 'read', P) === undefined, 'allowPaths 可放行密钥后缀')
  ok(judgePath(`${HOME}/proj/certs/private/x.pem`, 'read', P)?.kind === 'cred', 'denyPaths 优先于 allowPaths')
  ok(judgePath(`${HOME}/.dsh/work/a.key`, 'read', P) === undefined, 'allowPaths 可放行 ~/.dsh 下子路径')
  ok(judgePath(`${HOME}/.dsh/.credentials.yaml`, 'read', P)?.kind === 'cred', 'allow 子路径不影响其他凭据文件')
  ok(judgePath(`${HOME}/x/.vault/secret.txt`, 'read', P)?.kind === 'cred', 'extraSensitiveDirs 生效')
  ok(judgePath(`${HOME}/x/.vault/secret.txt`, 'read') === undefined, 'extraSensitiveDirs 只影响传入的策略')
  ok(judgePath(`${HOME}/.ssh/id_rsa`, 'read', P)?.kind === 'ssh', '未在 allow 中的敏感目录仍拦')
  ok(judgeCommand(`cat ${HOME}/proj/certs/dev.pem`, P) === undefined, '命令行同样受 allowPaths 影响')
  ok(judgeCommand(`cat ${HOME}/proj/certs/private/k.pem`, P)?.kind === 'cred', '命令行 denyPaths 优先')

  for (const root of ['~/.ssh', '~/.dsh', '~/.aws']) {
    let threw = false
    try { loadPolicy({ allowPaths: [root] }) } catch { threw = true }
    ok(threw, `allowPaths 拒绝放行 ${root} 根`)
  }
  let threwRelative = false
  try { loadPolicy({ allowPaths: ['relative/path'] }) } catch { threwRelative = true }
  ok(threwRelative, 'allowPaths 拒绝相对路径')
  ok(loadPolicy() .allowPaths.length === 0, '缺省策略为空（行为不变）')
}

console.log()
if (fail > 0) {
  console.error(`失败 ${fail} 项 / 通过 ${pass} 项`)
  process.exit(1)
}
console.log(`全部通过：${pass} 项`)
