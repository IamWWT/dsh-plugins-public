window.__ModuleLoader__.load({ id: 'dsh-gateway-compaction', factory: require => {
  const React = require('react'), h = React.createElement;
  const { useState, useEffect, useSyncExternalStore, useCallback } = React;
  const {
    Switch, Button, Tag,
    IconChevronDownOutlineRegular, IconRefreshOutlineRegular,
    IconWarningTriangleOutlineRegular, IconCheckCircleOutlineRegular,
  } = require('@deepseek-ai/dsh-client-ui-primitives');
  /* FIELD_DEFINITIONS */
  const NS = 'gateway-compaction';
  const STYLE_ID = 'dsh-gateway-compaction-styles';
  const CSS = `
.dgc-root{--dgc-hairline:var(--dsw-alias-border-l2);--dgc-mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;display:flex;flex-direction:column;gap:12px;width:100%;max-width:960px;min-width:0;color:var(--dsw-alias-label-primary);font-size:14px;line-height:1.5;}
.dgc-root *,.dgc-root *::before,.dgc-root *::after{box-sizing:border-box;}
.dgc-hero{display:flex;flex-wrap:wrap;align-items:flex-start;gap:12px 16px;padding:20px;border:0.5px solid var(--dgc-hairline);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-2);}
.dgc-hero-main{display:flex;flex-direction:column;gap:8px;flex:1 1 420px;min-width:0;}
.dgc-title{margin:0;font-size:16px;line-height:24px;font-weight:600;}
.dgc-desc{margin:0;max-width:48em;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary);text-wrap:pretty;}
.dgc-badges{display:flex;flex-wrap:wrap;align-items:center;gap:6px;}
.dgc-facts{display:flex;flex-wrap:wrap;gap:4px 20px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);}
.dgc-fact{display:inline-flex;align-items:baseline;gap:6px;min-width:0;}
.dgc-fact-v{color:var(--dsw-alias-label-secondary);font-weight:500;overflow-wrap:anywhere;}
.dgc-notice{margin:0;padding:8px 10px;border-radius:var(--dsw-radius-sm);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 10%,transparent);font-size:12px;line-height:18px;color:var(--dsw-alias-state-warn-label,var(--dsw-alias-label-secondary));}
.dgc-hero-actions{display:flex;align-items:center;gap:4px;flex:0 0 auto;margin-left:auto;}
.dgc-linkbtn{border:0;background:none;padding:4px 8px;border-radius:var(--dsw-radius-sm);color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:18px;cursor:pointer;white-space:nowrap;}
@media (hover:hover){.dgc-linkbtn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}}
.dgc-linkbtn[aria-pressed="true"]{background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary);}
.dgc-linkbtn:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px;}
.dgc-section{border:0.5px solid var(--dgc-hairline);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-2);overflow:hidden;}
.dgc-section-heading{margin:0;font:inherit;}
.dgc-section-head{display:flex;align-items:center;gap:8px;width:100%;padding:14px 16px 12px;border:0;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer;}
@media (hover:hover){.dgc-section-head:hover{background:var(--dsw-alias-interactive-bg-hover);}}
.dgc-section-head:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-2px;}
.dgc-chevron{display:inline-flex;flex:none;color:var(--dsw-alias-label-tertiary);transition:transform .15s ease;}
.dgc-section[data-open="false"] .dgc-chevron{transform:rotate(-90deg);}
.dgc-section-title{font-size:14px;line-height:22px;font-weight:500;}
.dgc-section-count{margin-left:auto;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums;}
.dgc-section-summary{margin:0;padding:0 16px 12px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);text-wrap:pretty;}
.dgc-section-body{padding:0 16px 4px;border-top:0.5px solid var(--dgc-hairline);}
.dgc-section-body[hidden]{display:none;}
.dgc-row{display:flex;align-items:flex-start;gap:24px;padding:16px 0;scroll-margin-bottom:96px;}
.dgc-row + .dgc-row{border-top:0.5px solid var(--dgc-hairline);}
.dgc-row-text{display:flex;flex-direction:column;gap:4px;flex:1 1 auto;min-width:0;}
.dgc-row-head{display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 8px;}
.dgc-row-label{display:inline-flex;align-items:center;gap:6px;font-size:14px;line-height:22px;font-weight:400;color:var(--dsw-alias-label-primary);}
.dgc-dirty-dot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-business-primary);}
.dgc-danger{display:inline-flex;color:var(--dsw-alias-state-warn-primary);}
.dgc-reset{border:0;background:none;padding:0;font:inherit;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);cursor:pointer;}
@media (hover:hover){.dgc-reset:hover:not(:disabled){color:var(--dsw-alias-label-primary);text-decoration:underline;}}
.dgc-reset:disabled{cursor:default;opacity:.6;}
.dgc-reset:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px;border-radius:2px;}
.dgc-row-help{margin:0;max-width:56em;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);text-wrap:pretty;}
.dgc-row-key{margin:2px 0 0;font-family:var(--dgc-mono);font-size:11px;line-height:16px;color:var(--dsw-alias-label-caption,var(--dsw-alias-label-tertiary));overflow-wrap:anywhere;}
.dgc-row-error{margin:2px 0 0;font-size:12px;line-height:18px;color:var(--dsw-alias-state-error-primary);}
.dgc-row-control{display:flex;justify-content:flex-end;flex:0 0 240px;min-width:0;}
.dgc-row[data-wide="true"]{flex-direction:column;align-items:stretch;gap:10px;}
.dgc-row[data-wide="true"] .dgc-row-control{flex:none;width:100%;justify-content:stretch;}
.dgc-inline{display:flex;align-items:center;gap:8px;width:100%;min-width:0;}
.dgc-inline .dgc-input{flex:1 1 auto;min-width:0;}
.dgc-input{width:100%;height:34px;padding:0 12px;border:0.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:color-mix(in srgb,var(--dsw-alias-bg-layer-3) 35%,var(--dsw-alias-bg-layer-2));color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:1.5;}
.dgc-input::placeholder,.dgc-textarea::placeholder{color:color-mix(in srgb,var(--dsw-alias-label-tertiary) 70%,transparent);}
.dgc-input:focus-visible,.dgc-textarea:focus-visible{outline:none;border-color:var(--dsw-alias-state-business-primary);}
.dgc-input:disabled,.dgc-textarea:disabled{cursor:default;opacity:.6;}
.dgc-input[aria-invalid="true"],.dgc-textarea[aria-invalid="true"]{border-color:var(--dsw-alias-state-error-primary);}
.dgc-textarea{width:100%;min-height:72px;padding:8px 12px;border:0.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:color-mix(in srgb,var(--dsw-alias-bg-layer-3) 35%,var(--dsw-alias-bg-layer-2));color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:1.6;resize:vertical;}
.dgc-textarea.dgc-mono{font-family:var(--dgc-mono);font-size:12px;line-height:1.6;tab-size:2;}
.dgc-unit{flex:none;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary);white-space:nowrap;}
.dgc-savebar{position:sticky;bottom:12px;z-index:2;display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-top:4px;padding:10px 12px 10px 16px;border:0.5px solid var(--dgc-hairline);border-radius:var(--dsw-radius-lg);background:color-mix(in srgb,var(--dsw-alias-bg-layer-2) 92%,transparent);backdrop-filter:blur(16px);box-shadow:0 8px 24px color-mix(in srgb,var(--dsw-alias-bg-base) 28%,transparent);}
.dgc-savebar-status{flex:1 1 200px;min-width:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere;}
.dgc-savebar[data-state="dirty"] .dgc-savebar-status{color:var(--dsw-alias-label-primary);}
.dgc-savebar[data-state="invalid"] .dgc-savebar-status{color:var(--dsw-alias-state-error-primary);}
.dgc-savebar[data-tone="ok"] .dgc-savebar-status{color:var(--dsw-alias-state-success-primary);}
.dgc-savebar[data-tone="error"] .dgc-savebar-status{color:var(--dsw-alias-state-error-primary);}
@media (max-width:720px){
  .dgc-hero-actions{margin-left:0;}
  .dgc-row{flex-direction:column;align-items:stretch;gap:8px;}
  .dgc-row-control{flex:none;width:100%;}
}
@media (prefers-reduced-motion:reduce){.dgc-chevron{transition:none;}}
`;
  const FIELDS = GROUPS.flatMap(group => group.fields);
  const FIELD_BY_PATH = new Map(FIELDS.map(field => [field.path, field]));
  const KEY_MARK = '键：';
  const pathOf = path => path.split('.');
  const get = (object, path) => path.reduce((value, key) => value?.[key], object);
  const helpBody = text => {
    const cut = text.lastIndexOf(KEY_MARK);
    return cut === -1 ? text : text.slice(0, cut).trim();
  };
  const emptyJson = field => (field.jsonArray ? '[]' : '{}');
  function formatValue(field, value) {
    if (field.kind === 'jsonObject') return JSON.stringify(value ?? (field.jsonArray ? [] : {}), null, 2);
    if (field.kind === 'list') return (value ?? []).join(', ');
    return value === null || value === undefined ? '' : String(value);
  }
  function parseValue(field, text) {
    const raw = String(text ?? '');
    if (field.kind === 'boolean') return raw === 'true';
    if (field.kind === 'list') return raw.split(/[,，\n]/).map(item => item.trim()).filter(Boolean);
    if (field.kind === 'jsonObject') {
      let parsed;
      try { parsed = JSON.parse(raw.trim() || emptyJson(field)); }
      catch (error) { throw Error(`${field.label}：JSON 格式有误（${error.message}）。`); }
      if (field.jsonArray) {
        if (!Array.isArray(parsed)) throw Error(`${field.label}：必须是 JSON 数组。`);
        const seen = new Set();
        for (const item of parsed) {
          if (!item || typeof item !== 'object' || Array.isArray(item)) throw Error(`${field.label}：每条规则必须是 JSON 对象。`);
          const provider = typeof item.provider === 'string' ? item.provider.trim() : '';
          const model = typeof item.model === 'string' ? item.model.trim() : '';
          if (!provider || !model) throw Error(`${field.label}：每条规则都要填写 provider 与 model。`);
          const id = `${provider}/${model}`;
          if (seen.has(id)) throw Error(`${field.label}：${id} 重复出现。`);
          seen.add(id);
        }
        return parsed;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error(`${field.label}：必须是 JSON 对象。`);
      for (const [name, value] of Object.entries(parsed))
        if (!Number.isInteger(value) || value < 1024 || value > 10000000)
          throw Error(`${field.label}：${name} 的窗口必须是 1024–10000000 的整数。`);
      return parsed;
    }
    if (field.kind === 'number' || field.kind === 'optionalNumber') {
      if (field.kind === 'optionalNumber' && raw.trim() === '') return null;
      if (raw.trim() === '') throw Error(`${field.label}不能为空。`);
      const number = Number(raw);
      if (!Number.isFinite(number)) throw Error(`${field.label}必须是数字。`);
      const decimals = field.step === 'any';
      if (!decimals && !Number.isInteger(number)) throw Error(`${field.label}必须是整数。`);
      const unit = field.unit ? ` ${field.unit}` : '';
      if (field.min !== undefined && number < field.min) throw Error(`${field.label}不能小于 ${field.min}${unit}。`);
      if (field.max !== undefined && number > field.max) throw Error(`${field.label}不能大于 ${field.max}${unit}。`);
      return number;
    }
    return raw;
  }
  function Card({ scope }) {
    const snapshot = useSyncExternalStore(useCallback(fn => scope.subscribe(fn), [scope]), useCallback(() => scope.getSnapshot(), [scope]));
    const [edits, setEdits] = useState({});
    const [revision, setRevision] = useState(null);
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState(null);
    const [showKeys, setShowKeys] = useState(false);
    const [open, setOpen] = useState(() => Object.fromEntries(GROUPS.map(group => [group.id, group.tier === '常用'])));
    const writable = snapshot.writable !== false;
    const value = snapshot.value ?? {};
    const readText = field => Object.hasOwn(edits, field.path) ? edits[field.path] : formatValue(field, get(value, pathOf(field.path)));
    const rows = new Map(FIELDS.map(field => {
      const saved = formatValue(field, get(value, pathOf(field.path)));
      const text = Object.hasOwn(edits, field.path) ? edits[field.path] : saved;
      let error = '', parsed;
      try { parsed = parseValue(field, text); } catch (failure) { error = failure.message; }
      return [field.path, {
        field, text, error, parsed, dirty: text !== saved,
        offDefault: field.default !== undefined && text !== formatValue(field, field.default),
      }];
    }));
    const dirtyRows = [...rows.values()].filter(row => row.dirty);
    const invalidRows = dirtyRows.filter(row => row.error);
    const dirtyCount = dirtyRows.length;
    useEffect(() => {
      if (!message || message.tone !== 'ok') return undefined;
      const timer = setTimeout(() => setMessage(null), 4000);
      return () => clearTimeout(timer);
    }, [message]);
    const stage = (path, text) => {
      if (revision === null) setRevision(snapshot.revision);
      setEdits(previous => ({ ...previous, [path]: text }));
      setMessage(null);
    };
    const effective = path => {
      const field = FIELD_BY_PATH.get(path);
      return String(Object.hasOwn(edits, path) ? edits[path] : formatValue(field, get(value, pathOf(path)))).trim();
    };
    const resetToDefault = field => stage(field.path, formatValue(field, field.default));
    const discard = () => { setEdits({}); setRevision(null); setMessage({ tone: 'ok', text: '已放弃未保存的更改，页面显示当前生效的配置。' }); };
    function checkPair(prefix, keys) {
      if (!keys.some(key => Object.hasOwn(edits, `${prefix}.${key}`))) return;
      const pair = keys.map(key => effective(`${prefix}.${key}`));
      if (Boolean(pair[0]) !== Boolean(pair[1])) throw Error('摘要 provider 与 model 必须同时填写或同时留空。');
    }
    async function save() {
      if (!writable) { setMessage({ tone: 'error', text: '配置暂不可写，请等待宿主连接恢复后再保存。' }); return; }
      if (saving) return;
      if (!dirtyCount) { setMessage({ tone: 'ok', text: '没有待保存的更改。' }); return; }
      if (invalidRows.length) { setMessage({ tone: 'error', text: `有 ${invalidRows.length} 项输入需要修正，修正后才能保存。` }); return; }
      try {
        const ops = dirtyRows.map(({ field, parsed }) => {
          const path = pathOf(field.path);
          return parsed === null && field.path !== 'sampling.temperature' ? { op: 'unset', path } : { op: 'set', path, value: parsed };
        });
        checkPair('summaryRoute', ['provider', 'model']);
        checkPair('autoCompaction', ['summarizationProvider', 'summarizationModel']);
        setSaving(true);
        let timer;
        try {
          const accepted = await Promise.race([
            scope.mutate(ops, revision ?? snapshot.revision),
            new Promise((_, reject) => { timer = setTimeout(() => reject(Error('保存等待超时；请重新打开配置页确认宿主是否已接受。')), 15000); }),
          ]);
          if (accepted === false) throw Error('宿主未接受保存（参数校验或版本冲突）。编辑内容已保留，请重新打开配置页核对。');
          setEdits({}); setRevision(null); setMessage({ tone: 'ok', text: '已保存，新的压缩任务会立即使用这份配置。' });
        } finally { clearTimeout(timer); }
      } catch (error) {
        setMessage({ tone: 'error', text: error.message });
      } finally { setSaving(false); }
    }
    const modelLabel = () => {
      const routed = effective('summaryRoute.model');
      if (routed) return `${effective('summaryRoute.provider')}/${routed}`;
      const fallback = effective('autoCompaction.summarizationModel');
      return fallback ? `${effective('autoCompaction.summarizationProvider')}/${fallback}` : '跟随会话模型';
    };
    function badges() {
      const items = [value.enabled === false ? h(Tag, { key: 'enabled', tone: 'quiet' }, '压缩已关闭') : h(Tag, { key: 'enabled', tone: 'success' }, '压缩已启用')];
      const models = effective('models');
      if (value.matchAll === false) items.push(h(Tag, { key: 'scope', tone: 'neutral' }, models ? `仅 ${models.split(',').filter(Boolean).length} 个模型` : '未指定模型'));
      else items.push(h(Tag, { key: 'scope', tone: 'neutral' }, '全部模型'));
      if (!writable) items.push(h(Tag, { key: 'readonly', tone: 'warning' }, '配置只读'));
      if (invalidRows.length) items.push(h(Tag, { key: 'invalid', tone: 'danger' }, `${invalidRows.length} 项需修正`));
      else if (dirtyCount) items.push(h(Tag, { key: 'dirty', tone: 'warning' }, `${dirtyCount} 项待保存`));
      return items;
    }
    function hero() {
      return h('header', { className: 'dgc-hero' },
        h('div', { className: 'dgc-hero-main' },
          h('h2', { className: 'dgc-title' }, '上下文压缩'),
          h('p', { className: 'dgc-desc' }, '会话接近模型窗口时，用结构化摘要替换较早的对话；原始会话日志始终保留，普通对话不受影响。'),
          h('div', { className: 'dgc-badges' }, ...badges()),
          h('div', { className: 'dgc-facts' },
            h('span', { className: 'dgc-fact' }, '摘要模型', h('span', { className: 'dgc-fact-v' }, modelLabel())),
            h('span', { className: 'dgc-fact' }, '摘要预算', h('span', { className: 'dgc-fact-v' }, `${effective('maxTokensFloor') || '—'} tokens`)),
            h('span', { className: 'dgc-fact' }, '网关间隔', h('span', { className: 'dgc-fact-v' }, `${effective('chunking.betweenCallsMs') || '0'} ms`))),
          writable ? null : h('p', { className: 'dgc-notice', role: 'status' }, '宿主还没有提供可写配置，页面暂时只读；这通常发生在插件 Host 未启用或连接中断时。'),
        ),
        h('div', { className: 'dgc-hero-actions' },
          h('button', { type: 'button', className: 'dgc-linkbtn', 'aria-pressed': showKeys, onClick: () => setShowKeys(shown => !shown) }, showKeys ? '隐藏配置键' : '显示配置键'),
          h('button', { type: 'button', className: 'dgc-linkbtn', onClick: () => {
            const allOpen = GROUPS.every(group => open[group.id]);
            setOpen(Object.fromEntries(GROUPS.map(group => [group.id, !allOpen])));
          } }, GROUPS.every(group => open[group.id]) ? '收起全部' : '展开全部'),
        ),
      );
    }
    function control(field, state, id, described, disabled) {
      const invalid = state.error ? true : undefined;
      if (field.kind === 'boolean')
        return h(Switch, { checked: state.text === 'true', onChange: next => stage(field.path, String(next)), label: field.label, disabled });
      if (field.kind === 'multiline' || field.kind === 'jsonObject')
        return h('textarea', {
          id, className: field.kind === 'jsonObject' ? 'dgc-textarea dgc-mono' : 'dgc-textarea',
          rows: field.rows ?? (field.kind === 'jsonObject' ? 6 : 5), spellCheck: field.kind === 'multiline',
          value: state.text, placeholder: field.placeholder ?? '', disabled,
          'aria-invalid': invalid, 'aria-describedby': described,
          onChange: event => stage(field.path, event.target.value),
        });
      const numeric = field.kind === 'number' || field.kind === 'optionalNumber';
      return h('div', { className: 'dgc-inline' },
        h('input', {
          id, className: 'dgc-input', value: state.text, disabled,
          type: numeric ? 'number' : 'text', inputMode: numeric ? 'decimal' : undefined,
          min: numeric ? field.min : undefined, max: numeric ? field.max : undefined,
          step: numeric ? field.step ?? 1 : undefined,
          placeholder: numeric && field.kind === 'optionalNumber' ? '留空' : field.placeholder ?? '',
          list: !numeric && field.options ? `${id}-options` : undefined,
          'aria-invalid': invalid, 'aria-describedby': described,
          onChange: event => stage(field.path, event.target.value),
        }),
        !numeric && field.options ? h('datalist', { id: `${id}-options` }, ...field.options.filter(Boolean).map(option => h('option', { key: option, value: option }))) : null,
        numeric && field.unit ? h('span', { className: 'dgc-unit' }, field.unit) : null,
      );
    }
    function row(field) {
      const state = rows.get(field.path);
      const id = `dgc-${field.path.replace(/\./g, '-')}`;
      const helpId = `${id}-help`, errorId = `${id}-error`;
      const described = [helpId, state.error ? errorId : ''].filter(Boolean).join(' ');
      const disabled = saving || !writable;
      const wide = field.kind === 'multiline' || field.kind === 'jsonObject';
      const label = field.kind === 'boolean'
        ? h('span', { className: 'dgc-row-label' },
          state.dirty ? h('span', { className: 'dgc-dirty-dot', 'aria-hidden': 'true' }) : null,
          field.label,
          field.danger ? h('span', { className: 'dgc-danger', title: '破坏性设置' }, h(IconWarningTriangleOutlineRegular, { size: 12 })) : null)
        : h('label', { className: 'dgc-row-label', htmlFor: id },
          state.dirty ? h('span', { className: 'dgc-dirty-dot', 'aria-hidden': 'true' }) : null,
          field.label,
          field.danger ? h('span', { className: 'dgc-danger', title: '破坏性设置' }, h(IconWarningTriangleOutlineRegular, { size: 12 })) : null);
      return h('div', { key: field.path, className: 'dgc-row', 'data-wide': wide ? 'true' : 'false', 'data-dirty': state.dirty ? 'true' : 'false' },
        h('div', { className: 'dgc-row-text' },
          h('div', { className: 'dgc-row-head' }, label,
            state.offDefault ? h('button', { type: 'button', className: 'dgc-reset', disabled, onClick: () => resetToDefault(field) }, '恢复默认') : null),
          h('p', { className: 'dgc-row-help', id: helpId }, helpBody(field.help)),
          showKeys ? h('p', { className: 'dgc-row-key' }, field.path) : null,
          state.error ? h('p', { className: 'dgc-row-error', id: errorId, role: 'alert' }, state.error) : null),
        h('div', { className: 'dgc-row-control' }, control(field, state, id, described, disabled)));
    }
    function section(group) {
      const expanded = open[group.id] !== false;
      const panelId = `dgc-panel-${group.id}`, headId = `dgc-head-${group.id}`;
      return h('section', { key: group.id, className: 'dgc-section', 'data-open': expanded ? 'true' : 'false' },
        h('h3', { className: 'dgc-section-heading' },
          h('button', {
            type: 'button', id: headId, className: 'dgc-section-head',
            'aria-expanded': expanded, 'aria-controls': panelId,
            onClick: () => setOpen(previous => ({ ...previous, [group.id]: !expanded })),
          },
            h('span', { className: 'dgc-chevron', 'aria-hidden': 'true' }, h(IconChevronDownOutlineRegular, { size: 16 })),
            h('span', { className: 'dgc-section-title' }, group.title),
            h(Tag, { tone: group.tier === '常用' ? 'info' : 'quiet' }, group.tier),
            h('span', { className: 'dgc-section-count' }, `${group.fields.length} 项`))),
        h('p', { className: 'dgc-section-summary' }, group.summary),
        h('div', { className: 'dgc-section-body', id: panelId, role: 'region', 'aria-labelledby': headId, hidden: !expanded }, group.fields.map(row)));
    }
    function savebar() {
      const failure = message && message.tone === 'error' ? message.text : '';
      const status = saving ? '正在保存…'
        : failure || (invalidRows.length ? `有 ${invalidRows.length} 项输入需要修正`
        : dirtyCount ? `${dirtyCount} 项未保存`
        : message ? message.text
        : '所有更改已保存');
      const tone = message && !saving ? message.tone : undefined;
      return h('div', {
        className: 'dgc-savebar',
        'data-state': invalidRows.length || failure ? 'invalid' : dirtyCount ? 'dirty' : 'clean',
        'data-tone': tone,
      },
        h('span', { className: 'dgc-savebar-status', role: 'status', 'aria-live': tone === 'error' ? 'assertive' : 'polite' }, status),
        h(Button, { variant: 'ghost', size: 'sm', disabled: !dirtyCount || saving, onClick: discard, icon: h(IconRefreshOutlineRegular, { size: 14 }) }, '放弃更改'),
        h(Button, { variant: 'primary', size: 'sm', disabled: !dirtyCount || Boolean(invalidRows.length) || saving || !writable, onClick: save, icon: saving ? null : h(IconCheckCircleOutlineRegular, { size: 14 }) }, saving ? '正在保存…' : '保存配置'));
    }
    const showBar = saving || dirtyCount > 0 || invalidRows.length > 0 || Boolean(message);
    return h('div', { className: 'dgc-root' }, hero(), ...GROUPS.map(section), showBar ? savebar() : null);
  }
  return { inject: ['slots', 'configForms'], apply(ctx) {
    const doc = globalThis.document;
    if (doc && !doc.getElementById(STYLE_ID)) {
      const style = doc.createElement('style');
      style.id = STYLE_ID; style.textContent = CSS; doc.head.appendChild(style);
    }
    ctx.effect(() => () => { globalThis.document?.getElementById(STYLE_ID)?.remove(); }, 'gateway-compaction: styles');
    const scope = ctx.configForms.get(NS);
    ctx.effect(() => ctx.configForms.whileServed([NS], () => ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register(
      { name: 'plugins.bundle.config', key: 'dsh-gateway-compaction' },
      props => props?.view === 'page' ? h(Card, { scope }) : null))), 'gateway-compaction: configuration page');
  } };
} });
