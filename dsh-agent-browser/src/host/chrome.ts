import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'

export interface ChromeProcess {
  child: ChildProcess
  port: number
  browserWs: string
  executable: string
  headless: boolean
}

const CANDIDATES: readonly string[] = [
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium-browser',
  '/usr/bin/chromium',
  '/snap/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
]

export function locateChrome(configured: string): string {
  const explicit = configured.trim() === '' ? undefined : configured.trim()
  if (explicit !== undefined) {
    if (!existsSync(explicit)) {
      throw new Error(`配置的 chromePath 不存在：${explicit}。请改 chromePath，或留空让插件自动探测。`)
    }
    return explicit
  }
  const fromEnv = process.env.DSH_BROWSER_CHROME?.trim()
  if (fromEnv !== undefined && fromEnv !== '' && existsSync(fromEnv)) return fromEnv
  for (const candidate of CANDIDATES) {
    if (existsSync(candidate)) return candidate
  }
  throw new Error(
    '未找到可用的 Chrome/Chromium。请安装 google-chrome 或 chromium-browser，'
    + '或设置 DSH_BROWSER_CHROME / 配置 chromePath 指向可执行文件。'
    + `已尝试：${[fromEnv, ...CANDIDATES].filter((item): item is string => typeof item === 'string' && item !== '').join(', ')}`,
  )
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => { setTimeout(resolve, ms) })
}

export async function launchChrome(options: {
  executable: string
  profileDir: string
  headless: boolean
  windowWidth: number
  windowHeight: number
  timeoutMs: number
  extraArgs?: readonly string[]
}): Promise<ChromeProcess> {
  await mkdir(options.profileDir, { recursive: true })
  const portFile = join(options.profileDir, 'DevToolsActivePort')
  await rm(portFile, { force: true })

  const args: string[] = [
    `--user-data-dir=${options.profileDir}`,
    '--remote-debugging-port=0',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-dev-shm-usage',
    `--window-size=${options.windowWidth},${options.windowHeight}`,
  ]
  if (options.headless) args.push('--headless=new', '--hide-scrollbars')
  if (typeof process.getuid === 'function' && process.getuid() === 0) args.push('--no-sandbox')
  for (const extra of options.extraArgs ?? []) args.push(extra)
  args.push('about:blank')

  const child = spawn(options.executable, args, {
    stdio: ['ignore', 'ignore', 'pipe'],
    detached: false,
  })
  let stderr = ''
  child.stderr?.on('data', (chunk: Buffer | string) => {
    stderr = `${stderr}${chunk.toString()}`.slice(-4_000)
  })

  let exited: { code: number | null; signal: NodeJS.Signals | null } | undefined
  child.on('exit', (code, signal) => { exited = { code, signal } })

  const deadline = Date.now() + options.timeoutMs
  let content = ''
  while (Date.now() < deadline) {
    if (exited !== undefined) {
      throw new Error(
        `Chrome 启动后立即退出（code=${exited.code ?? 'null'}, signal=${exited.signal ?? 'null'}）。`
        + `stderr 摘要：${stderr.trim().split('\n').slice(-6).join(' | ') || '(空)'}`,
      )
    }
    try {
      content = await readFile(portFile, 'utf8')
      if (content.trim() !== '') break
    } catch {
    }
    await sleep(120)
  }
  if (content.trim() === '') {
    try { child.kill('SIGKILL') } catch {  }
    throw new Error(
      `等待 Chrome 写出 DevToolsActivePort 超时（${options.timeoutMs}ms）。`
      + `profile=${options.profileDir}；stderr 摘要：${stderr.trim().split('\n').slice(-6).join(' | ') || '(空)'}`,
    )
  }

  const [portLine, wsPathLine] = content.trim().split('\n')
  const port = Number.parseInt(portLine ?? '', 10)
  if (!Number.isFinite(port) || port <= 0) {
    try { child.kill('SIGKILL') } catch {  }
    throw new Error(`DevToolsActivePort 内容异常：${JSON.stringify(content.trim().slice(0, 200))}`)
  }
  const wsPath = (wsPathLine ?? '').trim()
  if (!wsPath.startsWith('/devtools/browser/')) {
    try { child.kill('SIGKILL') } catch {  }
    throw new Error(`DevToolsActivePort 未给出 browser ws 路径：${JSON.stringify(wsPath)}`)
  }
  return {
    child,
    port,
    browserWs: `ws://127.0.0.1:${port}${wsPath}`,
    executable: options.executable,
    headless: options.headless,
  }
}

export async function stopChrome(child: ChildProcess | undefined): Promise<void> {
  if (child === undefined || child.exitCode !== null || child.signalCode !== null) return
  try { child.kill('SIGTERM') } catch { return }
  const deadline = Date.now() + 1_500
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) return
    await sleep(80)
  }
  try { child.kill('SIGKILL') } catch {  }
}
