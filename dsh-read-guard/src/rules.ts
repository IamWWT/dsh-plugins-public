
import { homedir } from 'node:os'
import { join } from 'node:path'

export type HitKind = 'ssh' | 'gpg' | 'cloud' | 'tool' | 'key' | 'cred' | 'env' | 'system'

export interface PathHit {
  readonly kind: HitKind
  readonly path: string
}

const SENSITIVE_DIRS: ReadonlyMap<string, HitKind> = new Map([
  ['.ssh', 'ssh'],
  ['.gnupg', 'gpg'],
  ['.aws', 'cloud'],
  ['.kube', 'cloud'],
  ['.azure', 'cloud'],
  ['.password-store', 'cred'],
  ['.docker', 'tool'],
])

const SENSITIVE_NAMES: ReadonlyMap<string, HitKind> = new Map([
  ['.netrc', 'cred'],
  ['.git-credentials', 'cred'],
  ['.credentials.yaml', 'cred'],
  ['.pgpass', 'cred'],
  ['.htpasswd', 'cred'],
  ['id_rsa', 'ssh'],
  ['id_dsa', 'ssh'],
  ['id_ecdsa', 'ssh'],
  ['id_ed25519', 'ssh'],
])

const KEY_SUFFIXES: readonly string[] = ['.pem', '.key', '.p12', '.pfx', '.keystore', '.jks', '.ppk']

const FIXTURE_DIRS: readonly string[] = ['test', 'tests', '__tests__', 'fixtures', '__fixtures__', 'examples', 'spec', 'testdata']

const HOME_ROOT_NAMES: readonly string[] = ['.npmrc']

const ENV_TEMPLATES: readonly string[] = ['.env.example', '.env.sample', '.env.template', '.env.dist', '.env.schema']

const SYSTEM_PATHS: readonly string[] = ['/etc/shadow', '/etc/gshadow', '/etc/sudoers']

const HOME = homedir()

const CONTENT_VERBS = /\b(?:cat|less|more|head|tail|grep|rg|awk|sed|strings|xxd|od|hexdump|base64|cp|scp|rsync|tar|zip|tee|dd|install|chmod|chown|nano|vi|vim|emacs|source|\.)\b|>>?\s*\S/

export function normalizePath(raw: string): string {
  let value = raw.trim()
  if (value === '~') value = HOME
  else if (value.startsWith('~/')) value = join(HOME, value.slice(2))
  value = value.replace(/\\/g, '/').replace(/\/{2,}/g, '/')
  if (value.length > 1) value = value.replace(/\/+$/, '')
  return value
}

function segmentsOf(path: string): string[] {
  return path.split('/').filter(segment => segment.length > 0)
}

export type AccessMode = 'read' | 'write'

export interface Policy {
  readonly allowPaths: readonly string[]
  readonly denyPaths: readonly string[]
  readonly extraSensitiveDirs: readonly string[]
}

export const DEFAULT_POLICY: Policy = Object.freeze({ allowPaths: [], denyPaths: [], extraSensitiveDirs: [] })

const UNOPENABLE_ROOTS = ['.ssh', '.gnupg', '.aws', '.kube', '.azure', '.password-store', '.docker', '.dsh']

function expand(p: string): string {
  const t = p.trim()
  const full = t === '~' ? HOME : t.startsWith('~/') ? join(HOME, t.slice(2)) : t
  return full.length > 1 ? full.replace(/\/+$/, '') : full
}

function under(path: string, root: string): boolean {
  return path === root || path.startsWith(`${root}/`)
}

export function loadPolicy(raw?: Partial<Policy>): Policy {
  const allow = (raw?.allowPaths ?? []).map(expand)
  const deny = (raw?.denyPaths ?? []).map(expand)
  for (const a of allow) {
    if (!a.startsWith('/')) throw new Error(`allowPaths 必须是绝对路径或 ~ 开头：${a}`)
    for (const root of UNOPENABLE_ROOTS) {
      if (a === join(HOME, root)) throw new Error(`allowPaths 不能放行敏感目录根 ${root}（只能放行其下具体子路径）`)
    }
  }
  return {
    allowPaths: allow,
    denyPaths: deny,
    extraSensitiveDirs: (raw?.extraSensitiveDirs ?? []).map(s => s.trim()).filter(s => s !== ''),
  }
}

