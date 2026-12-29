import sunflowers from './assets/sunflowers.webp'
import irisMist from './assets/iris-mist.webp'
import { paintSunsetOcean, paintForest } from './nature-scenes.ts'
export type SkinId = 'none' | 'starfield-leo' | 'sunflowers' | 'ocean' | 'forest' | 'iris-mist'
export const SKIN_STORAGE_KEY = 'dsh-ui-shell.skin'
export const DEFAULT_SKIN: SkinId = 'starfield-leo'
export const SKINS: readonly { id: SkinId; label: string; hint: string; scheme?: 'light' | 'dark'; colors?: readonly string[] }[] = [
  { id: 'none', label: '无皮肤', hint: '恢复宿主主题与原有背景。' },
  { id: 'starfield-leo', label: '星空 · 狮子座', hint: '深蓝夜幕、紫色星云与缓慢闪耀的狮子座。', scheme: 'dark', colors: ['#080f24', '#121e39', '#263957', '#edf2ff', '#bccae6', '#88b7ff'] },
  { id: 'sunflowers', label: '向日葵 · 金色画室', hint: '梵高式厚涂笔触，金黄花瓣与青绿画布。', scheme: 'light', colors: ['#f6edcf', '#fff8e5', '#e7d8ad', '#302915', '#66542f', '#79550c'] },
  { id: 'ocean', label: '大海 · 落日远航', hint: '开阔的蓝色海面、远处落日与缓慢波光。', scheme: 'dark', colors: ['#09243d', '#123a59', '#41688a', '#edf5ff', '#c2d7eb', '#9ecff6'] },
  { id: 'forest', label: '森林 · 松间静读', hint: '柔和森林绿、远山薄雾与暖白文字；静态画面，安静阅读。', scheme: 'dark', colors: ['#0d231b', '#16372a', '#365c44', '#edf3e5', '#bfd3bc', '#add3a0'] },
  { id: 'iris-mist', label: '鸢尾 · 晨雾花境', hint: '蓝紫鸢尾与边缘暖金向日葵，晨雾留白、柔和浅色毛玻璃。', scheme: 'light', colors: ['#e8e9f1', '#f1f1f7', '#b9b8d0', '#292d45', '#505570', '#515282'] },
]
export interface ThemeFace {
  getTheme(): { preference: string }
  register(def: { id: string; colorScheme: 'light' | 'dark'; tokens: Record<string, string> }): () => void
  setTheme(id: string): void
}
export function readSkin(storage: Pick<Storage, 'getItem'> = globalThis.localStorage): SkinId {
  try { const id = storage?.getItem(SKIN_STORAGE_KEY); return SKINS.some(s => s.id === id) ? id as SkinId : DEFAULT_SKIN } catch { return DEFAULT_SKIN }
}
export function writeSkin(id: SkinId, storage: Pick<Storage, 'setItem'> = globalThis.localStorage): void {
  try { storage?.setItem(SKIN_STORAGE_KEY, id) } catch { }
}
export const LEO_STARS = [[.43,.61],[.42,.49],[.39,.39],[.4,.28],[.46,.23],[.51,.29],[.61,.44],[.72,.56],[.57,.62]] as const
const LEO_LINES = [[0,1],[1,2],[2,3],[3,4],[4,5],[5,2],[2,6],[6,7],[7,8],[8,0]] as const
const PREVIOUS_THEME_KEY = 'dsh-ui-shell.previous-theme'
const themeId = (id: SkinId): string => `dsh-ui-shell-${id}`
const CSS = `
html[data-dsh-ui-shell-skin] body{background:var(--dsw-alias-bg-base)}
html[data-dsh-ui-shell-skin] [class*="_frame"]:has(>[data-shell-overlay]),
html[data-dsh-ui-shell-skin] [class*="_centerCol"],
html[data-dsh-ui-shell-skin] [data-slot="main.conversation"]>[data-phase]{background:transparent!important}
html[data-dsh-ui-shell-skin] [class*="_sidebarCol"],
html[data-dsh-ui-shell-skin] [data-slot="sidebar"]>div,
html[data-dsh-ui-shell-skin] [data-slot="rightbar"] [data-dockkit-host="dock"]>[class*="_tabHost"],
html[data-dsh-ui-shell-skin] [data-slot="rightbar"] [class*="_panel"][data-sidebar-right-open]{
  background:linear-gradient(155deg,color-mix(in srgb,var(--dsw-alias-bg-layer-1) 88%,var(--dsu-skin-wash)),color-mix(in srgb,var(--dsw-alias-bg-base) 86%,var(--dsu-skin-wash-alt)))!important
}
html[data-dsh-ui-shell-skin] [data-slot="rightbar"] [class*="_header"],
html[data-dsh-ui-shell-skin] [data-slot="rightbar"] [class*="_tabStrip"]{background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 90%,var(--dsu-skin-wash))!important}
html[data-dsh-ui-shell-skin] [data-slot="main"]{position:relative;z-index:1}
html[data-dsh-ui-shell-skin] [data-slot="main.conversation"]>[data-phase="active"]{
  background:linear-gradient(90deg,color-mix(in srgb,var(--dsw-alias-bg-base) 18%,transparent),color-mix(in srgb,var(--dsw-alias-bg-base) 52%,transparent) 24%,color-mix(in srgb,var(--dsw-alias-bg-base) 52%,transparent) 76%,color-mix(in srgb,var(--dsw-alias-bg-base) 18%,transparent))!important
}
html[data-dsh-ui-shell-skin] [data-slot="main.conversation"]>[data-phase="hero"]{background:color-mix(in srgb,var(--dsw-alias-bg-base) 42%,transparent)!important}
html[data-dsh-ui-shell-skin] [class*="_composerSeat"]{background:transparent!important}
html[data-dsh-ui-shell-skin] [data-slot="conversation.header"]>header{
  background:color-mix(in srgb,var(--dsw-alias-bg-base) 42%,transparent);backdrop-filter:blur(12px)
}
html[data-dsh-ui-shell-skin] [data-slot="conversation.composer.bar"] [class*="_card"]{
  background:linear-gradient(120deg,color-mix(in srgb,var(--dsw-alias-bg-layer-1) 88%,var(--dsu-skin-wash)),color-mix(in srgb,var(--dsw-alias-bg-layer-1) 91%,var(--dsu-skin-wash-alt)))!important;
  backdrop-filter:blur(24px);box-shadow:0 8px 32px color-mix(in srgb,var(--dsw-alias-bg-base) 22%,transparent),inset 0 0 0 1px color-mix(in srgb,var(--dsw-alias-label-secondary) 18%,transparent)
}
html[data-dsh-ui-shell-skin] [data-slot="conversation.chat.node"] [class*="_bubble"]{
  backdrop-filter:blur(16px);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--dsw-alias-label-secondary) 12%,transparent)
}
[data-dsh-skin-backdrop]{position:fixed;inset:0;pointer-events:none;z-index:0;overflow:hidden}
[data-dsh-skin-backdrop] canvas{width:100%;height:100%;display:block}
`
export function createSkinController(theme: ThemeFace, doc: Document = document, subscribe?: (listener: () => void) => () => void) {
  const registered = SKINS.filter(s => s.scheme).map(s => {
    const c = s.colors!
    return theme.register({ id: themeId(s.id), colorScheme: s.scheme!, tokens: {
      '--dsw-alias-bg-base': c[0], '--dsw-alias-bg-layer-1': c[1], '--dsw-alias-bg-layer-2': c[1],
      '--dsw-alias-bg-overlay': c[1], '--dsw-specific-sidebar-fill': c[1],
      '--dsu-skin-wash': s.id === 'iris-mist' ? '#9b99bc' : s.id === 'sunflowers' ? '#c89a24' : s.id === 'ocean' ? '#3a78ad' : s.id === 'forest' ? '#56734e' : '#8057c5',
      '--dsu-skin-wash-alt': s.id === 'iris-mist' ? '#c4b48c' : s.id === 'sunflowers' ? '#78957b' : s.id === 'ocean' ? '#c2a695' : s.id === 'forest' ? '#869376' : '#528fc2',
      '--dsw-alias-border-l1': c[2], '--dsw-alias-border-l2': c[2],
      '--dsw-alias-label-primary': c[3], '--dsw-alias-label-secondary': c[4],
      '--dsw-alias-label-tertiary': c[4], '--dsw-alias-label-caption': c[4],
      '--dsw-alias-label-primary-bluish': c[3], '--dsw-alias-label-primary-dimmed': c[3],
      '--dsw-alias-label-primary-foreground': s.scheme === 'dark' ? c[0] : c[1],
      '--dsw-alias-label-primary-inverted': s.scheme === 'dark' ? c[0] : c[1],
      '--dsw-alias-link': c[5], '--dsw-alias-menu-icon': c[4],
      '--dsw-alias-state-business-primary': c[5],
      '--dsw-alias-button-elevated-fill': `color-mix(in srgb, ${c[2]} 38%, ${c[1]})`,
      '--dsw-alias-button-floating-fill': c[1], '--dsw-alias-button-floating-hover': c[2],
      '--dsw-alias-button-primary-hover': `color-mix(in srgb, ${c[5]} 85%, ${c[3]})`,
      '--dsw-alias-button-info-fill': c[5],
      '--dsw-alias-interactive-bg-hover': `color-mix(in srgb, ${c[5]} 10%, transparent)`,
      '--dsw-alias-interactive-bg-active': `color-mix(in srgb, ${c[5]} 16%, transparent)`,
      '--dsw-alias-interactive-bg-hover-solid': c[2],
      '--dsw-menu-surface-fill': `color-mix(in srgb, ${c[1]} 94%, transparent)`,
      '--dsw-alias-menu-group-header-fill': c[1],
      '--dsw-specific-sidebar-nav-item-active': `color-mix(in srgb, ${c[5]} 12%, ${c[1]})`,
      '--dsw-specific-sidebar-nav-item-active-accent': c[2],
      '--dsw-alias-markdown-code-block': c[1], '--dsw-alias-markdown-code-block-banner': c[2],
      '--dsw-alias-markdown-inline-code': `color-mix(in srgb, ${c[2]} 60%, transparent)`,
      '--dsw-alias-markdown-citation': c[2], '--dsw-alias-markdown-tag': c[2],
      '--dsw-specific-input-major': `color-mix(in srgb, ${c[1]} 82%, transparent)`,
      '--dsw-specific-bubble': `color-mix(in srgb, ${c[1]} 72%, transparent)`,
      '--dsw-specific-bubble-highlight': c[2],
      '--dsw-alias-brand-primary': c[5],
    } })
  })
  const style = doc.createElement('style'); style.textContent = CSS; doc.head.appendChild(style)
  let previous = theme.getTheme().preference
  try { previous = localStorage.getItem(PREVIOUS_THEME_KEY) || previous } catch { }
  let id: SkinId = 'none'
  let disposed = false
  const offTheme = subscribe?.(() => {
    if (disposed || id === 'none' || theme.getTheme().preference === themeId(id)) return
    const adopted = theme.getTheme().preference
    if (!adopted.startsWith('dsh-ui-shell-')) {
      previous = adopted
      try { localStorage.setItem(PREVIOUS_THEME_KEY, previous) } catch { }
    }
    queueMicrotask(() => { if (!disposed && id !== 'none' && theme.getTheme().preference !== themeId(id)) theme.setTheme(themeId(id)) })
  })
  let painting: { destroy(): void } | undefined
  const select = (next: SkinId): void => {
    if (id === next) return
    const was = id
    id = next
    painting?.destroy(); painting = undefined
    if (next !== 'none') {
      if (was === 'none') {
        const current = theme.getTheme().preference
        if (!current.startsWith('dsh-ui-shell-')) previous = current
        try { localStorage.setItem(PREVIOUS_THEME_KEY, previous) } catch { }
      }
      theme.setTheme(themeId(next))
      doc.documentElement.setAttribute('data-dsh-ui-shell-skin', next)
      painting = mountPainting(next, doc)
    } else {
      doc.documentElement.removeAttribute('data-dsh-ui-shell-skin')
      theme.setTheme(previous)
      try { localStorage.removeItem(PREVIOUS_THEME_KEY) } catch { }
    }
    writeSkin(next)
  }
  return { select, current: () => id, destroy: () => {
    disposed = true; offTheme?.()
    painting?.destroy(); style.remove(); doc.documentElement.removeAttribute('data-dsh-ui-shell-skin')
    if (theme.getTheme().preference.startsWith('dsh-ui-shell-')) theme.setTheme(previous)
    for (const off of registered.reverse()) off()
  } }
}
function mountPainting(id: Exclude<SkinId, 'none'>, doc: Document): { destroy(): void } {
  const host = doc.createElement('div'); host.setAttribute('data-dsh-skin-backdrop', id); host.setAttribute('aria-hidden', 'true')
  if (id === 'sunflowers' || id === 'iris-mist') {
    host.style.cssText = `background-image:linear-gradient(90deg,transparent,rgba(255,248,225,.2) 50%,transparent),url("${id === 'iris-mist' ? irisMist : sunflowers}");background-size:cover;background-position:center`
    doc.body.prepend(host)
    return { destroy: () => host.remove() }
  }
  const canvas = doc.createElement('canvas'); host.appendChild(canvas); doc.body.prepend(host)
  const ctx = canvas.getContext('2d'); const view = doc.defaultView!
  if (!ctx) return { destroy: () => host.remove() }
  const reduce = view.matchMedia('(prefers-reduced-motion: reduce)')
  let w = 0, h = 0, timer = 0, last = 0, disposed = false
  let stars: { x: number; y: number; r: number; p: number; speed: number }[] = []
  const seed = (): void => {
    w = view.innerWidth; h = view.innerHeight; const dpr = Math.min(view.devicePixelRatio || 1, 2)
    canvas.width = w * dpr; canvas.height = h * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    stars = Array.from({ length: Math.min(240, Math.max(65, Math.floor(w * h / 6500))) }, () => ({ x: Math.random() * w, y: Math.random() * h, r: .4 + Math.random() * 1.25, p: Math.random() * 6.28, speed: 1.05 + Math.random() * 1.25 }))
  }
  const paint = (time: number): void => {
    const t = time / 1000; ctx.clearRect(0, 0, w, h)
    const bg = ctx.createLinearGradient(0, 0, w, h)
    bg.addColorStop(0, id === 'ocean' ? '#10394e' : '#080d20'); bg.addColorStop(1, id === 'ocean' ? '#056979' : '#162744')
    ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h)
    if (id === 'ocean') {
      paintSunsetOcean(ctx, w, h, t)
    } else if (id === 'forest') {
      paintForest(ctx, w, h)
    } else {
      for (const [x,y,color] of [[.2,.25,'97,57,181'],[.78,.56,'36,111,149'],[.6,.9,'138,51,114']] as const) {
        const g=ctx.createRadialGradient(w*x,h*y,0,w*x,h*y,Math.max(w,h)*.52);g.addColorStop(0,`rgba(${color},.35)`);g.addColorStop(1,`rgba(${color},0)`);ctx.fillStyle=g;ctx.fillRect(0,0,w,h)
      }
      for (const s of stars) {
        const pulse = (.5 + .5 * Math.sin(t * s.speed + s.p)) ** 2
        const alpha = .12 + .83 * pulse, radius = s.r * (.8 + .35 * pulse)
        if (s.r > 1.3) {
          const glow = ctx.createRadialGradient(s.x,s.y,0,s.x,s.y,radius*5)
          glow.addColorStop(0,`rgba(169,206,255,${pulse*.26})`);glow.addColorStop(1,'rgba(169,206,255,0)')
          ctx.fillStyle=glow;ctx.fillRect(s.x-radius*5,s.y-radius*5,radius*10,radius*10)
        }
        ctx.fillStyle=`rgba(222,236,255,${alpha})`;ctx.beginPath();ctx.arc(s.x,s.y,radius,0,Math.PI*2);ctx.fill()
      }
      const scale=Math.min(w,h)*1.25, px=(x:number)=>w/2+(x-.55)*scale, py=(y:number)=>h/2+(y-.44)*scale
      ctx.strokeStyle='rgba(192,213,255,.35)';ctx.lineWidth=.8;ctx.beginPath()
      for(const [a,b] of LEO_LINES){ctx.moveTo(px(LEO_STARS[a][0]),py(LEO_STARS[a][1]));ctx.lineTo(px(LEO_STARS[b][0]),py(LEO_STARS[b][1]))}ctx.stroke()
      LEO_STARS.forEach(([x,y],i)=>{const pulse=.5+.5*Math.sin(t*(1.05+i*.07)+i*1.7);const r=8+pulse*7;const g=ctx.createRadialGradient(px(x),py(y),0,px(x),py(y),r);g.addColorStop(0,`rgba(255,240,208,${.5+pulse*.5})`);g.addColorStop(.16,`rgba(203,223,255,${.25+pulse*.6})`);g.addColorStop(1,'rgba(180,210,255,0)');ctx.fillStyle=g;ctx.fillRect(px(x)-r,py(y)-r,r*2,r*2)})
    }
  }
  const loop = (time: number): void => { if(disposed || doc.hidden || reduce.matches || id === 'forest') return; if(time-last>=50){paint(time);last=time}timer=view.requestAnimationFrame(loop) }
  const sync = (): void => { view.cancelAnimationFrame(timer); if(disposed) return; paint(0); if(!doc.hidden&&!reduce.matches&&id!=='forest')timer=view.requestAnimationFrame(loop) }
  const resize = (): void => { seed(); sync() }
  seed();sync();view.addEventListener('resize',resize);doc.addEventListener('visibilitychange',sync);reduce.addEventListener('change',sync)
  return { destroy: () => { disposed=true;view.cancelAnimationFrame(timer);view.removeEventListener('resize',resize);doc.removeEventListener('visibilitychange',sync);reduce.removeEventListener('change',sync);host.remove() } }
}
