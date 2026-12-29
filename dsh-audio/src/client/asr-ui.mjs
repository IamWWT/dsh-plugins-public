export function makeAsrFactory() {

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

  async function api(path, opts) {
    const r = await fetch("/api/audio-transcriber" + path, opts);
    if (!r.ok) {
      const body = await r.json().catch(() => ({}));
      throw new Error(body.error || "HTTP " + r.status);
    }
    return r.json();
  }

  function fmtSize(n) {
    if (!n && n !== 0) return "?";
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
    if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + " MB";
    return (n / 1024 / 1024 / 1024).toFixed(2) + " GB";
  }

  const STYLE_ID = "dsh-atc-panel-style";
  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const css = `
#${STYLE_ID} {}
.atc-panel{display:flex;flex-direction:column;gap:12px;padding:4px 2px 12px;font-size:13px;color:var(--dsw-alias-label-primary,#e5e7eb)}
.atc-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.atc-title{font-weight:600;font-size:14px;display:flex;align-items:center;gap:6px}
.atc-title .atc-ico{font-size:15px}
.atc-badge{font-size:11px;line-height:1;padding:4px 9px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.14));color:var(--dsw-alias-label-secondary,#9ca3af);white-space:nowrap;transition:color .2s,border-color .2s,background-color .2s}
.atc-badge.ok{color:var(--dsw-alias-state-success-primary,#4ade80);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary,#4ade80) 40%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#4ade80) 12%,transparent)}
.atc-badge.warn{color:var(--dsw-alias-state-warn-primary,#fbbf24);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#fbbf24) 40%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#fbbf24) 12%,transparent)}
.atc-badge.err{color:var(--dsw-alias-state-error-primary,#f87171);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#f87171) 40%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#f87171) 12%,transparent)}
.atc-card{background:var(--dsw-alias-bg-layer-1,rgba(255,255,255,.03));border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.08));border-radius:10px;padding:10px 12px}
.atc-label{font-size:11px;color:var(--dsw-alias-label-dimmed,#6b7280);margin-bottom:6px;letter-spacing:.02em;display:flex;align-items:center;gap:4px}
.atc-input{width:100%;background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.05));border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.14));border-radius:7px;color:var(--dsw-alias-label-primary,#e5e7eb);padding:7px 10px;font-size:12px;box-sizing:border-box;font-family:inherit;transition:border-color .15s,box-shadow .15s}
.atc-input::placeholder{color:var(--dsw-alias-label-tertiary,#9ca3af)}
.atc-input:focus{outline:none;border-color:var(--dsw-alias-brand-primary-new-colorprimary-new-color,#4176e6);box-shadow:0 0 0 2px color-mix(in srgb,var(--dsw-alias-brand-primary-new-colorprimary-new-color,#4176e6) 22%,transparent)}
.atc-row{display:flex;gap:8px;align-items:center}
.atc-file-meta{flex:1;min-width:0;font-size:11px;color:var(--dsw-alias-label-secondary,#9ca3af);word-break:break-all;line-height:1.45}
.atc-file-meta.ok{color:var(--dsw-alias-state-success-primary,#4ade80)}
.atc-file-meta.err{color:var(--dsw-alias-state-error-primary,#f87171)}
.atc-select{background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,.05));border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.14));border-radius:7px;color:var(--dsw-alias-label-primary,#e5e7eb);padding:5px 8px;font-size:12px;font-family:inherit;transition:border-color .15s}
.atc-select:focus{outline:none;border-color:var(--dsw-alias-brand-primary-new-colorprimary-new-color,#4176e6)}
.atc-btn-primary{background:var(--dsw-alias-brand-primary-new-colorprimary-new-color,#4176e6);color:var(--dsw-alias-label-primary-foreground,#fff);border:none;border-radius:7px;padding:8px 16px;font-weight:600;cursor:pointer;font-size:13px;font-family:inherit;transition:filter .15s,opacity .15s}
.atc-btn-primary:hover:not(:disabled){filter:brightness(1.12)}
.atc-btn-primary:active:not(:disabled){filter:brightness(.95)}
.atc-btn-primary:disabled{opacity:.5;cursor:not-allowed}
.atc-btn-ghost{background:var(--dsw-alias-bg-layer-1,rgba(255,255,255,.04));color:var(--dsw-alias-label-secondary,#9ca3af);border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.14));border-radius:7px;padding:5px 12px;cursor:pointer;font-size:12px;font-family:inherit;transition:background-color .15s,color .15s,border-color .15s}
.atc-btn-ghost:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(255,255,255,.08));color:var(--dsw-alias-label-primary,#e5e7eb);border-color:var(--dsw-alias-border-l3,rgba(255,255,255,.2))}
.atc-status{font-size:12px;color:var(--dsw-alias-label-secondary,#9ca3af);min-height:18px;display:flex;align-items:center;gap:7px;transition:color .2s}
.atc-status .dot{width:8px;height:8px;border-radius:50%;background:currentColor;flex:none}
.atc-status.busy{color:var(--dsw-static-deepseek-400,#679efe)}
.atc-status.ok{color:var(--dsw-alias-state-success-primary,#4ade80)}
.atc-status.err{color:var(--dsw-alias-state-error-primary,#f87171)}
.atc-status.warn{color:var(--dsw-alias-state-warn-primary,#fbbf24)}
.atc-pulse{animation:atc-pulse 1.3s ease-in-out infinite}
@keyframes atc-pulse{0%,100%{opacity:.35}50%{opacity:1}}
.atc-meta{font-size:11px;color:var(--dsw-alias-label-secondary,#9ca3af);margin-bottom:8px;line-height:1.5}
.atc-result{background:var(--dsw-alias-markdown-code-block,#17181a);border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.08));border-radius:8px;padding:10px 12px;font-size:12px;white-space:pre-wrap;word-break:break-all;line-height:1.65;color:var(--dsw-alias-label-primary,#e5e7eb);max-height:360px;overflow:auto;font-family:var(--dsw-font-family,inherit)}
.atc-actions{display:flex;gap:8px;margin-top:10px}
.atc-foot{font-size:11px;color:var(--dsw-alias-label-tertiary,#9ca3af);line-height:1.5}

/* Responsive, keyboard-accessible workspace surfaces. */

.atc-panel {padding:16px; gap:16px; min-width:0; line-height:1.6;}
.atc-panel * {box-sizing:border-box;}
.atc-head {flex-wrap:wrap; gap:10px;}
.atc-card {padding:16px; border-radius:12px; border-color:var(--dsw-alias-border-l2);}
.atc-label {font-size:12px; margin-bottom:8px;}
.atc-panel :is(input,select,textarea) {min-width:0; max-width:100%; font-size:13px;}
.atc-panel :is(button,select) {min-height:34px;}
.atc-panel :is(button,input,select,textarea):focus-visible {outline:2px solid var(--dsw-alias-link); outline-offset:2px;}
@media(prefers-reduced-motion:reduce) {.atc-panel * {animation:none;transition:none;}}

`;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = css;
    (document.head || document.documentElement).appendChild(style);
  }

  function buildPanel() {
    ensureStyle();
    let busy = false;
    let uploading = false;
    let uploaded = null;

    const root = el("div", { class: "atc-panel" });

    const badge = el("span", { class: "atc-badge" }, "检查环境…");
    root.append(
      el("div", { class: "atc-head" },
        el("div", { class: "atc-title" },
          el("span", { class: "atc-ico" }, "🎙"),
          "语音转文字"),
        badge),
    );

    const statusLine = el("div", { class: "atc-status" }, el("span", { class: "dot" }), "检查环境中…");
    root.append(statusLine);

    const pathInput = el("input", {
      type: "text",
      class: "atc-input",
      placeholder: "或填写服务端可访问的绝对路径，如 /path/to/录音.mp3",
    });
    const fileInput = el("input", { type: "file", accept: ".wav,.mp3,.m4a,.flac,.ogg,.wma,.opus,.aac", style: { display: "none" } });
    const fileBtn = el("button", { type: "button", class: "atc-btn-ghost", onclick: () => fileInput.click() }, "📂 选择文件");
    const fileMeta = el("div", { class: "atc-file-meta" }, "支持 wav/mp3/m4a/flac/ogg；选文件会上传到服务端暂存目录");
    fileInput.addEventListener("change", () => {
      const f = fileInput.files && fileInput.files[0];
      if (!f) return;
      uploading = true;
      fileBtn.disabled = true;
      fileBtn.textContent = "⏳ 上传中…";
      fileMeta.className = "atc-file-meta";
      fileMeta.textContent = `上传 ${f.name}（${fmtSize(f.size)}）到服务端…`;
      statusLine.className = "atc-status busy";
      statusLine.innerHTML = "";
      statusLine.append(el("span", { class: "dot atc-pulse" }), "正在上传音频到服务端…");

      apiUpload(f)
        .then((u) => {
          uploaded = u;
          pathInput.value = u.path;
          fileMeta.className = "atc-file-meta ok";
          fileMeta.textContent = `✓ 已上传：${u.name}（${fmtSize(u.size)}）→ ${u.path}`;
          statusLine.className = "atc-status ok";
          statusLine.innerHTML = "";
          statusLine.append(el("span", { class: "dot" }), "模型与 ffmpeg 就绪，可以转写");
        })
        .catch((e) => {
          uploaded = null;
          fileMeta.className = "atc-file-meta err";
          fileMeta.textContent = "✗ 上传失败：" + (e && e.message ? e.message : e);
          statusLine.className = "atc-status err";
          statusLine.innerHTML = "";
          statusLine.append(el("span", { class: "dot" }), "上传失败，请重试");
        })
        .finally(() => {
          uploading = false;
          fileBtn.disabled = false;
          fileBtn.textContent = "📂 选择文件";
        });
    });
    const sourceCard = el("div", { class: "atc-card" },
      el("div", { class: "atc-label" }, "音频来源"),
      el("div", { class: "atc-row" }, fileBtn, fileMeta),
      el("div", { style: { marginTop: "8px" } }, pathInput),
    );
    root.append(sourceCard);

    const langSel = el("select", { class: "atc-select" });
    for (const [v, label] of [["auto", "语言：自动"], ["zh", "中文"], ["zh-CN", "中文简"], ["en", "English"], ["ja", "日本語"], ["ko", "한국어"]]) {
      langSel.append(el("option", { value: v }, label));
    }
    langSel.value = "auto";
    const btn = el("button", { type: "button", class: "atc-btn-primary" }, "🚀 开始转写");
    const optCard = el("div", { class: "atc-card" },
      el("div", { class: "atc-label" }, "转写设置"),
      el("div", { class: "atc-row" }, langSel, btn),
    );
    root.append(optCard);

    const resultBox = el("div", { style: { display: "none" } });
    root.append(resultBox);

    api("/status")
      .then((s) => {
        const ready = !!(s && s.ready);
        badge.textContent = ready ? "● 环境就绪" : "● 环境未就绪";
        badge.className = "atc-badge " + (ready ? "ok" : "warn");
        statusLine.className = "atc-status " + (ready ? "ok" : "warn");
        statusLine.innerHTML = "";
        statusLine.append(el("span", { class: "dot" }),
          ready
            ? "模型与 ffmpeg 就绪，可以转写"
            : "运行 scripts/setup-asr-env.sh 安装依赖后重试");
        btn.disabled = !ready;
      })
      .catch((e) => {
        badge.textContent = "● 后端不可用";
        badge.className = "atc-badge err";
        statusLine.className = "atc-status err";
        statusLine.innerHTML = "";
        statusLine.append(el("span", { class: "dot" }), "无法连接后端（" + (e && e.message ? e.message : e) + "）");
        btn.disabled = true;
      });

    btn.addEventListener("click", () => {
      if (busy || uploading) return;
      const audioPath = pathInput.value.trim();
      if (!audioPath) {
        statusLine.className = "atc-status warn";
        statusLine.innerHTML = "";
        statusLine.append(el("span", { class: "dot" }), "⚠ 请先选择文件或填写音频路径");
        return;
      }
      busy = true;
      btn.disabled = true;
      btn.textContent = "⏳ 转写中…";
      statusLine.className = "atc-status busy";
      statusLine.innerHTML = "";
      statusLine.append(el("span", { class: "dot atc-pulse" }), "正在转写，请保持此页面打开（3h 音频约 40–90 分钟）…");

      api("/transcribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ audioPath, language: langSel.value }),
      })
        .then((r) => {
          if (!r.ok) throw new Error(r.error || "失败");
          showResult(r);
          statusLine.className = "atc-status ok";
          statusLine.innerHTML = "";
          statusLine.append(el("span", { class: "dot" }), "✓ 转写完成");
        })
        .catch((e) => {
          statusLine.className = "atc-status err";
          statusLine.innerHTML = "";
          statusLine.append(el("span", { class: "dot" }), "❌ " + e.message);
        })
        .finally(() => {
          busy = false;
          btn.disabled = false;
          btn.textContent = "🚀 开始转写";
        });
    });

    function showResult(r) {
      resultBox.style.display = "block";
      resultBox.innerHTML = "";
      resultBox.append(
        el("div", { class: "atc-meta" },
          `时长 ${Math.round((r.durationSec || 0) / 60)}min · 耗时 ${r.wallSec}s · RTF ${r.rtf} · 语言 ${r.language || "?"}`
          + (uploaded && uploaded.path ? `\n暂存：${uploaded.path}` : "")),
        el("pre", { class: "atc-result" }, r.text || "(空)"),
        el("div", { class: "atc-actions" },
          makeGhostBtn("📋 复制", async (b) => {
            try {
              await navigator.clipboard.writeText(r.text);
              b.textContent = "✓ 已复制";
            } catch {}
            setTimeout(() => (b.textContent = "📋 复制"), 1500);
          }),
          makeGhostBtn("⬇ 下载", () => {
            const blob = new Blob([r.text], { type: "text/plain;charset=utf-8" });
            const a = document.createElement("a");
            a.href = URL.createObjectURL(blob);
            a.download = (audioPath.split("/").pop() || "transcript").replace(/\.\w+$/, "") + ".txt";
            a.click();
          }),
        ),
      );
    }

    function makeGhostBtn(label, onTap) {
      const b = el("button", { type: "button", class: "atc-btn-ghost" }, label);
      b.addEventListener("click", () => onTap(b));
      return b;
    }

    root.append(el("div", { class: "atc-foot" },
      "提示：浏览器选择的文件会先上传到服务端暂存（/tmp 下，重启后清除）；也可直接填服务端可访问的绝对路径。"));

    return root;
  }

  async function apiUpload(file) {
    const r = await fetch("/api/audio-transcriber/upload?name=" + encodeURIComponent(file.name || "audio.bin"), {
      method: "POST",
      body: file,
    });
    if (!r.ok) {
      const body = await r.json().catch(() => ({}));
      throw new Error(body.error || "HTTP " + r.status);
    }
    return r.json();
  }

  return (require) => {
      return {
        name: "audio-transcriber",
        buildPanel,
      };
  };
}
