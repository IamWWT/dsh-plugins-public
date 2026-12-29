export const PANEL_CSS = `
[data-dsh-agent-status] .as-root {
  display: flex;
  flex-direction: column;
  gap: 8px;
  height: 100%;
  min-height: 0;
  padding: 10px;
  box-sizing: border-box;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 1.45;
  overflow: hidden;
}
[data-dsh-agent-status] .as-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
[data-dsh-agent-status] .as-dot {
  flex: 0 0 auto;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--dsw-alias-label-tertiary);
}
[data-dsh-agent-status] .as-dot[data-tone="live"] {
  background: var(--dsw-alias-state-success-primary);
}
[data-dsh-agent-status] .as-title {
  flex: 1 1 auto;
  min-width: 0;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
[data-dsh-agent-status] .as-badge {
  flex: 0 0 auto;
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-l2);
  color: var(--dsw-alias-label-secondary);
  font-variant-numeric: tabular-nums;
}
[data-dsh-agent-status] .as-badge[data-tone="live"] {
  color: var(--dsw-alias-state-success-primary);
  border-color: var(--dsw-alias-state-success-primary);
}
[data-dsh-agent-status] .as-btn {
  flex: 0 0 auto;
  font: inherit;
  font-size: 12px;
  padding: 2px 8px;
  border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-l2);
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
}
[data-dsh-agent-status] .as-btn:hover {
  color: var(--dsw-alias-label-primary);
  border-color: var(--dsw-alias-border-l1);
}
[data-dsh-agent-status] .as-error {
  padding: 6px 8px;
  border-radius: 6px;
  font-size: 12px;
  color: var(--dsw-alias-state-danger-primary);
  border: 1px solid var(--dsw-alias-state-danger-primary);
}
[data-dsh-agent-status] .as-list {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
[data-dsh-agent-status] .as-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 6px 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
[data-dsh-agent-status] .as-row:hover {
  background: var(--dsw-alias-bg-l2);
}
[data-dsh-agent-status] .as-row-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dsw-alias-label-tertiary);
}
[data-dsh-agent-status] .as-row[data-status="running"] .as-row-dot {
  background: var(--dsw-alias-state-success-primary);
}
[data-dsh-agent-status] .as-row-main {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
[data-dsh-agent-status] .as-row-name {
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
[data-dsh-agent-status] .as-row-sub {
  font-size: 11px;
  color: var(--dsw-alias-label-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
[data-dsh-agent-status] .as-row-time {
  flex: 0 0 auto;
  font-size: 11px;
  color: var(--dsw-alias-label-secondary);
  font-variant-numeric: tabular-nums;
}
[data-dsh-agent-status] .as-empty {
  padding: 10px 8px;
  font-size: 12px;
  color: var(--dsw-alias-label-secondary);
}
[data-dsh-agent-status] .as-foot {
  flex: 0 0 auto;
  font-size: 11px;
  color: var(--dsw-alias-label-tertiary);
}

/* ── 会话面板「Agent 总览」小节（内核 ui-session-panel 的 section 插槽）────
   本节不带自己的外框：小节标题、悬停与拖拽由内核统一画，这里只排内容。 */
[data-agent-overview].ao-root {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  font-size: 12px;
  line-height: 1.35;
  color: var(--dsw-alias-label-primary);
}
[data-agent-overview] .ao-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px;
  padding: 0 8px 4px;
  color: var(--dsw-alias-label-secondary);
  font-variant-numeric: tabular-nums;
}
[data-agent-overview] .ao-summary-live {
  font-size: 15px;
  font-weight: 600;
  line-height: 1.1;
  color: var(--dsw-alias-label-primary);
}
[data-agent-overview] .ao-summary[data-tone="live"] .ao-summary-live {
  color: var(--dsw-alias-state-success-primary);
}
[data-agent-overview] .ao-summary-word {
  color: var(--dsw-alias-label-primary);
}
[data-agent-overview] .ao-sep {
  color: var(--dsw-alias-label-tertiary);
}
[data-agent-overview] .ao-list {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
[data-agent-overview] .ao-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 3px 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
[data-agent-overview] .ao-row:hover {
  background: var(--dsw-alias-bg-l2);
}
[data-agent-overview] .ao-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dsw-alias-label-tertiary);
}
[data-agent-overview] .ao-row[data-status="running"] .ao-dot {
  background: var(--dsw-alias-state-success-primary);
}
[data-agent-overview] .ao-main {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-width: 0;
}
[data-agent-overview] .ao-line {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
[data-agent-overview] .ao-name {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  color: var(--dsw-alias-label-primary);
}
[data-agent-overview] .ao-tag {
  flex: 0 0 auto;
  padding: 0 4px;
  border: 1px solid var(--dsw-alias-state-success-primary);
  border-radius: 4px;
  font-size: 10px;
  line-height: 14px;
  color: var(--dsw-alias-state-success-primary);
}
[data-agent-overview] .ao-sub {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: 11px;
  color: var(--dsw-alias-label-secondary);
}
[data-agent-overview] .ao-time {
  flex: 0 0 auto;
  font-size: 11px;
  color: var(--dsw-alias-label-tertiary);
  font-variant-numeric: tabular-nums;
}
[data-agent-overview] .ao-empty {
  padding: 4px 8px;
  font-size: 11px;
  color: var(--dsw-alias-label-secondary);
}
[data-agent-overview] .ao-error {
  padding: 4px 8px;
  font-size: 11px;
  color: var(--dsw-alias-state-danger-primary);
}
[data-agent-overview].ao-actions {
  font-size: 11px;
  color: var(--dsw-alias-label-tertiary);
  font-variant-numeric: tabular-nums;
}
[data-agent-overview].ao-actions[data-tone="live"] {
  color: var(--dsw-alias-state-success-primary);
}
`

export function installStyles(): () => void {
  if (typeof document === 'undefined') return () => undefined
  const style = document.createElement('style')
  style.setAttribute('data-dsh-agent-status', 'styles')
  style.textContent = PANEL_CSS
  document.head.appendChild(style)
  return () => { style.remove() }
}
