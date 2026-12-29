import type { WindowGeometry } from './contracts.ts'

export const INPUT_BUTTONS = [1, 2, 3, 4, 5] as const

export type InputButton = (typeof INPUT_BUTTONS)[number]

export const KEY_SYMBOL_ALLOWED: readonly string[] = [
  ...'abcdefghijklmnopqrstuvwxyz'.split(''),
  ...'0123456789'.split(''),
  'space', 'Return', 'Tab', 'Escape', 'BackSpace', 'Delete',
  'Home', 'End', 'Page_Up', 'Page_Down',
  'Left', 'Right', 'Up', 'Down',
  'Shift_L', 'Shift_R', 'Control_L', 'Control_R', 'Alt_L', 'Alt_R',

  'period', 'comma', 'minus', 'equal', 'slash', 'semicolon', 'apostrophe',
  'bracketleft', 'bracketright', 'backslash', 'grave',
]

export const INPUT_MAX_BATCH = 32

export const INPUT_MAX_COORD = 100_000

export const INPUT_MAX_WHEEL_TICKS = 10

export const INPUT_MAX_EVENTS_PER_SEC = 120

export const INPUT_MOVE_COALESCE_MS = 8

export type InputButtonAction = 'click' | 'down' | 'up'

export type InputKeyAction = 'press' | 'down' | 'up'

export type InputEvent =
  | { type: 'move'; x: number; y: number }
  | { type: 'button'; action: InputButtonAction; button: InputButton }
  | { type: 'wheel'; ticks: number }
  | { type: 'key'; action: InputKeyAction; keysym: string }

export type InputParseResult =
  | { ok: true; events: InputEvent[] }
  | { ok: false; error: string }

