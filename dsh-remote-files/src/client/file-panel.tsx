import { useCallback, useEffect, useRef, useState, type JSX } from 'react'
import { ROUTES, type FileEntry, type HealthResult, type ListResult } from '../shared/contracts.ts'

let dialogOpen = false
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

export function openFileDialog(): void {
  dialogOpen = true
  emit()
}

export function closeFileDialog(): void {
  dialogOpen = false
  emit()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

const LIST_TIMEOUT_MS = 15000
const UPLOAD_TIMEOUT_MS = 15 * 60 * 1000

type ListState =
  | { phase: 'loading' }
  | { phase: 'ok'; data: ListResult }
  | { phase: 'error'; error: string }

interface UploadJob {
  key: string
  name: string
  size: number
  percent: number
  status: 'uploading' | 'done' | 'failed'
  error?: string
}

async function fetchList(path: string | null): Promise<ListResult> {
  const controller = new AbortController()
  const timer = setTimeout(() => { controller.abort() }, LIST_TIMEOUT_MS)
  try {
    const url = path === null ? ROUTES.list : `${ROUTES.list}?path=${encodeURIComponent(path)}`
    const response = await fetch(url, { signal: controller.signal, headers: { accept: 'application/json' } })
    const body = (await response.json().catch(() => null)) as (ListResult & { error?: string }) | null
    if (response.status === 401 || response.status === 403) {
      throw new Error(body?.error ?? '宿主拒绝访问：请先在本页完成手机配对（左栏 更多 → 手机配对）')
    }
    if (!response.ok || body === null || body.ok !== true) {
      throw new Error(body?.error ?? `宿主返回 HTTP ${response.status}`)
    }
    return body
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new Error(`列目录超时（${LIST_TIMEOUT_MS / 1000} 秒），请重试`)
    }
    throw error instanceof Error ? error : new Error(String(error))
  } finally {
    clearTimeout(timer)
  }
}

function uploadOne(
  dir: string,
  file: File,
  overwrite: boolean,
  onProgress: (ratio: number) => void,
): Promise<{ ok: true; bytes: number } | { ok: false; error: string }> {
  return new Promise((resolve) => {
    const query = `dir=${encodeURIComponent(dir)}&name=${encodeURIComponent(file.name)}${overwrite ? '&overwrite=1' : ''}`
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', `${ROUTES.upload}?${query}`, true)
    xhr.timeout = UPLOAD_TIMEOUT_MS
    xhr.setRequestHeader('content-type', 'application/octet-stream')
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total)
    }
    xhr.onload = () => {
      let body: unknown = null
      try {
        body = JSON.parse(xhr.responseText)
      } catch {}
      const record = (typeof body === 'object' && body !== null ? body : {}) as { ok?: unknown; error?: unknown; bytes?: unknown }
      if (xhr.status >= 200 && xhr.status < 300 && record.ok === true) {
        resolve({ ok: true, bytes: typeof record.bytes === 'number' ? record.bytes : 0 })
        return
      }
      resolve({ ok: false, error: typeof record.error === 'string' ? record.error : `HTTP ${xhr.status}` })
    }
    xhr.onerror = () => { resolve({ ok: false, error: '网络错误（上传中断，检查网络或配对状态）' }) }
    xhr.ontimeout = () => { resolve({ ok: false, error: '上传超时（15 分钟）' }) }
    xhr.onabort = () => { resolve({ ok: false, error: '上传已取消' }) }
    xhr.send(file)
  })
}

const SEP_RE = /[\\/]/