function judgeOverride(path: string, policy: Policy): 'deny' | 'allow' | undefined {
  for (const d of policy.denyPaths) if (under(path, d)) return 'deny'
  for (const a of policy.allowPaths) if (under(path, a)) return 'allow'
  return undefined
}

export function judgePath(raw: string, mode: AccessMode = 'read', policy: Policy = DEFAULT_POLICY): PathHit | undefined {
  const path = normalizePath(raw)
  const segments = segmentsOf(path)
  const name = segments.at(-1) ?? ''
  const absolute = path.startsWith('/')

  const override = judgeOverride(path, policy)
  if (override === 'deny') return { kind: 'cred', path }
  const allowed = override === 'allow'

  if (allowed) return undefined
  for (const segment of segments) {
    const kind = SENSITIVE_DIRS.get(segment)
    if (kind !== undefined) return { kind, path }
    if (policy.extraSensitiveDirs.includes(segment)) return { kind: 'cred', path }
  }

  const named = SENSITIVE_NAMES.get(name)
  if (named !== undefined) return { kind: named, path }

  if (SYSTEM_PATHS.includes(path) || path.startsWith('/etc/sudoers.d/')) return { kind: 'system', path }

  if (path.endsWith('/gh/hosts.yml') || path.endsWith('/gh/hosts.yaml')) return { kind: 'cred', path }

  const dshHome = join(HOME, '.dsh')
  const inDshHome = absolute && (path === dshHome || path.startsWith(`${dshHome}/`))

  if (inDshHome) {
    const looksSecret = /^(?:secrets?|credentials?|auth|tokens?)\b/.test(name)
      || /(?:token|secret|credential|password)/i.test(name)
      || name.endsWith('.env')
    if (looksSecret) return { kind: 'cred', path }
  }

  const parent = `/${segments.slice(0, -1).join('/')}`
  const homeRoot = HOME.replace(/\/+$/, '')
  const atHomeRoot = absolute && parent === homeRoot
  if (mode === 'read' && atHomeRoot) {
    if (HOME_ROOT_NAMES.includes(name)) return { kind: 'cred', path }
  }
  const inFixture = segments.some(segment => FIXTURE_DIRS.includes(segment))
  if (mode === 'read' && !inFixture && KEY_SUFFIXES.some(suffix => name.endsWith(suffix))) {
    return { kind: 'key', path }
  }

  if (mode === 'read' && (name === '.env' || name.startsWith('.env.'))) {
    if (ENV_TEMPLATES.includes(name)) return undefined
    if (atHomeRoot) return { kind: 'env', path }
  }

  return undefined
}

export function judgeCommand(command: string, policy: Policy = DEFAULT_POLICY): PathHit | undefined {
  if (!CONTENT_VERBS.test(command)) return undefined
  for (const token of command.split(/[\s'"`;|&()<>]+/)) {
    if (token.length === 0 || token.startsWith('-')) continue
    const hit = judgePath(token, 'read', policy)
    if (hit !== undefined) return hit
  }
  return undefined
}

export function reasonFor(hit: PathHit, toolName: string): string {
  const what: Record<HitKind, string> = {
    ssh: 'SSH 密钥目录',
    gpg: 'GPG 密钥目录',
    cloud: '云厂商凭据目录',
    tool: '容器/工具凭据目录',
    key: '私钥或密钥库文件',
    cred: '凭据文件',
    env: '环境变量文件',
    system: '系统敏感文件',
  }
  return `[dsh-read-guard] 拒绝 ${toolName} 访问 ${hit.path}：它是${what[hit.kind]}，不属于工作材料。`
    + ' 这条限制由宿主在工具层强制（不是 persona 约定），因此换个措辞再调一次也不会通过。'
    + ' 若确实需要其中的某个值，请让用户提供或改用不含凭据的配置；需要确认凭据是否配置正确时，改读不含密钥的配置文件或让用户执行命令后回传结果。'
}
