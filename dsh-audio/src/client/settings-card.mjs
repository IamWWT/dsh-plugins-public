export const API_BASE = "/api/audio-tts";

export const ENGINES = ["matcha", "kokoro", "qwen3tts", "qwen3tts_cpp", "zipvoice", "melo", "edge"];

export const ENGINE_LABEL = {
  matcha: "Matcha（本地·中英混排·极速）",
  kokoro: "Kokoro（本地·多音色）",
  qwen3tts: "Qwen3-TTS（官方包·最自然）",
  qwen3tts_cpp: "Qwen3-TTS（llama.cpp·克隆）",
  zipvoice: "ZipVoice（中英·零样本克隆）",
  melo: "MeloTTS（中英·轻量）",
  edge: "Edge（在线·需联网）",
};

export const CONFIG_GROUPS = [
  {
    id: "model",
    title: "模型与引擎",
    fields: [
      {
        key: "modelDir",
        label: "模型目录",
        type: "text",
        placeholder: "~/repo/aigc/models/tts",
        hint: "本地引擎必需（目录须已存在，服务端会校验）；edge 在线引擎不需要",
        consumed: "src/tts.mjs:656 合成时解析模型目录；:382/:411 环境检测与扫描",
      },
      {
        key: "engine",
        label: "默认引擎",
        type: "select",
        options: ENGINES,
        optionLabel: (v) => ENGINE_LABEL[v] || v,
        hint: "调用方（页面/Agent 工具/HTTP）显式传 engine 时以传参为准",
        consumed: "src/tts.mjs:651 synthesize 的 `req.engine || eff.engine`",
      },
      {
        key: "edgeEnabled",
        label: "启用 edge 在线后端",
        type: "bool",
        hint: "关闭后页面引擎下拉不再列出 edge；在线后端需要外网",
        consumed: "src/tts.mjs:386/:417 环境就绪判定与 edge 状态",
      },
      {
        key: "llamaBin",
        label: "llama-tts 可执行文件",
        type: "text",
        placeholder: "留空 = 自动探测",
        hint: "仅 qwen3tts_cpp 引擎使用",
        consumed: "src/tts.mjs:360 llamaBinOf 显式优先，空则候选路径探测",
      },
    ],
  },
  {
    id: "synth",
    title: "合成默认值",
    fields: [
      {
        key: "speed",
        label: "默认语速",
        type: "number",
        min: 0.5,
        max: 2,
        step: 0.1,
        hint: "0.5–2.0（服务端钳制）",
        consumed: "src/tts.mjs:654 合成语速默认值",
      },
      {
        key: "volume",
        label: "默认音量",
        type: "number",
        min: 0,
        max: 2,
        step: 0.1,
        hint: "0–2（服务端钳制）",
        consumed: "src/tts.mjs:655 合成音量默认值",
      },
      {
        key: "format",
        label: "默认输出格式",
        type: "select",
        options: ["wav", "mp3"],
        consumed: "src/tts.mjs:653 输出格式默认值",
      },
      {
        key: "cpuThreads",
        label: "CPU 线程数",
        type: "number",
        min: 1,
        max: 64,
        step: 1,
        hint: "纯 CPU 推理线程，按机器核数调整",
        consumed: "src/tts.mjs:702 传给 sidecar 的 --threads",
      },
      {
        key: "maxCharsPerChunk",
        label: "每段最大字符数",
        type: "number",
        min: 64,
        max: 2000,
        step: 1,
        hint: "长文本按标点切分的分段粒度（下限 64）",
        consumed: "src/tts.mjs:676 splitText 分段粒度",
      },
      {
        key: "maxChars",
        label: "单次文本上限",
        type: "number",
        min: 100,
        max: 100000,
        step: 100,
        hint: "超过直接报错，不排队",
        consumed: "src/tts.mjs:650 文本长度校验上限",
      },
    ],
  },
];

