#!/usr/bin/env node
import assert from 'node:assert/strict'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { registerRoutes } from '../src/host/routes.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

let failures = 0
async function check(name, fn) {
  try {
    await fn()
    console.log(`  PASS  ${name}`)
  } catch (error) {
    failures += 1
    console.error(`  FAIL  ${name}\n        ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  }
}

async function expectStatus(response, status, name) {
  const text = await response.clone().text()
  assert.equal(response.status, status, `${name} 期望 ${status}，实际 ${response.status}；body=${text.slice(0, 200)}`)
}

async function makeFixture() {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-remote-files-'))
  const home = path.join(base, 'home')
  const outside = path.join(base, 'outside')
  await fs.mkdir(path.join(home, 'sub'), { recursive: true })
  await fs.mkdir(outside, { recursive: true })
  await fs.writeFile(path.join(home, 'a.txt'), 'hello world\n')
  await fs.writeFile(path.join(home, 'sub', 'b.bin'), Buffer.from([0, 1, 2, 3, 4]))
  await fs.writeFile(path.join(outside, 'secret.txt'), 'top secret\n')
  await fs.mkdir(path.join(home, '.ssh'), { recursive: true })
  await fs.writeFile(path.join(home, '.ssh', 'id_rsa'), 'not a real key\n')
  await fs.symlink(outside, path.join(home, 'escape'))
  await fs.symlink(path.join(home, 'a.txt'), path.join(home, 'link-ok.txt'))

  const routes = new Map()
  const ctx = {
    connection: {
      fetch: {
        register(route) {
          assert.equal(routes.has(route.path), false, `重复注册 ${route.path}`)
          routes.set(route.path, route)
          return () => {}
        },
      },
    },
  }
  const cfg = {
    home,
    rootSpecs: [home],
    deny: ['id_rsa', '.ssh'],
    maxUploadBytes: 1024,
    maxListEntries: 100,
    dataDir: path.join(base, 'data'),
    auditLog: path.join(base, 'data', 'audit.log'),
    audit: true,
  }
  await registerRoutes(ctx, cfg, '0.1.0')

  async function call(routePath, init) {
    const url = new URL(`http://127.0.0.1:3082${routePath}`)
    const request = new Request(url, init)
    const target = routes.get(url.pathname)
    assert.ok(target !== undefined, `未注册路由 ${url.pathname}`)
    assert.ok(target.methods.includes(request.method), `${url.pathname} 不支持 ${request.method}`)
    return target.fetch(request)
  }

  return { base, home, outside, routes, call }
}

const fixture = await makeFixture()
const { base, home, outside, routes, call } = fixture

try {
  console.log('[smoke] 路由注册')
  await check('注册 5 条 exact 路由', () => {
    assert.equal(routes.size, 5)
    for (const p of [
      '/api/remote-files.health',
      '/api/remote-files.list',
      '/api/remote-files.download',
      '/api/remote-files.upload',
      '/api/remote-files.mkdir',
    ]) assert.ok(routes.has(p), `缺少 ${p}`)
  })
  await check('upload 声明 streaming（无聚合上限、带背压）', () => {
    assert.equal(routes.get('/api/remote-files.upload').requestBody, 'streaming')
  })

  console.log('[smoke] health')
  {
    const response = await call('/api/remote-files.health', { method: 'GET' })
    await expectStatus(response, 200, 'health')
    const body = await response.json()
    await check('health 返回版本与根', async () => {
      assert.equal(body.version, '0.1.0')
      assert.deepEqual(body.roots, [await fs.realpath(home)])
      assert.equal(body.maxUploadBytes, 1024)
    })
  }

  console.log('[smoke] list')
  {
    const response = await call(`/api/remote-files.list?path=${encodeURIComponent(home)}`, { method: 'GET' })
    await expectStatus(response, 200, 'list')
    const body = await response.json()
    await check('列出目录与文件，目录在前', () => {
      const names = body.entries.map((entry) => entry.name)
      assert.ok(names.includes('a.txt'))
      assert.ok(names.includes('sub'))
      assert.equal(body.entries[0].dir, true, '目录应排在前面')
      assert.equal(body.parent, null, '根目录没有上级')
    })
    await check('符号链接逃逸标记 blocked', () => {
      const escape = body.entries.find((entry) => entry.name === 'escape')
      assert.ok(escape !== undefined)
      assert.equal(escape.blocked, true)
      assert.equal(escape.dir, false)
    })
    await check('根内符号链接可用', () => {
      const link = body.entries.find((entry) => entry.name === 'link-ok.txt')
      assert.equal(link.blocked, false)
      assert.equal(link.link, true)
    })
    await check('拒绝名单条目被标记', () => {
      const hit = body.entries.find((entry) => entry.name === '.ssh')
      assert.equal(hit.blocked, true)
    })
  }
  await check('list 越界（外部路径）→ 403', async () => {
    const response = await call(`/api/remote-files.list?path=${encodeURIComponent(outside)}`, { method: 'GET' })
    await expectStatus(response, 403, 'list outside')
  })
  await check('list 经符号链接越界 → 403', async () => {
    const response = await call(`/api/remote-files.list?path=${encodeURIComponent(path.join(home, 'escape'))}`, { method: 'GET' })
    await expectStatus(response, 403, 'list escape')
  })
  await check('list 相对路径 → 400', async () => {
    const response = await call('/api/remote-files.list?path=relative/x', { method: 'GET' })
    await expectStatus(response, 400, 'list relative')
  })

  console.log('[smoke] download')
  {
    const target = path.join(home, 'a.txt')
    const response = await call(`/api/remote-files.download?path=${encodeURIComponent(target)}`, { method: 'GET' })
    await expectStatus(response, 200, 'download')
    const text = await response.text()
    const headers = Object.fromEntries(response.headers.entries())
    await check('内容与 Content-Disposition 正确', () => {
      assert.equal(text, 'hello world\n')
      assert.equal(headers['content-length'], '12')
      assert.match(headers['content-disposition'], /^attachment; filename="a\.txt"; filename\*=UTF-8''a\.txt$/)
      assert.equal(headers['accept-ranges'], 'bytes')
    })
  }
  {
    const target = path.join(home, 'a.txt')
    const response = await call(`/api/remote-files.download?path=${encodeURIComponent(target)}`, {
      method: 'GET',
      headers: { range: 'bytes=0-4' },
    })
    await expectStatus(response, 206, 'range')
    await check('Range 返回 206 与片段', async () => {
      assert.equal(await response.text(), 'hello')
      assert.equal(response.headers.get('content-range'), 'bytes 0-4/12')
    })
  }
  {
    const target = path.join(home, 'a.txt')
    const response = await call(`/api/remote-files.download?path=${encodeURIComponent(target)}`, { method: 'HEAD' })
    await check('HEAD 无 body 但有长度', async () => {
      assert.equal(response.status, 200)
      assert.equal(response.headers.get('content-length'), '12')
      assert.equal(await response.text(), '')
    })
  }
  {
    const response = await call(`/api/remote-files.download?path=${encodeURIComponent(path.join(home, 'sub'))}`, { method: 'GET' })
    await check('下载目录 → 400', async () => { await expectStatus(response, 400, 'download dir') })
  }
  {
    const response = await call(`/api/remote-files.download?path=${encodeURIComponent(path.join(outside, 'secret.txt'))}`, { method: 'GET' })
    await check('下载越界文件 → 403', async () => { await expectStatus(response, 403, 'download outside') })
  }
  {
    const response = await call(`/api/remote-files.download?path=${encodeURIComponent(path.join(home, 'escape', 'secret.txt'))}`, { method: 'GET' })
    await check('下载经符号链接越界 → 403', async () => { await expectStatus(response, 403, 'download escape') })
  }
  {
    const response = await call(`/api/remote-files.download?path=${encodeURIComponent(path.join(home, 'a.txt'))}`, {
      method: 'GET',
      headers: { range: 'bytes=99-100' },
    })
    await check('非法 Range → 416', async () => {
      assert.equal(response.status, 416)
      assert.equal(response.headers.get('content-range'), 'bytes */12')
    })
  }

  console.log('[smoke] upload')
  {
    const bytes = Buffer.from('uploaded bytes')
    const response = await call(`/api/remote-files.upload?dir=${encodeURIComponent(home)}&name=up.txt`, {
      method: 'PUT',
      body: bytes,
    })
    await expectStatus(response, 200, 'upload')
    const body = await response.json()
    await check('上传落盘且字节一致', async () => {
      assert.equal(body.bytes, bytes.length)
      assert.equal(await fs.readFile(path.join(home, 'up.txt'), 'utf8'), 'uploaded bytes')
    })
    await check('无残留临时文件', async () => {
      const names = await fs.readdir(home)
      assert.equal(names.some((name) => name.startsWith('.dsh-upload-')), false)
    })
  }
  {
    const response = await call(`/api/remote-files.upload?dir=${encodeURIComponent(home)}&name=up.txt`, {
      method: 'PUT',
      body: Buffer.from('again'),
    })
    await check('同名无 overwrite → 409', async () => { await expectStatus(response, 409, 'upload conflict') })
    const second = await call(`/api/remote-files.upload?dir=${encodeURIComponent(home)}&name=up.txt&overwrite=1`, {
      method: 'PUT',
      body: Buffer.from('again'),
    })
    await check('overwrite=1 覆盖成功', async () => {
      await expectStatus(second, 200, 'upload overwrite')
      assert.equal(await fs.readFile(path.join(home, 'up.txt'), 'utf8'), 'again')
    })
  }
  {
    const response = await call(`/api/remote-files.upload?dir=${encodeURIComponent(home)}&name=big.bin`, {
      method: 'PUT',
      body: Buffer.alloc(4096, 7),
    })
    await check('超上限 → 413', async () => { await expectStatus(response, 413, 'upload too large') })
    await check('超限不留残片', async () => {
      const names = await fs.readdir(home)
      assert.equal(names.includes('big.bin'), false)
      assert.equal(names.some((name) => name.startsWith('.dsh-upload-')), false)
    })
  }
  {
    const response = await call(`/api/remote-files.upload?dir=${encodeURIComponent(home)}&name=${encodeURIComponent('../evil.txt')}`, {
      method: 'PUT',
      body: Buffer.from('x'),
    })
    await check('路径穿越名 → 400', async () => { await expectStatus(response, 400, 'upload traversal') })
  }
  {
    const response = await call(`/api/remote-files.upload?dir=${encodeURIComponent(outside)}&name=evil.txt`, {
      method: 'PUT',
      body: Buffer.from('x'),
    })
    await check('上传到根外 → 403', async () => { await expectStatus(response, 403, 'upload outside') })
  }
  {
    const response = await call(`/api/remote-files.upload?dir=${encodeURIComponent(home)}&name=${encodeURIComponent('中文 名.txt')}`, {
      method: 'PUT',
      body: Buffer.from('cn'),
    })
    await check('中文文件名可用', async () => {
      await expectStatus(response, 200, 'upload cn')
      assert.equal(await fs.readFile(path.join(home, '中文 名.txt'), 'utf8'), 'cn')
    })
  }

  console.log('[smoke] mkdir')
  {
    const response = await call('/api/remote-files.mkdir', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ dir: home, name: '新建目录' }),
    })
    await expectStatus(response, 200, 'mkdir')
    await check('目录已创建', async () => {
      const stat = await fs.stat(path.join(home, '新建目录'))
      assert.equal(stat.isDirectory(), true)
    })
    const again = await call('/api/remote-files.mkdir', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ dir: home, name: '新建目录' }),
    })
    await check('重复创建 → 409', async () => { await expectStatus(again, 409, 'mkdir conflict') })
    const bad = await call('/api/remote-files.mkdir', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ dir: home, name: 'a/b' }),
    })
    await check('名称含分隔符 → 400', async () => { await expectStatus(bad, 400, 'mkdir bad name') })
  }

  console.log('[smoke] 审计日志')
  {
    const auditPath = path.join(base, 'data', 'audit.log')
    for (let i = 0; i < 40; i += 1) {
      try {
        await fs.stat(auditPath)
        break
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
    }
    const lines = (await fs.readFile(auditPath, 'utf8')).trim().split('\n')
    await check('记录下载/上传/建目录且不含文件内容', () => {
      const records = lines.map((line) => JSON.parse(line))
      assert.ok(records.some((r) => r.action === 'download'))
      assert.ok(records.some((r) => r.action === 'upload'))
      assert.ok(records.some((r) => r.action === 'mkdir'))
      assert.equal(lines.join('').includes('hello world'), false, '审计日志不得包含文件内容')
      for (const record of records) assert.equal(typeof record.ts, 'string')
    })
  }

  console.log('[smoke] Host 构建产物导出')
  {
    const mod = await import(path.join(root, 'lib', 'index.js'))
    const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'))
    await check('产物导出 name/VERSION/inject/apply/Config', () => {
      assert.equal(mod.name, 'dsh-remote-files')
      assert.equal(mod.VERSION, pkg.version)
      assert.deepEqual(mod.inject, ['connection'])
      assert.equal(typeof mod.apply, 'function')
      assert.ok(mod.Config !== undefined)
    })
  }
} finally {
  await fs.rm(base, { recursive: true, force: true })
}

if (failures > 0) {
  console.error(`\n[smoke] ${failures} 项失败`)
  process.exit(1)
}
console.log('[smoke] 全部通过')
