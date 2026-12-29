import type { MermaidThemeVariables } from '../shared/rich-content.ts'

export const THEME_TOKENS = {
  text: '--dsw-alias-label-primary',
  border: '--dsw-alias-border-l2',
  accent: '--dsw-alias-brand-primary',
  background: '--dsw-alias-markdown-code-block',
} as const

export interface ColorProbe {
  resolve(token: string, fallback: string): string
  dispose(): void
}

export function createColorProbe(): ColorProbe {
  const element = document.createElement('span')
  element.setAttribute('data-dsh-rich-content-probe', '')
  element.style.cssText = 'position:absolute;left:-9999px;top:0;width:0;height:0;visibility:hidden;pointer-events:none'
  document.body.appendChild(element)
  return {
    resolve(token, fallback) {
      if (token === undefined) return fallback
      element.style.color = ''
      element.style.color = `var(${token})`
      const color = getComputedStyle(element).color
      element.style.color = ''
      return color === '' ? fallback : color
    },
    dispose() {
      element.remove()
    },
  }
}


function parseRgb(color: string): [number, number, number] | null {
  const m = /^rgba?\(\s*(\d+)\s*[,，]\s*(\d+)\s*[,，]\s*(\d+)/.exec(color.trim())
  if (m === null) return null
  return [Number(m[1]), Number(m[2]), Number(m[3])]
}

function mix(a: string, b: string, t: number): string {
  const ca = parseRgb(a)
  const cb = parseRgb(b)
  if (ca === null || cb === null) return t < 0.5 ? a : b
  const out = ca.map((v, i) => Math.round(v + ((cb[i] as number) - v) * t))
  return `rgb(${out[0]}, ${out[1]}, ${out[2]})`
}

function luminance(color: string): number {
  const c = parseRgb(color)
  if (c === null) return 0.5
  const linear = c.map((v) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * (linear[0] as number) + 0.7152 * (linear[1] as number) + 0.0722 * (linear[2] as number)
}

function hueOf([r, g, b]: [number, number, number]): number {
  const rs = r / 255
  const gs = g / 255
  const bs = b / 255
  const max = Math.max(rs, gs, bs)
  const min = Math.min(rs, gs, bs)
  const d = max - min
  if (d === 0) return 0
  let h = 0
  if (max === rs) h = ((gs - bs) / d) % 6
  else if (max === gs) h = (bs - rs) / d + 2
  else h = (rs - gs) / d + 4
  return Math.round(((h * 60) % 360 + 360) % 360)
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2
  let rgb: [number, number, number]
  if (h < 60) rgb = [c, x, 0]
  else if (h < 120) rgb = [x, c, 0]
  else if (h < 180) rgb = [0, c, x]
  else if (h < 240) rgb = [0, x, c]
  else if (h < 300) rgb = [x, 0, c]
  else rgb = [c, 0, x]
  return [Math.round((rgb[0] + m) * 255), Math.round((rgb[1] + m) * 255), Math.round((rgb[2] + m) * 255)]
}

export function themeVariablesFor(host: HTMLElement, probe: ColorProbe): MermaidThemeVariables {
  const computed = getComputedStyle(host)
  const text = probe.resolve(THEME_TOKENS.text, computed.color)
  const border = probe.resolve(THEME_TOKENS.border, text)
  const accent = probe.resolve(THEME_TOKENS.accent, border)
  const background = probe.resolve(THEME_TOKENS.background, computed.backgroundColor)

  const darkMode = luminance(background) < luminance(text)

  const surface = mix(background, text, darkMode ? 0.055 : 0.04)
  const surfaceDeep = mix(background, text, darkMode ? 0.028 : 0.02)
  const line = mix(border, text, darkMode ? 0.25 : 0.15)
  const highlight = mix(background, accent, darkMode ? 0.18 : 0.12)
  const taskFill = mix(background, border, darkMode ? 0.16 : 0.22)
  const doneFill = mix(background, text, darkMode ? 0.09 : 0.06)
  const palette = makePalette(accent, background, darkMode)
  const nodePalette = palette.map((color) => mix(background, color, darkMode ? 0.52 : 0.76))

  return {
    darkMode,
    background,
    primaryColor: surface,
    primaryTextColor: text,
    primaryBorderColor: border,
    secondaryColor: surfaceDeep,
    secondaryBorderColor: border,
    secondaryTextColor: text,
    tertiaryColor: surfaceDeep,
    tertiaryBorderColor: border,
    tertiaryTextColor: text,
    lineColor: line,
    arrowheadColor: line,
    textColor: text,
    titleColor: text,
    nodeBkg: surface,
    nodeBorder: border,
    nodeTextColor: darkMode ? 'rgb(245, 247, 250)' : 'rgb(31, 35, 41)',
    mainBkg: surface,
    clusterBkg: surfaceDeep,
    clusterBorder: border,
    edgeLabelBackground: surface,
    actorBorder: border,
    actorBkg: surface,
    actorTextColor: text,
    actorLineColor: line,
    labelBoxBkgColor: surface,
    labelBoxBorderColor: border,
    labelTextColor: text,
    signalColor: line,
    signalTextColor: text,
    loopTextColor: text,
    activationBorderColor: border,
    activationBkgColor: surfaceDeep,
    sequenceNumberColor: text,
    rectBkgColor: surface,
    rectTextColor: text,
    noteBkgColor: highlight,
    noteBorderColor: border,
    noteTextColor: text,
    stateBkg: surface,
    stateBorder: border,
    stateLabelColor: text,
    compositeBackground: surfaceDeep,
    compositeTitleBackground: surface,
    compositeBorder: border,
    innerEndBackground: border,
    specialStateColor: line,
    errorBkgColor: mix(background, 'rgb(255, 80, 80)', darkMode ? 0.22 : 0.12),
    errorTextColor: text,
    sectionBkgColor: surfaceDeep,
    sectionBkgColor2: surface,
    altSectionBkgColor: surfaceDeep,
    taskBorderColor: border,
    taskBkgColor: taskFill,
    activeTaskBorderColor: border,
    activeTaskBkgColor: highlight,
    doneTaskBkgColor: doneFill,
    doneTaskBorderColor: border,
    critBorderColor: text,
    critBkgColor: highlight,
    todayLineColor: accent,
    vertLineColor: border,
    taskTextColor: text,
    taskTextOutsideColor: text,
    gridColor: mix(background, text, darkMode ? 0.14 : 0.12),
    rowOdd: surfaceDeep,
    rowEven: surface,
    cScale0: palette[0] as string,
    cScale1: palette[1] as string,
    cScale2: palette[2] as string,
    cScale3: palette[3] as string,
    cScale4: palette[4] as string,
    cScale5: palette[5] as string,
    cScale6: palette[6] as string,
    cScale7: palette[7] as string,
    cScale8: palette[8] as string,
    cScale9: palette[9] as string,
    cScale10: palette[10] as string,
    cScale11: palette[11] as string,
    fontFamily: computed.fontFamily === '' ? 'inherit' : computed.fontFamily,
    fontSize: '13px',
    nodePalette,
  }
}

function makePalette(accent: string, background: string, dark: boolean): string[] {
  const base = parseRgb(accent) ?? parseRgb(background) ?? [88, 101, 242]
  const saturation = dark ? 0.55 : 0.62
  const lightness = dark ? 0.62 : 0.4
  const startHue = hueOf(base)
  return Array.from({ length: 12 }, (_, i) => {
    const rgb = hslToRgb((startHue + i * 30) % 360, saturation, lightness)
    return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`
  })
}