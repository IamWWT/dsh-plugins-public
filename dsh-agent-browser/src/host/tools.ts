import type { BrowserSession } from './session.ts'
import type { SnapshotResult } from '../shared/contracts.ts'
import { EVALUATE_VALUE_LIMIT, NETWORK_BUFFER_LIMIT, PAGE_SIZE_DEFAULT, PAGE_SIZE_MAX, TOOL_NAMES, UPLOAD_MAX_BYTES } from '../shared/constants.ts'

type DefineTool = (options: Record<string, unknown>) => unknown

export interface ToolsContextLike {
  tools?: { register(definition: unknown, options?: unknown): () => unknown }
  effect?: (setup: () => unknown, label?: string) => unknown
}

async function loadDefineTool(): Promise<DefineTool> {
  try {
    const mod = (await import('@deepseek-ai/dsh-tools')) as unknown as { defineTool?: DefineTool }
    if (typeof mod.defineTool === 'function') return mod.defineTool
  } catch {
  }
  return ((options: Record<string, unknown>) => options) as DefineTool
}

interface ToolExecLike {
  readonly agent?: { readonly session?: { readonly id?: string } }
}

function sessionIdOf(exec: unknown): string {
  const agent = (exec as ToolExecLike | undefined)?.agent
  const id = agent?.session?.id
  return typeof id === 'string' ? id : ''
}

const textOut = (): Record<string, unknown> => ({
  schema: { type: 'string' as const },
  render: (_args: unknown, value: unknown) => [{ type: 'text' as const, text: String(value) }],
})

function asText(payload: unknown): string {
  return JSON.stringify(payload, null, 2)
}

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'file:', 'about:', 'data:', 'chrome:'])

export function normalizeUrl(input: string): string {
  const trimmed = input.trim()
  if (trimmed === '') throw new Error('url 不能为空')
  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
  const withScheme = hasScheme ? trimmed : `${schemeFor(trimmed)}${trimmed}`
  let parsed: URL
  try {
    parsed = new URL(withScheme)
  } catch {
    throw new Error(`不是合法 URL：${input}`)
  }
  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    throw new Error(`不支持的协议 ${parsed.protocol}（只允许 http/https/file/about/data）`)
  }
  return parsed.toString()
}

function schemeFor(input: string): 'http://' | 'https://' {
  const host = input.split('/')[0] ?? ''
  const hostname = (host.split('@').pop() ?? host).replace(/:\d+$/, '').toLowerCase()
  if (hostname === 'localhost' || hostname === '0.0.0.0' || hostname === '[::1]' || hostname.endsWith('.local')) return 'http://'
  if (/^127\./.test(hostname) || /^10\./.test(hostname) || /^192\.168\./.test(hostname) || /^172\.(1[6-9]|2\d|3[01])\./.test(hostname)) return 'http://'
  return 'https://'
}

function trimSnapshot(snapshot: SnapshotResult & { tabKey: string; docEpoch: number; snapshotId: string }, limit?: number): Record<string, unknown> {
  const max = limit ?? snapshot.elements.length
  const elements = snapshot.elements.slice(0, max)
  return {
    url: snapshot.url,
    title: snapshot.title,
    tabKey: snapshot.tabKey,
    docEpoch: snapshot.docEpoch,
    snapshotId: snapshot.snapshotId,
    readyState: snapshot.readyState,
    viewport: snapshot.viewport,
    forms: snapshot.forms,
    passwordFields: snapshot.passwordFields,
    text: snapshot.text,
    textTruncated: snapshot.textTruncated,
    elementCount: snapshot.elementCount,
    elementsTruncated: snapshot.elementsTruncated || elements.length < snapshot.elements.length,
    elements,
  }
}

const SOURCE_TAG = 'agent-browser 插件（CDP 直控持久 profile）'

const DISCIPLINE_SUMMARY = '纪律①失败不得偷换工具：本会话同时挂着两套浏览器工具——本插件这一套（browser_* 系列），'
  + '和一份外部 MCP 浏览器工具集；失败时不得切换到另一套重来。换执行器不等于换方案，'
  + '问题原样保留，还会让「到底哪条链路坏了」查不清；必须报告失败原因并等指示。'
  + '纪律②验证码/登录/密钥交还给人完成，不在对话里索要凭据。'
  + '纪律③不确定先观察：结果不确定时先用 browser_snapshot / browser_screenshot / browser_console 看现状，'
  + '不重放变更类动作（超时或结果不明时不盲目重试）。'

const TAB_PARAM = {
  type: 'string',
  description: '可选：目标页面短 id（清单见 browser_tabs action=list）。不传 = 当前活动页，行为与旧版一致；'
    + '带 tab 的调用只操作该页，**不会**改变活动页。',
} as const

function paging(raw: { pageIdx?: unknown; pageSize?: unknown }): { pageIdx: number; pageSize: number } {
  let pageIdx = 0
  if (raw.pageIdx !== undefined) {
    if (typeof raw.pageIdx !== 'number' || !Number.isInteger(raw.pageIdx) || raw.pageIdx < 0) {
      throw new Error(`pageIdx 必须是非负整数（0 基，0 = 最新一条）：收到 ${JSON.stringify(raw.pageIdx)}。`)
    }
    pageIdx = raw.pageIdx
  }
  let pageSize = PAGE_SIZE_DEFAULT
  if (raw.pageSize !== undefined) {
    if (typeof raw.pageSize !== 'number' || !Number.isInteger(raw.pageSize) || raw.pageSize < 1 || raw.pageSize > PAGE_SIZE_MAX) {
      throw new Error(`pageSize 必须是 1–${PAGE_SIZE_MAX} 的整数（默认 ${PAGE_SIZE_DEFAULT}）：收到 ${JSON.stringify(raw.pageSize)}。`)
    }
    pageSize = raw.pageSize
  }
  return { pageIdx, pageSize }
}

