import { strict as assert } from 'node:assert'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

let now = 0
let seq = 0
const timers = new Map()
const realSetTimeout = globalThis.setTimeout

globalThis.setTimeout = (fn, ms = 0, ...args) => {
  const id = ++seq
  timers.set(id, { at: now + (ms > 0 ? ms : 0), fn, args })
  return id
}
globalThis.clearTimeout = (id) => { timers.delete(id) }

let fetchCount = 0
const STATE = {
  ok: true,
  version: 'test',
  running: false,
  url: '',
  title: '',
  activeAt: 0,
  busy: 0,
  sessionId: '',
  rev: 0,
  shotAt: 0,
  lastAction: '',
  lastError: '',
  profileDir: '',
  shareCredentials: false,
  activeTab: '',
  tabs: [],
}
globalThis.fetch = async () => {
  fetchCount += 1
  return { ok: true, status: 200, json: async () => STATE }
}

const flush = () => new Promise(done => realSetTimeout(done, 0))

async function advance(ms) {
  const target = now + ms
  for (;;) {
    let dueId
    let due
    for (const [id, timer] of timers) {
      if (timer.at > target) continue
      if (due === undefined || timer.at < due.at) { dueId = id; due = timer }
    }
    if (due === undefined) break
    now = due.at
    timers.delete(dueId)
    due.fn(...due.args)
    await flush()
  }
  now = target
}

const { subscribeState } = await import(resolve(root, 'src/client/poll.ts'))

const results = []
const check = async (title, fn) => {
  try {
    await fn()
    results.push(`  ok   ${title}`)
  } catch (error) {
    results.push(`  FAIL ${title}\n       ${error.message}`)
    process.exitCode = 1
  }
}

const slowSnapshots = []
const offSlow = subscribeState(snapshot => slowSnapshots.push(snapshot), { interval: 200 })
const base = fetchCount

await check('单订阅者 200ms：1000ms 内正好 5 次（200/400/600/800/1000）', async () => {
  await advance(1_000)
  assert.equal(fetchCount - base, 5, `实际 ${fetchCount - base} 次`)
  assert.ok(slowSnapshots.length >= 6, `订阅者只收到 ${slowSnapshots.length} 次快照（含订阅时立即回调）`)
  assert.equal(slowSnapshots.at(-1).error, '', '正常路径不该有错误文案')
})

const fastSnapshots = []
const offFast = subscribeState(snapshot => fastSnapshots.push(snapshot), { interval: 100 })
const beforeFast = fetchCount

await check('加入 100ms 订阅者：800ms 内 8 次（取最小间隔，不等慢订阅者）', async () => {
  await advance(800)
  assert.equal(fetchCount - beforeFast, 8, `实际 ${fetchCount - beforeFast} 次`)
})

offFast()
const beforeBackoff = fetchCount

await check('快订阅者退订：600ms 内回到 3 次（200ms 节奏）', async () => {
  await advance(600)
  assert.equal(fetchCount - beforeBackoff, 3, `实际 ${fetchCount - beforeBackoff} 次`)
})

offSlow()
const beforeStop = fetchCount

await check('全部退订：之后 2000ms 一次都不打宿主', async () => {
  await advance(2_000)
  assert.equal(fetchCount - beforeStop, 0, `停了还在打 ${fetchCount - beforeStop} 次`)
  assert.equal(timers.size, 0, `残留定时器 ${timers.size} 个`)
})

const weirdSnapshots = []
const offWeird = subscribeState(snapshot => weirdSnapshots.push(snapshot), { interval: 0 })
const beforeWeird = fetchCount

await check('间隔非法（0）：按面板 500ms 走，800ms 内 1 次（不是忙等）', async () => {
  await advance(800)
  assert.equal(fetchCount - beforeWeird, 1, `实际 ${fetchCount - beforeWeird} 次`)
})
offWeird()

const defaultSnapshots = []
const offDefault = subscribeState(snapshot => defaultSnapshots.push(snapshot))
const beforeDefault = fetchCount

await check('缺省 interval：等同面板 500ms，1000ms 内 2 次', async () => {
  await advance(1_000)
  assert.equal(fetchCount - beforeDefault, 2, `实际 ${fetchCount - beforeDefault} 次`)
})
offDefault()

const idleSnapshots = []
const offIdle = subscribeState(snapshot => idleSnapshots.push(snapshot), { interval: 3_000 })
const beforeIdle = fetchCount

await check('单空闲订阅者 3000ms：9000ms 内正好 3 次（不是 18 次）', async () => {
  await advance(9_000)
  assert.equal(fetchCount - beforeIdle, 3, `实际 ${fetchCount - beforeIdle} 次`)
})

const panelSnapshots = []
const offPanel = subscribeState(snapshot => panelSnapshots.push(snapshot), { interval: 500 })
const beforePanel = fetchCount
await check('面板订阅者加入：2000ms 内 4 次（500ms 压过空闲 3s）', async () => {
  await advance(2_000)
  assert.equal(fetchCount - beforePanel, 4, `实际 ${fetchCount - beforePanel} 次`)
})
offPanel()
const beforeIdleAgain = fetchCount
await check('面板退订：3000ms 内回到 1 次（不再被 500ms 基线钉住）', async () => {
  await advance(3_000)
  assert.equal(fetchCount - beforeIdleAgain, 1, `实际 ${fetchCount - beforeIdleAgain} 次`)
})
offIdle()

globalThis.setTimeout = realSetTimeout
delete globalThis.clearTimeout
delete globalThis.fetch

console.log('')
for (const line of results) console.log(line)
console.log('')
const failed = results.filter(line => line.includes('FAIL')).length
console.log(failed === 0 ? `轮询节奏 ${results.length} 项全部通过` : `轮询节奏 ${failed}/${results.length} 项失败`)
