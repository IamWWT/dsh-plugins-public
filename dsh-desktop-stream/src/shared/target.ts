import type { StreamTarget } from './contracts.ts'

export function isLoopbackHost(host: string | undefined): boolean {
  if (host === undefined) return false
  let name = host.trim().toLowerCase()
  if (name === '') return false
  if (name.startsWith('[')) {
    const end = name.indexOf(']')
    if (end === -1) return false
    name = name.slice(1, end)
  } else {
    const colon = name.lastIndexOf(':')
    if (colon !== -1 && name.indexOf(':') === colon) name = name.slice(0, colon)
  }
  return name === 'localhost' || name === '127.0.0.1' || name === '::1' || /^127\.\d+\.\d+\.\d+$/.test(name)
}

export function computeSameDisplaySelf(input: {
  loopback: boolean
  running: boolean
  target: StreamTarget
}): boolean {
  return input.loopback && input.running && input.target.kind === 'screen'
}

export function targetLabel(target: StreamTarget): string {
  if (target.kind === 'window') {
    const title = (target.title ?? '').trim()
    return title === '' ? `窗口 #${target.windowId}` : `窗口「${title}」`
  }
  return '整屏'
}
