import { useEffect, useState } from 'react'
import type { JSX } from 'react'

export interface SettingsFormLike {
  getSnapshot(): {
    readonly status: string
    readonly value?: Record<string, unknown>
    readonly writable: boolean
  }
  subscribe(listener: () => void): () => void
  mutate(
    ops: readonly { readonly op: 'set' | 'unset'; readonly path: readonly string[]; readonly value?: unknown }[],
    expectedRevision?: number,
  ): Promise<boolean>
}

export interface ConfigCardProps {
  readonly view?: 'page' | 'summary'
  readonly form?: SettingsFormLike
}

interface FieldMeta {
  readonly key: string
  readonly kind: 'bool' | 'num' | 'text'
  readonly label: string
  readonly hint: string
  readonly min?: number
  readonly max?: number
  readonly step?: number
}

const GROUPS: readonly { readonly id: string; readonly title: string; readonly hint: string; readonly fields: readonly FieldMeta[] }[] = [
  {
    id: 'switch',
    title: '总开关与自动动作',
    hint: '关掉总开关 = 不订阅事件、不写台账、不注册续跑工具（秒级回滚通道）',
    fields: [
      { key: 'enabled', kind: 'bool', label: '启用插件', hint: '总闸：关 = 插件完全静默' },
      { key: 'autoResume', kind: 'bool', label: '瞬态失败自动续跑', hint: '只对 429/并发/传输中断/输出上限/崩溃收尾生效；关 = 只提示父会话' },
      { key: 'autoSwitchModel', kind: 'bool', label: '允许自动换模型', hint: '候选 = 宿主 llm 目录 ∩ 已注册 provider；探不通的永不选' },
      { key: 'sweepOnStartup', kind: 'bool', label: '启动重建待续清单', hint: '从最近 N 天会话日志重建内存台账（台账本身不落盘）' },
    ],
  },
  {
    id: 'guard',
    title: '护栏（退避 / 上限 / 并发）',
    hint: '三条护栏：退避、连续失败上限、每树并发上限',
    fields: [
      { key: 'sameFailureLimit', kind: 'num', label: '连续失败上限', hint: '同一子代理连续续跑失败多少次后才允许新开（默认 5）', min: 1, max: 50, step: 1 },
      { key: 'maxResumeAttempts', kind: 'num', label: '单条记录尝试上限', hint: '单条失败记录最多续跑几次（默认 5）', min: 1, max: 50, step: 1 },
      { key: 'backoffBaseMs', kind: 'num', label: '退避基数（ms）', hint: '容量/阻塞类失败的退避基数（指数增长）', min: 1000, max: 3600000, step: 1000 },
      { key: 'backoffMaxMs', kind: 'num', label: '退避封顶（ms）', hint: '退避最长等多久', min: 1000, max: 86400000, step: 1000 },
      { key: 'perTreeConcurrency', kind: 'num', label: '每树并发上限', hint: '同一棵 subagent 树同时进行中的续跑投递数', min: 1, max: 32, step: 1 },
      { key: 'holdTtlMs', kind: 'num', label: '抑制时长（ms）', hint: '同一失败点「先放着」多久不打扰（默认 6 小时）', min: 60000, max: 604800000, step: 60000 },
    ],
  },
  {
    id: 'model',
    title: '换模型与探测',
    hint: '候选集来自宿主目录；这里只调探测与排序口径',
    fields: [
      { key: 'probeTtlMs', kind: 'num', label: '探测缓存 TTL（ms）', hint: '健康探测结果缓存多久（默认 5 分钟）', min: 1000, max: 86400000, step: 1000 },
      { key: 'probeTimeoutMs', kind: 'num', label: '单次探测超时（ms）', hint: '一次探测最多等多久', min: 200, max: 60000, step: 100 },
      { key: 'candidateLimit', kind: 'num', label: '候选上限', hint: '单次最多考察多少个候选模型', min: 1, max: 64, step: 1 },
      { key: 'rankWeights', kind: 'text', label: '排序权重', hint: 'context=0.4,tools=0.25,reasoning=0.2,cost=0.15' },
      { key: 'modelAllowlist', kind: 'text', label: '候选白名单（有序）', hint: 'provider/model,...；留空 = 用宿主目录全集' },
      { key: 'costTiers', kind: 'text', label: '成本档位', hint: 'provider/model=1,...（1 = 最便宜；未声明按中间值）' },
      { key: 'modelToolSupport', kind: 'text', label: '工具能力声明', hint: 'provider/model=tools,...（宿主无工具能力元数据；未声明按未知）' },
    ],
  },
  {
    id: 'rebuild',
    title: '启动重建与文案',
    hint: '重建窗口与续跑指令',
    fields: [
      { key: 'rebuildWindowDays', kind: 'num', label: '重建窗口（天）', hint: '扫最近多少天的子会话日志（默认 7）', min: 1, max: 90, step: 1 },
      { key: 'rebuildStartupDelayMs', kind: 'num', label: '重建延迟（ms）', hint: '启动后延迟多久开始扫，避开启动风暴', min: 0, max: 600000, step: 500 },
      { key: 'rebuildMaxSessions', kind: 'num', label: '单轮最多扫', hint: '一次重建最多观察多少个会话', min: 1, max: 5000, step: 1 },
      { key: 'resumePrompt', kind: 'text', label: '续跑指令', hint: '投给子会话的续跑正文（省略时用它）' },
      { key: 'notifyChannel', kind: 'text', label: '通知通道（预留）', hint: '交给通知插件；本期不消费' },
    ],
  },
]

