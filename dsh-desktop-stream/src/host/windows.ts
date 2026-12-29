import { resolveExecutable, execRunner, type RunResult, type Runner } from './bin.ts'
import type { WindowGeometry, WindowInfo, WindowsReport } from '../shared/contracts.ts'

export const MAX_WINDOWS = 60

export const SELF_WINDOW_PATTERN = /(chrome|chromium|firefox|msedge|\bedge\b|brave|vivaldi|opera|safari)/i

export const SELF_TITLE_PATTERN = /(deepseek\s*harness|\bdsh[- _]?(workspace|working|工作台|desktop[- _]?stream)|127\.0\.0\.1:3082|localhost:3082|192\.168\.\d+\.\d+:3082)/i

const NOISE_TITLE_PATTERN = /^(mutter guard window|gnome-shell|@!\d+,\d+;\w*)$/i

const MIN_WINDOW_SIDE = 48

export interface WindowTooling {
  xdotool?: string
  xprop?: string
  xwininfo?: string
  wmctrl?: string

  xdpyinfo?: string
}

export function probeWindowTools(env: NodeJS.ProcessEnv = process.env): WindowTooling {
  const tooling: WindowTooling = {}
  const xdotool = resolveExecutable('xdotool', env)
  const xprop = resolveExecutable('xprop', env)
  const xwininfo = resolveExecutable('xwininfo', env)
  const wmctrl = resolveExecutable('wmctrl', env)
  if (xdotool !== undefined) tooling.xdotool = xdotool
  if (xprop !== undefined) tooling.xprop = xprop
  if (xwininfo !== undefined) tooling.xwininfo = xwininfo
  if (wmctrl !== undefined) tooling.wmctrl = wmctrl
  const xdpyinfo = resolveExecutable('xdpyinfo', env)
  if (xdpyinfo !== undefined) tooling.xdpyinfo = xdpyinfo
  return tooling
}

export function parseWindowIds(stdout: string): string[] {
  const out: string[] = []
  for (const line of stdout.split('\n')) {
    const trimmed = line.trim()
    if (/^\d{1,12}$/.test(trimmed) && !out.includes(trimmed)) out.push(trimmed)
  }
  return out
}

export function parseGeometryShell(stdout: string): WindowGeometry | undefined {
  const values = new Map<string, number>()
  for (const line of stdout.split('\n')) {
    const match = /^([A-Z]+)=(-?\d+)\s*$/.exec(line.trim())
    if (match === null) continue
    const key = match[1]
    const value = Number(match[2])
    if (key !== undefined && Number.isFinite(value)) values.set(key, value)
  }
  const width = values.get('WIDTH')
  const height = values.get('HEIGHT')
  if (width === undefined || height === undefined) return undefined
  return {
    x: values.get('X') ?? 0,
    y: values.get('Y') ?? 0,
    width,
    height,
  }
}

export function parseDisplayGeometry(stdout: string): { width: number; height: number } | undefined {
  const match = /^\s*(\d{1,5})\s+(\d{1,5})\s*$/m.exec(stdout)
  if (match === null) return undefined
  const width = Number(match[1])
  const height = Number(match[2])
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return undefined
  return { width, height }
}

export function parseXdpyinfoDimensions(stdout: string): { width: number; height: number } | undefined {
  const match = /dimensions:\s*(\d{1,5})x(\d{1,5})\s*pixels/.exec(stdout)
  if (match === null) return undefined
  const width = Number(match[1])
  const height = Number(match[2])
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return undefined
  return { width, height }
}

export function parseWmClass(stdout: string): string | undefined {
  const match = /= (.*)$/.exec(stdout.trim())
  if (match === null) return undefined
  const names = [...(match[1] ?? '').matchAll(/"([^"]*)"/g)].map((item) => item[1] ?? '')
  const picked = names.map((name) => name.trim()).filter((name) => name !== '')
  if (picked.length === 0) return undefined
  return picked.join(' / ')
}

