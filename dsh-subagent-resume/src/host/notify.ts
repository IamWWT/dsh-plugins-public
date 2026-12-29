import type { FailureClass, NoticeFields, ReasonCode, ResumeRecord, SuggestedAction } from '../shared/contracts.ts'
import { NEW_REASON_CODES, NOTICE_LINE_PATTERN, NOTICE_PREFIX } from '../shared/contracts.ts'

export interface FormatOptions {
  readonly agentName?: string
  readonly newReason?: ReasonCode
  readonly at?: string
  readonly resumePrompt?: string
}

const NOTICE_ACTIONS: ReadonlySet<SuggestedAction> = new Set<SuggestedAction>([
  'continue',
  'switch-model',
  'new-allowed',
  'escalate',
])

export function noticeFieldsOf(record: ResumeRecord, options: FormatOptions = {}): NoticeFields {
  const name = options.agentName ?? record.agentName ?? '-'
  const action: SuggestedAction = NOTICE_ACTIONS.has(record.suggestedAction) ? record.suggestedAction : 'escalate'
  return {
    child: record.childSessionId,
    name,
    class: record.class as FailureClass,
    code: record.reasonCode,
    action,
    err: record.errorCode ?? 'none',
    at: options.at ?? new Date(record.at).toISOString(),
    ...(options.newReason === undefined ? {} : { newReason: options.newReason }),
  }
}

export function formatNoticeLine(fields: NoticeFields): string {
  const head = `${NOTICE_PREFIX} child=${fields.child} name=${fields.name} class=${fields.class} code=${fields.code} action=${fields.action} err=${fields.err} at=${fields.at}`
  if (fields.action !== 'new-allowed') return head
  const reason = fields.newReason !== undefined && NEW_REASON_CODES.includes(fields.newReason)
    ? fields.newReason
    : 'NOT_RESUMABLE'
  return `${head} new-reason=${reason}`
}

export function formatNotice(record: ResumeRecord, options: FormatOptions = {}): string {
  const fields = noticeFieldsOf(record, options)
  const lines: string[] = [formatNoticeLine(fields)]
  const resumeCall = `send_message({agent:"${fields.name}", message:"${(options.resumePrompt ?? '继续上次未完成的工作').replace(/"/g, '\\"')}"})`

  if (fields.action === 'continue') {
    lines.push(`续跑：${resumeCall}（同一 child session，不新开）`)
    lines.push('换模型：先 selectModel 再 send_message；候选见插件设置')
  } else if (fields.action === 'switch-model') {
    lines.push('换模型：该路由本身不可用，原路由重试无意义；插件会按能力排序挑候选（探不通的永不选）')
    lines.push(`续跑：${resumeCall}`)
  } else if (fields.action === 'new-allowed') {
    lines.push(`允许新开的前提：${fields.newReason}（原因码必须原样带入新开的说明，缺码视为违规）`)
    lines.push(`仍想续跑：${resumeCall}`)
  } else {
    lines.push('需要人工：本类失败自动重试无意义或有害（配额/鉴权/请求内容/未分类），请先排查再决定')
  }
  return lines.join('\n')
}

export interface NoticeCheck {
  readonly ok: boolean
  readonly code?: string
  readonly action?: string
  readonly hasNewReason: boolean
  readonly problems: readonly string[]
}

export function assertNoticeFormat(text: string): NoticeCheck {
  const problems: string[] = []
  const firstLine = text.split('\n', 1)[0] ?? ''
  if (!firstLine.startsWith(NOTICE_PREFIX)) problems.push(`首行必须以 ${NOTICE_PREFIX} 开头`)
  if (!NOTICE_LINE_PATTERN.test(firstLine)) {
    problems.push('首行不匹配 §7.3 的字段顺序/形态（child/name/class/code/action/err/at）')
  }
  const actionMatch = / action=(continue|switch-model|new-allowed|escalate)/.exec(firstLine)
  const action = actionMatch?.[1]
  const codeMatch = / code=(\S+)/.exec(firstLine)
  const code = codeMatch?.[1]
  const newReasonMatch = / new-reason=(\S+)/.exec(firstLine)
  const hasNewReason = newReasonMatch !== null
  if (action === 'new-allowed') {
    if (!hasNewReason) problems.push('action=new-allowed 必须带 new-reason=<ReasonCode>（P4）')
    else if (!NEW_REASON_CODES.includes(newReasonMatch[1] as ReasonCode)) {
      problems.push(`new-reason=${newReasonMatch[1]} 不在允许集合 ${NEW_REASON_CODES.join('/')}`)
    }
  }
  return {
    ok: problems.length === 0,
    ...(code === undefined ? {} : { code }),
    ...(action === undefined ? {} : { action }),
    hasNewReason,
    problems,
  }
}
