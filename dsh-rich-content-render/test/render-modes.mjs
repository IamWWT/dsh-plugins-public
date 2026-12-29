#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const { STYLES } = await import(resolve(root, 'src/client/styles.ts'))

const CHROME_CANDIDATES = [process.env.CHROME_BIN, 'google-chrome', 'chromium', 'chromium-browser'].filter(Boolean)

function findChrome() {
  for (const bin of CHROME_CANDIDATES) {
    try {
      execFileSync(bin, ['--version'], { stdio: 'ignore' })
      return bin
    } catch {
      continue
    }
  }
  return undefined
}

function blockFixture(kind, view) {
  const container = kind === 'plain'
    ? `<div data-dsh-rich-content data-kind="plain" data-state="done" data-view="${view}" data-show="content">
         <div class="drc-bar"><button class="drc-btn" data-action="terminal">终端</button></div>
         <div class="drc-body"></div>
         <div class="drc-note" hidden></div>
       </div>`
    : `<div data-dsh-rich-content data-kind="${kind}" data-state="done" data-view="${view}" data-show="content">
         <div class="drc-header">
           <div class="drc-tabs">
             <button class="drc-tab${view === 'chart' ? ' is-active' : ''}" data-action="view-chart">图表</button>
             <button class="drc-tab${view === 'code' ? ' is-active' : ''}" data-action="view-code">代码</button>
           </div>
           <div class="drc-actions">
             <button class="drc-btn" data-action="zoom">放大</button>
             <button class="drc-btn" data-action="terminal">终端</button>
           </div>
         </div>
         <div class="${kind === 'html' ? 'drc-frame-zone' : 'drc-body'}">${kind === 'html' ? '<iframe data-dsh-rich-html-frame></iframe>' : '<svg></svg>'}</div>
         <div class="drc-note" hidden></div>
       </div>`
  return `<div class="md-code-block" data-case="${kind}-${view}">
    <div class="md-code-block-banner"><span>${kind === 'plain' ? 'bash' : kind}</span></div>
    ${kind === 'plain' ? '' : container}
    <div data-code-block-content><pre tabindex="0">echo hello</pre></div>
    ${kind === 'plain' ? container : ''}
  </div>`
}

const CASES = [
  ['plain · 宿主源码可见', 'plain', 'chart', '[data-code-block-content]', 'visible'],
  ['plain · 终端按钮行靠右', 'plain', 'chart', '[data-kind="plain"] > .drc-bar', 'bar'],
  ['mermaid · 图表模式藏源码', 'mermaid', 'chart', '[data-code-block-content]', 'hidden'],
  ['mermaid · 图表模式出图', 'mermaid', 'chart', '[data-kind="mermaid"] > .drc-body', 'visible'],
  ['mermaid · 代码模式显源码', 'mermaid', 'code', '[data-code-block-content]', 'visible'],
  ['mermaid · 代码模式工具栏在源码上方', 'mermaid', 'code', '[data-kind="mermaid"]', 'toolbar-top'],
  ['mermaid · 代码模式藏图', 'mermaid', 'code', '[data-kind="mermaid"] > .drc-body', 'hidden'],
  ['html · 图表模式见沙箱', 'html', 'chart', '[data-kind="html"] > .drc-frame-zone', 'visible'],
  ['html · 图表模式藏源码', 'html', 'chart', '[data-code-block-content]', 'hidden'],
  ['html · 代码模式显源码', 'html', 'code', '[data-code-block-content]', 'visible'],
  ['html · 代码模式藏沙箱', 'html', 'code', '[data-kind="html"] > .drc-frame-zone', 'hidden'],
]

const chrome = findChrome()
if (chrome === undefined) {
  console.error('[render-modes] 跳过：本机没有 Chrome/Chromium（设 CHROME_BIN 指向可执行文件）')
  process.exit(0)
}

const dir = mkdtempSync(join(tmpdir(), 'drc-modes-'))
const page = join(dir, 'fixture.html')
const html = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><style>${STYLES}</style></head>
<body>
${CASES.map(([, kind, view]) => blockFixture(kind, view)).join('\n')}
<div id="result"></div>
<script>
  const probes = ${JSON.stringify(CASES.map(([name, kind, view, selector]) => ({ name, selector, block: `${kind}-${view}` })))}
  const out = probes.map((probe) => {
    const block = document.querySelector('[data-case="' + probe.block + '"]')
    const el = block === null ? null : block.querySelector(probe.selector)
    if (el === null) return { name: probe.name, missing: true }
    const style = getComputedStyle(el)
    const header = block.querySelector('.drc-header')
    const code = block.querySelector('[data-code-block-content]')
    const toolbarTop = header !== null && code !== null ? header.getBoundingClientRect().top < code.getBoundingClientRect().top : false
    return { name: probe.name, display: style.display, justifyContent: style.justifyContent, toolbarTop }
  })
  document.getElementById('result').textContent = JSON.stringify(out)
</script>
</body></html>`
writeFileSync(page, html, 'utf8')

let dom
try {
  dom = execFileSync(chrome, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--hide-scrollbars',
    `--user-data-dir=${join(dir, 'profile')}`,
    '--dump-dom',
    `file://${page}`,
  ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 60_000 })
} finally {
  rmSync(join(dir, 'profile'), { recursive: true, force: true })
}

const raw = /id="result">([\s\S]*?)<\/div>/.exec(dom)?.[1]
if (raw === undefined) {
  console.error('[render-modes] FAIL 未能从页面读出计算结果（Chrome 没有渲染 fixture）')
  process.exit(1)
}
const observed = JSON.parse(raw.replace(/&quot;/g, '"').replace(/&amp;/g, '&'))

let failures = 0
for (const [index, [name, , , , expect]] of CASES.entries()) {
  const row = observed[index]
  try {
    assert.equal(row?.missing, undefined, '选择器在 fixture 里没命中')
    if (expect === 'bar') {
      assert.equal(row.display, 'flex', '按钮行应为 flex 布局（否则 justify-content 不生效、按钮掉到左边）')
      assert.equal(row.justifyContent, 'flex-end', '按钮行应靠右')
    } else if (expect === 'toolbar-top') {
      assert.equal(row.toolbarTop, true, '代码模式工具栏应位于宿主源码上方')
    } else if (expect === 'visible') {
      assert.notEqual(row.display, 'none', `应可见，实际 display=${row.display}`)
    } else {
      assert.equal(row.display, 'none', `应隐藏，实际 display=${row.display}`)
    }
    console.log(`  ok   ${name}`)
  } catch (error) {
    failures += 1
    console.error(`  FAIL ${name}\n       ${error instanceof Error ? error.message : String(error)}`)
  }
}

if (failures > 0) {
  console.error(`[render-modes] ${failures}/${CASES.length} 失败`)
  process.exit(1)
}
console.log(`[render-modes] ALL PASS（${CASES.length} 断言，${chrome} 计算样式）`)
