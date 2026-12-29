export const PLUGIN_ID = 'dsh-remote-files'

export const ROUTES = {
  health: '/api/remote-files.health',
  list: '/api/remote-files.list',
  download: '/api/remote-files.download',
  upload: '/api/remote-files.upload',
  mkdir: '/api/remote-files.mkdir',
} as const

export interface FileEntry {
  name: string
  path: string
  dir: boolean
  size: number
  mtime: number
  link: boolean
  blocked: boolean
  blockedReason?: string
}

export interface ListResult {
  ok: true
  path: string
  parent: string | null
  home: string
  roots: string[]
  maxUploadBytes: number
  entries: FileEntry[]
  truncated: boolean
}

export interface HealthResult {
  ok: true
  version: string
  home: string
  roots: string[]
  deny: string[]
  maxUploadBytes: number
  auditLog: string
}

export interface ErrorResult {
  ok: false
  error: string
}

export interface UploadResult {
  ok: true
  path: string
  bytes: number
}

export interface MkdirResult {
  ok: true
  path: string
}