const SHELL_UNSAFE = /[;&|`$<>(){}[\]\\'"\s*?!#~]/

export function isShellSafeToken(value: unknown): value is string {
  if (typeof value !== 'string') return false
  if (value.length === 0 || value.length > 32) return false
  return !SHELL_UNSAFE.test(value) && /^[A-Za-z0-9_-]+$/.test(value)
}

export function isAllowedKeysym(value: unknown): value is string {
  return typeof value === 'string' && isShellSafeToken(value) && KEY_SYMBOL_ALLOWED.includes(value)
}

function isAllowedButton(value: unknown): value is InputButton {
  return typeof value === 'number' && (INPUT_BUTTONS as readonly number[]).includes(value)
}

function isIntInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
}

function parseOneEvent(raw: unknown): { ok: true; event: InputEvent } | { ok: false; error: string } {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: '事件必须是 JSON 对象' }
  }
  const fields = raw as Record<string, unknown>
  const type = fields.type
  if (type === 'move') {
    if (Object.keys(fields).some((key) => !['type', 'x', 'y'].includes(key))) {
      return { ok: false, error: 'move 只接受 type/x/y 三个字段' }
    }
    if (!isIntInRange(fields.x, 0, INPUT_MAX_COORD) || !isIntInRange(fields.y, 0, INPUT_MAX_COORD)) {
      return { ok: false, error: `move 的 x/y 必须是 0..${INPUT_MAX_COORD} 的整数` }
    }
    return { ok: true, event: { type: 'move', x: fields.x, y: fields.y } }
  }
  if (type === 'button') {
    if (Object.keys(fields).some((key) => !['type', 'action', 'button'].includes(key))) {
      return { ok: false, error: 'button 只接受 type/action/button 三个字段' }
    }
    const action = fields.action
    if (action !== 'click' && action !== 'down' && action !== 'up') {
      return { ok: false, error: 'button.action 只接受 click/down/up' }
    }
    if (!isAllowedButton(fields.button)) {
      return { ok: false, error: 'button.button 只接受 1/2/3/4/5（左/中/右/滚轮上/滚轮下）' }
    }
    return { ok: true, event: { type: 'button', action, button: fields.button } }
  }
  if (type === 'wheel') {
    if (Object.keys(fields).some((key) => !['type', 'ticks'].includes(key))) {
      return { ok: false, error: 'wheel 只接受 type/ticks 两个字段' }
    }
    const ticks = fields.ticks
    if (!isIntInRange(ticks, -INPUT_MAX_WHEEL_TICKS, INPUT_MAX_WHEEL_TICKS) || ticks === 0) {
      return { ok: false, error: `wheel.ticks 必须是 -${INPUT_MAX_WHEEL_TICKS}..${INPUT_MAX_WHEEL_TICKS} 的非零整数（正 = 向下）` }
    }
    return { ok: true, event: { type: 'wheel', ticks } }
  }
  if (type === 'key') {
    if (Object.keys(fields).some((key) => !['type', 'action', 'keysym'].includes(key))) {
      return { ok: false, error: 'key 只接受 type/action/keysym 三个字段' }
    }
    const action = fields.action
    if (action !== 'press' && action !== 'down' && action !== 'up') {
      return { ok: false, error: 'key.action 只接受 press/down/up' }
    }
    if (!isAllowedKeysym(fields.keysym)) {

      return { ok: false, error: 'key.keysym 不在白名单（只允许字母数字/方向键/Enter/Tab/Escape/BackSpace/Delete/Home/End/PageUp/PageDown/空格/Ctrl/Alt/Shift 与常用符号）' }
    }
    return { ok: true, event: { type: 'key', action, keysym: fields.keysym } }
  }
  return { ok: false, error: '未知事件类型（只接受 move/button/wheel/key）' }
}

export function parseInputBatch(body: unknown): InputParseResult {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: '请求体必须是 JSON 对象' }
  }
  const fields = body as Record<string, unknown>
  let rawEvents: unknown[]
  if ('events' in fields) {
    if (Object.keys(fields).some((key) => key !== 'events')) {
      return { ok: false, error: '批量请求体只接受 events 字段' }
    }
    if (!Array.isArray(fields.events)) return { ok: false, error: 'events 必须是数组' }
    if (fields.events.length === 0) return { ok: false, error: 'events 不能为空' }
    if (fields.events.length > INPUT_MAX_BATCH) {
      return { ok: false, error: `events 最多 ${INPUT_MAX_BATCH} 条（客户端要自己分批）` }
    }
    rawEvents = fields.events
  } else {
    rawEvents = [fields]
  }
  const events: InputEvent[] = []
  for (const raw of rawEvents) {
    const parsed = parseOneEvent(raw)
    if (!parsed.ok) return { ok: false, error: parsed.error }
    events.push(parsed.event)
  }
  return { ok: true, events }
}

export function buildXdotoolArgs(event: InputEvent): string[] {
  switch (event.type) {
    case 'move':
      return ['mousemove', '--sync', String(event.x), String(event.y)]
    case 'button':
      if (event.action === 'click') return ['click', String(event.button)]
      return [event.action === 'down' ? 'mousedown' : 'mouseup', String(event.button)]
    case 'wheel':
      return ['click', '--repeat', String(Math.abs(event.ticks)), event.ticks > 0 ? '5' : '4']
    case 'key':
      if (event.action === 'press') return ['key', event.keysym]
      return [event.action === 'down' ? 'keydown' : 'keyup', event.keysym]
    default:

      return []
  }
}

const NAMED_KEYS: Readonly<Record<string, string>> = {
  Enter: 'Return',
  Tab: 'Tab',
  Escape: 'Escape',
  Backspace: 'BackSpace',
  Delete: 'Delete',
  Home: 'Home',
  End: 'End',
  PageUp: 'Page_Up',
  PageDown: 'Page_Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  Shift: 'Shift_L',
  Control: 'Control_L',
  Alt: 'Alt_L',
  ' ': 'space',
}

const SYMBOL_KEYS: Readonly<Record<string, string>> = {
  '.': 'period',
  ',': 'comma',
  '-': 'minus',
  '=': 'equal',
  '/': 'slash',
  ';': 'semicolon',
  "'": 'apostrophe',
  '[': 'bracketleft',
  ']': 'bracketright',
  '\\': 'backslash',
  '`': 'grave',
}

export function keysymFromKey(input: { key: string; code?: string }): string | undefined {
  const key = input.key
  if (typeof key !== 'string' || key === '') return undefined
  const named = NAMED_KEYS[key]
  if (named !== undefined && isAllowedKeysym(named)) return named
  if (key.length === 1) {
    const lower = key.toLowerCase()
    if (/^[a-z0-9]$/.test(lower) && isAllowedKeysym(lower)) return lower
    const symbol = SYMBOL_KEYS[key]
    if (symbol !== undefined && isAllowedKeysym(symbol)) return symbol
  }
  return undefined
}

export function wheelTicksFromDelta(deltaY: number): number {
  if (!Number.isFinite(deltaY) || deltaY === 0) return 0
  const ticks = Math.trunc(deltaY / 100)
  if (ticks === 0) return deltaY > 0 ? 1 : -1
  return Math.max(-INPUT_MAX_WHEEL_TICKS, Math.min(INPUT_MAX_WHEEL_TICKS, ticks))
}

export function isInsideRegion(
  point: { x: number; y: number },
  region: WindowGeometry | undefined,
): boolean {
  if (region === undefined) return false
  if (region.width <= 0 || region.height <= 0) return false
  return point.x >= region.x
    && point.y >= region.y
    && point.x < region.x + region.width
    && point.y < region.y + region.height
}