function fieldValue(value: Record<string, unknown> | undefined, key: string): unknown {
  return value?.[key]
}

function fmt(value: unknown): string {
  if (typeof value === 'boolean') return value ? '开' : '关'
  if (value === undefined || value === null || value === '') return '（空）'
  return String(value)
}

export function ConfigCard({ view, form }: ConfigCardProps): JSX.Element {
  const [, force] = useState(0)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  useEffect(() => form?.subscribe(() => force(x => x + 1)), [form])

  const snap = form?.getSnapshot()
  const ready = snap?.status === 'ready'
  const writable = ready && snap?.writable === true
  const values = ready ? snap?.value : undefined

  const change = async (key: string, value?: unknown, unset = false): Promise<void> => {
    if (form === undefined || !writable) return
    try {
      const ok = await form.mutate([{ op: unset ? 'unset' : 'set', path: [key], ...(unset ? {} : { value }) }])
      if (!ok) throw new Error('Host 没有接受这次修改，请刷新后重试')
      setError('')
      setSaved('已保存')
    } catch (e) {
      setSaved('')
      setError(`保存失败：${e instanceof Error ? e.message : String(e)}`)
    }
  }

  if (view === 'summary') {
    return (
      <span className="dsr-summary">
        {`自动续跑 ${fmt(fieldValue(values, 'autoResume'))} · 自动换模型 ${fmt(fieldValue(values, 'autoSwitchModel'))}`}
      </span>
    )
  }

  return (
    <div className="dsr-card">
      <div className="dsr-head">
        <strong>子代理续跑</strong>
        <span className="dsr-label">{writable ? '修改后即时保存' : (ready ? '当前只读' : '正在读取设置…')}</span>
        <span className="dsr-label" role="status">{saved}</span>
      </div>
      {error !== '' && <p className="dsr-error" role="alert">{error}</p>}
      {GROUPS.map(group => (
        <section className="dsr-group" key={group.id}>
          <h3>{group.title}</h3>
          <p className="dsr-label">{group.hint}</p>
          {group.fields.map((field) => {
            const id = `dsr-${field.key}`
            const value = fieldValue(values, field.key)
            return (
              <div className="dsr-field" key={field.key}>
                <label htmlFor={id}>{field.label}</label>
                {field.kind === 'bool'
                  ? (
                    <input
                      id={id}
                      type="checkbox"
                      checked={value === true}
                      disabled={!writable}
                      aria-describedby={`${id}-hint`}
                      onChange={e => void change(field.key, e.target.checked)}
                    />
                  )
                  : field.kind === 'num'
                    ? (
                      <input
                        id={id}
                        type="number"
                        min={field.min}
                        max={field.max}
                        step={field.step}
                        value={typeof value === 'number' ? value : ''}
                        disabled={!writable}
                        aria-describedby={`${id}-hint`}
                        onChange={(e) => {
                          const n = e.target.valueAsNumber
                          if (Number.isFinite(n) && e.target.validity.valid) void change(field.key, n)
                        }}
                      />
                    )
                    : (
                      <textarea
                        id={id}
                        rows={value !== undefined && String(value).length > 60 ? 3 : 2}
                        value={typeof value === 'string' ? value : ''}
                        disabled={!writable}
                        aria-describedby={`${id}-hint`}
                        onChange={e => void change(field.key, e.target.value)}
                      />
                    )}
                <small className="dsr-label" id={`${id}-hint`}>{field.hint}</small>
                <button type="button" className="dsr-btn" disabled={!writable} onClick={() => void change(field.key, undefined, true)}>
                  恢复默认
                </button>
              </div>
            )
          })}
        </section>
      ))}
    </div>
  )
}