export function parseRootWindowId(stdout: string): string | undefined {
  const match = /Window id:\s*(0x[0-9a-fA-F]+)/.exec(stdout)
  if (match === null || match[1] === undefined) return undefined
  const value = Number.parseInt(match[1], 16)
  return Number.isFinite(value) ? String(value) : undefined
}

export function isLikelySelf(title: string, klass?: string): boolean {
  const haystack = `${title} ${klass ?? ''}`
  if (SELF_WINDOW_PATTERN.test(haystack)) return true
  return SELF_TITLE_PATTERN.test(title)
}

export interface RawWindow {
  id: string
  title: string
  class?: string
  geometry?: WindowGeometry
}

export function normalizeWindows(raw: RawWindow[], options: { rootId?: string } = {}): WindowInfo[] {
  const seen = new Set<string>()
  const out: WindowInfo[] = []
  for (const item of raw) {
    const id = item.id.trim()
    if (!/^\d{1,12}$/.test(id) || seen.has(id)) continue
    if (options.rootId !== undefined && id === options.rootId) continue
    const title = item.title.replace(/\s+/g, ' ').trim()
    const klass = item.class?.replace(/\s+/g, ' ').trim()
    if (title !== '' && NOISE_TITLE_PATTERN.test(title)) continue
    const geometry = item.geometry
    if (geometry !== undefined && (geometry.width < MIN_WINDOW_SIDE || geometry.height < MIN_WINDOW_SIDE)) continue
    const likelySelf = isLikelySelf(title, klass)

    if (title === '' && (klass === undefined || klass === '')) continue
    seen.add(id)
    out.push({
      id,
      title: title === '' ? (klass ?? `窗口 #${id}`) : title,
      ...(klass === undefined || klass === '' ? {} : { class: klass }),
      ...(geometry === undefined ? {} : { geometry }),
      likelySelf,
    })
    if (out.length >= MAX_WINDOWS) break
  }
  out.sort((left, right) => {
    if (left.likelySelf !== right.likelySelf) return left.likelySelf ? 1 : -1
    const leftArea = (left.geometry?.width ?? 0) * (left.geometry?.height ?? 0)
    const rightArea = (right.geometry?.width ?? 0) * (right.geometry?.height ?? 0)
    return rightArea - leftArea
  })
  return out
}

export function validateWindowId(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) return String(value)
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (/^\d{1,12}$/.test(trimmed)) return trimmed
  if (/^0x[0-9a-fA-F]{1,12}$/.test(trimmed)) return String(Number.parseInt(trimmed, 16))
  return undefined
}

export interface WindowProbeOptions {

  display: string

  run?: Runner

  tooling?: WindowTooling

  limit?: number
}

export interface WindowProbe {

  list(): Promise<WindowsReport>

  exists(windowId: string): Promise<boolean>

  title(windowId: string): Promise<string | undefined>

  geometry(windowId: string): Promise<WindowGeometry | undefined>

  screen(): Promise<{ width: number; height: number } | undefined>

  available(): boolean

  unavailable(): { reason: string; hint: string } | undefined
}

export const XDOTOOL_MISSING = {
  reason: '找不到 xdotool，窗口模式不可用（整屏模式仍可用）',
  hint: 'Ubuntu: `sudo apt install xdotool`；装好后在面板点「刷新窗口」即可，无需重启 DSH',
} as const

