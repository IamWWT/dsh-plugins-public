import { existsSync } from 'node:fs'
import type { Context } from '@deepseek-ai/cordis'
import { dropStats, resolveAuditRoot } from './core/drop.ts'
import { buildIndex, getDoc } from './core/index-build.ts'
import { hardCount, lintVault } from './core/lint.ts'
import { loadCards } from './core/load.ts'
import { brokenLinks, flatList, linksOf, listTree } from './core/list.ts'
import { assertVault, looksLikeVault, resolveRoot } from './core/path.ts'
import { buildStatus, resolveRecoveryRoot } from './core/recovery.ts'
import { searchVault } from './core/search.ts'
import { writeCheck } from './core/write-check.ts'
import type { KbConfig, LoadResult, SearchHit, VaultIndex, WriteCheckResult } from './core/types.ts'

type DefineTool = (options: Record<string, unknown>) => unknown
const defineTool: DefineTool = await (async () => {
  try {
    const mod = (await import('@deepseek-ai/dsh-tools')) as unknown as { defineTool?: DefineTool }
    if (typeof mod.defineTool === 'function') return mod.defineTool
  } catch {
  }
  return ((options: Record<string, unknown>) => options) as DefineTool
})()

export const name = 'dsh-kb'

export const inject = ['tools']

export const VERSION = '0.5.3'

const CACHE_TTL = 3000
let cache: { root: string; at: number; index: VaultIndex } | null = null

function indexOf(root: string): VaultIndex {
  if (cache && cache.root === root && Date.now() - cache.at < CACHE_TTL) return cache.index
  const index = buildIndex(root)
  cache = { root, at: Date.now(), index }
  return index
}

function resolveConfig(raw: unknown): Required<Pick<KbConfig, 'staleDays' | 'maxResults'>> & KbConfig {
  const r = (raw ?? {}) as KbConfig
  const root = typeof r.kbRoot === 'string' && r.kbRoot.trim() ? r.kbRoot.trim() : undefined
  return {
    kbRoot: root,
    staleDays: Number.isFinite(r.staleDays) && (r.staleDays as number) > 0 ? (r.staleDays as number) : 90,
    maxResults: Number.isFinite(r.maxResults) && (r.maxResults as number) > 0 ? (r.maxResults as number) : 20,
    writeEnabled: false,
  }
}

const json = (v: unknown): string => JSON.stringify(v, null, 2)

const textOut = (label: string) => ({
  schema: { type: 'string' as const },
  render: (_args: unknown, value: string) => [{ type: 'text' as const, text: `${label}\n${value}` }],
})

const GUIDANCE = [
  '【dsh-kb 记忆库】统一入口是 `kb` 工具；CLI 同名：`kb <command>`。',
  '- 进会话先 `command=load`（可带 topic）：按预算装入偏好 2 张 + 与 topic 匹配的项目卡 + 最近 2 条沉淀；默认 2000 字、最多 4 篇、单篇 ≤600 字，装不下的在 skipped 里带原因。',
  '- 要全貌用 `command=list`；精确找（路径 / id / 术语 / 标签）用 `command=search`：本地加权，多词 AND，空串 = 最近更新。',
  '- 本插件只做**本地**检索。需要语义召回、换措辞命中或跨库时，直接调 `mcp__engivault__evault_search`（`vault` 参数可选库），不要指望 kb search 兜住模糊查询。',
  '- 要引用既有事实、约定、流程、坑点，或用户说「按我们的规定」「上次那个坑」时，先查库再回答，别凭记忆。',
  '- id = 相对路径去扩展名（如 02-项目/agent-platform-suite）。get/links 可用唯一 basename，重名必须写全路径。',
  '- 写库前用 `command=write-check`（path + body）：核目录白名单、README、frontmatter title/type、命名禁忌与同名；ok=false 就是不该写。',
  '- 只读：本工具不提供写入；沉淀走 memory-on-demand 协议（先备份、双机不 force、敏感不入库）。',
  '- 遗忘 / 恢复 / 丢弃是 CLI 维护命令（`kb forget <id> --reason`、`kb restore <id>`、`kb drop --id --reason`），本工具不执行；需要时让用户跑 CLI。',
  '- `command=status` 看库规模、lint 硬问题、recovery 与今日丢弃计数（不含正文）。',
  '- lint 口径：04-周期（历史日记）与 90-模板 的断链不算问题；07-领域 孤儿只作提示。',
].join('\n')

