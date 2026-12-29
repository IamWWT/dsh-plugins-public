import { makeTtsFactory } from "./tts-ui.mjs";
import { makeAsrFactory } from "./asr-ui.mjs";

const STYLE_ID = "dsh-audio-tabs-style";
const PANEL_KEY = "dsh-audio";

function ensureStyle() {
  if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
  const css = `
.dsh-audio-tabs{display:flex;flex-direction:column;height:100%;min-width:0;color:var(--dsw-alias-label-primary,#e5e7eb)}
.dsh-audio-tabbar{display:flex;gap:4px;padding:0 4px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.08));flex:none}
.dsh-audio-tab{appearance:none;border:none;background:transparent;color:var(--dsw-alias-label-secondary,#9ca3af);font:inherit;font-size:13px;padding:9px 14px;cursor:pointer;border-bottom:2px solid transparent;margin-bottom:-1px;transition:color .15s,border-color .15s}
.dsh-audio-tab:hover{color:var(--dsw-alias-label-primary,#e5e7eb)}
.dsh-audio-tab[aria-selected="true"]{color:var(--dsw-alias-label-primary,#e5e7eb);border-bottom-color:var(--dsw-alias-brand-primary-new-colorprimary-new-color,#4176e6);font-weight:600}
.dsh-audio-tab:focus-visible{outline:2px solid var(--dsw-alias-link,#4176e6);outline-offset:-2px;border-radius:6px}
.dsh-audio-tabbody{flex:1;min-height:0;overflow-y:auto;display:none}
.dsh-audio-tabbody.active{display:block}
@media(prefers-reduced-motion:reduce){.dsh-audio-tab{transition:none}}
`;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = css;
  (document.head || document.documentElement).appendChild(style);
}

function buildTabbedPanel(React, h, panels) {
  ensureStyle();
  const root = document.createElement("div");
  root.className = "dsh-audio-tabs";

  const bar = document.createElement("div");
  bar.className = "dsh-audio-tabbar";
  bar.setAttribute("role", "tablist");
  root.appendChild(bar);

  const bodies = new Map();
  const buttons = new Map();

  function select(key) {
    for (const [k, btn] of buttons) {
      const on = k === key;
      btn.setAttribute("aria-selected", on ? "true" : "false");
      btn.tabIndex = on ? 0 : -1;
    }
    for (const [k, body] of bodies) {
      body.classList.toggle("active", k === key);
      if (k === key && !body.dataset.built) {
        body.dataset.built = "1";
        body.appendChild(panels[k].build());
      }
    }
  }

  for (const key of ["tts", "asr"]) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "dsh-audio-tab";
    btn.setAttribute("role", "tab");
    btn.textContent = panels[key].label;
    btn.addEventListener("click", () => select(key));
    bar.appendChild(btn);
    buttons.set(key, btn);

    const body = document.createElement("div");
    body.className = "dsh-audio-tabbody";
    body.setAttribute("role", "tabpanel");
    root.appendChild(body);
    bodies.set(key, body);
  }

  select("tts");
  return root;
}

if (typeof window !== "undefined" && window.__ModuleLoader__) {
  window.__ModuleLoader__.load({
    id: "dsh-audio",
    factory: (require) => {
      const tts = makeTtsFactory()(require);
      const asr = makeAsrFactory()(require);

      let React = null;
      try { React = require("react"); } catch {}
      const h = React && React.createElement;

      function TabHost() {
        const ref = React.useRef(null);
        React.useEffect(() => {
          if (ref.current && !ref.current.dataset.audioReady) {
            ref.current.dataset.audioReady = "1";
            ref.current.appendChild(buildTabbedPanel(React, h, {
              tts: { label: "文字转语音", build: tts.buildPanel },
              asr: { label: "语音转文字", build: asr.buildPanel },
            }));
          }
        }, []);
        return h("div", { ref, style: { height: "100%", overflow: "hidden", background: "transparent" } });
      }

      return {
        name: "dsh-audio",
        inject: ["slots", "layout"],
        apply(ctx) {
          const get = ctx && ctx.get ? (k) => ctx.get(k) : () => undefined;
          const slots = get("slots");
          const layout = get("layout");

          if (React && slots) tts.registerConfigCard(ctx, slots);

          if (React && slots && layout) {
            const { MenuItemButton } = require("@deepseek-ai/dsh-client-ui-primitives");
            slots.inject("main", () => slots.register(
              { name: "main", key: PANEL_KEY, label: () => "语音互转" }, () => h(TabHost, null)));
            slots.inject("sidebar.panellist.actions", () => slots.register(
              { name: "sidebar.panellist.actions", id: PANEL_KEY, order: 30 },
              (props) => h(MenuItemButton, {
                icon: h("svg", {
                  width: 16, height: 16, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
                  strokeWidth: 1.7, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true,
                },
                  h("path", { d: "M4 10v4h3l4 3V7l-4 3H4z" }),
                  h("path", { d: "M15 9a4 4 0 0 1 0 6" }),
                  h("path", { d: "M17.5 6.5a8 8 0 0 1 0 11" })),
                onSelect: () => { props.onDismiss(); layout.selectPanel(PANEL_KEY); },
              }, "语音互转")));
            return;
          }

          console.warn("[dsh-audio] 菜单入口不可用：宿主 slots/layout 或 React 缺失");
        },
      };
    },
  });
}
