const CSS = `
.dsu-sidebar-fullscreen{position:fixed;z-index:110;pointer-events:auto;line-height:0}
.dsu-fullscreen-control{display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap}
.dsu-fullscreen-icon,.dsu-fullscreen-text{display:inline-flex;align-items:center;justify-content:center;cursor:pointer;color:var(--dsw-alias-label-secondary);background:transparent;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;font:inherit}
.dsu-fullscreen-icon{width:34px;height:32px;padding:6px;box-sizing:border-box}
.dsu-fullscreen-text{min-height:44px;padding:8px 16px}
.dsu-fullscreen-icon:hover,.dsu-fullscreen-text:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dsu-fullscreen-control button:focus-visible{outline:2px solid var(--dsw-alias-link);outline-offset:2px}
.dsu-fullscreen-error{color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.6}
.dsu-fullscreen-error.floating{margin:0;left:auto;width:auto;position:fixed;top:70px;right:12px;z-index:300;max-width:min(360px,calc(100vw - 48px));padding:16px;background:var(--dsw-alias-bg-overlay);border:1px solid var(--dsw-alias-border-l2);border-radius:12px;box-shadow:0 8px 28px var(--dsw-alias-bg-mask-2)}
.dsu-fullscreen-error.floating::backdrop{background:transparent}
.dsu-fullscreen-error button{margin-left:8px;min-height:36px;padding:4px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:var(--dsw-alias-bg-layer-1);color:inherit}
nav button:has([data-dsh-hidden-plugin-entry]),nav button:has([data-dsh-hidden-panel-entry]){display:none!important}
nav button[aria-label*="代码评审"],nav button[aria-label*="免费搜索"],
nav button[aria-label*="Code Review"],nav button[aria-label*="Free Search"]{display:none!important}
@media(min-width:520px){
[data-menu-material]:has([data-dsh-more-row]) [class*="_viewport"]{display:grid!important;grid-template-columns:repeat(2,minmax(0,1fr))!important;gap:4px;padding:6px}
[data-menu-material]:has([data-dsh-more-row]) [class*="_itemWrap"]{min-width:0}
[data-menu-material]:has([data-dsh-more-row]) [class*="_itemLabel"]{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
[data-menu-material]:has([data-dsh-more-row]) [role="separator"],[data-menu-material]:has([data-dsh-more-row]) [role="presentation"]{grid-column:1/-1}
}
[data-menu-material]{background:var(--dsw-alias-bg-overlay)!important;border:1px solid var(--dsw-alias-border-l2)!important;box-shadow:0 12px 32px var(--dsw-alias-bg-mask-2)!important;backdrop-filter:none!important}
[data-menu-material] [role="menuitem"]{min-height:40px!important;padding:8px 10px!important;border-radius:8px;display:flex;align-items:center;gap:10px;font-size:13px!important;line-height:1.45;box-sizing:border-box}
[data-menu-material] [role="menuitem"]>span[aria-hidden]:first-child{flex:0 0 18px;display:inline-flex;justify-content:center;font-size:14px;line-height:1}
[data-menu-material] [role="menuitem"]>svg:first-child{flex:0 0 18px;box-sizing:border-box}
[data-menu-material] [role="menuitem"]>span[class*="_itemIcon"]{flex:0 0 18px;display:inline-flex;justify-content:center}
[data-menu-material] [role="menuitem"]>span[class*="_itemLabel"]:first-child::before{content:"";flex:0 0 18px;display:inline-flex;width:18px;height:18px;margin-right:10px;border-radius:50%;background:radial-gradient(circle at center,var(--dsw-alias-label-caption) 0 2.5px,transparent 2.5px);box-sizing:border-box;align-self:center}
[data-menu-material] [role="menuitem"]>span[class*="_itemLabel"]:first-child{display:flex;align-items:center}
[class*="_footerActions"]{flex-direction:column!important;align-items:stretch!important}
[class*="_footerActions"] button{box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2)!important;border-radius:12px!important;background:var(--dsw-alias-bg-layer-1)!important;min-height:44px}
[data-slot="sidebar.settings"]{border-top:1px solid var(--dsw-alias-border-l2);padding-top:10px;margin-top:10px}
[data-slot="sidebar.settings"] button{box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2)!important;border-radius:12px!important;background:var(--dsw-alias-bg-layer-1)!important;min-height:44px}
.dsu-skin-mask{position:fixed;inset:0;z-index:10000;background:var(--dsw-alias-bg-mask-2,rgba(0,0,0,.55));display:grid;place-items:center;padding:20px}
.dsu-skin-dialog{box-sizing:border-box;width:min(620px,100%);max-height:90dvh;overflow:auto;border:1px solid var(--dsw-alias-border-l2);border-radius:22px;padding:24px;background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);box-shadow:0 24px 80px rgba(0,0,0,.3)}
.dsu-dialog-heading{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:18px}
.dsu-dialog-heading h2{font-size:22px;margin:0}
.dsu-dialog-heading button{min-height:44px;padding:0 16px;border-radius:10px;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:inherit;cursor:pointer}
.dsu-mobile-menu,.dsu-drawer-scrim{display:none}
[class*="_frame"]:has(.dsu-skin-mask)>[data-shell-overlay]{z-index:200}
@media(max-width:767px){
.dsu-fullscreen-icon{width:44px;height:44px}
[class*="_frame"]:has(>[data-shell-overlay]){grid-template-columns:0 minmax(0,1fr) 0!important;transition:none!important}
[class*="_frame"][data-sidebar-collapsed]>[class*="_sidebarCol"]{visibility:hidden;pointer-events:none}
[class*="_frame"]:not([data-sidebar-collapsed])>[class*="_sidebarCol"]{position:absolute;inset:0 auto 0 0;width:min(84vw,300px)!important;z-index:100;box-shadow:8px 0 32px var(--dsw-alias-bg-mask-2)}
[class*="_frame"]>[class*="_centerCol"]{grid-column:2;grid-row:1;min-width:0}
[data-conversation-header-leading]{min-width:40px}
header:has(>[data-conversation-header-leading]){min-height:54px;padding-left:12px!important}
[class*="_centerCol"]>[data-slot="main"]:not(:has([data-conversation-header-leading])){padding-top:52px;box-sizing:border-box}
.dsu-mobile-menu{display:grid;place-items:center;position:absolute;left:8px;top:3px;width:44px;height:44px;padding:0;border:0;border-radius:12px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);cursor:pointer}
[class*="_frame"]:not([data-sidebar-collapsed]) .dsu-mobile-menu{display:none}
[class*="_frame"]:not([data-sidebar-collapsed]) .dsu-drawer-scrim{display:block;position:fixed;inset:0;border:0;background:var(--dsw-alias-bg-mask-2);cursor:pointer}
[data-side="sidebar"]{display:none!important}
[data-rightbar-col]{grid-column:3!important;position:fixed!important;inset:0 0 0 auto;width:0;z-index:90}
[data-rightbar-col]>[data-slot="rightbar"]>div{max-width:100vw!important}
[data-side="rightbar"]{display:none!important}
[role="menuitem"],[class*="_rail"] button,[class*="_panelRow"],[class*="_footerActions"] button{min-height:44px!important}
[class*="_footerActions"]{gap:8px!important;padding-bottom:env(safe-area-inset-bottom,0px)}
[data-slot="conversation.composer.bar"] [class*="_trailing"]{max-width:100%;flex-wrap:wrap;justify-content:flex-end;gap:8px}
[data-slot="conversation.composer.bar"] [class*="_standardControls"]{flex-wrap:wrap;min-width:0;gap:8px}
[data-slot="conversation.input.right"]{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0}
[class*="_composer"]{padding-bottom:max(10px,env(safe-area-inset-bottom,0px))!important;min-width:0}
[role="dialog"]{box-sizing:border-box;max-width:calc(100vw - 16px)!important;max-height:calc(100dvh - 16px)!important}
[data-shortcut-modal="settings"],[class*="_settingsPanel"],[class*="_dialogPanel"]{width:calc(100vw - 16px)!important;min-width:0!important}
[data-shortcut-modal="settings"]{height:calc(100dvh - 16px)!important}
[data-shortcut-modal="settings"] button{min-height:44px!important}
[data-slot="sidebar"] [class*="_collapsed"] button{min-width:44px!important}
.dsu-skin-mask{padding:8px}
.dsu-skin-dialog{padding:18px;max-height:calc(100dvh - 16px);border-radius:16px}
}
`
export function mountResponsive(doc: Document): () => void {
  const style = doc.createElement('style');style.setAttribute('data-dsh-ui-shell-responsive','');style.textContent=CSS;doc.head.appendChild(style)
  return () => style.remove()
}