function splitTexts(input: unknown): string[] {
  if (typeof input !== 'string') throw new Error('texts 必须是字符串：多个候选文本用换行符 \\n 分隔，等任意一个出现。')
  const parts = input.split('\n').map(part => part.trim()).filter(part => part !== '')
  if (parts.length === 0) throw new Error('texts 不能为空：至少给一个要等待出现的文本。')
  return parts
}

function optionalString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

export async function registerTools(ctx: ToolsContextLike, session: BrowserSession): Promise<number> {
  const defineTool = await loadDefineTool()
  const tools = ctx.tools
  if (tools === undefined) throw new Error('宿主未提供 tools 服务：浏览器工具未注册（inject 声明未生效？）')

  const definitions: Array<{ label: string; definition: unknown }> = []

  definitions.push({
    label: 'browser_open',
    definition: defineTool({
      name: TOOL_NAMES.open,
      description: `${SOURCE_TAG}：在由本插件管理（持久 profile，登录态可复用）的 Chrome 里打开一个 URL，并自动截一张图给右侧栏。`
        + '第一次调用会启动 Chrome（无头，profile=~/.dsh/agent-browser-profile）。'
        + '返回值含最终 URL、标题、是否 settled、截图路径。',
      parameters: {
        url: { type: 'string', required: true, description: '要打开的 URL（缺协议时按 https:// 补全）。' },
        tab: TAB_PARAM,
      },
      output: textOut(),
      presentCall: (args: unknown) => ({ card: 'generic', kind: 'fetch', title: `浏览器打开 ${String((args as { url?: unknown }).url ?? '')}` }),
      async execute(raw: unknown, exec: unknown): Promise<string> {
        const args = raw as { url: string; tab?: string }
        const url = normalizeUrl(args.url)
        const tab = optionalString(args.tab)
        const end = session.begin(`打开 ${url}`, sessionIdOf(exec))
        try {
          const outcome = await session.open(url, tab)
          const shot = await session.screenshot(undefined, tab).catch(() => undefined)
          return asText({
            ok: true,
            url: outcome.url,
            title: outcome.title,
            settled: outcome.value.settled,
            elapsedMs: outcome.value.elapsedMs,
            screenshot: shot?.path ?? '',
            tab: tab ?? '（当前活动页）',
            hint: '接着用 browser_snapshot 看可见文本与可交互元素（选择器可直接给 browser_click/browser_fill）。'
              + '右侧栏 agent-browser 页签会自动展开并显示这张截图。',
          })
        } catch (error) {
          session.fail(error)
          throw error
        } finally {
          end()
        }
      },
    }),
  })

  definitions.push({
    label: 'browser_snapshot',
    definition: defineTool({
      name: TOOL_NAMES.snapshot,
      description: `${SOURCE_TAG}：读取当前页面的 URL、标题、可见文本，以及可交互元素（带唯一 CSS 选择器、可读名字、类型、状态）。`
        + '选择器在页面变化前可直接用于 browser_click / browser_fill；元素太多时可传 limit 只看前 N 个。'
        + '密码框的值恒为 ***。返回值含 snapshotId / docEpoch / tabKey：把它们回传给 click/fill/hover/drag '
        + '的 snapshotId 可让宿主强制校验「选择器还是不是当前文档的」，过期会直接报错而不是静默点错元素。',
      parameters: {
        limit: { type: 'number', description: '最多返回多少个可交互元素（默认全部，受宿主配置 maxElements 限制）。' },
        tab: TAB_PARAM,
      },
      output: textOut(),
      presentCall: () => ({ card: 'generic', kind: 'read', title: '浏览器快照' }),
      async execute(raw: unknown, exec: unknown): Promise<string> {
        const args = (raw ?? {}) as { limit?: number; tab?: string }
        const end = session.begin('读取页面快照', sessionIdOf(exec))
        try {
          const outcome = await session.snapshot(optionalString(args.tab))
          const limit = typeof args.limit === 'number' && args.limit > 0 ? Math.floor(args.limit) : undefined
          return asText({ ok: true, ...trimSnapshot(outcome.value, limit) })
        } catch (error) {
          session.fail(error)
          throw error
        } finally {
          end()
        }
      },
    }),
  })

  definitions.push({
    label: 'browser_click',
    definition: defineTool({
      name: TOOL_NAMES.click,
      description: `${SOURCE_TAG}：点击页面元素（真实鼠标事件：滚动到可见 → 移到元素中心 → 按下/抬起）。`
        + '选择器来自 browser_snapshot。点击后返回新的 URL/标题。'
        + '快照新鲜度：可带 browser_snapshot 返回的 snapshotId 做严格校验；不带则走导航守卫'
        + '（该页从未快照、或上次快照之后页面已导航 → 拒绝执行，报 SNAPSHOT_STALE / NO_SNAPSHOT_YET）。'
        + DISCIPLINE_SUMMARY,
      parameters: {
        selector: { type: 'string', required: true, description: 'browser_snapshot 给出的 CSS 选择器。' },
        snapshotId: { type: 'string', description: '可选：browser_snapshot 返回的 snapshotId。传了就必须是该页最近一次快照，过期直接报错（不可重试）。' },
        tab: TAB_PARAM,
      },
      output: textOut(),
      presentCall: (args: unknown) => ({ card: 'generic', kind: 'execute', title: `点击 ${String((args as { selector?: unknown }).selector ?? '')}` }),
      async execute(raw: unknown, exec: unknown): Promise<string> {
        const args = raw as { selector: string; snapshotId?: string; tab?: string }
        const tab = optionalString(args.tab)
        const end = session.begin(`点击 ${args.selector}`, sessionIdOf(exec))
        try {
          const outcome = await session.click(args.selector, optionalString(args.snapshotId), tab)
          void session.screenshot(undefined, tab).catch(() => undefined)
          return asText({
            ok: true,
            clicked: outcome.value.target,
            url: outcome.url,
            title: outcome.title,
            snapshotVerified: outcome.value.snapshotVerified,
            hint: '要点/填别的元素，先 browser_snapshot；页面跳转后旧选择器会失效。',
          })
        } catch (error) {
          session.fail(error)
          throw error
        } finally {
          end()
        }
      },
    }),
  })

  definitions.push({
    label: 'browser_fill',
    definition: defineTool({
      name: TOOL_NAMES.fill,
      description: `${SOURCE_TAG}：向输入框填写文本（聚焦 → 全选 → 输入，走真实输入事件，React/Vue 受控组件也认）。`
        + '只回报填写后的长度，不回显内容；密码框只会回报长度。'
        + '快照新鲜度同 browser_click（可选 snapshotId / 导航守卫）。'
        + DISCIPLINE_SUMMARY,
      parameters: {
        selector: { type: 'string', required: true, description: 'browser_snapshot 给出的输入框选择器。' },
        text: { type: 'string', required: true, description: '要写入的文本。' },
        snapshotId: { type: 'string', description: '可选：browser_snapshot 返回的 snapshotId。' },
        tab: TAB_PARAM,
      },
      output: textOut(),
      presentCall: (args: unknown) => ({ card: 'generic', kind: 'edit', title: `填写 ${String((args as { selector?: unknown }).selector ?? '')}` }),
      async execute(raw: unknown, exec: unknown): Promise<string> {
        const args = raw as { selector: string; text: string; snapshotId?: string; tab?: string }
        const tab = optionalString(args.tab)
        const end = session.begin(`填写 ${args.selector}`, sessionIdOf(exec))
        try {
          const outcome = await session.fill(args.selector, args.text, optionalString(args.snapshotId), tab)
          void session.screenshot(undefined, tab).catch(() => undefined)
          const isPassword = outcome.value.target.type === 'password'
          return asText({
            ok: true,
            target: outcome.value.target,
            filledLength: outcome.value.length,
            valueEcho: isPassword ? '(password 不回显)' : '(不回显被填内容)',
            url: outcome.url,
            title: outcome.title,
            snapshotVerified: outcome.value.snapshotVerified,
          })
        } catch (error) {
          session.fail(error)
          throw error
        } finally {
          end()
        }
      },
    }),
  })

  definitions.push({
    label: 'browser_press',
    definition: defineTool({
      name: TOOL_NAMES.press,
      description: `${SOURCE_TAG}：在页面里按一个键：Enter/Tab/Escape/Backspace/Delete/ArrowUp/ArrowDown/ArrowLeft/ArrowRight/`
        + 'Home/End/PageUp/PageDown/Space，或单个字符。常用于填完表单按回车提交。'
        + DISCIPLINE_SUMMARY,
      parameters: {
        key: { type: 'string', required: true, description: '键名（如 Enter）或单个字符。' },
        tab: TAB_PARAM,
      },
      output: textOut(),
      presentCall: (args: unknown) => ({ card: 'generic', kind: 'execute', title: `按键 ${String((args as { key?: unknown }).key ?? '')}` }),
      async execute(raw: unknown, exec: unknown): Promise<string> {
        const args = raw as { key: string; tab?: string }
        const tab = optionalString(args.tab)
        const end = session.begin(`按键 ${args.key}`, sessionIdOf(exec))
        try {
          const outcome = await session.press(args.key, tab)
          void session.screenshot(undefined, tab).catch(() => undefined)
          return asText({ ok: true, ...outcome.value })
        } catch (error) {
          session.fail(error)
          throw error
        } finally {
          end()
        }
      },
    }),
  })

  definitions.push({
    label: 'browser_screenshot',
    definition: defineTool({
      name: TOOL_NAMES.screenshot,
      description: `${SOURCE_TAG}：给页面截图，落盘到插件数据目录并在右侧栏 agent-browser 页签显示。`
        + '**零参数 = 视口 PNG（与旧版行为完全一致）**；可传 fullPage 拍整页、selector 只拍某个元素、'
        + 'format 选 png/jpeg/webp、quality 调质量（仅 jpeg/webp 生效）。'
        + 'selector 与 fullPage 不能同传。动作后的自动截图恒为视口 PNG，右栏视觉不变。'
        + '0.2.0 起落盘位置是 `<dataDir>/shots/<tabKey>/`（每个标签页各自一个目录，各留最近 10 张）。',
      parameters: {
        fullPage: { type: 'boolean', description: '可选：整页截图（不只视口）。与 selector 互斥。' },
        selector: { type: 'string', description: '可选：只截这个元素（先滚到视口中间再按矩形裁剪）。与 fullPage 互斥。' },
        format: { type: 'string', description: '可选：png（默认）/ jpeg / webp。' },
        quality: { type: 'number', description: '可选：0–100，仅 jpeg/webp 生效。' },
        tab: TAB_PARAM,
      },
      output: textOut(),
      presentCall: () => ({ card: 'generic', kind: 'read', title: '浏览器截图' }),
      async execute(raw: unknown, exec: unknown): Promise<string> {
        const args = (raw ?? {}) as { fullPage?: unknown; selector?: unknown; format?: unknown; quality?: unknown; tab?: unknown }
        const end = session.begin('截图', sessionIdOf(exec))
        try {
          const format = optionalString(args.format)
          if (format !== undefined && format !== 'png' && format !== 'jpeg' && format !== 'webp') {
            throw new Error(`format 只支持 png / jpeg / webp：收到 ${JSON.stringify(args.format)}。`)
          }
          const quality = typeof args.quality === 'number' && Number.isFinite(args.quality)
            ? Math.max(0, Math.min(100, Math.round(args.quality)))
            : undefined
          const tab = optionalString(args.tab)
          const shot = await session.screenshot({
            fullPage: args.fullPage === true ? true : undefined,
            selector: optionalString(args.selector),
            format,
            quality,
          }, tab)
          return asText({ ok: true, ...shot, hint: '同一张图右侧栏面板会自动刷新（按 rev 变化）。' })
        } catch (error) {
          session.fail(error)
          throw error
        } finally {
          end()
        }
      },
    }),
  })

  definitions.push({
    label: 'browser_login',
    definition: defineTool({
      name: TOOL_NAMES.login,
      description: `${SOURCE_TAG}：用环境变量里的凭据登录当前页（只有在宿主配置 shareCredentials=true 时才可用）：`
        + '从 usernameEnv/passwordEnv 读用户名与密码，填入表单并提交**一次**。'
        + '凭据不写日志、不回显、不返回；失败不重试（不爆破）。'
        + '若 shareCredentials=false（默认），本工具直接报错并说明如何开启。',
      parameters: {
        url: { type: 'string', description: '可选：先导航到这个 URL（登录页）。' },
        usernameSelector: { type: 'string', description: '可选：用户名输入框选择器（默认按登录表单语义自动找）。' },
        passwordSelector: { type: 'string', description: '可选：密码输入框选择器（默认 input[type=password]）。' },
        submitSelector: { type: 'string', description: '可选：提交按钮选择器（默认找 submit / 「登录」按钮，再退化到回车）。' },
        tab: TAB_PARAM,
      },
      output: textOut(),
      presentCall: () => ({ card: 'generic', kind: 'execute', title: '用环境变量凭据登录' }),
      async execute(raw: unknown, exec: unknown): Promise<string> {
        const args = (raw ?? {}) as { url?: string; usernameSelector?: string; passwordSelector?: string; submitSelector?: string; tab?: string }
        const end = session.begin('凭据登录（单次尝试）', sessionIdOf(exec))
        try {
          const outcome = await session.login({
            url: args.url === undefined ? undefined : normalizeUrl(args.url),
            usernameSelector: args.usernameSelector,
            passwordSelector: args.passwordSelector,
            submitSelector: args.submitSelector,
          }, optionalString(args.tab))
          void session.screenshot(undefined, optionalString(args.tab)).catch(() => undefined)
          return asText({
            ok: true,
            submitted: outcome.value.submitted,
            passwordFieldPresent: outcome.value.passwordFieldPresent,
            url: outcome.url,
            title: outcome.title,
            usernameFilled: outcome.value.usernameFilled,
            passwordFilled: outcome.value.passwordFilled,
            note: outcome.value.note,
            credentials: '来自环境变量，未写入日志、未回显',
          })
        } catch (error) {
          session.fail(error)
          throw error
        } finally {
          end()
        }
      },
    }),
  })

  definitions.push({
    label: 'browser_close',
    definition: defineTool({
      name: TOOL_NAMES.close,
      description: `${SOURCE_TAG}：关闭本插件管理的 Chrome（结束进程、断开 CDP）。持久 profile 下的登录态保留在磁盘上；`
        + '下次 browser_open 会重新启动并复用。',
      parameters: {},
      output: textOut(),
      presentCall: () => ({ card: 'generic', kind: 'execute', title: '关闭浏览器' }),
      async execute(_raw: unknown, exec: unknown): Promise<string> {
        const end = session.begin('关闭浏览器', sessionIdOf(exec))
        try {
          await session.close()
          return asText({ ok: true, running: false, profileDir: session.config.profileDir, hint: 'profile 已保留，下次 browser_open 会复用登录态。' })
        } catch (error) {
          session.fail(error)
          throw error
        } finally {
          end()
        }
      },
    }),
  })

  definitions.push({
    label: TOOL_NAMES.dialog,
    definition: defineTool({
      name: TOOL_NAMES.dialog,
      description: `${SOURCE_TAG}：查看并处理页面的 JavaScript 弹窗（alert / confirm / prompt）。`
        + 'action=status 看待处理弹窗（无则报 DIALOG_NONE）；accept/dismiss 处理它。'
        + '弹窗打开期间该页渲染线程被阻塞、所有 CDP 命令都会卡住——本插件默认在 dialogAutoDismissMs'
        + '（缺省 2000ms，0=关闭）内无人处理就**自动 dismiss** 兜底，**永不自动 accept、永不自动为 prompt 填文本**。'
        + '浏览器原生 UI（打印、下载确认）与 beforeunload 不在 CDP 处理范围。',
      parameters: {
        action: { type: 'string', description: 'status（默认，只看不处理）/ accept / dismiss。' },
        promptText: { type: 'string', description: '可选：仅 accept 且弹窗是 prompt 时作为输入文本。' },
        tab: TAB_PARAM,
      },
      output: textOut(),
      presentCall: (args: unknown) => ({ card: 'generic', kind: 'execute', title: `浏览器弹窗 ${String((args as { action?: unknown }).action ?? 'status')}` }),
      async execute(raw: unknown, exec: unknown): Promise<string> {
        const args = (raw ?? {}) as { action?: unknown; promptText?: unknown; tab?: unknown }
        const action = optionalString(args.action) ?? 'status'
        if (action !== 'status' && action !== 'accept' && action !== 'dismiss') {
          throw new Error(`action 只支持 status / accept / dismiss：收到 ${JSON.stringify(args.action)}。`)
        }
        const tab = optionalString(args.tab)
        const end = session.begin(`浏览器弹窗 ${action}`, sessionIdOf(exec))
        try {
          const outcome = await session.dialog(action, optionalString(args.promptText), tab)
          void session.screenshot(undefined, tab).catch(() => undefined)
          return asText({
            ok: true,
            ...outcome.value,
            hint: action === 'status'
              ? '要保留交互请显式 accept/dismiss；兜底自动 dismiss 只会在超时后发生，且永远是 dismiss。'
              : '弹窗已处理。confirm 的返回值看页面逻辑；prompt 未传 promptText 时 accept 等于提交空串。',
          })
        } catch (error) {
          session.fail(error)
          throw error
        } finally {
          end()
        }
      },
    }),
  })

  definitions.push({
    label: TOOL_NAMES.console,
    definition: defineTool({
      name: TOOL_NAMES.console,
      description: `${SOURCE_TAG}：读本机浏览器里页面产生的控制台输出与未捕获异常（含弹窗留痕）。`
        + '按 kind 过滤（console/exception/all）、按 level 过滤（log/warn/error/…），分页返回、**最新在前**。'
        + '缓冲是内存环形队列（每页 200 条，FIFO），DSH 重启即丢；跨域 iframe 可能只有描述没有值。'
        + '排查「点了没反应」「页面白屏」时先读这里，比盲目重试有用。',
      parameters: {
        kind: { type: 'string', description: 'all（默认）/ console / exception。弹窗留痕只在 all 里。' },
        level: { type: 'string', description: '可选：按级别过滤，如 error / warn / exception（不区分大小写）。' },
        pageIdx: { type: 'number', description: '可选：页号，0 基，0 = 最新一条（默认 0）。' },
        pageSize: { type: 'number', description: `可选：页长 1–${PAGE_SIZE_MAX}，默认 ${PAGE_SIZE_DEFAULT}。` },
        tab: TAB_PARAM,
      },
      output: textOut(),
      presentCall: () => ({ card: 'generic', kind: 'read', title: '浏览器控制台' }),
      async execute(raw: unknown, exec: unknown): Promise<string> {
        const args = (raw ?? {}) as { kind?: unknown; level?: unknown; pageIdx?: unknown; pageSize?: unknown; tab?: unknown }
        const kind = optionalString(args.kind) ?? 'all'
        if (kind !== 'console' && kind !== 'exception' && kind !== 'all') {
          throw new Error(`kind 只支持 console / exception / all：收到 ${JSON.stringify(args.kind)}。`)
        }
        const level = optionalString(args.level)
        const pagingArgs = paging(args)
        const tab = optionalString(args.tab)
        const end = session.begin('读取浏览器控制台', sessionIdOf(exec))
        try {
          const page = session.consolePage(kind, level, pagingArgs.pageIdx, pagingArgs.pageSize, tab)
          return asText({
            ok: true,
            kind,
            ...(level === undefined ? {} : { level }),
            ...page,
            hint: page.items.length === 0
              ? '这一页没有条目：换 kind=all 或去掉 level 过滤再看；也可能是缓冲已被 FIFO 淘汰。'
              : '最新一条在最前面；要更早的记录递增 pageIdx。',
          })
        } catch (error) {
          session.fail(error)
          throw error
        } finally {
          end()
        }
      },
    }),
  })

  definitions.push({
    label: TOOL_NAMES.evaluate,
    definition: defineTool({
      name: TOOL_NAMES.evaluate,
      description: `${SOURCE_TAG}：在当前页面里求值一段 JS 并按 JSON 返回值。`
        + '**安全边界（纪律级，宿主不做语义拦截）**：只用于任务相关的页面检查（读 DOM 状态、调用页面内函数）；'
        + '**不得用于提取凭据、cookie、localStorage/sessionStorage、token**。'
        + '表达式在页面主世界执行，拥有该页面的全部权限；表达式异常会抛人话错误。'
        + DISCIPLINE_SUMMARY,
      parameters: {
        expression: { type: 'string', required: true, description: '页面 JS 表达式（支持 await，返回值需可 JSON 序列化）。' },
        timeoutMs: { type: 'number', description: '可选：超时（上限钳到配置的 navigationTimeoutMs）。' },
        tab: TAB_PARAM,
      },
      output: textOut(),
      presentCall: () => ({ card: 'generic', kind: 'read', title: '页面求值' }),
      async execute(raw: unknown, exec: unknown): Promise<string> {
        const args = raw as { expression: string; timeoutMs?: number; tab?: string }
        if (typeof args.expression !== 'string' || args.expression.trim() === '') {
          throw new Error('expression 不能为空。')
        }
        const end = session.begin('页面求值', sessionIdOf(exec))
        try {
          const outcome = await session.evaluate(args.expression, typeof args.timeoutMs === 'number' ? args.timeoutMs : undefined, optionalString(args.tab))
          const json = JSON.stringify(outcome.value.value)
          const tooLong = json !== undefined && json.length > EVALUATE_VALUE_LIMIT
          return asText({
            ok: true,
            value: tooLong ? `${json?.slice(0, EVALUATE_VALUE_LIMIT)}…` : outcome.value.value,
            valueType: outcome.value.valueType,
            ...(tooLong ? { valueTruncated: true, valueLimit: EVALUATE_VALUE_LIMIT, note: '返回值过长已截断；请在页面里只返回需要的字段。' } : {}),
            url: outcome.url,
            title: outcome.title,
            hint: '只读检查用；不要用它取 cookie/storage/token 之类的凭据。',
          })
        } catch (error) {
          session.fail(error)
          throw error
        } finally {
          end()
        }
      },
    }),
  })

  definitions.push({
    label: TOOL_NAMES.hover,
    definition: defineTool({
      name: TOOL_NAMES.hover,
      description: `${SOURCE_TAG}：把鼠标移到元素上（只发一次 mouseMoved，**不按下**），用于触发 CSS :hover、`
        + '展开下拉/Tooltip、或让懒加载元素进入视口。要真正点击请用 browser_click。'
        + '快照新鲜度同 browser_click（可选 snapshotId / 导航守卫）。',
      parameters: {
        selector: { type: 'string', required: true, description: 'browser_snapshot 给出的 CSS 选择器。' },
        snapshotId: { type: 'string', description: '可选：browser_snapshot 返回的 snapshotId。' },
        tab: TAB_PARAM,
      },
      output: textOut(),
      presentCall: (args: unknown) => ({ card: 'generic', kind: 'read', title: `悬停 ${String((args as { selector?: unknown }).selector ?? '')}` }),
      async execute(raw: unknown, exec: unknown): Promise<string> {
        const args = raw as { selector: string; snapshotId?: string; tab?: string }
        if (typeof args.selector !== 'string' || args.selector === '') throw new Error('selector 不能为空。')
        const end = session.begin(`悬停 ${args.selector}`, sessionIdOf(exec))
        try {
          const outcome = await session.hover(args.selector, optionalString(args.snapshotId), optionalString(args.tab))
          return asText({
            ok: true,
            target: outcome.value.target,
            url: outcome.url,
            title: outcome.title,
            snapshotVerified: outcome.value.snapshotVerified,
            hint: '悬停不改变页面数据；要点开东西请用 browser_click。',
          })
        } catch (error) {
          session.fail(error)
          throw error
        } finally {
          end()
        }
      },
    }),
  })

  definitions.push({
    label: TOOL_NAMES.drag,
    definition: defineTool({
      name: TOOL_NAMES.drag,
      description: `${SOURCE_TAG}：把一个元素拖到另一个元素（moved → pressed → 3 次中间 moved → released）。`
        + '**边界**：合成鼠标事件**不保证**触发原生 HTML5 拖放（draggable + dragstart/drop 走 DataTransfer，'
        + '不是鼠标事件序列）；只支持监听 mousedown/mousemove/mouseup 的实现（如 jQuery UI sortable）。'
        + '原生 DnD 需要 Input.dispatchDragEvent，其在本机 Chrome 版本的行为未核实，故本次不做。'
        + '快照新鲜度同 browser_click（可选 snapshotId / 导航守卫）。',
      parameters: {
        fromSelector: { type: 'string', required: true, description: '起点元素选择器。' },
        toSelector: { type: 'string', required: true, description: '终点元素选择器。' },
        snapshotId: { type: 'string', description: '可选：browser_snapshot 返回的 snapshotId。' },
        tab: TAB_PARAM,
      },
      output: textOut(),
      presentCall: (args: unknown) => ({ card: 'generic', kind: 'execute', title: `拖拽 ${String((args as { fromSelector?: unknown }).fromSelector ?? '')}` }),
      async execute(raw: unknown, exec: unknown): Promise<string> {
        const args = raw as { fromSelector: string; toSelector: string; snapshotId?: string; tab?: string }
        if (typeof args.fromSelector !== 'string' || args.fromSelector === '') throw new Error('fromSelector 不能为空。')
        if (typeof args.toSelector !== 'string' || args.toSelector === '') throw new Error('toSelector 不能为空。')
        const tab = optionalString(args.tab)
        const end = session.begin(`拖拽 ${args.fromSelector} → ${args.toSelector}`, sessionIdOf(exec))
        try {
          const outcome = await session.drag(args.fromSelector, args.toSelector, optionalString(args.snapshotId), tab)
          void session.screenshot(undefined, tab).catch(() => undefined)
          return asText({
            ok: true,
            from: outcome.value.from,
            to: outcome.value.to,
            url: outcome.url,
            title: outcome.title,
            snapshotVerified: outcome.value.snapshotVerified,
            hint: '拖完请用 browser_snapshot 或 browser_evaluate 复核结果；不确定就观察，不要重放拖拽。',
          })
        } catch (error) {
          session.fail(error)
          throw error
        } finally {
          end()
        }
      },
    }),
  })

  definitions.push({
    label: TOOL_NAMES.waitForText,
    definition: defineTool({
      name: TOOL_NAMES.waitForText,
      description: `${SOURCE_TAG}：等页面可见文本里出现指定文本（任一个出现即返回）。用于「点了之后等结果渲染」。`
        + '**超时不报错**：返回 found=false + 当前文本样本，此时应改用 browser_snapshot / browser_screenshot 观察现状。'
        + '只查 document.body 的可见文本——canvas 内文字、iframe 内文字、display:none 元素文本都查不到。',
      parameters: {
        texts: { type: 'string', required: true, description: '要等待的文本；多个候选用换行符 \\n 分隔，等任意一个出现。' },
        timeoutMs: { type: 'number', description: '可选：等待上限，默认 5000ms（上限钳到 navigationTimeoutMs）。' },
        tab: TAB_PARAM,
      },
      output: textOut(),
      presentCall: () => ({ card: 'generic', kind: 'read', title: '等待文本出现' }),
      async execute(raw: unknown, exec: unknown): Promise<string> {
        const args = raw as { texts: string; timeoutMs?: number; tab?: string }
        const texts = splitTexts(args.texts)
        const end = session.begin('等待文本出现', sessionIdOf(exec))
        try {
          const outcome = await session.waitForText(texts, typeof args.timeoutMs === 'number' ? args.timeoutMs : undefined, optionalString(args.tab))
          return asText({
            ok: true,
            found: outcome.value.found,
            matchedText: outcome.value.matchedText,
            waitedMs: outcome.value.waitedMs,
            ...(outcome.value.found ? {} : { textSample: outcome.value.textSample }),
            url: outcome.url,
            title: outcome.title,
            hint: outcome.value.found
              ? '文本已出现；继续下一步。'
              : '没等到：这是正常返回不是失败。请用 browser_snapshot / browser_screenshot 看页面现状，不要重复等待或重放变更。',
          })
        } catch (error) {
          session.fail(error)
          throw error
        } finally {
          end()
        }
      },
    }),
  })

  definitions.push({
    label: TOOL_NAMES.navigateHistory,
    definition: defineTool({
      name: TOOL_NAMES.navigateHistory,
      description: `${SOURCE_TAG}：在浏览器历史里后退 / 前进，或重载当前页（ignoreCache=true 为硬刷新）。`
        + '已经在最早/最新一页时报 HISTORY_EDGE（不可重试，要去别处请用 browser_open）。'
        + '历史一律以 CDP 返回为准，不在本地缓存计数；跨源导航后历史条目可能不可用，CDP 错误原样透传。',
      parameters: {
        action: { type: 'string', required: true, description: 'back / forward / reload。' },
        ignoreCache: { type: 'boolean', description: '可选：仅 reload 有意义，true = 忽略缓存硬刷新。' },
        tab: TAB_PARAM,
      },
      output: textOut(),
      presentCall: (args: unknown) => ({ card: 'generic', kind: 'execute', title: `浏览器历史 ${String((args as { action?: unknown }).action ?? '')}` }),
      async execute(raw: unknown, exec: unknown): Promise<string> {
        const args = raw as { action: string; ignoreCache?: boolean; tab?: string }
        const action = args.action
        if (action !== 'back' && action !== 'forward' && action !== 'reload') {
          throw new Error(`action 只支持 back / forward / reload：收到 ${JSON.stringify(args.action)}。`)
        }
        const tab = optionalString(args.tab)
        const end = session.begin(`浏览器历史 ${action}`, sessionIdOf(exec))
        try {
          const outcome = await session.navigateHistory(action, args.ignoreCache === true, tab)
          void session.screenshot(undefined, tab).catch(() => undefined)
          return asText({
            ok: true,
            ...outcome.value,
            url: outcome.url,
            title: outcome.title,
            hint: '历史跳转后是新文档：旧选择器失效，请重新 browser_snapshot。',
          })
        } catch (error) {
          session.fail(error)
          throw error
        } finally {
          end()
        }
      },
    }),
  })

  definitions.push({
    label: TOOL_NAMES.network,
    definition: defineTool({
      name: TOOL_NAMES.network,
      description: `${SOURCE_TAG}：读本机浏览器里页面发出的网络请求**摘要**（method / url / resourceType / status / mimeType / state），`
        + '按资源类型与状态过滤、分页返回、**最新在前**。排查「接口 404 / 资源没加载 / 请求根本没发出」时先看这里。'
        + '**不返回响应体，也不返回任何响应 header**（本插件从协议层就不取这两样）；URL 已脱敏：'
        + 'userinfo 与敏感键的值换成 ***。敏感 = 键名以凭据词收尾（token/secret/password/key/'
        + 'signature/auth/credential/session/sid/otp/code/ticket/nonce/verifier/assertion/jwt），'
        + '或「凭据词 + id」形态（sessionId/session_id/accessId）。'
        + '边界如实说：复数（tokens/secrets）与词表外键名不脱敏；client_id 是 OAuth 公开标识，刻意不打码。'
        + `缓冲是内存环形队列（每页 ${NETWORK_BUFFER_LIMIT} 条，FIFO），DSH 重启即丢；WebSocket 帧与 SSE 流内容不可见。`
        + DISCIPLINE_SUMMARY,
      parameters: {
        resourceType: { type: 'string', description: '可选：按资源类型过滤，如 Document / Script / XHR / Fetch / Image / Stylesheet（不区分大小写）。' },
        state: { type: 'string', description: '可选：按状态过滤 pending / done / failed。' },
        pageIdx: { type: 'number', description: '可选：页号，0 基，0 = 最新一条（默认 0）。' },
        pageSize: { type: 'number', description: `可选：页长 1–${PAGE_SIZE_MAX}，默认 ${PAGE_SIZE_DEFAULT}。` },
        tab: TAB_PARAM,
      },
      output: textOut(),
      presentCall: () => ({ card: 'generic', kind: 'read', title: '浏览器网络请求' }),
      async execute(raw: unknown, exec: unknown): Promise<string> {
        const args = (raw ?? {}) as { resourceType?: unknown; state?: unknown; pageIdx?: unknown; pageSize?: unknown; tab?: unknown }
        const resourceType = optionalString(args.resourceType)
        const state = optionalString(args.state)
        if (state !== undefined && state !== 'pending' && state !== 'done' && state !== 'failed') {
          throw new Error(`state 只支持 pending / done / failed：收到 ${JSON.stringify(args.state)}。`)
        }
        const pagingArgs = paging(args)
        const tab = optionalString(args.tab)
        const end = session.begin('读取网络请求摘要', sessionIdOf(exec))
        try {
          const page = session.networkPage(resourceType, state, pagingArgs.pageIdx, pagingArgs.pageSize, tab)
          return asText({
            ok: true,
            ...(resourceType === undefined ? {} : { resourceType }),
            ...(state === undefined ? {} : { state }),
            ...page,
            includesResponseBody: false,
            includesResponseHeaders: false,
            hint: page.items.length === 0
              ? '这一页没有条目：去掉过滤条件再看，或确认该页真的发过请求。'
              : '只有摘要没有响应体/响应头；要看响应内容请用 browser_evaluate 在页面里自己 fetch，或改用别的手段。',
          })
        } catch (error) {
          session.fail(error)
          throw error
        } finally {
          end()
        }
      },
    }),
  })

  definitions.push({
    label: TOOL_NAMES.upload,
    definition: defineTool({
      name: TOOL_NAMES.upload,
      description: `${SOURCE_TAG}：给页面的 <input type="file"> 设置一个本地文件（CDP DOM.setFileInputFiles）。`
        + '**只上传用户在任务中明确指定的文件；不得上传用户未提及的文件，不得枚举或试探目录内容。**'
        + '「与用户任务授权绑定」是纪律级约束——宿主**无法验证**用户是否授权过某个文件，所以这里不假装能验证。'
        + `宿主做的是机械检查（任一不过就报 UPLOAD_REJECTED 并点名原因）：选择器须是本页最近快照观测到的文件输入框、`
        + `filePath 必须是绝对路径且存在、必须是常规文件、大小 ≤ ${String(Math.round(UPLOAD_MAX_BYTES / (1024 * 1024)))}MB。`
        + '本次只支持单文件；多文件与 accept 属性过滤不做。快照新鲜度同 browser_click。' + DISCIPLINE_SUMMARY,
      parameters: {
        selector: { type: 'string', required: true, description: '文件输入框选择器（browser_snapshot 给出，且该元素须是 input[type=file]）。' },
        filePath: { type: 'string', required: true, description: '本地文件绝对路径（必须是用户在本任务里明确指定的那个文件）。' },
        snapshotId: { type: 'string', description: '可选：browser_snapshot 返回的 snapshotId。' },
        tab: TAB_PARAM,
      },
      output: textOut(),
      presentCall: (args: unknown) => ({ card: 'generic', kind: 'execute', title: `上传文件 ${String((args as { filePath?: unknown }).filePath ?? '')}` }),
      async execute(raw: unknown, exec: unknown): Promise<string> {
        const args = raw as { selector: string; filePath: string; snapshotId?: string; tab?: string }
        if (typeof args.selector !== 'string' || args.selector === '') throw new Error('selector 不能为空。')
        if (typeof args.filePath !== 'string' || args.filePath === '') throw new Error('filePath 不能为空。')
        const tab = optionalString(args.tab)
        const end = session.begin('上传文件', sessionIdOf(exec))
        try {
          const outcome = await session.upload(args.selector, args.filePath, optionalString(args.snapshotId), tab)
          void session.screenshot(undefined, tab).catch(() => undefined)
          return asText({
            ok: true,
            fileName: outcome.value.fileName,
            bytes: outcome.value.bytes,
            url: outcome.url,
            title: outcome.title,
            hint: '文件已交给页面，**不代表页面已提交**：需要提交请再用 browser_click 点上传/提交按钮，'
              + '然后用 browser_snapshot 或 browser_wait_for_text 复核结果。',
          })
        } catch (error) {
          session.fail(error)
          throw error
        } finally {
          end()
        }
      },
    }),
  })

  definitions.push({
    label: TOOL_NAMES.tabs,
    definition: defineTool({
      name: TOOL_NAMES.tabs,
      description: `${SOURCE_TAG}：管理本插件管理的浏览器标签页。action=list 列清单（含归属与活动页）、`
        + 'new 新建一个页（可带 url，成功即成为活动页）、switch 切活动页、close 关页。'
        + '**只关本插件创建的页**：由页面行为打开的页（window.open / target=_blank）标 owned=false，'
        + 'close 会拒绝（TAB_NOT_OWNED），超限时也**永不**自动关它们。'
        + '页面上限默认 8（配置 maxTabs，钳 1–16）；超限时先自动关「最旧的非活动 owned 页」，'
        + '无可关对象才拒绝并列出清单（TAB_LIMIT_REACHED）。'
        + '其它工具的 tab 参数缺省就是这里的**活动页**；带 tab 的业务调用只操作该页，不切活动页。',
      parameters: {
        action: { type: 'string', description: 'list（默认）/ new / close / switch。' },
        tab: { type: 'string', description: '可选：close/switch 的目标页短 id（list 结果里的 tabKey）。' },
        url: { type: 'string', description: '可选：仅 action=new 有意义，新页直接导航到这里。' },
      },
      output: textOut(),
      presentCall: (args: unknown) => ({ card: 'generic', kind: 'execute', title: `浏览器标签页 ${String((args as { action?: unknown }).action ?? 'list')}` }),
      async execute(raw: unknown, exec: unknown): Promise<string> {
        const args = (raw ?? {}) as { action?: unknown; tab?: unknown; url?: unknown }
        const action = optionalString(args.action) ?? 'list'
        if (action !== 'list' && action !== 'new' && action !== 'close' && action !== 'switch') {
          throw new Error(`action 只支持 list / new / close / switch：收到 ${JSON.stringify(args.action)}。`)
        }
        const tab = optionalString(args.tab)
        const url = optionalString(args.url)
        const end = session.begin(`浏览器标签页 ${action}`, sessionIdOf(exec))
        try {
          if (action === 'new' && url !== undefined) {
            const created = await session.tabNew(normalizeUrl(url))
            void session.screenshot(undefined, created.tab.tabKey).catch(() => undefined)
            return asText({ ok: true, activeTab: created.activeTab, tab: created.tab, hint: '新页已成为活动页；要切回来用 browser_tabs action=switch。' })
          }
          if (action === 'new') {
            const created = await session.tabNew()
            void session.screenshot(undefined, created.tab.tabKey).catch(() => undefined)
            return asText({ ok: true, activeTab: created.activeTab, tab: created.tab, hint: '新页已成为活动页（about:blank）；要打开页面用 browser_open 带同一个 tab。' })
          }
          if (action === 'switch') {
            if (tab === undefined) throw new Error('action=switch 必须带 tab 参数（要用哪一页？清单见 action=list）。')
            const switched = await session.tabSwitch(tab)
            void session.screenshot(undefined, switched.tab.tabKey).catch(() => undefined)
            return asText({ ok: true, activeTab: switched.activeTab, tab: switched.tab, hint: '活动页已切；之后的工具调用（不带 tab）就作用在这一页。' })
          }
          if (action === 'close') {
            if (tab === undefined) throw new Error('action=close 必须带 tab 参数（要关哪一页？清单见 action=list）。')
            const closed = await session.tabClose(tab)
            return asText({
              ok: true,
              closedTab: closed.closedTab,
              activeTab: closed.activeTab,
              tabs: closed.tabs,
              hint: closed.activeTab === ''
                ? '已无页面：下次 browser_open 会自动新建一个。截图目录随该页关闭一并删除。'
                : `活动页已落到 ${closed.activeTab}（剩余页里最近使用的）。`,
            })
          }
          const listed = await session.tabListResult()
          return asText({
            ok: true,
            activeTab: listed.activeTab,
            tabs: listed.tabs,
            hint: 'tabKey 就是其它工具 tab 参数的值；owned=false 的页由页面行为打开，不会被关闭。',
          })
        } catch (error) {
          session.fail(error)
          throw error
        } finally {
          end()
        }
      },
    }),
  })

  for (const item of definitions) {
    const register = (): unknown => tools.register(item.definition)
    if (typeof ctx.effect === 'function') ctx.effect(register, `dsh-agent-browser: tool ${item.label}`)
    else register()
  }
  return definitions.length
}
