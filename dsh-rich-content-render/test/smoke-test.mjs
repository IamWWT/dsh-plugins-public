#!/usr/bin/env node
import { readFileSync, existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import vm from 'node:vm'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const { classify, looksLikeMermaid, looksLikeSvg, looksLikeHtml, langOf, sourceOf, sourceHash } = await import(resolve(root, 'src/client/detect.ts'))

let failures = 0
function test(name, fn) {
  try {
    fn()
    console.log(`  ok   ${name}`)
  } catch (error) {
    failures += 1
    console.error(`  FAIL ${name}\n       ${String(error instanceof Error ? error.message : error).replace(/\n/g, '\n       ')}`)
  }
}

console.log('[smoke] mermaid 判型')

const shouldMatch = [
  'graph TD\n  A-->B',
  'flowchart LR\n  A-->B',
  'sequenceDiagram\n  A->>B: hi',
  'classDiagram\n  A <|-- B',
  'stateDiagram-v2\n  [*] --> A',
  'erDiagram\n  A ||--o{ B : has',
  'gantt\n  title x\n  section a\n  t1: 2026-01-01, 3d',
  'pie title x\n  "a": 1',
  'mindmap\n  root((x))',
  'timeline\n  2026 : x',
  'gitGraph\n  commit',
  'C4Context\n  Person(a, "b")',
  '  \n\n%%{init: {"theme":"base"}}%%\ngraph TD\n A-->B',
  'sankey-beta\n\nA,B,1',
]
for (const sample of shouldMatch) {
  test(`命中：${JSON.stringify(sample.split('\n')[0] || sample.slice(0, 20))}`, () => {
    assert.equal(looksLikeMermaid(sample), true)
  })
}

const shouldMiss = [
  'const x = 1',
  'graphql query { a }',
  'grep -rn foo .',
  'graphs',
  'piechart',
  '',
  '   ',
  '// sequenceDiagram',
]
for (const sample of shouldMiss) {
  test(`不命中：${JSON.stringify(sample)}`, () => {
    assert.equal(looksLikeMermaid(sample), false)
  })
}

console.log('[smoke] svg 判型')
const svgHit = [
  '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>',
  '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">\n  <rect width="50" height="50"/>\n</svg>',
]
for (const sample of svgHit) {
  test(`svg 命中：${sample.slice(0, 24)}…`, () => assert.equal(looksLikeSvg(sample), true))
}
const svgMiss = [
  'const svg = "<svg>"',
  '<svgfoo></svgfoo>',
  '<div><svg></svg></div>',
  '',
]
for (const sample of svgMiss) {
  test(`svg 不命中：${JSON.stringify(sample.slice(0, 24))}`, () => assert.equal(looksLikeSvg(sample), false))
}

console.log('[smoke] html 判型')
const htmlHit = [
  '<!DOCTYPE html><html><body>hi</body></html>',
  '<!doctype html>\n<html lang="zh-CN">\n<head><title>t</title></head>\n<body></body>\n</html>',
  '<html><head></head><body><b>x</b></body></html>',
]
for (const sample of htmlHit) {
  test(`html 命中：${sample.slice(0, 24)}…`, () => assert.equal(looksLikeHtml(sample), true))
}
const htmlMiss = [
  '<div>hello</div>',
  '<span>x</span>',
  'function html() { return "<html>" }',
  '',
]
for (const sample of htmlMiss) {
  test(`html 不命中：${JSON.stringify(sample.slice(0, 24))}`, () => assert.equal(looksLikeHtml(sample), false))
}

console.log('[smoke] 指纹')
test('相同源码指纹相同', () => assert.equal(sourceHash('graph TD\nA-->B'), sourceHash('graph TD\nA-->B')))
test('变化源码指纹不同', () => assert.notEqual(sourceHash('graph TD\nA-->B'), sourceHash('graph TD\nA-->C')))

console.log('[smoke] 产物')
const dist = resolve(root, 'dist')
for (const file of ['index.js', 'client.js', 'client.rich-content.js']) {
  test(`产物存在：dist/${file}`, () => assert.equal(existsSync(resolve(dist, file)), true))
}
if (existsSync(resolve(dist, 'client.js'))) {
  const client = readFileSync(resolve(dist, 'client.js'), 'utf8')
  test('client 含 __ModuleLoader__', () => assert.match(client, /__ModuleLoader__/))
  test('client 无顶层 import/export', () => assert.doesNotMatch(client, /^\s*(import|export)\s/m))
  test('client 可被 vm.Script 解析', () => { new vm.Script(client) })
  test('client 引用 chunk', () => assert.match(client, /client\.rich-content\.js/))
}
if (existsSync(resolve(dist, 'client.rich-content.js'))) {
  const chunk = readFileSync(resolve(dist, 'client.rich-content.js'), 'utf8')
  test('chunk 以包名/文件名注册', () => assert.match(chunk, /"dsh-rich-content-render\/client\.rich-content\.js"/))
  test('chunk 无顶层 import/export', () => assert.doesNotMatch(chunk, /^\s*(import|export)\s/m))
  test('chunk 可被 vm.Script 解析', () => { new vm.Script(chunk) })
  test('chunk 内无运行时外网请求', () => assert.doesNotMatch(chunk, /(?:fetch|XMLHttpRequest)\(\s*['"`]https?:\/\//))
}

console.log(`[smoke] ${failures === 0 ? 'ALL PASS' : `${failures} 项失败`}`)
process.exit(failures === 0 ? 0 : 1)