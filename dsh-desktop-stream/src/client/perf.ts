import type RFB from '../vendor/novnc/core/rfb.js'

const SAMPLE_KEEP = 30

export interface DecodeStats {

  samples: number

  medianMs: number | null

  lastMs: number | null

  frames: number
}

export interface DecodeMeter {
  stats(): DecodeStats

  dispose(): void
}

const EMPTY_METER: DecodeMeter = {
  stats: () => ({ samples: 0, medianMs: null, lastMs: null, frames: 0 }),
  dispose: () => undefined,
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((left, right) => left - right)
  const middle = Math.floor(sorted.length / 2)
  const value = sorted.length % 2 === 1
    ? (sorted[middle] as number)
    : ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2
  return Math.round(value * 10) / 10
}

export function createDecodeMeter(rfb: RFB): DecodeMeter {
  const samples: number[] = []
  let frames = 0
  let lastMs: number | null = null
  let pendingStart: number | null = null
  const disposers: Array<() => void> = []

  const record = (elapsedMs: number): void => {
    lastMs = Math.round(elapsedMs * 10) / 10
    frames += 1
    samples.push(elapsedMs)
    if (samples.length > SAMPLE_KEEP) samples.shift()
  }

  const settle = (): void => {
    if (pendingStart === null) return
    const elapsed = performance.now() - pendingStart
    pendingStart = null
    record(elapsed)
  }

  const patch = (
    target: Record<string, unknown>,
    name: string,
    make: (original: (...args: unknown[]) => unknown) => (...args: unknown[]) => unknown,
  ): boolean => {
    const original = target[name]
    if (typeof original !== 'function') return false
    const bound = original as (...args: unknown[]) => unknown
    try {
      target[name] = make(bound)
    } catch {
      return false
    }
    disposers.push(() => {
      try {
        target[name] = original
      } catch {

      }
    })
    return true
  }

  try {
    const candidate = rfb as unknown as Record<string, unknown> & { _display?: Record<string, unknown> }
    const display = candidate._display
    const hasFlip = display !== undefined && typeof display.flip === 'function'

    const updateHooked = patch(candidate, '_framebufferUpdate', (original) =>
      function patchedUpdate(this: unknown, ...args: unknown[]): unknown {
        pendingStart = performance.now()
        try {
          return original.apply(this, args)
        } finally {

          if (!hasFlip) settle()
        }
      })

    const flipHooked = hasFlip
      ? patch(display as Record<string, unknown>, 'flip', (original) =>
        function patchedFlip(this: unknown, ...args: unknown[]): unknown {
          const queue = (this as { _renderQ?: unknown[] })._renderQ
          const queuedNow = Array.isArray(queue) && queue.length > 0 && args[0] !== true
          const result = original.apply(this, args)

          if (!queuedNow) settle()
          return result
        })
      : false

    if (!updateHooked && !flipHooked) return EMPTY_METER
  } catch {
    return EMPTY_METER
  }

  return {
    stats: () => ({ samples: samples.length, medianMs: median(samples), lastMs, frames }),
    dispose: () => {
      for (const disposer of disposers.splice(0)) disposer()
    },
  }
}

export function bandwidthKBps(bytesDelta: number, milliseconds: number): number | null {
  if (!Number.isFinite(bytesDelta) || !Number.isFinite(milliseconds) || milliseconds <= 0) return null
  if (bytesDelta < 0) return null
  return Math.round((bytesDelta / 1024 / (milliseconds / 1000)) * 10) / 10
}
