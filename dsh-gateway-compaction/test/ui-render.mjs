import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { DEFAULTS } from '../native-compaction.js';

const dom = new JSDOM('<!doctype html><html><head></head><body><div id="root"></div></body></html>', { url: 'http://localhost/' });
globalThis.window = dom.window;
globalThis.document = dom.window.document;
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { createElement, act } = await import('react');
const { createRoot } = await import('react-dom/client');

const primitives = {
  Switch: ({ checked, onChange, label, disabled }) => createElement('button', {
    type: 'button', role: 'switch', 'aria-checked': checked, 'aria-label': label, disabled,
    onClick: () => onChange(!checked),
  }),
  Button: ({ variant, size, icon, children, ...rest }) => createElement('button', { type: 'button', 'data-variant': variant, ...rest }, children),
  Tag: ({ tone, children }) => createElement('span', { 'data-tone': tone }, children),
  IconChevronDownOutlineRegular: () => createElement('span'),
  IconRefreshOutlineRegular: () => createElement('span'),
  IconWarningTriangleOutlineRegular: () => createElement('span'),
  IconCheckCircleOutlineRegular: () => createElement('span'),
};
const React = await import('react');
const requireStub = spec => {
  if (spec === 'react') return React;
  if (spec === '@deepseek-ai/dsh-client-ui-primitives') return primitives;
  throw new Error(`ui-render: unexpected require("${spec}")`);
};

let captured;
dom.window.__ModuleLoader__ = { load: spec => { captured = spec; } };
new Function('window', readFileSync(new URL('../client.js', import.meta.url), 'utf8'))(dom.window);

let failures = 0;
const check = (name, ok, detail = '') => {
  if (ok) console.log(`  PASS  ${name}${detail ? `  (${detail})` : ''}`);
  else { failures += 1; console.log(`  FAIL  ${name}${detail ? `  (${detail})` : ''}`); }
};
const text = node => node.textContent ?? '';
const button = (container, label) => [...container.querySelectorAll('button')].find(node => text(node).includes(label));
const setValue = (element, value) => {
  const prototype = element.tagName === 'TEXTAREA' ? dom.window.HTMLTextAreaElement.prototype : dom.window.HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, value);
  element.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
};

check('module id', captured?.id === 'dsh-gateway-compaction', captured?.id);
const mod = captured.factory(requireStub);
check('inject lists slots + configForms', Array.isArray(mod.inject) && mod.inject.join(',') === 'slots,configForms', mod.inject.join(','));

const baseValue = {
  ...DEFAULTS,
  command: { enabled: true, newContext: { enabled: false } },
  autoCompaction: {
    enabled: true, thresholdRatio: 0.9, summarizationProvider: '', summarizationModel: '',
    maxTokens: 65536, maxOverflowRetries: 1, headroomTokens: 32768,
  },
};
function makeScope({ writable = true } = {}) {
  const state = { value: baseValue, revision: 7, writable };
  const mutations = [];
  return {
    mutations,
    getSnapshot: () => state,
    subscribe: () => () => {},
    mutate: async (ops, revision) => { mutations.push({ ops, revision }); return true; },
  };
}
function makeContext(scope) {
  let registered;
  const ctx = {
    configForms: { get: ns => { if (ns !== 'gateway-compaction') throw new Error(`unexpected namespace ${ns}`); return scope; }, whileServed: (ns, fn) => fn() },
    slots: { inject: (name, fn) => fn(), register: (target, render) => { registered = { target, render }; } },
    effect: fn => { fn(); },
  };
  return { ctx, registered: () => registered };
}
const mounted = [];
async function mount(scope) {
  for (const previous of mounted.splice(0)) {
    await act(async () => { previous.root.unmount(); });
    previous.container.remove();
  }
  const { ctx, registered } = makeContext(scope);
  mod.apply(ctx);
  const entry = registered();
  if (!entry || entry.target.name !== 'plugins.bundle.config' || entry.target.key !== 'dsh-gateway-compaction') throw new Error('ui-render: config slot not registered as expected');
  const container = dom.window.document.createElement('div');
  dom.window.document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(entry.render({ view: 'page' })); });
  mounted.push({ container, root });
  return { container, root };
}

const scope = makeScope();
let { container } = await mount(scope);

