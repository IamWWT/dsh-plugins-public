import type { Context } from '@deepseek-ai/cordis'
import { mergeSettings, resolveConfig, type StaticConfig } from './host/config.ts'
import { registerRoutes, type HostCtxLike } from './host/routes.ts'
import { DesktopStreamService } from './host/service.ts'
import type { DesktopStreamSettings } from './shared/contracts.ts'

export const name = 'dsh-desktop-stream'

export const VERSION = '0.4.5'

export const inject = ['webServer']

export {
  Config, SettingsSchema, AdaptSchema, resolveConfig, mergeSettings, frameArgs, qualitySpeeds, qualityArgs,
  snapScale, downgradeQuality, downgradeScale, resolveEffectiveSettings, qualityRank,
} from './host/config.ts'
export {
  SETTINGS_DEFAULTS, SESSION_DEFAULTS, ROUTES, WS_PATH, WS_H264_PATH, API_PREFIX, ENTRY_ID, PLUGIN_ID, TARGET_MODES,
  STREAM_SCALES, PRESET_IDS,
} from './shared/contracts.ts'
export {
  QUALITY_PRESETS, PRESET_INDEX, CLEAR_INDEX, presetById, presetIndexForScale, presetResolution,
  presetLabelText, presetOfParams, adaptRungs,
} from './shared/presets.ts'
export {
  ADAPT_CONFIG_DEFAULTS, DEFAULT_ADAPT_TUNING, ceilingIndexForScale, classifyStats, clearLock, createAdaptState,
  decideAdaptation, medianOrNull, resolveAdaptTuning, summarizeSamples, withLock,
} from './host/adapt.ts'

export {
  AnnexBSplitter, H264_PROTOCOL_VERSION, H264_MAX_DECODE_QUEUE, H264_PRESETS, H264_DEFAULTS, H264_FRAME_MAGIC,
  H264_HEARTBEAT_MS, H264_HEARTBEAT_TIMEOUT_MS, isHeartbeatExpired, shouldSendHeartbeat,
  STREAM_CHANNELS, NAL_TYPE, nalUnitType, isVclNal, firstMbInSlice, findStartCode, trimTrailingZeros,
  codecStringFromSps, encodeFrameMessage, decodeFrameMessage, encodeControlMessage, decodeControlMessage,
  decodeClientMessage, planFrameDelivery, mapCanvasPointToStream, normalizeGrabRegion, evenDown, grabInput,
  checkWebCodecs, bytesToBase64, base64ToBytes, MIN_GRAB_SIDE,
} from './shared/h264.ts'

export {
  H264Channel, buildH264Args, h264StreamKey, parseFfmpegCapabilities, probeFfmpeg, createDisplayProbe,
  H264_WINDOW_WATCH_MS, H264_MIN_FPS, H264_MAX_FPS,
} from './host/h264.ts'

export {
  INPUT_BUTTONS, KEY_SYMBOL_ALLOWED, INPUT_MAX_BATCH, INPUT_MAX_COORD, INPUT_MAX_WHEEL_TICKS,
  INPUT_MAX_EVENTS_PER_SEC, INPUT_MOVE_COALESCE_MS,
  isShellSafeToken, isAllowedKeysym, parseInputBatch, buildXdotoolArgs, keysymFromKey,
  wheelTicksFromDelta, isInsideRegion,
} from './shared/input.ts'

export { InputInjector, createInputInjector, emptyCounters } from './host/input.ts'

export {
  GATEWAY_STATUS, classifyResponse, gatewayMessage, gatewayHint, READ_RETRY_PLAN, retryDelay, nextPollDelay,
  requestJson,
} from './shared/net.ts'

export { acceptKey, negotiateHandshake, encodeFrame, encodeBinary, encodeClose, FrameReader, OPCODE } from './host/ws.ts'
export {
  isLoopbackAuthority, parseAdaptPatch, parseH264Control, parseH264Target, parseSessionPatch, parseTarget,
  registerRoutes,
} from './host/routes.ts'
export {
  randomPassword, probeX11, canConnectAbstractX, buildVncArgs, VncHost, WINDOW_WATCH_MS, streamKeyOf,
} from './host/x11vnc.ts'
export {
  createWindowProbe, isLikelySelf, normalizeWindows, parseDisplayGeometry, parseGeometryShell,
  parseRootWindowId, parseWindowIds, parseWmClass, parseXdpyinfoDimensions, probeWindowTools, validateWindowId,
  XDOTOOL_MISSING, MAX_WINDOWS,
} from './host/windows.ts'
export { resolveExecutable } from './host/bin.ts'
export { computeSameDisplaySelf, isLoopbackHost, targetLabel } from './shared/target.ts'
export { createAuditor } from './host/audit.ts'
export { DesktopStreamService, StreamError } from './host/service.ts'
export { StreamProxy, sourceIp } from './host/proxy.ts'

export async function apply(ctx: Context, rawConfig: unknown = {}): Promise<void> {
  const row = (rawConfig ?? {}) as StaticConfig & { settings?: { get?: () => Partial<DesktopStreamSettings> } }
  const cfg = resolveConfig(row)

  const readSettings = (): DesktopStreamSettings => mergeSettings(row.settings?.get?.() ?? undefined)
  const service = new DesktopStreamService({
    cfg,
    readSettings,
    version: VERSION,
    warn: (message) => { ctx.logger?.warn?.(`[dsh-desktop-stream] ${String(message)}`) },
  })

  const hostCtx = ctx as unknown as HostCtxLike
  const disposers = registerRoutes(hostCtx, { service, readSettings })

  for (const [index, dispose] of disposers.entries()) {
    ctx.effect(() => () => { void dispose() }, `dsh-desktop-stream: route #${index}`)
  }

  ctx.effect(() => () => { void service.dispose() }, 'dsh-desktop-stream: x11vnc lifecycle')

  const environment = await service.vnc.probe()

  const h264 = await service.h264.probe().catch(() => undefined)
  console.log(
    `[dsh-desktop-stream] host ready v${VERSION}`
      + `（x11vnc=${environment.x11vnc.available ? 'ok' : 'missing'}`
      + ` display=${cfg.display} x11=${environment.x.available ? 'ok' : 'missing'}`
      + ` h264=${h264?.available === true ? 'ok' : 'missing'}`
      + ` 审计=${cfg.auditLog}）`,
  )
  if (h264 !== undefined && !h264.available) {
    console.warn(`[dsh-desktop-stream] H.264（流畅）通道不可用：${h264.reason ?? ''} ${h264.hint ?? ''}`.trim())
  }
  if (!environment.ready) {
    console.warn(
      `[dsh-desktop-stream] 前置缺失，串流暂不可用：`
        + `${environment.x11vnc.available ? '' : (environment.x11vnc.reason ?? '')} `
        + `${environment.x.available ? '' : (environment.x.reason ?? '')}`
        + `（装好/修好后无需重启，面板刷新即重新探测）`,
    )
  }
}