function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unit]}`
}

function fmtTime(ms: number): string {
  if (ms <= 0) return ''
  const date = new Date(ms)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function downloadUrl(entry: FileEntry): string {
  return `${ROUTES.download}?path=${encodeURIComponent(entry.path)}`
}

function crumbsOf(data: ListResult): Array<{ label: string; path: string }> {
  const root = data.roots.find((item) => data.path === item || data.path.startsWith(`${item}/`) || data.path.startsWith(`${item}\\`)) ?? data.home
  const sep = SEP_RE.test(data.path) ? (data.path.includes('\\') ? '\\' : '/') : '/'
  const rest = data.path === root ? '' : data.path.slice(root.length + 1)
  const list: Array<{ label: string; path: string }> = [{ label: root, path: root }]
  if (rest === '') return list
  let current = root
  for (const segment of rest.split(SEP_RE)) {
    if (segment === '') continue
    current = `${current}${current.endsWith(sep) ? '' : sep}${segment}`
    list.push({ label: segment, path: current })
  }
  return list
}

const overlayStyle: Record<string, string | number> = {
  position: 'fixed',
  inset: 0,
  zIndex: 1000,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: '0',
  background: 'var(--dsw-alias-bg-mask-2)',
}

const dialogStyle: Record<string, string | number> = {
  display: 'flex',
  flexDirection: 'column',
  width: 'min(760px, 100%)',
  height: 'min(100dvh, 900px)',
  boxSizing: 'border-box',
  border: '1px solid var(--dsw-alias-border-l2)',
  borderRadius: '12px',
  background: 'var(--dsw-alias-bg-layer-1)',
  color: 'var(--dsw-alias-label-primary)',
  font: 'inherit',
  overflow: 'hidden',
}

const headerStyle: Record<string, string | number> = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: '10px',
  padding: '12px 14px',
  borderBottom: '1px solid var(--dsw-alias-border-l1)',
}

const toolbarStyle: Record<string, string | number> = {
  display: 'flex',
  gap: '6px',
  flexWrap: 'wrap',
  alignItems: 'center',
  padding: '8px 14px',
  borderBottom: '1px solid var(--dsw-alias-border-l1)',
}

const pathBarStyle: Record<string, string | number> = {
  padding: '6px 14px',
  fontSize: '12px',
  color: 'var(--dsw-alias-label-secondary)',
  overflowX: 'auto',
  whiteSpace: 'nowrap',
  borderBottom: '1px solid var(--dsw-alias-border-l1)',
}

const listStyle: Record<string, string | number> = {
  flex: '1 1 auto',
  minHeight: '120px',
  overflowY: 'auto',
  padding: '4px 8px 10px',
}

const rowStyle: Record<string, string | number> = {
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
  minHeight: '48px',
  padding: '4px 6px',
  borderBottom: '1px solid var(--dsw-alias-border-l1)',
}

const rowMainStyle: Record<string, string | number> = {
  flex: '1 1 auto',
  minWidth: '0',
  display: 'flex',
  flexDirection: 'column',
  gap: '2px',
  textAlign: 'left',
  border: 0,
  background: 'transparent',
  color: 'inherit',
  font: 'inherit',
  padding: '4px 2px',
  cursor: 'pointer',
}

const nameStyle: Record<string, string | number> = {
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
}

const metaStyle: Record<string, string | number> = {
  fontSize: '11px',
  color: 'var(--dsw-alias-label-secondary)',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
}

const buttonStyle: Record<string, string | number> = {
  padding: '6px 10px',
  border: '1px solid var(--dsw-alias-border-l2)',
  borderRadius: '6px',
  background: 'transparent',
  color: 'var(--dsw-alias-label-primary)',
  font: 'inherit',
  fontSize: '12px',
  cursor: 'pointer',
  minHeight: '32px',
}

const primaryButtonStyle: Record<string, string | number> = {
  ...buttonStyle,
  border: '1px solid var(--dsw-alias-button-primary-fill)',
  background: 'var(--dsw-alias-button-primary-fill)',
  color: 'var(--dsw-alias-label-primary-foreground)',
}

const hintStyle: Record<string, string | number> = {
  margin: '6px 0 0',
  fontSize: '12px',
  lineHeight: 1.5,
  color: 'var(--dsw-alias-label-secondary)',
}

const errorStyle: Record<string, string | number> = {
  ...hintStyle,
  color: 'var(--dsw-alias-state-error-primary)',
}

const footerStyle: Record<string, string | number> = {
  padding: '8px 14px 12px',
  borderTop: '1px solid var(--dsw-alias-border-l1)',
}

export function FileMenuItem({ onDismiss }: { onDismiss: () => void }): JSX.Element {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={() => { onDismiss(); openFileDialog() }}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        width: '100%',
        minHeight: 44,
        padding: '8px 12px',
        border: 0,
        borderRadius: 6,
        background: 'transparent',
        color: 'var(--dsw-alias-label-primary)',
        font: 'inherit',
        cursor: 'pointer',
      }}
    >
      <span aria-hidden="true">📂</span>文件传输
    </button>
  )
}

export function FileDialog(): JSX.Element | null {
  const [open, setOpen] = useState(dialogOpen)
  const [list, setList] = useState<ListState>({ phase: 'loading' })
  const [health, setHealth] = useState<HealthResult | null>(null)
  const [jobs, setJobs] = useState<UploadJob[]>([])
  const [message, setMessage] = useState<string | null>(null)
  const [overwrite, setOverwrite] = useState(false)
  const [copied, setCopied] = useState<string | null>(null)
  const [mkdirOpen, setMkdirOpen] = useState(false)
  const [mkdirName, setMkdirName] = useState('')
  const [creating, setCreating] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const loadedRef = useRef(false)
  const seqRef = useRef(0)

  const load = useCallback(async (target: string | null): Promise<void> => {
    const seq = ++seqRef.current
    setList({ phase: 'loading' })
    setMessage(null)
    try {
      const data = await fetchList(target)
      if (seq !== seqRef.current) return
      setList({ phase: 'ok', data })
    } catch (error) {
      if (seq !== seqRef.current) return
      setList({ phase: 'error', error: error instanceof Error ? error.message : String(error) })
    }
  }, [])

  useEffect(() => subscribe(() => { setOpen(dialogOpen) }), [])

  useEffect(() => {
    if (!open) {
      loadedRef.current = false
      setJobs([])
      setMessage(null)
      setMkdirOpen(false)
      setMkdirName('')
      return
    }
    if (loadedRef.current) return
    loadedRef.current = true
    void (async () => {
      try {
        const response = await fetch(ROUTES.health, { headers: { accept: 'application/json' } })
        const body = (await response.json().catch(() => null)) as (HealthResult & { error?: string }) | null
        if (body !== null && body.ok === true) setHealth(body)
      } catch {
      }
      await load(null)
    })()
  }, [open, load])

  useEffect(() => {
    if (!open) return undefined
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') closeFileDialog()
    }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey) }
  }, [open])

  const data = list.phase === 'ok' ? list.data : null
  const maxUpload = data?.maxUploadBytes ?? health?.maxUploadBytes ?? 0

  const runUpload = useCallback(async (files: File[]): Promise<void> => {
    if (data === null || files.length === 0) return
    const dir = data.path
    setMessage(null)
    for (const file of files) {
      const key = `${file.name}-${file.size}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      setJobs((previous) => [...previous, { key, name: file.name, size: file.size, percent: 0, status: 'uploading' }])
      const result = await uploadOne(dir, file, overwrite, (ratio) => {
        setJobs((previous) => previous.map((job) => job.key === key ? { ...job, percent: ratio } : job))
      })
      setJobs((previous) => previous.map((job) => job.key === key
        ? { ...job, percent: result.ok ? 1 : job.percent, status: result.ok ? 'done' : 'failed', ...(result.ok ? {} : { error: result.error }) }
        : job))
      if (!result.ok) setMessage(`${file.name} 上传失败：${result.error}`)
    }
    await load(dir)
  }, [data, overwrite, load])

  const createDir = useCallback(async (): Promise<void> => {
    if (data === null || mkdirName.trim() === '') return
    setCreating(true)
    setMessage(null)
    try {
      const response = await fetch(ROUTES.mkdir, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ dir: data.path, name: mkdirName.trim() }),
      })
      const body = (await response.json().catch(() => null)) as { ok?: unknown; error?: unknown } | null
      if (!response.ok || body?.ok !== true) {
        throw new Error(typeof body?.error === 'string' ? body.error : `HTTP ${response.status}`)
      }
      setMkdirOpen(false)
      setMkdirName('')
      await load(data.path)
    } catch (error) {
      setMessage(`新建文件夹失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setCreating(false)
    }
  }, [data, mkdirName, load])

  const copyLink = useCallback((entry: FileEntry): void => {
    const url = `${window.location.origin}${downloadUrl(entry)}`
    const clipboard = (navigator as Navigator & { clipboard?: { writeText(text: string): Promise<void> } }).clipboard
    if (clipboard === undefined) {
      setCopied(`复制失败（非安全上下文）：${url}`)
      return
    }
    void clipboard.writeText(url).then(() => { setCopied('已复制下载链接（可在系统浏览器打开）') }).catch(() => {
      setCopied(`复制失败（权限被拒）：${url}`)
    })
  }, [])

  if (!open) return null

  return (
    <div
      style={overlayStyle}
      role="presentation"
      onMouseDown={(event) => { if (event.target === event.currentTarget) closeFileDialog() }}
    >
      <div style={dialogStyle} role="dialog" aria-modal="true" aria-label="文件传输">
        <div style={headerStyle}>
          <div>
            <strong style={{ fontSize: '15px' }}>文件传输</strong>
            <span style={{ ...hintStyle, marginLeft: 8 }}>
              {maxUpload > 0 ? `单文件上限 ${fmtSize(maxUpload)}` : '本机 ↔ 远端'}
            </span>
          </div>
          <button type="button" aria-label="关闭" title="关闭" onClick={() => { closeFileDialog() }}
            style={{ ...buttonStyle, padding: '2px 9px', fontSize: '16px', lineHeight: 1.2 }}>×</button>
        </div>

        <div style={toolbarStyle}>
          <button type="button" style={buttonStyle} onClick={() => { void load(data?.parent ?? null) }}
            title={data?.parent === null ? '已在根目录' : '上一级'}>↑ 上级</button>
          <button type="button" style={buttonStyle} onClick={() => { void load(health?.home ?? null) }}>⌂ 家目录</button>
          <button type="button" style={buttonStyle} onClick={() => { void load(data?.path ?? null) }}>刷新</button>
          <span style={{ flex: '1 1 8px' }} />
          <label style={{ ...primaryButtonStyle, display: 'inline-flex', alignItems: 'center' }}>
            上传到当前目录
            <input
              ref={fileInputRef}
              type="file"
              multiple
              style={{ display: 'none' }}
              onChange={(event) => {
                const files = event.target.files === null ? [] : Array.from(event.target.files)
                if (fileInputRef.current !== null) fileInputRef.current.value = ''
                void runUpload(files)
              }}
            />
          </label>
          <button type="button" style={buttonStyle} onClick={() => { setMkdirOpen((value) => !value) }}>新建文件夹</button>
        </div>

        <div style={pathBarStyle} title={data?.path ?? ''}>
          {data === null
            ? '—'
            : crumbsOf(data).map((crumb, index): JSX.Element => (
                <span key={`${crumb.path}-${index}`}>
                  {index > 0 ? ' / ' : ''}
                  <button
                    type="button"
                    onClick={() => { void load(crumb.path) }}
                    style={{
                      border: 0, background: 'transparent', color: 'var(--dsw-alias-label-primary)',
                      font: 'inherit', padding: 0, cursor: 'pointer', textDecoration: 'underline dotted',
                    }}
                  >{index === 0 ? '家' : crumb.label}</button>
                </span>
              ))}
        </div>

        {mkdirOpen
          ? (
              <div style={{ ...toolbarStyle, borderBottom: '1px solid var(--dsw-alias-border-l1)' }}>
                <input
                  autoFocus
                  value={mkdirName}
                  onChange={(event) => { setMkdirName(event.target.value) }}
                  placeholder="新文件夹名称"
                  style={{
                    flex: '1 1 160px', minHeight: '32px', padding: '4px 8px', borderRadius: '6px',
                    border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-layer-2)',
                    color: 'var(--dsw-alias-label-primary)', font: 'inherit',
                  }}
                />
                <button type="button" style={primaryButtonStyle} onClick={() => { void createDir() }}>
                  {creating ? '创建中…' : '创建'}
                </button>
                <button type="button" style={buttonStyle} onClick={() => { setMkdirOpen(false); setMkdirName('') }}>取消</button>
              </div>
            )
          : null}

        <div style={listStyle}>
          {list.phase === 'loading' ? <p style={hintStyle}>正在列目录…</p> : null}
          {list.phase === 'error' ? <p style={errorStyle}>⚠ {list.error}</p> : null}
          {data !== null && data.entries.length === 0 && list.phase === 'ok'
            ? <p style={hintStyle}>空目录。</p>
            : null}
          {data !== null
            ? data.entries.map((entry): JSX.Element => (
                <div key={entry.path} style={rowStyle}>
                  <span aria-hidden="true">{entry.dir ? '📁' : '📄'}</span>
                  <button
                    type="button"
                    style={rowMainStyle}
                    title={entry.path}
                    onClick={() => { if (entry.dir && !entry.blocked) void load(entry.path) }}
                  >
                    <span style={nameStyle}>{entry.name}{entry.link ? ' ↗' : ''}</span>
                    <span style={metaStyle}>
                      {entry.blocked
                        ? `⚠ ${entry.blockedReason ?? '不可访问'}`
                        : `${entry.dir ? '目录' : fmtSize(entry.size)}${entry.mtime > 0 ? ` · ${fmtTime(entry.mtime)}` : ''}`}
                    </span>
                  </button>
                  {entry.blocked
                    ? null
                    : entry.dir
                      ? <button type="button" style={buttonStyle} onClick={() => { void load(entry.path) }}>打开</button>
                      : (
                          <>
                            <a
                              href={downloadUrl(entry)}
                              download={entry.name}
                              style={{ ...buttonStyle, textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}
                            >下载</a>
                            <button type="button" style={buttonStyle} onClick={() => { copyLink(entry) }}>复制链接</button>
                          </>
                        )}
                </div>
              ))
            : null}
          {data !== null && data.truncated
            ? <p style={hintStyle}>条目过多，仅显示前 {data.entries.length} 项（可在 cordis 配置调大 maxListEntries）。</p>
            : null}
        </div>

        {jobs.length > 0
          ? (
              <div style={{ padding: '6px 14px', borderTop: '1px solid var(--dsw-alias-border-l1)' }}>
                {jobs.slice(-6).map((job): JSX.Element => (
                  <div key={job.key} style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', padding: '2px 0' }}>
                    <span style={{ flex: '1 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {job.name}
                      {job.status === 'failed' ? `：${job.error ?? '失败'}` : ''}
                    </span>
                    <span style={{ color: 'var(--dsw-alias-label-secondary)' }}>
                      {job.status === 'done' ? '完成' : job.status === 'failed' ? '失败' : `${Math.round(job.percent * 100)}%`}
                    </span>
                  </div>
                ))}
              </div>
            )
          : null}

        <div style={footerStyle}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', cursor: 'pointer' }}>
            <input type="checkbox" checked={overwrite} onChange={(event) => { setOverwrite(event.target.checked) }} />
            同名文件覆盖
          </label>
          {message !== null ? <p style={errorStyle}>⚠ {message}</p> : null}
          {copied !== null ? <p style={hintStyle}>{copied}</p> : null}
          <p style={hintStyle}>
            手机端下载若被内置浏览器拦截，请用「复制链接」到系统浏览器打开。未配对的浏览器会被宿主 401 拒绝：
            左栏「更多 → 手机配对」扫码一次即可。
          </p>
        </div>
      </div>
    </div>
  )
}
