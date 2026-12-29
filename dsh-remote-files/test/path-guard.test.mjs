#!/usr/bin/env node
import assert from 'node:assert/strict'
import * as path from 'node:path'
import { denyHit, guardNewChild, isInside, parentWithin } from '../src/host/paths.ts'

let failures = 0
function check(name, fn) {
  try {
    fn()
    console.log(`  PASS  ${name}`)
  } catch (error) {
    failures += 1
    console.error(`  FAIL  ${name}\n        ${error instanceof Error ? error.message : String(error)}`)
  }
}

console.log('[path-guard] isInside 边界')
check('相同路径在内', () => { assert.equal(isInside('/a/b', '/a/b'), true) })
check('子路径在内', () => { assert.equal(isInside('/a/b', '/a/b/c/d'), true) })
check('前缀相似但不同根不在内', () => { assert.equal(isInside('/a/b', '/a/bx'), false) })
check('兄弟目录不在内', () => { assert.equal(isInside('/a/b', '/a/bb/c'), false) })
check('..foo 是合法子目录名（不是越界）', () => { assert.equal(isInside('/a/b', '/a/b/..foo'), true) })
check('上跳一层不在内', () => { assert.equal(isInside('/a/b', '/a/b/../c'), false) })

console.log('[path-guard] denyHit')
const deny = ['.ssh', '.config/dsh', 'id_rsa']
check('单段命中（深层）', () => { assert.equal(denyHit(deny, '/home/u', '/home/u/work/.ssh/key'), '.ssh') })
check('多段前缀命中', () => { assert.equal(denyHit(deny, '/home/u', '/home/u/.config/dsh/settings.yaml'), '.config/dsh') })
check('多段前缀不匹配近似路径', () => { assert.equal(denyHit(deny, '/home/u', '/home/u/.config/dsh2/x'), undefined) })
check('普通路径不命中', () => { assert.equal(denyHit(deny, '/home/u', '/home/u/Downloads/x.zip'), undefined) })
check('家目录外不套用相对前缀规则', () => { assert.equal(denyHit(['.config/dsh'], '/home/u', '/srv/.config/dsh/x'), undefined) })

console.log('[path-guard] guardNewChild')
const roots = ['/home/u']
check('合法单段名', () => {
  const out = guardNewChild(roots, deny, '/home/u', '/home/u/Downloads', 'a.zip')
  assert.equal(out.ok, true)
  assert.equal(out.real, path.join('/home/u/Downloads', 'a.zip'))
})
check('含斜杠拒绝', () => { assert.equal(guardNewChild(roots, deny, '/home/u', '/home/u', 'a/b').ok, false) })
check('含反斜杠拒绝', () => { assert.equal(guardNewChild(roots, deny, '/home/u', '/home/u', 'a\\b').ok, false) })
check('.. 拒绝', () => { assert.equal(guardNewChild(roots, deny, '/home/u', '/home/u', '..').ok, false) })
check('命中拒绝名单拒绝', () => {
  const out = guardNewChild(roots, ['.ssh'], '/home/u', '/home/u/.ssh', 'authorized_keys')
  assert.equal(out.ok, false)
  assert.equal(out.status, 403)
})
check('父目录在根外拒绝', () => { assert.equal(guardNewChild(roots, deny, '/home/u', '/etc', 'x').ok, false) })
check('超长名拒绝', () => { assert.equal(guardNewChild(roots, deny, '/home/u', '/home/u', 'x'.repeat(256)).ok, false) })

console.log('[path-guard] parentWithin')
check('子目录有上级', () => { assert.equal(parentWithin(['/home/u'], '/home/u/a/b'), '/home/u/a') })
check('根目录无上级', () => { assert.equal(parentWithin(['/home/u'], '/home/u'), null) })
check('根外无上级', () => { assert.equal(parentWithin(['/home/u'], '/etc'), null) })

if (failures > 0) {
  console.error(`\n[path-guard] ${failures} 项失败`)
  process.exit(1)
}
console.log('[path-guard] 全部通过')