export function createWindowProbe(options: WindowProbeOptions): WindowProbe {
  const run = options.run ?? execRunner
  const tooling = options.tooling ?? probeWindowTools()
  const limit = Math.min(MAX_WINDOWS, Math.max(1, options.limit ?? MAX_WINDOWS))
  const env: NodeJS.ProcessEnv = { ...process.env, DISPLAY: options.display }
  const xdotool = tooling.xdotool
  const xprop = tooling.xprop

  const call = async (file: string, args: string[]): Promise<RunResult> => run(file, args, { env })

  const callGeometry = async (file: string, args: string[]): Promise<RunResult> =>
    run(file, args, { env, timeoutMs: 1500 })

  const windowTitle = async (id: string): Promise<string | undefined> => {
    if (xdotool === undefined) return undefined
    const result = await call(xdotool, ['getwindowname', id])
    if (!result.ok) return undefined
    const title = result.stdout.replace(/\s+/g, ' ').trim()
    return title === '' ? undefined : title
  }

  const rootId = async (): Promise<string | undefined> => {
    const xwininfo = tooling.xwininfo
    if (xwininfo === undefined) return undefined
    const result = await call(xwininfo, ['-root'])
    return result.ok ? parseRootWindowId(result.stdout) : undefined
  }

  const list = async (): Promise<WindowsReport> => {
    const tool = { xdotool: xdotool !== undefined, xprop: xprop !== undefined }
    if (xdotool === undefined) {
      return { available: false, ...XDOTOOL_MISSING, tool, windows: [], likelySelfCount: 0 }
    }
    const found = await call(xdotool, ['search', '--onlyvisible', '--name', ''])
    if (!found.ok) {
      return {
        available: false,
        reason: `xdotool 枚举窗口失败（退出码 ${String(found.code)}）`,
        hint: `在终端里手动跑一次排查：DISPLAY=${options.display} xdotool search --onlyvisible --name ''`,
        tool,
        windows: [],
        likelySelfCount: 0,
      }
    }
    const ids = parseWindowIds(found.stdout).slice(0, limit * 3)
    const raw: RawWindow[] = []
    for (const id of ids) {
      const geometry = await call(xdotool, ['getwindowgeometry', '--shell', id])
      const title = await windowTitle(id)
      let klass: string | undefined
      if (xprop !== undefined) {
        const property = await call(xprop, ['-id', id, 'WM_CLASS'])
        if (property.ok) klass = parseWmClass(property.stdout)
      }
      raw.push({
        id,
        title: title ?? '',
        ...(klass === undefined ? {} : { class: klass }),
        ...(geometry.ok ? { geometry: parseGeometryShell(geometry.stdout) } : {}),
      })
    }
    const windows = normalizeWindows(raw, { rootId: await rootId() }).slice(0, limit)
    const active = await activeWindowId(call, xdotool)
    const report: WindowsReport = {
      available: true,
      tool,
      windows,
      likelySelfCount: windows.filter((item) => item.likelySelf).length,
    }
    if (active !== undefined && windows.some((item) => item.id === active)) report.activeWindowId = active
    return report
  }

  return {
    list,
    available: () => xdotool !== undefined,
    unavailable: () => (xdotool === undefined ? { ...XDOTOOL_MISSING } : undefined),
    geometry: async (windowId: string) => {
      if (xdotool === undefined) return undefined
      const result = await call(xdotool, ['getwindowgeometry', '--shell', windowId])
      if (!result.ok) return undefined
      return parseGeometryShell(result.stdout)
    },
    exists: async (windowId: string) => {
      if (xdotool === undefined) return false
      const result = await call(xdotool, ['getwindowgeometry', '--shell', windowId])
      if (!result.ok) return false

      return parseGeometryShell(result.stdout) !== undefined
    },
    title: windowTitle,
    screen: async () => {
      if (xdotool !== undefined) {
        const result = await callGeometry(xdotool, ['getdisplaygeometry'])
        const parsed = result.ok ? parseDisplayGeometry(result.stdout) : undefined
        if (parsed !== undefined) return parsed
      }
      const xdpyinfo = tooling.xdpyinfo ?? resolveExecutable('xdpyinfo')
      if (xdpyinfo === undefined) return undefined
      const result = await callGeometry(xdpyinfo, [])
      return result.ok ? parseXdpyinfoDimensions(result.stdout) : undefined
    },
  }
}

async function activeWindowId(
  call: (file: string, args: string[]) => Promise<RunResult>,
  xdotool: string,
): Promise<string | undefined> {
  const result = await call(xdotool, ['getactivewindow'])
  if (!result.ok) return undefined
  const id = result.stdout.trim()
  return /^\d{1,12}$/.test(id) ? id : undefined
}
