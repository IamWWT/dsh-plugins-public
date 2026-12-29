import type { ReasonCode, ResumeRecord } from '../shared/contracts.ts'
import { NEW_REASON_CODES } from '../shared/contracts.ts'

export interface NewChildDecision {
  readonly allowed: boolean
  readonly reasonCode?: ReasonCode
  readonly why: string
}

export interface NewChildReasonCheck {
  readonly ok: boolean
  readonly code?: ReasonCode
  readonly problems: readonly string[]
}

const NEW_REASON_PATTERN = /new-reason=([A-Z_]+)/

export function assertNewChildReason(text?: string): NewChildReasonCheck {
  const source = (text ?? '').trim()
  if (source === '') {
    return { ok: false, problems: ['缺 new-reason=：新开必须写原因码（P4，缺码视为违规）'] }
  }
  const match = NEW_REASON_PATTERN.exec(source)
  if (match === null) {
    return { ok: false, problems: ['缺 new-reason=<ReasonCode>：新开必须写原因码（P4，缺码视为违规）'] }
  }
  const code = match[1] as ReasonCode
  if (!NEW_REASON_CODES.includes(code)) {
    return {
      ok: false,
      code,
      problems: [`new-reason=${code} 不在允许集合 ${NEW_REASON_CODES.join('/')}（§7.3）`],
    }
  }
  return { ok: true, code, problems: [] }
}

export function decideNewChild(input: {
  readonly record: ResumeRecord
  readonly streak: number
  readonly sameFailureLimit: number
}): NewChildDecision {
  const { record, streak, sameFailureLimit } = input
  if (record.reasonCode === 'NOT_RESUMABLE') {
    return { allowed: true, reasonCode: 'NOT_RESUMABLE', why: '会话没有可续状态（one-shot/日志损坏/无投影），只能新开' }
  }
  if (record.reasonCode === 'CONTEXT_UNRECOVERABLE') {
    return {
      allowed: true,
      reasonCode: 'CONTEXT_UNRECOVERABLE',
      why: '上下文窗口已打满，原样重放必再失败；压缩后再续 或 允许新开',
    }
  }
  if (record.reasonCode === 'TURN_BUDGET_EXCEEDED') {
    return { allowed: true, reasonCode: 'TURN_BUDGET_EXCEEDED', why: '续跑次数已耗尽（台账已记），允许新开' }
  }
  const limit = Number.isFinite(sameFailureLimit) && sameFailureLimit > 0 ? sameFailureLimit : 5
  if (Number.isFinite(streak) && streak >= limit) {
    return {
      allowed: true,
      reasonCode: 'TURN_BUDGET_EXCEEDED',
      why: `同一失败原因连续 ${streak} 次（上限 ${limit}，P3）→ 允许新开，原因码 TURN_BUDGET_EXCEEDED`,
    }
  }
  return {
    allowed: false,
    why: `连续失败 ${Number.isFinite(streak) ? streak : 0}/${limit} 次，未到「允许新开」阈值；先原会话续跑`,
  }
}

export function newChildDirective(childSessionId: string, code: ReasonCode): string {
  return [
    `允许新开子代理：原 child=${childSessionId} 已不可续/已耗尽续跑预算。`,
    `新开必须在说明里原样写入 new-reason=${code}（P4：缺码视为违规，可被 assertNewChildReason 机检）。`,
  ].join('\n')
}
