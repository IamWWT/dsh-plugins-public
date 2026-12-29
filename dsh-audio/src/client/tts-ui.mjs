import { createSettingsCard } from "./settings-card.mjs";

export function makeTtsFactory() {
  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === "style") Object.assign(node.style, v);
      else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
      else if (k === "value") node.value = v;
      else if (k === "class") node.className = v;
      else node.setAttribute(k, v);
    }
    for (const c of children) {
      if (c == null) continue;
      node.append(c.nodeType ? c : document.createTextNode(String(c)));
    }
    return node;
  }

  async function api(path, opts, timeoutMs = 60000) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs || 60000);
    try {
      const r = await fetch("/api/audio-tts" + path, { ...(opts || {}), signal: ctl.signal });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) {
        const e = new Error(body.error || "HTTP " + r.status);
        e.code = body.busy ? "BUSY" : e.code;
        throw e;
      }
      return body;
    } finally {
      clearTimeout(t);
    }
  }

  function fmtSize(n) {
    if (!n && n !== 0) return "?";
    if (n < 1024) return n + " B";
    if (n < 1048576) return (n / 1024).toFixed(1) + " KB";
    return (n / 1048576).toFixed(1) + " MB";
  }

  const STYLE_ID = "dsh-tts-panel-style";
  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const css = `
#${STYLE_ID} {}
.tts-panel{display:flex;flex-direction:column;gap:12px;padding:4px 2px 14px;font-size:13px;color:var(--dsw-alias-label-primary,#e5e7eb)}
.tts-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.tts-title{font-weight:600;font-size:14px;display:flex;align-items:center;gap:6px}
.tts-title .tts-ico{font-size:15px}
.tts-badge{font-size:11px;line-height:1;padding:4px 9px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.14));color:var(--dsw-alias-label-secondary,#9ca3af);white-space:nowrap;transition:color .2s,border-color .2s,background-color .2s}
.tts-badge.ok{color:var(--dsw-alias-state-success-primary,#4ade80);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary,#4ade80) 40%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#4ade80) 12%,transparent)}
.tts-badge.warn{color:var(--dsw-alias-state-warn-primary,#fbbf24);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#fbbf24) 40%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#fbbf24) 12%,transparent)}
.tts-badge.err{color:var(--dsw-alias-state-error-primary,#f87171);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#f87171) 40%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#f87171) 12%,transparent)}
.tts-card{background:var(--dsw-alias-bg-layer-1,rgba(255,255,255,.03));border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.08));border-radius:10px;padding:10px 12px}
.tts-label{font-size:11px;color:var(--dsw-alias-label-secondary,#9ca3af);margin-bottom:6px;letter-spacing:.02em;display:flex;align-items:center;gap:4px}
.tts-label .tts-hint{color:var(--dsw-alias-label-secondary,#9ca3af);font-weight:400}
.tts-input,.tts-textarea{width:100%;background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.05));border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.14));border-radius:7px;color:var(--dsw-alias-label-primary,#e5e7eb);padding:7px 10px;font-size:12px;box-sizing:border-box;font-family:inherit;transition:border-color .15s,box-shadow .15s;resize:vertical}
.tts-input::placeholder,.tts-textarea::placeholder{color:var(--dsw-alias-label-tertiary,#9ca3af)}
.tts-input:focus,.tts-textarea:focus{outline:none;border-color:var(--dsw-alias-brand-primary-new-colorprimary-new-color,#4176e6);box-shadow:0 0 0 2px color-mix(in srgb,var(--dsw-alias-brand-primary-new-colorprimary-new-color,#4176e6) 22%,transparent)}
.tts-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.tts-row > *{min-width:0}
.tts-grow{flex:1}
.tts-select{background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.05));border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.14));border-radius:7px;color:var(--dsw-alias-label-primary,#e5e7eb);padding:5px 8px;font-size:12px;font-family:inherit;transition:border-color .15s;max-width:100%}
.tts-select:focus{outline:none;border-color:var(--dsw-alias-brand-primary-new-colorprimary-new-color,#4176e6)}
.tts-btn-primary{background:var(--dsw-alias-brand-primary-new-colorprimary-new-color,#4176e6);color:var(--dsw-alias-label-primary-foreground,#fff);border:none;border-radius:7px;padding:8px 16px;font-weight:600;cursor:pointer;font-size:13px;font-family:inherit;transition:filter .15s,opacity .15s}
.tts-btn-primary:hover:not(:disabled){filter:brightness(1.12)}
.tts-btn-primary:active:not(:disabled){filter:brightness(.95)}
.tts-btn-primary:disabled{opacity:.5;cursor:not-allowed}
.tts-btn-ghost{background:var(--dsw-alias-bg-layer-1,rgba(255,255,255,.04));color:var(--dsw-alias-label-secondary,#9ca3af);border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.14));border-radius:7px;padding:5px 12px;cursor:pointer;font-size:12px;font-family:inherit;transition:background-color .15s,color .15s,border-color .15s}
.tts-btn-ghost:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(255,255,255,.08));color:var(--dsw-alias-label-primary,#e5e7eb);border-color:var(--dsw-alias-border-l3,rgba(255,255,255,.2))}
.tts-btn-danger{color:var(--dsw-alias-state-error-primary,#f87171);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#f87171) 35%,transparent)}
.tts-status{font-size:12px;color:var(--dsw-alias-label-secondary,#9ca3af);min-height:18px;display:flex;align-items:center;gap:7px;transition:color .2s;line-height:1.5;word-break:break-all}
.tts-status .dot{width:8px;height:8px;border-radius:50%;background:currentColor;flex:none}
.tts-status .busy-txt{color:var(--dsw-static-deepseek-400,#679efe)}
.tts-status.busy{color:var(--dsw-static-deepseek-400,#679efe)}
.tts-status.ok{color:var(--dsw-alias-state-success-primary,#4ade80)}
.tts-status.err{color:var(--dsw-alias-state-error-primary,#f87171)}
.tts-status.warn{color:var(--dsw-alias-state-warn-primary,#fbbf24)}
.tts-pulse{animation:tts-pulse 1.3s ease-in-out infinite}
@keyframes tts-pulse{0%,100%{opacity:.35}50%{opacity:1}}
.tts-meta{font-size:11px;color:var(--dsw-alias-label-secondary,#9ca3af);margin-bottom:8px;line-height:1.6;word-break:break-all}
.tts-progress{height:6px;border-radius:99px;background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.06));overflow:hidden;margin:6px 0}
.tts-progress > i{display:block;height:100%;width:0;background:var(--dsw-alias-brand-primary-new-colorprimary-new-color,#4176e6);transition:width .25s}
.tts-progress.done > i{background:var(--dsw-alias-state-success-primary,#4ade80)}
.tts-cand{display:flex;align-items:flex-start;gap:8px;padding:6px 8px;border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.08));border-radius:8px;margin-bottom:6px;cursor:pointer;transition:border-color .15s;background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.03))}
.tts-cand:hover{border-color:var(--dsw-alias-border-l2,rgba(255,255,255,.18))}
.tts-cand.sel{border-color:var(--dsw-alias-brand-primary-new-colorprimary-new-color,#4176e6)}
.tts-cand input{margin-top:2px}
.tts-cand .tts-cand-name{font-size:12px;font-weight:600;color:var(--dsw-alias-label-primary,#e5e7eb)}
.tts-cand .tts-cand-sub{font-size:11px;color:var(--dsw-alias-label-secondary,#9ca3af);word-break:break-all;line-height:1.5}
.tts-audio{width:100%;margin:6px 0;border-radius:8px}
.tts-hist{display:flex;align-items:center;gap:8px;padding:6px 8px;border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.08));border-radius:8px;margin-bottom:6px;font-size:12px}
.tts-hist .tts-hist-info{flex:1;min-width:0;cursor:pointer;color:var(--dsw-alias-label-secondary,#9ca3af);line-height:1.5;word-break:break-all}
.tts-hist .tts-hist-info b{color:var(--dsw-alias-label-primary,#e5e7eb);font-weight:600}
.tts-hist .tts-hist-info:hover{color:var(--dsw-alias-label-primary,#e5e7eb)}
.tts-slider{flex:1;min-width:120px;accent-color:var(--dsw-alias-brand-primary-new-colorprimary-new-color,#4176e6)}
.tts-slider-val{font-size:11px;color:var(--dsw-alias-label-secondary,#9ca3af);min-width:52px;text-align:right}
.tts-count{font-size:12px;color:var(--dsw-alias-label-primary,#e5e7eb);margin-top:4px;display:flex;justify-content:space-between;gap:8px}
.tts-foot{font-size:11px;color:var(--dsw-alias-label-tertiary,#9ca3af);line-height:1.7}
.tts-badge-sm{font-size:10px;padding:2px 6px;border-radius:5px;border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.14));color:var(--dsw-alias-label-secondary,#9ca3af)}
.tts-hr{border:0;border-top:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.06));margin:4px 0}

/* Responsive, keyboard-accessible workspace surfaces. */

.tts-panel {padding:16px; gap:16px; min-width:0; line-height:1.6;}
.tts-panel * {box-sizing:border-box;}
.tts-head {flex-wrap:wrap; gap:10px;}
.tts-card {padding:16px; border-radius:12px; border-color:var(--dsw-alias-border-l2);}
.tts-label {font-size:12px; margin-bottom:8px;}
.tts-panel :is(input,select,textarea) {min-width:0; max-width:100%; font-size:13px;}
.tts-panel :is(button,select) {min-height:34px;}
.tts-panel :is(button,input,select,textarea):focus-visible {outline:2px solid var(--dsw-alias-link); outline-offset:2px;}
@media(prefers-reduced-motion:reduce) {.tts-panel * {animation:none;transition:none;}}

`;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = css;
    (document.head || document.documentElement).appendChild(style);
  }

  function buildPanel() {
    ensureStyle();

    const S = {
      status: "unknown",
      engine: "matcha",
      modelDir: "",
      voice: "",
      refText: "",
      speed: 1.0,
      volume: 1.0,
      format: "wav",
      edgeEnabled: true,
      models: [],
      voices: [],
      running: false,
      jobId: null,
      currentJob: null,
    };

    const root = el("div", { class: "tts-panel" });
    const badge = el("span", { class: "tts-badge" }, "检测环境…");
    root.append(el("div", { class: "tts-head" },
      el("div", { class: "tts-title" }, el("span", { class: "tts-ico" }, "🔊"), "文字转语音"),
      badge));

    const statusLine = el("div", { class: "tts-status" }, el("span", { class: "dot tts-pulse" }), "检测环境中…");
    root.append(statusLine);

    const envLine = el("div", { class: "tts-meta", style: { marginBottom: "2px", fontSize: "12px", color: "var(--dsw-alias-label-primary,#e5e7eb)" }, title: "" }, "环境检测中…");
    root.append(envLine);

    const modelDirInput = el("input", { type: "text", class: "tts-input", placeholder: "模型目录，如 ~/repo/aigc/models/tts" });
    modelDirInput.addEventListener("keydown", (e) => { if (e.key === "Enter") saveModelDir(); });
    const saveBtn = el("button", { type: "button", class: "tts-btn-ghost", onclick: saveModelDir }, "💾 保存并扫描");
    const scanBox = el("div", { style: { marginTop: "8px", display: "none" } });

    const engineSel = el("select", { class: "tts-select", onchange: async () => {
      S.engine = engineSel.value;
      syncEngineOps();
      loadVoices();
      refTextRow.style.display = S.engine === "zipvoice" ? "" : "none";
      try { await api("/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ engine: S.engine }) }); } catch {}
    } });
    const edgeToggle = el("input", { type: "checkbox", style: { accentColor: "var(--dsw-alias-brand-primary-new-colorprimary-new-color,#4176e6)" } });
    edgeToggle.addEventListener("change", async () => {
      S.edgeEnabled = edgeToggle.checked;
      syncEngineOps();
      try { await api("/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ edgeEnabled: S.edgeEnabled }) }); } catch {}
    });

    const voiceSel = el("select", { class: "tts-select tts-grow", onchange: () => { S.voice = voiceSel.value; } });
    const voiceMeta = el("div", { class: "tts-meta", style: { marginTop: "6px" } });
    const previewBtn = el("button", { type: "button", class: "tts-btn-ghost", onclick: onPreview }, "▶ 试听");

    const refTextInput = el("input", { type: "text", class: "tts-input", placeholder: "参考音频的准确转写文本（zipvoice 克隆用，与所选参考音频配套）" });
    refTextInput.addEventListener("input", () => { S.refText = refTextInput.value; });
    const refTextRow = el("div", { class: "tts-row", style: { marginTop: "8px", display: "none" } },
      el("label", { class: "tts-label", style: { margin: 0, whiteSpace: "nowrap" } }, "参考文本"),
      refTextInput);

    root.append(el("div", { class: "tts-card" },
      el("div", { class: "tts-row" },
        el("label", { class: "tts-label", style: { margin: 0, whiteSpace: "nowrap" } }, "模型目录"),
        modelDirInput,
        saveBtn),
      scanBox,
      el("div", { class: "tts-row", style: { marginTop: "8px" } },
        engineSel,
        el("label", { class: "tts-label", style: { margin: 0, gap: 4, whiteSpace: "nowrap" } }, edgeToggle, "edge"),
        voiceSel,
        previewBtn),
      voiceMeta,
      refTextRow));

    const ta = el("textarea", { class: "tts-textarea", rows: 5, placeholder: "输入要合成的文本，支持中英混排；长文本自动分段合成并显示进度…" });
    const charCount = el("span", {}, "0 字符 · 约 0 秒");
    ta.addEventListener("input", updateCounter);
    const speedVal = el("span", { class: "tts-slider-val" }, "1.0×");
    const speedSlider = el("input", { type: "range", class: "tts-slider", min: "0.5", max: "2", step: "0.1", value: "1" });
    speedSlider.addEventListener("input", () => { S.speed = Number(speedSlider.value); speedVal.textContent = S.speed.toFixed(1) + "×"; updateCounter(); });
    const volVal = el("span", { class: "tts-slider-val" }, "1.0");
    const volSlider = el("input", { type: "range", class: "tts-slider", min: "0", max: "2", step: "0.1", value: "1" });
    volSlider.addEventListener("input", () => { S.volume = Number(volSlider.value); volVal.textContent = S.volume.toFixed(1); });
    const fmtSel = el("select", { class: "tts-select", onchange: () => { S.format = fmtSel.value; } }, el("option", { value: "wav" }, "WAV"), el("option", { value: "mp3" }, "MP3"));
    const autoPlay = el("input", { type: "checkbox", checked: true, style: { accentColor: "var(--dsw-alias-brand-primary-new-colorprimary-new-color,#4176e6)" } });
    const fmtHint = el("span", { class: "tts-hint", style: { fontSize: "11px", marginLeft: "4px" } }, "WAV 无损（文件大）· MP3 压缩（文件小，人耳几乎无差）");
    const synthBtn = el("button", { type: "button", class: "tts-btn-primary", style: { flex: "1" }, onclick: onSynthesize }, "▶ 开始合成");
    const cancelBtn = el("button", { type: "button", class: "tts-btn-ghost tts-btn-danger", onclick: onCancel }, "⏹ 取消");
    const clearBtn = el("button", { type: "button", class: "tts-btn-ghost", onclick: () => { ta.value = ""; updateCounter(); } }, "🧹 清空");
    const recheckBtn = el("button", { type: "button", class: "tts-btn-ghost", onclick: () => { refreshStatus(); } }, "↻ 重新检测");
    const progressBar = el("div", { class: "tts-progress" }, el("i"));
    const progressTxt = el("div", { class: "tts-count" }, el("span", {}, "分段进度"), el("span", { id: "tts-pg" }, ""));

    root.append(el("div", { class: "tts-card" },
      el("div", { class: "tts-label" }, "合成文本", el("span", { class: "tts-hint" }, "· 支持中英混排 · 建议单次 ≤ 8000 字符")),
      ta,
      el("div", { class: "tts-count" }, charCount, el("span", {}, el("span", { class: "tts-badge-sm" }, "CPU 纯本地"))),
      el("div", { class: "tts-row", style: { marginTop: "10px" } },
        el("label", { class: "tts-label", style: { margin: 0 } }, "语速"), speedSlider, speedVal,
        el("label", { class: "tts-label", style: { margin: "0 0 0 10px" } }, "音量"), volSlider, volVal),
      el("div", { class: "tts-row", style: { marginTop: "10px" } },
        el("label", { class: "tts-label", style: { margin: 0, gap: 4 } }, "格式", fmtSel),
        el("label", { class: "tts-label", style: { margin: 0, gap: 4 } }, autoPlay, "自动播放"),
        fmtHint),
      progressBar, progressTxt,
      el("div", { class: "tts-row", style: { marginTop: "8px" } },
        recheckBtn, clearBtn, cancelBtn, synthBtn)));

    const audioEl = el("audio", { class: "tts-audio", controls: true, style: { display: "none" } });
    const resMeta = el("div", { class: "tts-meta" });
    const resActions = el("div", { class: "tts-row" },
      el("button", { type: "button", class: "tts-btn-ghost", onclick: () => saveCurrent() }, "⬇ 下载"),
      el("button", { type: "button", class: "tts-btn-ghost", onclick: () => copyCurrent() }, "📋 复制文本"));
    const histBox = el("div", { style: { marginTop: "8px" } });

    root.append(el("div", { class: "tts-card" },
      el("div", { class: "tts-label" }, "结果与历史"),
      audioEl, resMeta, resActions,
      el("hr", { class: "tts-hr" }),
      histBox));

    root.append(el("div", { class: "tts-foot" },
      "提示：本地引擎（matcha/kokoro）纯 CPU 推理，不占显卡；模型下载走 ModelScope；模型目录与生成目录可在上方修改并持久化。edge 在线后端需联网。"));

    function setStatus(kind, msg) {
      statusLine.className = "tts-status " + kind;
      statusLine.innerHTML = "";
      const dot = el("span", { class: "dot" + (kind === "busy" ? " tts-pulse" : "") });
      statusLine.append(dot, typeof msg === "string" ? document.createTextNode(msg) : msg);
    }

    function setBadge(ready) {
      if (ready === "ready") { badge.textContent = "● 环境就绪"; badge.className = "tts-badge ok"; }
      else if (ready === "warn") { badge.textContent = "● 环境未就绪"; badge.className = "tts-badge warn"; }
      else { badge.textContent = "● 后端不可用"; badge.className = "tts-badge err"; }
    }

    function setBusy(b) {
      S.running = b;
      synthBtn.disabled = b;
      synthBtn.textContent = b ? "⏳ 合成中…" : "▶ 开始合成";
      cancelBtn.style.display = b ? "" : "none";
      progressBar.className = "tts-progress";
      if (!b) { progressBar.style.display = "none"; progressTxt.style.display = "none"; }
    }

    function estSec(chars) {
      if (!chars) return 0;
      return Math.round((chars * 0.21) / S.speed);
    }

    function updateCounter() {
      const n = ta.value.length;
      const m = Math.floor(estSec(n) / 60);
      charCount.textContent = `${n} 字符 · 约 ${m ? m + " 分 " : ""}${estSec(n) % 60} 秒`;
    }

    function syncEngineOps() {
      engineSel.innerHTML = "";
      const opts = [
        ["matcha", "Matcha 本地（极速·中英混排）"],
        ["kokoro", "Kokoro 本地（多音色）"],
        ["qwen3tts", "Qwen3-TTS（官方包·最自然·9音色）"],
        ["qwen3tts_cpp", "Qwen3-TTS（llama.cpp·克隆）"],
        ["zipvoice", "ZipVoice（中英·零样本克隆）"],
        ["melo", "MeloTTS（中英·轻量）"],
      ];
      if (S.edgeEnabled) opts.push(["edge", "Edge 在线（需联网）"]);
      for (const [v, label] of opts) {
        const o = el("option", { value: v }, label);
        if (v === S.engine) o.selected = true;
        engineSel.append(o);
      }
    }

    const ENGINE_LABEL = {
      matcha: "Matcha", kokoro: "Kokoro",
      qwen3tts: "Qwen3-TTS", qwen3tts_cpp: "Qwen3-TTS.cpp",
      zipvoice: "ZipVoice", melo: "MeloTTS", edge: "Edge",
    };

    function modelCandUI() {
      scanBox.innerHTML = "";
      if (!S.models.length) {
        scanBox.style.display = "block";
        scanBox.append(el("div", { class: "tts-meta" }, "未检测到可用模型。请先下载模型（ModelScope），或检查目录层级。"));
        return;
      }
      scanBox.style.display = "block";
      scanBox.append(el("div", { class: "tts-label" }, "检测到的模型（点击选中）"));
      for (const m of S.models) {
        const sel = m.dir === S.modelDir;
        const row = el("label", { class: "tts-cand" + (sel ? " sel" : "") },
          el("input", { type: "radio", name: "tts-cand", checked: sel, onchange: () => pickModel(m) }),
          el("div", {},
            el("div", { class: "tts-cand-name" }, (ENGINE_LABEL[m.engine] || m.engine) + " · " + m.name),
            el("div", { class: "tts-cand-sub" }, m.dir)));
        scanBox.append(row);
      }
    }

    function pickModel(m) {
      S.modelDir = m.dir;
      modelDirInput.value = m.dir;
      saveModelDir();
    }

    async function saveModelDir() {
      const dir = modelDirInput.value.trim();
      if (!dir) { setStatus("warn", "⚠ 请先填写模型目录"); return; }
      saveBtn.disabled = true; saveBtn.textContent = "保存中…";
      try {
        await api("/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ modelDir: dir }) });
        S.modelDir = dir;
        setStatus("ok", "✓ 模型目录已保存，正在扫描…");
        await refreshStatus();
        return true;
      } catch (e) {
        setStatus("err", "✗ 保存失败：" + e.message);
        return false;
      } finally {
        saveBtn.disabled = false; saveBtn.textContent = "保存并扫描";
      }
    }

    async function refreshStatus() {
      try {
        const st = await api("/status");
        S.modelDir = st.modelDir || "";
        S.edgeEnabled = !!st.edge?.enabled;
        modelDirInput.value = S.modelDir || "";
        edgeToggle.checked = !!st.edge?.enabled;
        syncEngineOps();
        const py = st.python?.ok ? `sherpa-onnx ${st.python.version || "?"}` : "Python ✗";
        const local = Object.keys(st.models || {}).length ? `本地模型 ${Object.keys(st.models).join("/")}` : "本地模型无";
        const q3 = st.qwen3tts?.ready ? "qwen3tts ✓" : "qwen3tts ✗";
        const llama = st.llama?.found ? "llama-tts ✓" : "llama ✗";
        const edge = st.edge?.enabled ? (st.edge.ready ? "edge ✓" : "edge ✗") : "edge 关";
        envLine.textContent = `🔋 ${py} · ${q3} · ${llama} · ${edge} · ffmpeg ${st.ffmpeg ? "✓" : "✗"} · ${local} · 线程 ${st.cpuThreads ?? 8}`;
        envLine.title = [
          `pythonBin: ${st.pythonBin}`,
          `qwen3tts python: ${st.qwen3tts?.python || "（未装）"}${st.qwen3tts?.error ? "\n" + st.qwen3tts.error : ""}`,
          `llama-tts: ${st.llama?.path || "（未找到）"}`,
          `modelDir: ${st.modelDir || "（未配置）"}`,
          `检测到: ${Object.keys(st.models || {}).join(", ") || "无"}`,
          `dataDir: ${st.dataDir}`,
        ].join("\n");
        setBadge(st.ready ? "ready" : "warn");
        setStatus(st.ready ? "ok" : "warn", st.ready ? "环境就绪，可以合成" : "环境未完全就绪（鼠标悬停环境行看详情）");
        S.engine = st.engine || "matcha";
        syncEngineOps();
        refTextRow.style.display = S.engine === "zipvoice" ? "" : "none";
        await loadVoices();
        return st;
      } catch (e) {
        setBadge("err");
        setStatus("err", "无法连接后端（" + e.message + "）");
        return null;
      }
    }

    async function loadVoices() {
      voiceSel.innerHTML = "";
      voiceMeta.textContent = "加载音色中…";
      try {
        const r = await api(`/voices?engine=${encodeURIComponent(S.engine)}&dir=${encodeURIComponent(S.modelDir || "")}`);
        S.voices = r.voices || [];
        voiceSel.innerHTML = "";
        if (!S.voices.length) {
          voiceSel.append(el("option", { value: "" }, "（无可用音色）"));
          voiceMeta.textContent = "该引擎暂无音色（检查模型目录/网络）";
          S.voice = "";
          return;
        }
        const prev = S.voice;
        let idx = 0;
        for (let i = 0; i < S.voices.length; i++) {
          const v = S.voices[i];
          const o = el("option", { value: v.id }, v.name || v.id);
          if (v.id === prev || (!prev && i === 0)) { o.selected = true; idx = i; }
          voiceSel.append(o);
        }
        S.voice = S.voices[idx].id;
        voiceMeta.textContent = `${S.voices.length} 个音色 · 默认选中 ${S.voices[idx]?.name || "?"}`;
      } catch (e) {
        voiceSel.append(el("option", { value: "" }, "（加载失败）"));
        voiceMeta.textContent = "✗ " + e.message;
        S.voice = "";
      }
    }

    function setProgress(done, total, label) {
      progressBar.style.display = "";
      progressTxt.style.display = "";
      progressBar.className = "tts-progress" + (done >= total ? " done" : "");
      progressBar.querySelector("i").style.width = total ? Math.round((done / total) * 100) + "%" : "0%";
      progressTxt.lastChild.textContent = label || `${done}/${total}`;
    }

    async function onPreview() {
      if (S.running) { setStatus("warn", "⚠ 有任务进行中，请先取消再试听"); return; }
      const sample = S.engine === "edge"
        ? "你好，这是在线语音合成的声音试听。Hello, this is a voice preview."
        : "你好，这是文字转语音的声音试听。欢迎使用本地 CPU 合成。";
      previewBtn.disabled = true; previewBtn.textContent = "试听中…";
      setStatus("busy", "试听合成中…");
      try {
        const r = await api("/preview", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: sample, engine: S.engine, voice: S.voice, refText: S.refText, speed: S.speed, volume: S.volume, format: "wav" }) }, 90000);
        playAudio(r.id);
        setStatus("ok", `✓ 试听完成（${r.durationSec}s）`);
      } catch (e) {
        setStatus("err", "✗ 试听失败：" + e.message);
      } finally {
        previewBtn.disabled = false; previewBtn.textContent = "▶ 试听";
      }
    }

    async function onSynthesize() {
      const text = ta.value.trim();
      if (!text) { setStatus("warn", "⚠ 请先输入要合成的文本"); return; }
      if (S.engine !== "edge" && !S.modelDir) { setStatus("warn", "⚠ 请先配置模型目录（本地引擎需要）"); return; }
      if (S.running) { setStatus("warn", "⚠ 有任务进行中，请先取消"); return; }
      setBusy(true);
      progressBar.style.display = "none";
      progressTxt.style.display = "none";
      const payload = { text, engine: S.engine, voice: S.voice, refText: S.refText, speed: S.speed, volume: S.volume, format: S.format };
      setStatus("busy", "提交合成任务…");
      try {
        const r = await api("/synthesize", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
        S.jobId = r.jobId;
        await pollJob(S.jobId, text);
      } catch (e) {
        setStatus("err", "✗ " + e.message);
        setBusy(false);
      }
    }

    async function pollJob(jobId, text) {
      const t0 = Date.now();
      while (Date.now() - t0 < 3600000) {
        let j;
        try {
          j = await api(`/jobs/${jobId}`, undefined, 30000);
        } catch (e) {
          setStatus("err", "✗ 查询任务失败：" + e.message);
          setBusy(false);
          return;
        }
        S.currentJob = j;
        const p = j.progress || {};
        if (j.status === "running" || j.status === "queued") {
          if (p.chunksTotal) setProgress(p.chunksDone || 0, p.chunksTotal, `${p.chunksDone}/${p.chunksTotal} 段 · ${p.charsDone || 0}/${text.length} 字符`);
          else setProgress(0, 1, "合成中…（首段加载模型）");
          setStatus("busy", `合成中：${p.chunksDone || 0}/${p.chunksTotal || "?"} 段（已生成 ${fmtSec(p.audioSec)} 音频）…`);
          await sleep(1200);
          continue;
        }
        if (j.status === "done") {
          setProgress(1, 1, "完成");
          showResult(j);
          setStatus("ok", `✓ 合成完成（${fmtSec(j.result?.durationSec)} 音频，耗时 ${j.result?.wallSec}s）`);
          break;
        }
        if (j.status === "canceled") { setStatus("warn", "已取消"); break; }
        if (j.status === "failed") { setStatus("err", "✗ 合成失败：" + (j.error || "未知")); break; }
        await sleep(1200);
      }
      setBusy(false);
    }

    function showResult(j) {
      const fmt = j.result?.format || "wav";
      playAudio(j.id);
      const r = j.result || {};
      resMeta.textContent = [
        `引擎 ${j.req?.engine || "?"} · 音色 ${j.req?.voice || "?"} · 语速 ${(j.req?.speed ?? "1")}×`,
        `${(j.req?.chars ?? "?")} 字符 → ${fmtSec(r.durationSec)} 音频 · 耗时 ${r.wallSec || "?"}s`,
        j.req?.chars > 0 && S.modelDir ? "输出：plugin dataDir/audio" : "输出：plugin dataDir/audio",
      ].join("\n");
    }

    function playAudio(jobId) {
      audioEl.src = `/api/audio-tts/audio/${jobId}`;
      audioEl.style.display = "";
      if (autoPlay.checked) { const p = audioEl.play(); if (p) p.catch(() => {}); }
    }

    function saveCurrent() {
      if (!S.currentJob) { setStatus("warn", "⚠ 还没有可下载的音频"); return; }
      const a = document.createElement("a");
      a.href = `/api/audio-tts/audio/${S.currentJob.id}?download=1`;
      a.download = `${S.currentJob.id}.${S.currentJob.result?.format || "wav"}`;
      a.click();
    }

    function copyCurrent() {
      if (!S.currentJob) { setStatus("warn", "⚠ 还没有可复制的任务"); return; }
      const text = ta.value.trim();
      if (!text) { setStatus("warn", "⚠ 文本区已清空"); return; }
      navigator.clipboard.writeText(text).then(() => setStatus("ok", "✓ 文本已复制")).catch(() => setStatus("warn", "剪贴板不可用"));
    }

    async function onCancel() {
      if (!S.jobId || !S.running) { setStatus("warn", "⚠ 没有进行中的任务"); return; }
      try {
        const r = await api(`/jobs/${S.jobId}/cancel`, { method: "POST" });
        setStatus("warn", r.removed ? "已删除" : "已发送取消请求");
      } catch (e) {
        setStatus("err", "✗ " + e.message);
      }
    }

    async function loadHistory() {
      try {
        const { jobs } = await api("/history");
        histBox.innerHTML = "";
        if (!jobs.length) { histBox.append(el("div", { class: "tts-meta" }, "暂无历史记录")); return; }
        for (const j of jobs.slice(0, 20)) {
          const st = j.status === "done" ? "✓" : j.status === "failed" ? "✗" : j.status === "canceled" ? "⏹" : "…";
          const item = el("div", { class: "tts-hist" },
            el("div", { class: "tts-hist-info", onclick: () => { if (j.status === "done") { S.jobId = j.id; S.currentJob = j; playAudio(j.id); } } },
              el("b", {}, `${st} ${fmtDate(j.createdAt)}`),
              el("div", {}, `${j.req?.engine || "?"} · ${j.req?.chars || 0} 字符 · ${fmtSec(j.result?.durationSec)}${j.error ? " · " + j.error : ""}`)),
            j.status === "done"
              ? el("button", { type: "button", class: "tts-btn-ghost", onclick: () => removeHist(j.id) }, "删除")
              : el("span", {}));
          histBox.append(item);
        }
      } catch (e) {
        histBox.append(el("div", { class: "tts-meta" }, "历史加载失败：" + e.message));
      }
    }

    async function removeHist(id) {
      try { await api(`/jobs/${id}/cancel`, { method: "POST" }); await loadHistory(); }
      catch (e) { setStatus("err", "✗ " + e.message); }
    }

    function fmtSec(s) {
      if (!s) return "0s";
      return s >= 60 ? `${Math.floor(s / 60)}m${Math.round(s % 60)}s` : `${s}s`;
    }
    function fmtDate(ms) {
      const d = new Date(ms);
      const p = (x) => String(x).padStart(2, "0");
      return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    }
    function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

    refreshStatus();
    loadHistory();
    updateCounter();

    return root;
  }

  return (require) => {
      let React = null;
      try { React = require("react"); } catch {}
      const h = React && React.createElement;

      function registerConfigCard(ctx, slots) {
        if (!React || !slots || typeof slots.inject !== "function" || typeof slots.register !== "function") return;
        const { Card: ConfigCard } = createSettingsCard({ React });
        const dispose = slots.inject("plugins.bundle.config", () =>
          slots.register(
            { name: "plugins.bundle.config", key: "dsh-audio" },
            (props) => (props && props.view === "page" ? h(ConfigCard, null) : null),
          ));
        if (typeof dispose === "function" && typeof ctx.effect === "function") {
          ctx.effect(() => dispose);
        }
      }

      return {
        name: "audio-tts",
        buildPanel,
        registerConfigCard,
      };
  };
}
