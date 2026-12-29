import { spawn } from 'node:child_process'
import { resolveExecutable } from './bin.ts'
import type { InputCounters, InputStatus, WindowGeometry } from '../shared/contracts.ts'
import {
  INPUT_MAX_EVENTS_PER_SEC, INPUT_MOVE_COALESCE_MS, buildXdotoolArgs, isInsideRegion,
  type InputEvent,
} from '../shared/input.ts'

export type { InputCounters } from '../shared/contracts.ts'

export function emptyCounters(): InputCounters {
  return { moves: 0, clicks: 0, keys: 0, dropped: 0, coalesced: 0, rejected: 0 }
}

export interface InputInjectorOptions {

  display: string

  tooling?: { xdotool?: string }

  env?: NodeJS.ProcessEnv

  exec?(file: string, argv: string[]): void

  now?(): number

  schedule?(fn: () => void, delayMs: number): unknown

  clear?(handle: unknown): void
  warn?(message: string): void
}

export class InputInjector {
  private readonly xdotool: string | undefined
  private readonly env: NodeJS.ProcessEnv
  private readonly exec: (file: string, argv: string[]) => void
  private readonly now: () => number
  private readonly schedule: (fn: () => void, delayMs: number) => unknown
  private readonly clear: (handle: unknown) => void
  private readonly warn: (message: string) => void
  private geometry: WindowGeometry | undefined
  private active = false
  private counters: InputCounters = emptyCounters()

  private pendingMove: { x: number; y: number } | undefined
  private moveTimer: unknown

  private windowStartedMs = 0
  private windowCount = 0

  constructor(private readonly options: InputInjectorOptions) {
    this.env = options.env ?? process.env
    this.xdotool = options.tooling?.xdotool ?? resolveExecutable('xdotool', this.env)
    this.now = options.now ?? (() => Date.now())
    this.schedule = options.schedule ?? ((fn, delayMs) => setTimeout(fn, delayMs))
    this.clear = options.clear ?? ((handle) => { clearTimeout(handle as NodeJS.Timeout) })
    this.warn = options.warn ?? ((message: string) => { console.warn('[dsh-desktop-stream]', message) })
    this.exec = options.exec ?? ((file, argv) => {
      try {
        const child = spawn(file, argv, {
          stdio: 'ignore',
          detached: false,

          env: { ...this.env, DISPLAY: this.options.display },
        })
        child.once('error', (error: Error) => { this.warn(`xdotool 启动失败：${error.message}`) })

        child.unref()
      } catch (error) {
        this.warn(`xdotool 注入失败：${error instanceof Error ? error.message : String(error)}`)
      }
    })
  }

  available(): boolean {
    return this.xdotool !== undefined
  }

  setGeometry(region: WindowGeometry | undefined): void {
    this.geometry = region
  }

  setActive(active: boolean): void {
    this.active = active
  }

  countersSnapshot(): InputCounters {
    return { ...this.counters }
  }

  status(): InputStatus {
    const report: InputStatus = {
      available: this.available(),
      active: this.active,
      counters: { ...this.counters },
    }
    if (this.xdotool !== undefined) report.tool = this.xdotool
    if (this.geometry !== undefined) report.geometry = { ...this.geometry }
    return report
  }

  reset(): void {
    if (this.moveTimer !== undefined) {
      this.clear(this.moveTimer)
      this.moveTimer = undefined
    }
    this.pendingMove = undefined
    this.counters = emptyCounters()
    this.windowStartedMs = 0
    this.windowCount = 0
  }

  push(events: readonly InputEvent[]): number {
    let accepted = 0
    for (const event of events) {
      if (event.type === 'move') {
        if (this.queueMove(event)) accepted += 1
        continue
      }

      if (this.flushMove()) accepted += 1
      if (this.applyRateLimit() === false) continue
      const argv = buildXdotoolArgs(event)
      if (argv.length === 0) {
        this.counters.rejected += 1
        continue
      }
      this.execInject(argv)
      if (event.type === 'key') this.counters.keys += 1
      else this.counters.clicks += 1
      accepted += 1
    }
    return accepted
  }

  private queueMove(event: { x: number; y: number }): boolean {
    if (this.pendingMove !== undefined) {

      this.pendingMove = { x: event.x, y: event.y }
      this.counters.coalesced += 1
      return false
    }
    this.pendingMove = { x: event.x, y: event.y }
    this.moveTimer = this.schedule(() => {
      this.moveTimer = undefined
      this.flushMove()
    }, INPUT_MOVE_COALESCE_MS)
    return true
  }

  private flushMove(): boolean {
    const move = this.pendingMove
    this.pendingMove = undefined
    if (this.moveTimer !== undefined) {
      this.clear(this.moveTimer)
      this.moveTimer = undefined
    }
    if (move === undefined) return false

    if (!isInsideRegion(move, this.geometry)) {
      this.counters.rejected += 1
      return false
    }
    if (this.applyRateLimit() === false) return false
    this.execInject(buildXdotoolArgs({ type: 'move', x: move.x, y: move.y }))
    this.counters.moves += 1
    return true
  }

  private applyRateLimit(): boolean {
    const now = this.now()
    if (this.windowStartedMs === 0 || now - this.windowStartedMs >= 1000) {
      this.windowStartedMs = now
      this.windowCount = 0
    }
    if (this.windowCount >= INPUT_MAX_EVENTS_PER_SEC) {
      this.counters.dropped += 1
      return false
    }
    this.windowCount += 1
    return true
  }

  private execInject(argv: string[]): void {
    const xdotool = this.xdotool
    if (xdotool === undefined) {
      this.counters.rejected += 1
      return
    }
    this.exec(xdotool, argv)
  }
}

export function createInputInjector(options: InputInjectorOptions): InputInjector {
  return new InputInjector(options)
}
