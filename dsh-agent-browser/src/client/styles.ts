
export const PANEL_CSS = `
[data-dsh-agent-browser] .ab-root {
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
[data-dsh-agent-browser] .ab-head { display: flex; align-items: center; gap: 8px; min-width: 0; }
[data-dsh-agent-browser] .ab-dot {
  flex: 0 0 auto; width: 8px; height: 8px; border-radius: 50%;
  background: var(--dsw-alias-label-tertiary);
}
[data-dsh-agent-browser] .ab-dot[data-tone="live"] { background: var(--dsw-alias-state-success-primary); }
[data-dsh-agent-browser] .ab-title {
  flex: 1 1 auto; min-width: 0; font-weight: 600;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
[data-dsh-agent-browser] .ab-badge {
  flex: 0 0 auto; font-size: 11px; padding: 1px 6px; border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-l2); color: var(--dsw-alias-label-secondary);
}
[data-dsh-agent-browser] .ab-badge[data-tone="live"] {
  color: var(--dsw-alias-state-success-primary); border-color: var(--dsw-alias-state-success-primary);
}
[data-dsh-agent-browser] .ab-url {
  font-size: 12px; color: var(--dsw-alias-label-secondary);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
/* 多标签页签条（0.2.0）：只在 state.tabs 多于一个页时出现，单页签视觉与 0.1.5 完全一致。 */
[data-dsh-agent-browser] .ab-tabs {
  display: flex; gap: 6px; overflow-x: auto; padding-bottom: 2px;
}
[data-dsh-agent-browser] .ab-tab {
  flex: 0 0 auto; max-width: 180px; padding: 2px 8px; border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-secondary); font: inherit; font-size: 11px; cursor: pointer;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
[data-dsh-agent-browser] .ab-tab:hover { background: var(--dsw-alias-interactive-bg-hover); }
[data-dsh-agent-browser] .ab-tab[data-selected="true"] {
  color: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-interactive-border-focus);
  background: var(--dsw-alias-bg-layer-2);
}
[data-dsh-agent-browser] .ab-meta {
  display: flex; justify-content: space-between; gap: 8px;
  font-size: 11px; color: var(--dsw-alias-label-caption);
}
[data-dsh-agent-browser] .ab-error,
[data-dsh-agent-browser] .ab-warn {
  font-size: 12px; padding: 6px 8px; border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2);
}
[data-dsh-agent-browser] .ab-error { color: var(--dsw-alias-state-error-primary); }
[data-dsh-agent-browser] .ab-warn { color: var(--dsw-alias-state-warn-label); }
[data-dsh-agent-browser] .ab-shot {
  flex: 1 1 auto; min-height: 120px; overflow: auto;
  border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; background: var(--dsw-alias-bg-layer-2);
}
[data-dsh-agent-browser] .ab-img { display: block; width: 100%; height: auto; }
[data-dsh-agent-browser] .ab-empty {
  display: flex; flex-direction: column; gap: 6px; padding: 14px;
  font-size: 12px; color: var(--dsw-alias-label-tertiary);
}
[data-dsh-agent-browser] .ab-btn {
  align-self: flex-start; margin-top: 6px; padding: 3px 10px; border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; cursor: pointer;
}
[data-dsh-agent-browser] .ab-btn:hover { background: var(--dsw-alias-interactive-bg-hover); }
[data-dsh-agent-browser] .ab-foot {
  display: flex; flex-wrap: wrap; gap: 4px 12px;
  font-size: 11px; color: var(--dsw-alias-label-caption);
}
[data-dsh-agent-browser] .ab-banner {
  position: fixed; right: 16px; bottom: 16px; z-index: 2147483000;
  max-width: 380px; padding: 10px 12px; border-radius: 8px;
  border: 1px solid var(--dsw-alias-state-warn-primary);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font-size: 12px; line-height: 1.55;
  box-shadow: 0 6px 20px var(--dsw-alias-bg-mask-1);
}
[data-dsh-agent-browser] .ab-banner-head { font-weight: 600; color: var(--dsw-alias-state-warn-label); }
[data-dsh-agent-browser] .ab-banner-close {
  margin-top: 6px; padding: 2px 8px; border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-l2); background: transparent;
  color: var(--dsw-alias-label-secondary); font: inherit; font-size: 11px; cursor: pointer;
}
`

export function installStyles(): () => void {
  if (typeof document === 'undefined') return () => undefined
  removeStylesNow()
  const style = document.createElement('style')
  style.setAttribute('data-dsh-agent-browser', 'style')
  style.textContent = PANEL_CSS
  document.head.appendChild(style)
  return () => { style.remove() }
}

function removeStylesNow(): void {
  for (const node of Array.from(document.querySelectorAll('style[data-dsh-agent-browser="style"]'))) node.remove()
}