export const CONFIG_FIELDS = CONFIG_GROUPS.flatMap((g) => g.fields);

export const FOOTNOTES = [
  "本页只显示 Host 代码里实际读取、且运行时可写的键；保存即落 settings.json，无需重启。",
  "voice（默认音色）与 outputDir（输出目录）虽被设置接口接受并持久化，但 Host 代码中没有任何读取点（纸面键），因此不出现在本页 —— 音色请在右侧栏「🔊 文字转语音」面板内按引擎选择。",
  "timeoutMs（任务超时）与 historyLimit（历史条数）由 Host 消费，但不在运行时可写白名单内，只能改 profile 层 cordis.patch.yml（重启生效）。",
  "pythonBin / dataDir 属插件构造期参数（profile 层配置），运行期不可改。",
];

const STYLE_ID = "dsh-tts-config-style";

const CSS_TEXT = `
.tts-cfg{display:flex;flex-direction:column;gap:14px;font-size:13px;line-height:1.6;color:var(--dsw-alias-label-primary)}
.tts-cfg-status{font-size:12px;color:var(--dsw-alias-label-secondary);min-height:18px;word-break:break-all}
.tts-cfg-status.err{color:var(--dsw-alias-state-error-primary)}
.tts-cfg-status.ok{color:var(--dsw-alias-state-success-primary)}
.tts-cfg-status.warn{color:var(--dsw-alias-state-warn-primary)}
.tts-cfg-group{display:flex;flex-direction:column;gap:10px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:10px;padding:12px 14px}
.tts-cfg-group-title{font-size:12px;font-weight:600;letter-spacing:.02em;color:var(--dsw-alias-label-secondary)}
.tts-cfg-row{display:grid;grid-template-columns:minmax(120px,180px) minmax(0,1fr);gap:8px 12px;align-items:center}
.tts-cfg-label{font-size:12px;color:var(--dsw-alias-label-primary)}
.tts-cfg-ctl{display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap}
.tts-cfg-input,.tts-cfg-select{min-width:0;max-width:100%;flex:1 1 200px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l2);border-radius:7px;color:var(--dsw-alias-label-primary);padding:6px 9px;font-size:12px;font-family:inherit}
.tts-cfg-input[type=number]{flex:0 1 110px}
.tts-cfg-input:focus-visible,.tts-cfg-select:focus-visible{outline:2px solid var(--dsw-alias-link);outline-offset:2px}
.tts-cfg-hint{grid-column:2;font-size:11px;color:var(--dsw-alias-label-tertiary);margin-top:-4px}
.tts-cfg-badge{font-size:10px;padding:2px 6px;border-radius:5px;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);white-space:nowrap}
.tts-cfg-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.tts-cfg-btn{border-radius:7px;padding:7px 14px;font-size:12px;font-family:inherit;cursor:pointer;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary)}
.tts-cfg-btn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.tts-cfg-btn-primary{border:none;background:var(--dsw-alias-brand-primary-new-colorprimary-new-color);color:var(--dsw-alias-label-primary-foreground);font-weight:600}
.tts-cfg-btn:disabled{opacity:.5;cursor:not-allowed}
.tts-cfg-note{font-size:11px;color:var(--dsw-alias-label-tertiary);display:flex;flex-direction:column;gap:3px}
.tts-cfg-note code{font-size:11px;color:var(--dsw-alias-label-secondary)}
@media(max-width:640px){.tts-cfg-row{grid-template-columns:1fr}.tts-cfg-hint{grid-column:1}}
`;

function ensureStyle(doc) {
  if (!doc || doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement("style");
  style.id = STYLE_ID;
  style.textContent = CSS_TEXT;
  (doc.head || doc.documentElement).appendChild(style);
}

function el(doc, tag, attrs, ...children) {
  const node = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k === "onclick") node.addEventListener("click", v);
    else node.setAttribute(k, v);
  }
  for (const c of children) {
    if (c === undefined || c === null) continue;
    node.append(c.nodeType ? c : doc.createTextNode(String(c)));
  }
  return node;
}

