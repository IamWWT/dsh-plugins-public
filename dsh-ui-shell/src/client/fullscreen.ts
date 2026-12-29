import type { ReactLike } from './shell.ts'

export async function toggleBrowserFullscreen(doc: Document = document): Promise<string> {
  if (!doc.fullscreenElement && (!doc.fullscreenEnabled || !doc.documentElement.requestFullscreen)) {
    return '当前浏览器不支持网页全屏，请在系统浏览器中打开；也可使用浏览器的「添加到主屏幕」。'
  }
  try {
    if (doc.fullscreenElement) await doc.exitFullscreen()
    else await doc.documentElement.requestFullscreen({ navigationUI: 'hide' })
    return ''
  } catch {
    return '浏览器未允许全屏。请直接点此按钮重试；微信等内置浏览器可选择「在浏览器中打开」。'
  }
}

export function makeFullscreenControl(R: ReactLike) {
  return function FullscreenControl({ compact = false }: { compact?: boolean } = {}): unknown {
    const [active, setActive] = R.useState(Boolean(document.fullscreenElement))
    const [error, setError] = R.useState('')
    const notice = R.useRef<HTMLDialogElement | null>(null)
    R.useEffect(() => {
      const dialog = notice.current
      if (compact && error && dialog && !dialog.open) dialog.showModal()
      return () => { if (dialog?.open) dialog.close() }
    }, [compact, error])
    R.useEffect(() => {
      const change = (): void => { setActive(Boolean(document.fullscreenElement)); setError('') }
      document.addEventListener('fullscreenchange', change)
      return () => document.removeEventListener('fullscreenchange', change)
    }, [])
    const label = compact ? active ? '退出沉浸全屏' : '进入沉浸全屏' : active ? '退出全屏' : '全屏浏览'
    return R.createElement('span', { className: 'dsu-fullscreen-control' },
      R.createElement('button', {
        type: 'button', className: compact ? 'dsu-fullscreen-icon' : 'dsu-fullscreen-text',
        title: label, 'aria-label': label, 'aria-pressed': active,
        onClick: async () => { setError(await toggleBrowserFullscreen()); setActive(Boolean(document.fullscreenElement)) },
      }, compact ? R.createElement('svg', { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, 'aria-hidden': true },
        R.createElement('path', { d: active ? 'M9 3v6H3m12-6v6h6M3 15h6v6m6 0v-6h6' : 'M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6', strokeLinecap: 'round', strokeLinejoin: 'round' })) : label),
      error ? R.createElement(compact ? 'dialog' : 'span', { ref: compact ? notice : undefined, role: 'alert', 'aria-label': '全屏提示', onCancel: (e: { preventDefault(): void }) => { e.preventDefault(); setError('') }, className: compact ? 'dsu-fullscreen-error floating' : 'dsu-fullscreen-error' }, error,
        R.createElement('button', { type: 'button', onClick: () => setError(''), 'aria-label': '关闭全屏提示' }, '关闭')) : null)
  }
}