check('page title', text(container).includes('上下文压缩'));
check('renders every section', container.querySelectorAll('section.dgc-section').length === 8, `${container.querySelectorAll('section.dgc-section').length} sections`);
check('常用 sections open, 高级 collapsed', container.querySelectorAll('section.dgc-section[data-open="true"]').length === 4);
check('switches rendered for boolean fields', container.querySelectorAll('[role="switch"]').length === 9, `${container.querySelectorAll('[role="switch"]').length} switches`);
check('configuration keys hidden by default', container.querySelectorAll('.dgc-row-key').length === 0 && !text(container).includes('键：'));
check('no always-on default buttons', [...container.querySelectorAll('.dgc-reset')].length === 0);

const enabled = container.querySelector('[role="switch"][aria-label="启用压缩优化"]');
await act(async () => { enabled.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); });
check('staging marks the row dirty', container.querySelectorAll('.dgc-row[data-dirty="true"]').length === 1);
check('dirty status text', text(container.querySelector('.dgc-savebar-status')).includes('1 项未保存'), text(container.querySelector('.dgc-savebar-status')));
await act(async () => { button(container, '保存配置').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); });
check('save sends one set op', scope.mutations.length === 1 && JSON.stringify(scope.mutations[0].ops) === JSON.stringify([{ op: 'set', path: ['enabled'], value: false }]), JSON.stringify(scope.mutations[0]?.ops));
check('save uses the host revision', scope.mutations[0]?.revision === 7, String(scope.mutations[0]?.revision));
check('save reports success', text(container.querySelector('.dgc-savebar-status')).includes('已保存'));

const budget = container.querySelector('#dgc-maxTokensFloor');
await act(async () => { setValue(budget, '4096'); });
check('edited number is dirty', budget.closest('.dgc-row').getAttribute('data-dirty') === 'true');
const reset = button(budget.closest('.dgc-row'), '恢复默认');
check('reset appears only for non-default values', Boolean(reset));
await act(async () => { reset.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); });
check('reset restores the default text', budget.value === '8192', budget.value);
check('reset clears the dirty state', container.querySelectorAll('.dgc-row[data-dirty="true"]').length === 0);

await act(async () => { setValue(budget, '1.5'); });
check('invalid number is announced inline', text(container).includes('必须是整数'));
check('save disabled while invalid', button(container, '保存配置').disabled === true);
await act(async () => { button(container, '保存配置').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); });
check('invalid input blocks the mutation', scope.mutations.length === 1);
check('invalid status text', text(container.querySelector('.dgc-savebar-status')).includes('需要修正'), text(container.querySelector('.dgc-savebar-status')));
await act(async () => { button(container.querySelector('.dgc-row[data-dirty="true"]'), '恢复默认').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); });

await act(async () => { button(container, '显示配置键').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); });
check('key toggle reveals every path', container.querySelectorAll('.dgc-row-key').length === 48, `${container.querySelectorAll('.dgc-row-key').length} keys`);
check('key text names the field path', [...container.querySelectorAll('.dgc-row-key')].some(node => text(node) === 'enabled'));
await act(async () => { button(container, '隐藏配置键').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); });
check('key toggle hides paths again', container.querySelectorAll('.dgc-row-key').length === 0);

const basicsHead = container.querySelector('#dgc-head-basics');
await act(async () => { basicsHead.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); });
check('section collapses', basicsHead.getAttribute('aria-expanded') === 'false' && container.querySelector('#dgc-panel-basics').hidden === true);

const provider = container.querySelector('#dgc-summaryRoute-provider');
await act(async () => { setValue(provider, 'some-provider'); });
await act(async () => { button(container, '保存配置').dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true })); });
check('pairing error keeps the mutation away from the host', scope.mutations.length === 1);
check('pairing error is shown', text(container.querySelector('.dgc-savebar-status')).includes('同时填写或同时留空'), text(container.querySelector('.dgc-savebar-status')));

const readOnly = makeScope({ writable: false });
({ container } = await mount(readOnly));
check('read-only notice', text(container).includes('页面暂时只读'));
check('read-only disables inputs', container.querySelector('[id="dgc-maxTokensFloor"]').disabled === true);
check('read-only hides the save bar', button(container, '保存配置') === undefined);

for (const { root, container: node } of mounted.splice(0)) {
  await act(async () => { root.unmount(); });
  node.remove();
}

if (failures) { console.error(`\nui-render: ${failures} check(s) failed`); process.exit(1); }
console.log('\nui-render: all checks passed');
