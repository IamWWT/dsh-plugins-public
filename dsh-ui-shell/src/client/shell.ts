type H = (type: unknown, props?: Record<string, unknown> | null, ...children: unknown[]) => unknown;

export interface ReactLike {
  createElement: H;
  useRef: <T>(initial: T) => { current: T };
  useState: <S>(initial: S) => [S, (next: S) => void];
  useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) => void;
}

const CSS = `
.dsu-logo-shift{position:relative;height:14px!important;padding:0!important;margin-bottom:4px!important;overflow:visible!important}
.dsu-logo-shift + button,
.dsu-logo-shift + div:has(> [data-slot="sidebar.session.action"]){margin-right:82px!important}
.dsu-logo-shift>button:last-of-type:not(:has([data-dsh-ui-shell])){position:absolute;top:calc(100% + 9px);right:0;z-index:5}
[data-dsh-ui-shell="mark"]{display:none}
[class*="railMark"] [data-dsh-ui-shell="mark"]{display:block;color:var(--dsw-alias-label-secondary)}
.dsu-shift-name{display:none}
@media(max-width:767px){.dsu-logo-shift + button,.dsu-logo-shift + div:has(> [data-slot="sidebar.session.action"]){margin-right:92px!important}}
`;

let styled = false;

function styleOnce(): void {
  if (styled || typeof document === "undefined") return;
  styled = true;
  const el = document.createElement("style");
  el.setAttribute("data-dsh-ui-shell-style", "");
  el.textContent = CSS;
  document.head.appendChild(el);
}

function brandMark(R: ReactLike): (p?: { size?: number }) => unknown {
  return (p) =>
    R.createElement(
      "svg",
      {
        "data-dsh-ui-shell": "mark",
        width: p?.size ?? 20,
        height: p?.size ?? 20,
        viewBox: "0 0 24 24",
        fill: "none",
        "aria-hidden": "true",
      },
      R.createElement("rect", {
        x: 3,
        y: 4,
        width: 18,
        height: 16,
        rx: 3,
        stroke: "currentColor",
        strokeWidth: 1.8,
      }),
      R.createElement("path", { d: "M9.5 4v16", stroke: "currentColor", strokeWidth: 1.8 }),
    );
}

function brandShift(R: ReactLike): () => unknown {
  return () => {
    styleOnce();
    const ref = R.useRef<HTMLElement | null>(null);
    R.useEffect(() => {
      const span = ref.current ?? document.querySelector<HTMLElement>('[data-dsh-ui-shell="name"]');
      if (span === null || span === undefined) return;
      const row = span.closest("div[data-window-drag]");
      if (row === null) return;
      let toggle: Element | null = null;
      try {
        toggle = row.querySelector("button:last-of-type:not(:has([data-dsh-ui-shell]))");
      } catch {
        return;
      }
      if (toggle === null) return;
      row.classList.add("dsu-logo-shift");
      return () => {
        row.classList.remove("dsu-logo-shift");
      };
    }, []);
    return R.createElement("span", {
      "data-dsh-ui-shell": "name",
      className: "dsu-shift-name",
      ref,
      "aria-hidden": "true",
    });
  };
}

export function makeShell(R: ReactLike): {
  ShellBrandShift: () => unknown;
  ShellBrandMark: (p?: { size?: number }) => unknown;
} {
  return {
    ShellBrandShift: brandShift(R),
    ShellBrandMark: brandMark(R),
  };
}
