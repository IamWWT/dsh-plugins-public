import type { PresetId, QualityLevel, StreamScale } from './contracts.ts'

export interface QualityPreset {

  id: PresetId

  label: string

  scale: StreamScale

  frameRate: number

  quality: QualityLevel
}

export const QUALITY_PRESETS: readonly QualityPreset[] = [
  { id: 'smooth', label: '流畅', scale: 0.5, frameRate: 8, quality: 'low' },
  { id: 'balanced', label: '均衡', scale: 0.75, frameRate: 12, quality: 'balanced' },
  { id: 'clear', label: '清晰', scale: 1, frameRate: 12, quality: 'balanced' },
]

export const PRESET_INDEX: Readonly<Record<PresetId, number>> = {
  smooth: 0,
  balanced: 1,
  clear: 2,
}

export const CLEAR_INDEX = PRESET_INDEX.clear

export function presetById(id: PresetId): QualityPreset | undefined {
  return QUALITY_PRESETS[PRESET_INDEX[id]]
}

export function presetIndexForScale(scale: StreamScale): number {
  for (const [index, preset] of QUALITY_PRESETS.entries()) {
    if (preset.scale === scale) return index
  }
  return PRESET_INDEX.smooth
}

export interface GeometrySize {
  width: number
  height: number
}

export function presetResolution(preset: QualityPreset, geometry: GeometrySize | undefined): string | null {
  if (geometry === undefined) return null
  const width = Math.max(1, Math.round(geometry.width * preset.scale))
  const height = Math.max(1, Math.round(geometry.height * preset.scale))
  return `${String(width)}×${String(height)}`
}

export function presetLabelText(preset: QualityPreset, geometry?: GeometrySize): string {
  const resolution = presetResolution(preset, geometry)
  const inside = resolution === null
    ? `${String(preset.frameRate)}fps`
    : `${resolution}·${String(preset.frameRate)}fps`
  return `${preset.label} ${String(preset.scale)}×（${inside}）`
}

export function presetOfParams(scale: StreamScale, frameRate: number, quality: QualityLevel): PresetId | undefined {
  for (const preset of QUALITY_PRESETS) {
    if (preset.scale === scale && preset.frameRate === frameRate && preset.quality === quality) return preset.id
  }
  return undefined
}

export interface AdaptRungs {

  ceilingIndex: number

  rungs: readonly QualityPreset[]
}

export function adaptRungs(baseScale: StreamScale): AdaptRungs {
  const baseIndex = presetIndexForScale(baseScale)
  const ceilingIndex = Math.min(baseIndex - 1, CLEAR_INDEX - 1)
  if (ceilingIndex < 0) return { ceilingIndex: -1, rungs: [] }
  return { ceilingIndex, rungs: QUALITY_PRESETS.slice(0, ceilingIndex + 1) }
}
