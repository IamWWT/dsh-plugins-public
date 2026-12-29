import { useEffect, useState, type JSX } from 'react'
import type { DesktopStreamSettings, QualityLevel, StreamScale, TargetMode } from '../shared/contracts.ts'
import { SETTINGS_DEFAULTS, STREAM_SCALES } from '../shared/contracts.ts'
import { H264_DEFAULTS, H264_MAX_FPS, H264_MIN_FPS, H264_PRESETS, type H264Preset } from '../shared/h264.ts'

export interface FormLike {
  getSnapshot(): {
    status: 'loading' | 'ready' | 'unavailable'
    value: Record<string, unknown> | undefined
    revision: number | undefined
    writable: boolean
  }
  subscribe(listener: () => void): () => void
  mutate(ops: ReadonlyArray<{ op: 'set'; path: string[]; value: unknown }>, expectedRevision?: number): Promise<boolean>
}

export interface SettingsCardProps {
  form?: FormLike
}

const rowStyle = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) 160px',
  alignItems: 'center',
  gap: 12,
  padding: '10px 0',
  borderBottom: '1px solid var(--dsw-alias-border-l1)',
} as const

const hintStyle = {
  fontSize: 12,
  color: 'var(--dsw-alias-label-tertiary)',
  margin: '2px 0 0',
  lineHeight: 1.5,
} as const

const inputStyle = {
  height: 30,
  padding: '0 8px',
  borderRadius: 6,
  border: '1px solid var(--dsw-alias-border-l2)',
  background: 'var(--dsw-alias-bg-layer-1)',
  color: 'var(--dsw-alias-label-primary)',
  font: 'inherit',
  fontSize: 13,
  width: '100%',
  boxSizing: 'border-box',
} as const