export function apply(ctx: Context, rawConfig: unknown = {}): void {
  const cfg = resolveConfig(rawConfig)
  const root = resolveRoot(cfg.kbRoot)
  assertVault(root)

  const kbTool = defineTool({
    name: 'kb',
    description:
      'dsh-kb 记忆库统一只读入口，与 CLI `kb <command>` 共用同一 core。command=load 按预算装入记忆卡片（读闸门），list 看目录，search 本地检索（多词 AND），get 读一篇，links 看链接，lint 体检，status 看库/审计状态，root 诊断知识库根，write-check 写前校验。语义/跨库召回请改用 mcp__engivault__evault_search。',
    parameters: {
      command: {
        type: 'string',
        required: true,
        enum: ['list', 'search', 'load', 'get', 'links', 'lint', 'status', 'root', 'write-check'],
        description: '子命令：list | search | load | get | links | lint | status | root | write-check',
      },
      query: { type: 'string', description: 'search 关键词；多词 AND；空串 = 最近更新' },
      topic: { type: 'string', description: 'load 的主题关键词（匹配 02-项目 卡；多词 AND）' },
      budget: { type: 'number', description: 'load 的总字符预算，默认 2000' },
      path: { type: 'string', description: 'write-check 的目标路径或 id（库相对）' },
      body: { type: 'string', description: 'write-check 的待写正文（缺省读目标现有文件）' },
      dir: { type: 'string', description: 'list/search/links 的目录前缀' },
      depth: { type: 'number', description: 'list 展开层数，默认 1' },
      flat: { type: 'boolean', description: 'list 平铺文档 id', default: false },
      type: { type: 'string', description: 'search 的 frontmatter type 精确过滤' },
      tag: { type: 'string', description: 'search 的标签过滤' },
      status: { type: 'string', description: 'search 的 frontmatter status 精确过滤' },
      limit: { type: 'number', description: 'search/list 返回上限' },
      id: { type: 'string', description: 'get/links 的文档 id' },
      full: { type: 'boolean', description: 'get 返回全文', default: false },
      broken: { type: 'boolean', description: 'links 归集断链', default: false },
      staleDays: { type: 'number', description: 'lint 过期阈值，默认 90' },
      quiet: { type: 'boolean', description: 'lint 只返回汇总', default: false },
    },
    output: textOut('kb'),
    async execute(raw: unknown) {
      const args = raw as {
        command?: string
        query?: string
        topic?: string
        budget?: number
        path?: string
        body?: string
        dir?: string
        depth?: number
        flat?: boolean
        type?: string
        tag?: string
        status?: string
        limit?: number
        id?: string
        full?: boolean
        broken?: boolean
        staleDays?: number
        quiet?: boolean
      }
      const cmd = args.command
      if (!cmd) throw new Error('kb 需要 command：list | search | load | get | links | lint | status | root | write-check')
      if (cmd === 'root') {
        const r = resolveRoot(cfg.kbRoot)
        return json({ root: r, exists: existsSync(r), looksLikeVault: looksLikeVault(r) })
      }
      const index = indexOf(root)
      if (cmd === 'list') {
        if (args.flat) {
          return json(flatList(index, { dir: args.dir ?? '', limit: args.limit }).map((d) => ({ id: d.id, title: d.title, ext: d.ext })))
        }
        return json({ root, counts: index.counts, tree: listTree(index, { dir: args.dir ?? '', depth: args.depth ?? 1 }) })
      }
      if (cmd === 'search') {
        return json(
          searchVault(index, {
            query: args.query ?? '',
            dir: args.dir,
            type: args.type,
            tag: args.tag,
            status: args.status,
            limit: args.limit ?? cfg.maxResults,
          }),
        )
      }
      if (cmd === 'load') {
        return json(loadCards(index, { topic: args.topic, budget: args.budget }))
      }
      if (cmd === 'write-check') {
        if (!args.path) throw new Error('kb command=write-check 需要 path（目标路径或 id）')
        return json(writeCheck(index, { target: args.path, body: args.body }))
      }
      if (cmd === 'status') {
        return json(
          buildStatus(index, {
            recoveryRoot: resolveRecoveryRoot(),
            auditRoot: resolveAuditRoot(),
            staleDays: args.staleDays ?? cfg.staleDays,
          }),
        )
      }
      if (cmd === 'get') {
        if (!args.id) throw new Error('kb command=get 需要 id')
        const doc = getDoc(index, args.id)
        const links = linksOf(index, doc.id)
        const body = args.full ? doc.body : doc.body.slice(0, 4000)
        return json({
          id: doc.id,
          title: doc.title,
          rel: doc.rel,
          ext: doc.ext,
          meta: doc.meta,
          body,
          truncated: !args.full && doc.body.length > 4000,
          links: {
            inbound: links.inbound.map((r) => r.from),
            outbound: links.outbound.map((r) => r.to ?? `[[${r.raw}]]`),
            broken: links.broken.map((r) => r.raw),
          },
        })
      }
      if (cmd === 'links') {
        if (args.broken) {
          const list = brokenLinks(index, args.dir)
          return json({ count: list.length, broken: list.map((r) => ({ from: r.from, raw: r.raw, kind: r.kind })) })
        }
        if (!args.id) throw new Error('kb command=links 需要 id，或 broken=true')
        const doc = getDoc(index, args.id)
        const view = linksOf(index, doc.id)
        return json({
          id: doc.id,
          title: doc.title,
          inbound: view.inbound.map((r) => r.from),
          outbound: view.outbound.map((r) => r.to ?? `[[${r.raw}]]`),
          broken: view.broken.map((r) => r.raw),
        })
      }
      if (cmd === 'lint') {
        const report = lintVault(index, { staleDays: args.staleDays ?? cfg.staleDays })
        if (args.quiet) return json({ root: report.root, summary: report.summary, hard: hardCount(report) })
        return json(report)
      }
      throw new Error(`未知 command：${cmd}；可用 list | search | load | get | links | lint | status | root | write-check`)
    },
  })

  const registry = (ctx as unknown as { tools: { register(tool: unknown): () => void } }).tools
  const tools = [kbTool] as Array<{ name: string }>
  for (const tool of tools) {
    ctx.effect(() => registry.register(tool), `dsh-kb: tool ${tool.name}`)
  }

  try {
    const sp = (ctx as unknown as { systemPrompt?: { section?: (s: unknown) => () => void } }).systemPrompt
    if (sp?.section) {
      ctx.effect(
        () => sp.section!({ name: 'dsh-kb:guidance', order: 420, interpolate: false, text: GUIDANCE }),
        'dsh-kb: guidance section',
      )
    }
  } catch {
  }
}

export { buildIndex, getDoc, listTree, searchVault, loadCards, writeCheck, lintVault, linksOf, brokenLinks, dropStats }
export type { KbConfig, LoadResult, SearchHit, VaultIndex, WriteCheckResult }