function toInputValue(field, raw) {
  if (raw === undefined || raw === null || raw === "") return "";
  if (field.type === "bool") return raw ? "true" : "false";
  return String(raw);
}

function fromInputValue(field, raw) {
  if (field.type === "bool") return raw === true || raw === "true";
  if (field.type === "number") return Number(raw);
  return String(raw);
}

function isOverridden(runtime, key) {
  return Boolean(runtime) && Object.prototype.hasOwnProperty.call(runtime, key);
}

export function mountConfigPanel(host, deps = {}) {
  const doc = deps.doc || (typeof document === "undefined" ? null : document);
  const fetchImpl = deps.fetchImpl || (typeof fetch === "function" ? fetch : null);
  const timeoutMs = deps.timeoutMs || 20000;
  if (!host || !doc) return () => {};

  ensureStyle(doc);
  host.replaceChildren();

  let effective = {};
  let runtime = {};
  const controls = new Map();

  const statusLine = el(doc, "div", { class: "tts-cfg-status", text: "加载设置中…" });
  const saveBtn = el(doc, "button", { type: "button", class: "tts-cfg-btn tts-cfg-btn-primary" }, "💾 保存");
  const reloadBtn = el(doc, "button", { type: "button", class: "tts-cfg-btn" }, "↻ 重新加载");
  const dirtyHint = el(doc, "span", { class: "tts-cfg-hint" });

  function setStatus(kind, msg) {
    statusLine.className = "tts-cfg-status" + (kind ? " " + kind : "");
    statusLine.textContent = msg;
  }

  async function request(path, opts) {
    if (!fetchImpl) throw new Error("当前环境无 fetch，无法读写设置");
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const r = await fetchImpl(API_BASE + path, { ...(opts || {}), signal: ctl.signal });
      const body = await r.json().catch(() => ({}));
      if (!r.ok || body.ok === false) throw new Error(body.error || ("HTTP " + r.status));
      return body;
    } finally {
      clearTimeout(timer);
    }
  }

  function renderValue(field, value) {
    const ctl = controls.get(field.key);
    if (!ctl) return;
    const raw = toInputValue(field, value);
    if (field.type === "bool") ctl.input.checked = raw === "true";
    else ctl.input.value = raw;
    ctl.overridden.style.display = isOverridden(runtime, field.key) ? "" : "none";
  }

  function markDirty() {
    let n = 0;
    for (const f of CONFIG_FIELDS) {
      const ctl = controls.get(f.key);
      if (!ctl) continue;
      const raw = f.type === "bool" ? (ctl.input.checked ? "true" : "false") : ctl.input.value;
      if (raw !== toInputValue(f, effective[f.key])) n++;
    }
    dirtyHint.textContent = n ? `${n} 项待保存` : "";
  }

  function collectPatch() {
    const patch = {};
    for (const f of CONFIG_FIELDS) {
      const ctl = controls.get(f.key);
      if (!ctl) continue;
      const raw = f.type === "bool" ? (ctl.input.checked ? "true" : "false") : ctl.input.value;
      if (raw === toInputValue(f, effective[f.key])) continue;
      patch[f.key] = fromInputValue(f, f.type === "bool" ? ctl.input.checked : ctl.input.value);
    }
    return patch;
  }

  function applySnapshot(body) {
    if (body && body.effective) {
      effective = body.effective || {};
      runtime = body.runtime || {};
    } else if (body && body.settings) {
      effective = body.settings;
    }
    for (const f of CONFIG_FIELDS) renderValue(f, effective[f.key]);
    markDirty();
  }

  async function load() {
    setStatus("", "加载设置中…");
    saveBtn.disabled = true;
    try {
      applySnapshot(await request("/settings"));
      setStatus("", "已加载当前生效值（改动立即持久化，无需重启）。");
    } catch (e) {
      setStatus("err", "✗ 无法读取设置：" + e.message + "（Host 插件是否已加载？路由 " + API_BASE + "/settings）");
    } finally {
      saveBtn.disabled = false;
    }
  }

  async function save() {
    const patch = collectPatch();
    const keys = Object.keys(patch);
    if (!keys.length) { setStatus("", "没有改动需要保存。"); return; }
    saveBtn.disabled = true;
    const prev = saveBtn.textContent;
    saveBtn.textContent = "保存中…";
    setStatus("", "正在保存 " + keys.join("、") + " …");
    try {
      const body = await request("/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      applySnapshot(body);
      for (const k of keys) runtime[k] = patch[k];
      for (const f of CONFIG_FIELDS) renderValue(f, effective[f.key]);
      setStatus("ok", "✓ 已保存并生效：" + keys.join("、"));
    } catch (e) {
      setStatus("err", "✗ 保存失败：" + e.message);
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = prev;
    }
  }

  const root = el(doc, "div", { class: "tts-cfg" }, statusLine);
  for (const group of CONFIG_GROUPS) {
    const section = el(doc, "section", { class: "tts-cfg-group" },
      el(doc, "div", { class: "tts-cfg-group-title", text: group.title }));
    for (const f of group.fields) {
      const overridden = el(doc, "span", { class: "tts-cfg-badge", text: "已覆盖 profile 配置" });
      overridden.style.display = "none";
      let input;
      if (f.type === "bool") {
        input = el(doc, "input", { type: "checkbox", "aria-label": f.label });
      } else if (f.type === "select") {
        input = el(doc, "select", { class: "tts-cfg-select", "aria-label": f.label });
        for (const o of f.options) {
          const label = typeof f.optionLabel === "function" ? f.optionLabel(o) : o;
          input.append(el(doc, "option", { value: o }, label));
        }
      } else {
        input = el(doc, "input", {
          type: f.type === "number" ? "number" : "text",
          class: "tts-cfg-input",
          placeholder: f.placeholder || "",
          min: f.type === "number" ? String(f.min) : undefined,
          max: f.type === "number" ? String(f.max) : undefined,
          step: f.type === "number" ? String(f.step) : undefined,
          "aria-label": f.label,
        });
      }
      input.addEventListener("input", markDirty);
      input.addEventListener("change", markDirty);
      controls.set(f.key, { input, overridden });
      section.append(el(doc, "div", { class: "tts-cfg-row" },
        el(doc, "span", { class: "tts-cfg-label", text: f.label }),
        el(doc, "div", { class: "tts-cfg-ctl" }, input, overridden)));
      if (f.hint) section.append(el(doc, "div", { class: "tts-cfg-hint", text: f.hint }));
    }
    root.append(section);
  }

  saveBtn.addEventListener("click", () => { void save(); });
  reloadBtn.addEventListener("click", () => { void load(); });
  root.append(el(doc, "div", { class: "tts-cfg-actions" }, saveBtn, reloadBtn, dirtyHint));

  const notes = el(doc, "div", { class: "tts-cfg-note" },
    el(doc, "div", { text: "说明" }));
  for (const n of FOOTNOTES) notes.append(el(doc, "div", { text: "· " + n }));
  root.append(notes);

  host.append(root);
  void load();

  return () => {
    host.replaceChildren();
  };
}

export function createSettingsCard(deps = {}) {
  const R = deps.React;
  if (!R) throw new Error("createSettingsCard 需要 React（宿主注入）");
  const h = R.createElement;

  function Card() {
    const ref = R.useRef(null);
    R.useEffect(() => {
      const host = ref.current;
      if (!host) return undefined;
      const dispose = mountConfigPanel(host, { doc: deps.doc, fetchImpl: deps.fetchImpl });
      return () => { dispose(); };
    }, []);
    return h("div", { className: "tts-cfg-host", ref });
  }

  return { Card, mountConfigPanel };
}