export function SettingsCard(props: SettingsCardProps): JSX.Element {
  const form = props.form
  const [snapshot, setSnapshot] = useState(() => form?.getSnapshot())
  const [pending, setPending] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    if (form === undefined) return undefined
    setSnapshot(form.getSnapshot())
    return form.subscribe(() => { setSnapshot(form.getSnapshot()) })
  }, [form])

  if (form === undefined || snapshot === undefined) {
    return (
      <p style={hintStyle}>
        设置通道不可用（configForms 未注入）。DSH 版本低于 0.1.7 时本卡片不显示。
      </p>
    )
  }
  if (snapshot.status === 'unavailable') {
    return <p style={hintStyle}>宿主未 serve 命名空间 <code>desktop-stream</code>（插件未启用？）。</p>
  }
  const settings = (snapshot.value?.settings ?? {}) as Partial<DesktopStreamSettings>
  const value = { ...SETTINGS_DEFAULTS, ...settings }

  const writeNested = async (group: 'h264', field: string, next: unknown): Promise<void> => {
    setPending(group)
    setMessage(null)
    try {
      const ok = await form.mutate([{ op: 'set', path: ['settings', group, field], value: next }])
      setMessage(ok ? `已保存 ${group}.${field}` : `宿主拒绝了 ${group}.${field} 的修改（值不合法或文档只读）`)
    } catch (error) {
      setMessage(`保存失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setPending(null)
    }
  }

  const write = async (field: keyof DesktopStreamSettings, next: unknown): Promise<void> => {
    setPending(field)
    setMessage(null)
    try {
      const ok = await form.mutate([{ op: 'set', path: ['settings', field], value: next }])
      setMessage(ok ? `已保存 ${field}` : `宿主拒绝了 ${field} 的修改（值不合法或文档只读）`)
    } catch (error) {
      setMessage(`保存失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setPending(null)
    }
  }

  return (
    <div data-desktop-stream-settings style={{ display: 'grid', gap: 0 }}>
      {message === null ? null : (
        <p style={{ ...hintStyle, color: 'var(--dsw-alias-label-secondary)' }}>{message}</p>
      )}
      <div style={rowStyle}>
        <div>
          <strong style={{ fontSize: 13 }}>帧率（fps）</strong>
          <p style={hintStyle}>映射到 x11vnc 的 <code>-wait</code>/<code>-defer</code>：越高越流畅，CPU 与带宽也越高（1–30）。</p>
        </div>
        <input
          type="number"
          min={1}
          max={30}
          step={1}
          style={inputStyle}
          value={value.frameRate}
          disabled={pending === 'frameRate'}
          onChange={(event) => { void write('frameRate', Number(event.target.value)) }}
        />
      </div>
      <div style={rowStyle}>
        <div>
          <strong style={{ fontSize: 13 }}>画质</strong>
          <p style={hintStyle}>映射到 x11vnc <code>-speeds</code>：low 省带宽 / balanced / high 优先清晰。</p>
        </div>
        <select
          style={inputStyle}
          value={value.quality}
          disabled={pending === 'quality'}
          onChange={(event) => { void write('quality', event.target.value as QualityLevel) }}
        >
          <option value="low">low（省带宽）</option>
          <option value="balanced">balanced</option>
          <option value="high">high（优先画质）</option>
        </select>
      </div>
      <div style={rowStyle}>
        <div>
          <strong style={{ fontSize: 13 }}>允许接管控制</strong>
          <p style={hintStyle}>关闭后只能只读观看；开启后每次接管仍需二次确认（默认开启）。</p>
        </div>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
          <input
            type="checkbox"
            checked={value.allowControl}
            disabled={pending === 'allowControl'}
            onChange={(event) => { void write('allowControl', event.target.checked) }}
          />
          允许
        </label>
      </div>
      <div style={rowStyle}>
        <div>
          <strong style={{ fontSize: 13 }}>允许局域网/公网访问</strong>
          <p style={hintStyle}>
            默认关闭 = 只接受 127.0.0.1/::1。开启后经 Cloudflare 隧道域名或局域网地址也能用
            （仍然要求 DSH 登录会话，未登录一律 401/403）。
          </p>
        </div>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
          <input
            type="checkbox"
            checked={value.allowLan}
            disabled={pending === 'allowLan'}
            onChange={(event) => { void write('allowLan', event.target.checked) }}
          />
          允许
        </label>
      </div>
      <div style={rowStyle}>
        <div>
          <strong style={{ fontSize: 13 }}>空闲超时（分钟）</strong>
          <p style={hintStyle}>控制模式下无鼠标/键盘输入到点由宿主自动退回只读（1–120，默认 5）。</p>
        </div>
        <input
          type="number"
          min={1}
          max={120}
          step={1}
          style={inputStyle}
          value={value.idleTimeoutMinutes}
          disabled={pending === 'idleTimeoutMinutes'}
          onChange={(event) => { void write('idleTimeoutMinutes', Number(event.target.value)) }}
        />
      </div>
      <div style={rowStyle}>
        <div>
          <strong style={{ fontSize: 13 }}>默认串流目标</strong>
          <p style={hintStyle}>
            <code>window</code> = 只串流一个窗口（默认）：你在同一块屏幕上看 DSH 时不会出现「桌面→浏览器→桌面」的镜像套娃。
            <code>screen</code> = 整屏（同时看多个 App 时有用，但同机访问必然套娃）。缺 <code>xdotool</code> 时自动回落整屏并提示。
          </p>
        </div>
        <select
          style={inputStyle}
          value={value.defaultTarget}
          disabled={pending === 'defaultTarget'}
          onChange={(event) => { void write('defaultTarget', event.target.value as TargetMode) }}
        >
          <option value="window">window（单窗口 · 推荐）</option>
          <option value="screen">screen（整屏）</option>
        </select>
      </div>
      <div style={rowStyle}>
        <div>
          <strong style={{ fontSize: 13 }}>整屏缩放档位</strong>
          <p style={hintStyle}>
            x11vnc <code>-scale</code> 的值（0.4 / 0.5 / 0.75 / 1）。默认 <code>0.5</code>：1920×1080 缩到 960×540，
            像素量、带宽与 CPU 编解码大约降到 1/4。手机/隧道访问最吃这一项。
          </p>
        </div>
        <select
          style={inputStyle}
          value={String(value.streamScale)}
          disabled={pending === 'streamScale'}
          onChange={(event) => { void write('streamScale', Number(event.target.value) as StreamScale) }}
        >
          {STREAM_SCALES.map((scale) => (
            <option key={scale} value={scale}>{scale}×{scale === 1 ? '（不缩放）' : ''}</option>
          ))}
        </select>
      </div>
      <div style={rowStyle}>
        <div>
          <strong style={{ fontSize: 13 }}>窗口缩放档位</strong>
          <p style={hintStyle}>
            窗口模式用（默认 <code>1</code>：窗口本身就不大，再缩会看不清字）。只有远程访问且窗口特别大时才考虑降档。
          </p>
        </div>
        <select
          style={inputStyle}
          value={String(value.windowScale)}
          disabled={pending === 'windowScale'}
          onChange={(event) => { void write('windowScale', Number(event.target.value) as StreamScale) }}
        >
          {STREAM_SCALES.map((scale) => (
            <option key={scale} value={scale}>{scale}×{scale === 1 ? '（不缩放）' : ''}</option>
          ))}
        </select>
      </div>
      <div style={rowStyle}>
        <div>
          <strong style={{ fontSize: 13 }}>远程访问自动降档</strong>
          <p style={hintStyle}>
            非回环来源（Cloudflare 隧道 / 局域网 / 手机）时自动降档一次：帧率 12→8、画质降一档、缩放 ×0.75。
            面板工具栏会显示「已按远程访问自动降档」，也可在面板上手动覆盖（只影响本会话）。关掉即完全按设置值跑。
          </p>
        </div>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
          <input
            type="checkbox"
            checked={value.autoDowngrade}
            disabled={pending === 'autoDowngrade'}
            onChange={(event) => { void write('autoDowngrade', event.target.checked) }}
          />
          启用
        </label>
      </div>
      <div style={rowStyle}>
        <div>
          <strong style={{ fontSize: 13 }}>网络自适应（运行期自动调档）</strong>
          <p style={hintStyle}>
            宿主按滑动窗口采集「带宽（下行字节差分）/ 通道 RTT / 帧延迟」，滞后判定后自动降或升**一个画质档位**：
            连续 2 个窗口偏弱 → 降一档；连续 3 个窗口明显富余 → 升一档（最高只回到设置默认档，**永不自动到「清晰」**）；
            两次调整间冷却 15 秒；面板手动选档后锁定 60 秒（可立即解锁）。关掉 = 完全不采样、不调整。
          </p>
        </div>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
          <input
            type="checkbox"
            checked={value.autoAdapt}
            disabled={pending === 'autoAdapt'}
            onChange={(event) => { void write('autoAdapt', event.target.checked) }}
          />
          启用
        </label>
      </div>
      {}
      <div style={{ ...rowStyle, borderTop: '1px solid var(--dsw-alias-border-l1)' }}>
        <div>
          <strong style={{ fontSize: 13 }}>默认使用「流畅（H.264 60fps）」通道</strong>
          <p style={hintStyle}>
            软编 libx264（不用 NVENC）+ 浏览器 WebCodecs 解码，本机实测 1080p60 约 290KB/s、1.5 核 CPU，
            比 VNC 通道顺滑得多。默认关闭 = 仍走兼容（VNC）通道；面板上的「通道」按钮随时可临时切换（不写回这里）。
            浏览器不支持 WebCodecs（如 Firefox）时会自动降级回 VNC 并说明原因。
          </p>
        </div>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
          <input
            type="checkbox"
            data-desktop-stream-settings-h264={String(value.h264?.enabled === true)}
            checked={value.h264?.enabled === true}
            disabled={pending === 'h264'}
            onChange={(event) => { void writeNested('h264', 'enabled', event.target.checked) }}
          />
          作为默认
        </label>
      </div>
      <div style={rowStyle}>
        <div>
          <strong style={{ fontSize: 13 }}>H.264 帧率</strong>
          <p style={hintStyle}>
            {H264_MIN_FPS}–{H264_MAX_FPS}（默认 {H264_DEFAULTS.frameRate}）。60fps = 画面顺滑；
            带宽吃紧（弱网/手机流量）时降到 30 大约省一半流量，代价是快速拖动时略显卡顿。
          </p>
        </div>
        <input
          type="number"
          min={H264_MIN_FPS}
          max={H264_MAX_FPS}
          step={1}
          style={inputStyle}
          value={value.h264?.frameRate ?? H264_DEFAULTS.frameRate}
          disabled={pending === 'h264'}
          onChange={(event) => { void writeNested('h264', 'frameRate', Number(event.target.value)) }}
        />
      </div>
      <div style={rowStyle}>
        <div>
          <strong style={{ fontSize: 13 }}>H.264 编码预设（libx264）</strong>
          <p style={hintStyle}>
            <code>veryfast</code>（默认）是实测折中点：1080p60 约 290KB/s / 1.5 核。
            <code>ultrafast</code> 更省 CPU 但码率更高（实测 435KB/s / 1.0 核）；<code>faster</code> 更省带宽但更吃 CPU。
          </p>
        </div>
        <select
          style={inputStyle}
          value={value.h264?.preset ?? H264_DEFAULTS.preset}
          disabled={pending === 'h264'}
          onChange={(event) => { void writeNested('h264', 'preset', event.target.value as H264Preset) }}
        >
          {H264_PRESETS.map((preset) => (
            <option key={preset} value={preset}>{preset}</option>
          ))}
        </select>
      </div>
      <div style={{ ...rowStyle, borderBottom: 'none' }}>
        <div>
          <strong style={{ fontSize: 13 }}>审计保留条数</strong>
          <p style={hintStyle}>超出按最旧裁剪（20–10000）；文件在 <code>$DSH_HOME/desktop-stream/audit.log</code>。</p>
        </div>
        <input
          type="number"
          min={20}
          max={10000}
          step={10}
          style={inputStyle}
          value={value.auditRetain}
          disabled={pending === 'auditRetain'}
          onChange={(event) => { void write('auditRetain', Number(event.target.value)) }}
        />
      </div>
    </div>
  )
}
