import { chromium } from 'playwright'
import { mkdirSync, appendFileSync, writeFileSync, readFileSync } from 'node:fs'

const url = process.argv[2]
const fixture = process.argv[3] ?? 'test-home/workspace/diagram-demo.md'
const outDir = 'test-home/shots'
mkdirSync(outDir, { recursive: true })

const results = []
function check(id, ok, detail) {
  results.push({ id, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id}${detail === undefined ? '' : ` — ${detail}`}`)
}

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1600, height: 1200 } })
const page = await context.newPage()
const pageErrors = []
page.on('pageerror', (e) => pageErrors.push(e.message))

const external = []
await context.route('**/*', async (route) => {
  const target = route.request().url()
  if (/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(target) || target.startsWith('data:') || target.startsWith('blob:')) {
    return route.continue()
  }
  external.push(target)
  return route.abort()
})

await page.goto(url, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(6000)
for (let i = 0; i < 3; i += 1) {
  const dialog = page.locator('[role="dialog"]').first()
  if (!(await dialog.count())) break
  const close = dialog.getByRole('button', { name: /关闭|close|继续/ }).first()
  if (await close.count()) await close.first().click({ timeout: 2000 }).catch(() => {})
  else await page.keyboard.press('Escape')
  await page.waitForTimeout(400)
}

await page.getByRole('button', { name: '打开右侧边栏' }).click().catch(() => {})
await page.waitForTimeout(1500)
await page.getByText('工作区文件', { exact: false }).first().click().catch(() => {})
await page.waitForTimeout(1200)
await page.getByText('diagram-demo.md', { exact: false }).first().click({ timeout: 8000 }).catch((e) => {
  console.log('open file failed:', e.message.split('\n')[0])
})
await page.waitForTimeout(5000)
await page.screenshot({ path: `${outDir}/doc-01-rendered.png` })

const state = await page.evaluate(() => {
  const own = Array.from(document.querySelectorAll('[data-dsh-rich-content]'))
  const hostCode = (el) => {
    const c = el.parentElement?.querySelector('[data-code-block-content]')
    return c === null || c === undefined ? 'missing' : getComputedStyle(c).display
  }
  return {
    blocks: document.querySelectorAll('.md-code-block').length,
    own: own.map((el) => ({
      state: el.getAttribute('data-state'),
      code: el.getAttribute('data-code'),
      show: el.getAttribute('data-show'),
      svgs: el.querySelectorAll('svg').length,
      cardButtons: el.querySelectorAll(':scope > .drc-bar > button').length,
      fill: el.querySelector('svg rect, svg path')?.getAttribute('fill') ?? null,
      html: el.querySelector('svg')?.outerHTML.length ?? 0,
      source: (el.querySelector(':scope > .drc-source')?.textContent ?? '').slice(0, 24),
      note: (el.querySelector('.drc-note')?.textContent ?? '').slice(0, 40),
      hostCode: hostCode(el),
    })),
    health: window.__dshRichContentRender ?? null,
    hookAttr: document.documentElement.getAttribute('data-dsh-rich-content-hook'),
  }
})
console.log('STATE', JSON.stringify(state, null, 2))

const done = state.own.filter((o) => o.state === 'done')
const errored = state.own.filter((o) => o.state === 'error')
check('A1 两张图渲染出 SVG', done.length === 2 && done.every((o) => o.svgs === 1), `done=${done.length}`)
check('A1b 非 mermaid 围栏未被误判', state.own.length === 3 && state.blocks === 4, `own=${state.own.length} blocks=${state.blocks}`)
check('A4 坏语法降级：保留宿主源码 + 一行提示', errored.length === 1 && errored[0].note.length > 0 && errored[0].hostCode !== 'none', JSON.stringify(errored[0]))
check('A8 卡片右上角两个控件（「查看代码」+「放大」）', done.every((o) => o.cardButtons === 2), JSON.stringify(done.map((o) => o.cardButtons)))
check('A5 离线：零外网请求', external.length === 0, external.slice(0, 3).join(', '))
check('A6 chunk 已就绪且版本可见', state.health?.chunk === 'ready' && state.health?.mermaid === '11.17.2', JSON.stringify({ chunk: state.health?.chunk, mermaid: state.health?.mermaid }))
check('A7 钩子自检 ok', state.health?.hook === 'ok' && state.hookAttr === 'ok', JSON.stringify({ hook: state.health?.hook, attr: state.hookAttr }))
check('无页面异常', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '))

const first = page.locator('[data-dsh-rich-content][data-state="done"]').first()
const geom = () => page.evaluate(() => {
  const el = document.querySelector('[data-dsh-rich-content][data-state="done"]')
  const src = el?.querySelector(':scope > .drc-source')
  const svg = el?.querySelector(':scope > .drc-body > svg')
  const bar = el?.querySelector(':scope > .drc-bar > button')
  const content = el?.parentElement?.querySelector('[data-code-block-content]')
  const rect = (node) => {
    if (!node) return null
    const r = node.getBoundingClientRect()
    return { top: Math.round(r.top), height: Math.round(r.height), width: Math.round(r.width) }
  }
  return {
    code: el?.getAttribute('data-code') ?? null,
    label: bar?.textContent ?? '',
    sourceDisplay: src ? getComputedStyle(src).display : 'missing',
    sourceText: (src?.textContent ?? '').slice(0, 10),
    svg: rect(svg ?? null),
    sourceRect: rect(src ?? null),
    hostCode: content ? getComputedStyle(content).display : 'missing',
  }
})
const closed = await geom()
await first.locator(':scope > .drc-bar > button').first().click({ timeout: 4000 })
await page.waitForTimeout(400)
const opened = await geom()
await page.screenshot({ path: `${outDir}/doc-02-source.png` })
await first.locator(':scope > .drc-bar > button').first().click({ timeout: 4000 })
await page.waitForTimeout(400)
const back = await geom()
const stacked = opened.svg !== null && opened.sourceRect !== null && opened.svg.top <= opened.sourceRect.top
check('A3 展开代码后图不消失且「图上码下」', closed.sourceDisplay === 'none' && opened.sourceDisplay !== 'none'
  && opened.code === 'open' && opened.svg.height > 20 && stacked && opened.sourceText.length > 3,
  JSON.stringify({ closed: closed.sourceDisplay, opened: opened.sourceDisplay, stacked, sourceText: opened.sourceText }))
check('A3c 收起代码后回到只看图，图仍在', back.code === 'closed' && back.sourceDisplay === 'none' && (back.svg?.height ?? 0) > 20,
  JSON.stringify({ code: back.code, sourceDisplay: back.sourceDisplay, svg: back.svg }))
check('A3d 出图期间宿主代码区始终隐藏（降级时才可见）', closed.hostCode === 'none' && opened.hostCode === 'none',
  JSON.stringify({ closed: closed.hostCode, opened: opened.hostCode }))
const openLabel = /查看代码|View code/.test(closed.label)
const closeLabel = /收起代码|Hide code/.test(opened.label)
check('A3e 按钮文案随状态改变（查看代码 → 收起代码）', openLabel && closeLabel,
  JSON.stringify({ closed: closed.label, opened: opened.label, lang: '页面语言决定中英' }))

const lbState = () => page.evaluate(() => {
  const lb = document.querySelector('.drc-lb')
  const canvas = lb?.querySelector('.drc-lb-canvas')
  const h = window.__dshRichContentRender
  return {
    open: !!lb && lb.hidden === false,
    buttons: lb?.querySelectorAll('button').length ?? -1,
    hasSvg: !!canvas?.querySelector('svg'),
    transform: canvas?.style.transform ?? '',
    scale: h?.lightboxScale ?? 0,
    healthOpen: h?.lightbox ?? null,
  }
})
const zoomBtn = first.locator(':scope > .drc-bar > button[data-action="zoom"]')
check('A16 出图后右上角有「放大」按钮', (await zoomBtn.count()) === 1 && (await zoomBtn.isVisible()), 'zoom button visible after done')
await zoomBtn.click({ timeout: 4000 })
await page.waitForTimeout(500)
const lbViaZoom = await lbState()
check('A16b 点「放大」按钮进入浮层', lbViaZoom.open && lbViaZoom.hasSvg && lbViaZoom.healthOpen === true, JSON.stringify(lbViaZoom))
await page.keyboard.press('Escape')
await page.waitForTimeout(400)
const svgBox = await first.locator(':scope > .drc-body > svg').first().boundingBox()
await page.mouse.click(svgBox.x + svgBox.width / 2, svgBox.y + svgBox.height / 2)
await page.waitForTimeout(500)
const lbOpened = await lbState()
await page.screenshot({ path: `${outDir}/doc-03-lightbox.png` })
const box = await page.locator('.drc-lb-stage').boundingBox()
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
await page.mouse.wheel(0, -600)
await page.waitForTimeout(300)
const lbZoomed = await lbState()
await page.mouse.down()
await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 80, { steps: 6 })
await page.mouse.up()
await page.waitForTimeout(300)
const lbPanned = await lbState()
await page.keyboard.press('Escape')
await page.waitForTimeout(400)
const lbEscaped = await lbState()
await page.mouse.click(svgBox.x + svgBox.width / 2, svgBox.y + svgBox.height / 2)
await page.waitForTimeout(400)
const lbAgain = await lbState()
await page.locator('.drc-lb-close').click({ timeout: 4000 })
await page.waitForTimeout(400)
const lbClosed = await lbState()
await page.screenshot({ path: `${outDir}/doc-03b-lightbox-closed.png` })
check('A3b 点图进入预览浮层，浮层内只有一个 × 按钮', lbOpened.open && lbOpened.hasSvg && lbOpened.buttons === 1 && lbOpened.healthOpen === true,
  JSON.stringify(lbOpened))
check('A3b2 滚轮以光标为锚放大（scale 1 → >1.2）', lbZoomed.scale > 1.2 && lbZoomed.transform.includes(`scale(${lbZoomed.scale.toFixed(3)})`),
  JSON.stringify({ before: lbOpened.scale, after: lbZoomed.scale }))
const moved = lbPanned.transform !== lbZoomed.transform
check('A3b3 按住拖动可平移', moved && lbPanned.scale === lbZoomed.scale, JSON.stringify({ zoomed: lbZoomed.transform, panned: lbPanned.transform }))
check('A3b4 Esc 关闭浮层', lbEscaped.open === false && lbEscaped.healthOpen === false, JSON.stringify(lbEscaped))
check('A3b5 右上角 × 关闭浮层，再次打开从 1× 开始', lbAgain.open && Math.abs(lbAgain.scale - 1) < 0.001 && lbClosed.open === false,
  JSON.stringify({ reopened: lbAgain.scale, closed: lbClosed.open }))

const themeSignature = () => page.evaluate(() => {
  const svg = document.querySelector('[data-dsh-rich-content][data-state="done"] svg')
  const text = svg?.outerHTML ?? ''
  return { signature: `${text.length}:${text.slice(0, 200)}:${text.slice(-200)}`, rendered: window.__dshRichContentRender?.rendered ?? 0 }
})
const fillBefore = await themeSignature()
await page.evaluate(() => {
  const root = document.documentElement
  root.classList.add('dark')
  root.setAttribute('data-theme', 'dark')
})
await page.waitForTimeout(2500)
const fillAfter = await themeSignature()
await page.screenshot({ path: `${outDir}/doc-04-theme.png` })
check('A6 主题变化后重渲染', fillAfter.rendered > fillBefore.rendered && fillBefore.signature !== fillAfter.signature, JSON.stringify({ before: fillBefore.rendered, after: fillAfter.rendered, changed: fillBefore.signature !== fillAfter.signature }))

const beforeEdit = await page.evaluate(() => ({
  html: document.querySelector('[data-dsh-rich-content][data-state="done"] svg')?.outerHTML ?? '',
}))
const originalText = readFileSync(fixture, 'utf8')
writeFileSync(fixture, `${originalText}\n\n## 5 追加（验证文件变化后重渲染）\n\n\`\`\`mermaid\npie title 占比\n  "A" : 3\n  "B" : 1\n\`\`\`\n`)
await page.waitForTimeout(2500)
const noScroll = await page.evaluate(() => document.querySelectorAll('[data-dsh-rich-content][data-state=\"done\"]').length)
await page.waitForTimeout(3000)
const afterEdit = await page.evaluate(() => ({
  own: document.querySelectorAll('[data-dsh-rich-content]').length,
  done: document.querySelectorAll('[data-dsh-rich-content][data-state="done"]').length,
  html: document.querySelector('[data-dsh-rich-content][data-state="done"] svg')?.outerHTML ?? '',
}))
await page.screenshot({ path: `${outDir}/doc-05-append.png` })
writeFileSync(fixture, originalText)
check('A9 文件变化后新增围栏也出图', afterEdit.done >= 3, JSON.stringify({ own: afterEdit.own, done: afterEdit.done, noScroll }))
check('A9c 无视口门控：不滚动也已出图（滚到底前 done>=3）', noScroll >= 3, `noScroll=${noScroll}`)
check('A9b 首图未被重置', afterEdit.html.length > 100 && beforeEdit.html.length > 100, `${beforeEdit.html.length} → ${afterEdit.html.length}`)

const streaming = await page.evaluate(async () => {
  const host = document.createElement('div')
  host.id = 'dsh-rich-content-stream-fixture'
  host.className = 'md-code-block'
  const content = document.createElement('div')
  content.setAttribute('data-code-block-content', '')
  const pre = document.createElement('pre')
  pre.className = 'shiki css-variables'
  const code = document.createElement('code')
  const render = (lines) => {
    code.textContent = ''
    lines.forEach((line, index) => {
      const span = document.createElement('span')
      span.className = 'line'
      span.textContent = line
      code.append(span)
      if (index < lines.length - 1) code.append(String.fromCharCode(10))
    })
  }
  render(['graph TD', '  X[D1] --> Y[D2]'])
  pre.append(code)
  content.append(pre)
  host.append(content)
  document.body.append(host)
  await new Promise((r) => setTimeout(r, 2500))
  const afterAttach = document.querySelectorAll('#dsh-rich-content-stream-fixture > [data-dsh-rich-content]').length
  render(['graph TD', '  X[D1] --> Y[D2]', '  Y --> Z[D3]', '  Z --> X'])
  await new Promise((r) => setTimeout(r, 3000))
  const own = document.querySelector('#dsh-rich-content-stream-fixture > [data-dsh-rich-content]')
  const afterGrow = {
    state: own?.getAttribute('data-state') ?? null,
    svg: own?.querySelectorAll('svg').length ?? 0,
    nodes: own?.querySelectorAll('svg .node').length ?? 0,
  }
  const before = window.__dshRichContentRender?.rendered ?? 0
  host.remove()
  await new Promise((r) => setTimeout(r, 1500))
  const afterRemove = {
    ownInDom: document.querySelectorAll('#dsh-rich-content-stream-fixture [data-dsh-rich-content]').length,
    candidates: window.__dshRichContentRender?.candidates ?? -1,
  }
  return { afterAttach, afterGrow, before, afterRemove }
})
console.log('STREAMING', JSON.stringify(streaming))
check('A10 流式形态下自动出图', streaming.afterAttach === 1 && streaming.afterGrow.state === 'done' && streaming.afterGrow.svg === 1, JSON.stringify(streaming.afterGrow))
check('A10b 内容增长后重渲染', streaming.afterGrow.nodes >= 3, `nodes=${streaming.afterGrow.nodes}`)
check('A10c 宿主节点移除后无残留', streaming.afterRemove.ownInDom === 0, JSON.stringify(streaming.afterRemove))

const retryContext = await browser.newContext({ viewport: { width: 1400, height: 1000 } })
let chunkAttempts = 0
await retryContext.route('**/plugins/*/client.rich-content.js*', async (route) => {
  chunkAttempts += 1
  if (chunkAttempts === 1) {
    await route.abort('failed')
    return
  }
  await route.continue()
})
const retryPage = await retryContext.newPage()
await retryPage.goto(url, { waitUntil: 'domcontentloaded' })
await retryPage.waitForTimeout(6000)
for (let i = 0; i < 3; i += 1) {
  const dialog = retryPage.locator('[role="dialog"]').first()
  if (!(await dialog.count())) break
  const close = dialog.getByRole('button', { name: /关闭|close|继续/ }).first()
  if (await close.count()) await close.first().click({ timeout: 2000 }).catch(() => {})
  else await retryPage.keyboard.press('Escape')
  await retryPage.waitForTimeout(300)
}
await retryPage.getByRole('button', { name: '打开右侧边栏' }).click().catch(() => {})
await retryPage.waitForTimeout(1200)
await retryPage.getByText('工作区文件', { exact: false }).first().click().catch(() => {})
await retryPage.waitForTimeout(1200)
await retryPage.getByText('diagram-demo.md', { exact: false }).first().click({ timeout: 8000 }).catch(() => {})
await retryPage.waitForTimeout(2500)
const retryMid = await retryPage.evaluate(() => window.__dshRichContentRender ?? null)
await retryPage.waitForTimeout(9000)
const retryFinal = await retryPage.evaluate(() => ({
  health: window.__dshRichContentRender ?? null,
  done: document.querySelectorAll('[data-dsh-rich-content][data-state="done"]').length,
}))
console.log('RETRY', JSON.stringify({ chunkAttempts, retryMid, retryFinal }))
check('A11 chunk 失败后自动重试并自愈', chunkAttempts >= 2 && retryFinal.done >= 1 && retryFinal.health?.chunk === 'ready', `attempts=${chunkAttempts} done=${retryFinal.done} chunk=${retryFinal.health?.chunk}`)
await retryContext.close()

const fastContext = await browser.newContext({ viewport: { width: 1400, height: 1000 } })
const fastPage = await fastContext.newPage()
await fastPage.goto(url, { waitUntil: 'domcontentloaded' })
await fastPage.waitForTimeout(6000)
for (let i = 0; i < 3; i += 1) {
  const dialog = fastPage.locator('[role="dialog"]').first()
  if (!(await dialog.count())) break
  const btn = dialog.getByRole('button', { name: /关闭|close|继续/ }).first()
  if (await btn.count()) await btn.first().click({ timeout: 2000 }).catch(() => {})
  else await fastPage.keyboard.press('Escape')
  await fastPage.waitForTimeout(300)
}
const perf = await fastPage.evaluate(async () => {
  const build = (text) => {
    const host = document.createElement('div')
    host.className = 'md-code-block'
    const content = document.createElement('div')
    content.setAttribute('data-code-block-content', '')
    const pre = document.createElement('pre')
    const code = document.createElement('code')
    code.textContent = text
    pre.append(code)
    content.append(pre)
    host.append(content)
    return host
  }
  const idleBefore = window.__dshRichContentRender?.chunk ?? 'missing'
  const first = build('graph TD\n  A[开始] --> B{判断}\n  B -->|是| C[做]\n  B -->|否| D[跳过]')
  first.id = 'dsh-rich-content-perf-1'
  document.body.append(first)
  const t0 = performance.now()
  await new Promise((r) => setTimeout(r, 220))
  const chunkAtAttach = window.__dshRichContentRender?.chunk ?? 'missing'
  let done1 = false
  while (performance.now() - t0 < 9000) {
    const el = first.querySelector(':scope > [data-dsh-rich-content]')
    done1 = el?.getAttribute('data-state') === 'done'
    if (done1) break
    await new Promise((r) => setTimeout(r, 40))
  }
  const ms1 = Math.round(performance.now() - t0)
  const t1 = performance.now()
  const second = build('pie title 占比\n  "A" : 3\n  "B" : 1')
  second.id = 'dsh-rich-content-perf-2'
  document.body.append(second)
  let done2 = false
  while (performance.now() - t1 < 9000) {
    const el = second.querySelector(':scope > [data-dsh-rich-content]')
    done2 = el?.getAttribute('data-state') === 'done'
    if (done2) break
    await new Promise((r) => setTimeout(r, 40))
  }
  const ms2 = Math.round(performance.now() - t1)
  const health = window.__dshRichContentRender
  const cardButtons = first.querySelectorAll(':scope > [data-dsh-rich-content] > .drc-bar > button').length
  const badgeNodes = first.querySelectorAll(':scope > [data-dsh-rich-content] .drc-badge').length
  first.remove()
  second.remove()
  return { idleBefore, chunkAtAttach, ms1, ms2, done1, done2, health, cardButtons, badgeNodes }
})
console.log('PERF', JSON.stringify({ ...perf, health: undefined }))
check('A12 空闲时不拉 chunk；扫到围栏即预取（chunk 立刻进入 loading/ready）',
  perf.idleBefore === 'idle' && perf.chunkAtAttach !== 'idle' && perf.done1,
  JSON.stringify({ idleBefore: perf.idleBefore, chunkAtAttach: perf.chunkAtAttach, ms1: perf.ms1 }))
check('A12b 吐完代码到出图 ≤ 2.5s（首图含拉包）', perf.ms1 <= 2500, `ms1=${perf.ms1}`)
check('A12c 预取命中后第二张图 ≤ 900ms', perf.done2 && perf.ms2 <= 900, `ms2=${perf.ms2}`)
check('A12d 卡片两个控件、无遗留徽标节点', perf.cardButtons === 2 && perf.badgeNodes === 0,
  JSON.stringify({ cardButtons: perf.cardButtons, badgeNodes: perf.badgeNodes }))
await fastContext.close()

const bInjected = await page.evaluate(() => {
  const build = (text) => {
    const host = document.createElement('div')
    host.className = 'md-code-block'
    const content = document.createElement('div')
    content.setAttribute('data-code-block-content', '')
    const pre = document.createElement('pre')
    const code = document.createElement('code')
    code.textContent = text
    pre.append(code)
    content.append(pre)
    host.append(content)
    return host
  }
  const mk = (id, text) => {
    const host = build(text)
    host.id = `dsh-rc-b-${id}`
    document.body.append(host)
  }
  const ids = [
    ['svg', '<svg viewBox="0 0 100 60"><rect x="10" y="10" width="80" height="40" rx="8" fill="#4f8"/><text x="50" y="38" text-anchor="middle">SVG OK</text></svg>'],
    ['html-static', '<!doctype html><html><body><h1 id="t">Static</h1><p>no script</p></body></html>'],
    ['html-script', '<!doctype html><html><body><script>window.__leak = "pwned"; try { parent.document.title = "HACKED"; } catch (e) { window.__parentBlocked = true; }</script><h1>Scripted</h1></body></html>'],
    ['html-evil', '<!doctype html><html><body><script>window.__evilRun = true; try { window.__navOk = (top.location = "https://evil.example.com/") ; } catch (e) { window.__navBlocked = true; }</script></body></html>'],
    ['plain-js', 'function f() { return "<svg>" }\nconst x = 1'],
  ]
  for (const [id, text] of ids) mk(id, text)
  return { count: ids.length }
})
await page.waitForTimeout(3500)

const bDom = await page.evaluate(() => {
  const read = (id) => {
    const host = document.getElementById(`dsh-rc-b-${id}`)
    const own = host?.querySelector(':scope > [data-dsh-rich-content]')
    const frame = own?.querySelector(':scope [data-dsh-rich-html-frame]')
    const c = host?.querySelector('[data-code-block-content]')
    return {
      kind: own?.getAttribute('data-kind') ?? null,
      state: own?.getAttribute('data-state') ?? null,
      svgs: own?.querySelectorAll('svg').length ?? 0,
      frame: frame === null || frame === undefined ? null : {
        sandbox: frame.getAttribute('sandbox'),
        hasSrcdoc: frame.hasAttribute('srcdoc'),
      },
      hostCode: c === undefined || c === null ? 'missing' : getComputedStyle(c).display,
      note: (own?.querySelector('.drc-note')?.textContent ?? '').slice(0, 50),
    }
  }
  return {
    svg: read('svg'),
    hs: read('html-static'),
    hsc: read('html-script'),
    hev: read('html-evil'),
    plain: read('plain-js'),
    parent: {
      leaked: Object.prototype.hasOwnProperty.call(window, '__leak') ? window.__leak === 'pwned' : false,
      title: document.title,
      href: location.href,
    },
  }
})
console.log('B-DOM', JSON.stringify(bDom, null, 2))

const frameProbe = {}
const frameOf = async (id) => {
  const handle = await page.locator(`#dsh-rc-b-${id} [data-dsh-rich-html-frame]`).count()
  if (handle === 0) return null
  const el = await page.locator(`#dsh-rc-b-${id} [data-dsh-rich-html-frame]`).elementHandle()
  return el?.contentFrame() ?? null
}
const hscFrame = await frameOf('html-script')
if (hscFrame !== null) {
  frameProbe.script = await hscFrame.evaluate(() => ({
    leaked: window.__leak === 'pwned',
    parentBlocked: window.__parentBlocked === true,
  })).catch(() => ({ error: 'evaluate failed' }))
} else frameProbe.script = null
const hevFrame = await frameOf('html-evil')
if (hevFrame !== null) {
  frameProbe.evil = await hevFrame.evaluate(() => ({
    evilRun: window.__evilRun === true,
    navBlocked: window.__navBlocked === true,
    navOk: window.__navOk === true,
  })).catch(() => ({ error: 'evaluate failed' }))
} else frameProbe.evil = null
console.log('B-FRAMES', JSON.stringify(frameProbe, null, 2))

check('B1 ```svg 围栏渲染出图（kind=svg, done, 1 个 svg 根），宿主代码区隐藏',
  bDom.svg.kind === 'svg' && bDom.svg.state === 'done' && bDom.svg.svgs === 1 && bDom.svg.hostCode === 'none', JSON.stringify(bDom.svg))
check('B2 静态 HTML：iframe sandbox=""（无任何权限），srcDoc 生效，宿主代码区隐藏',
  bDom.hs.kind === 'html' && bDom.hs.state === 'done' && bDom.hs.frame?.sandbox === '' && bDom.hs.frame?.hasSrcdoc === true && bDom.hs.hostCode === 'none', JSON.stringify(bDom.hs))
check('B3 含脚本 HTML：sandbox="allow-scripts"，脚本**在 iframe 内**执行、父页面无泄漏、parent 访问被拒',
  bDom.hsc.kind === 'html' && bDom.hsc.state === 'done' && bDom.hsc.frame?.sandbox === 'allow-scripts'
  && frameProbe.script?.leaked === true
  && bDom.parent.leaked === false
  && bDom.parent.title !== 'HACKED'
  && frameProbe.script?.parentBlocked === true,
  JSON.stringify({ dom: bDom.hsc, frame: frameProbe.script, parent: bDom.parent }))
check('B4 恶意 HTML：脚本被执行但顶层导航被沙箱拦下，父页面 URL 未变',
  bDom.hev.kind === 'html' && bDom.hev.state === 'done'
  && frameProbe.evil?.evilRun === true
  && frameProbe.evil?.navBlocked === true
  && !bDom.parent.href.startsWith('https://evil.'),
  JSON.stringify({ dom: bDom.hev, frame: frameProbe.evil, href: bDom.parent.href.slice(0, 60) }))
check('B5 普通代码围栏（js）不被误判为富内容',
  bDom.plain.kind === null && bDom.plain.state === null, JSON.stringify(bDom.plain))

await page.evaluate(() => {
  for (const id of ['svg', 'html-static', 'html-script', 'html-evil', 'plain-js']) {
    document.getElementById(`dsh-rc-b-${id}`)?.remove()
  }
})
await page.waitForTimeout(800)
const bCleared = await page.evaluate(() => ({
  injected: document.querySelectorAll('[id^="dsh-rc-b-"]').length,
  health: window.__dshRichContentRender ? {
    rendered: window.__dshRichContentRender.rendered,
    failed: window.__dshRichContentRender.failed,
    kinds: window.__dshRichContentRender.kinds,
  } : null,
}))
console.log('B-CLEARED', JSON.stringify(bCleared, null, 2))
check('B6 清理注入节点后无残留', bCleared.injected === 0, JSON.stringify(bCleared))

await browser.close()
const failed = results.filter((r) => !r.ok)
console.log(`\n==== ${results.length - failed.length}/${results.length} PASS ====`)
process.exit(failed.length === 0 ? 0 : 1)
