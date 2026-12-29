import type { ReactLike } from './shell.ts'
import type { SkinId } from './skin.ts'
import { SKINS } from './skin.ts'
import { makeFullscreenControl } from './fullscreen.ts'

const CSS = `
.dshskin{display:flex;flex-direction:column;gap:10px;font-size:13px}
.dshskin-row{min-height:64px;box-sizing:border-box;display:flex;gap:10px;align-items:flex-start;padding:8px 10px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-1);cursor:pointer}
.dshskin-row.on{border-color:var(--dsw-alias-brand-primary)}
.dshskin-label{display:block;font-weight:600;color:var(--dsw-alias-label-primary)}
.dshskin-hint{display:block;color:var(--dsw-alias-label-secondary);font-size:12px;margin-top:2px}
.dshskin-foot{color:var(--dsw-alias-label-secondary);font-size:12px}
.dshskin-fullscreen{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:8px}
.dshskin-fullscreen button{min-height:44px;padding:8px 16px;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);cursor:pointer}
`;

export interface SkinSettingsDeps {
  current: () => SkinId;
  select: (id: SkinId) => void;
}

export function makeSkinSettings(R: ReactLike, deps: SkinSettingsDeps): () => unknown {
  const FullscreenControl = makeFullscreenControl(R);
  return () => {
    R.useEffect(() => {
      const style = document.createElement('style'); style.textContent = CSS;
      style.setAttribute('data-dsh-ui-shell-skin-style', ''); document.head.appendChild(style);
      return () => style.remove();
    }, []);
    const [active, setActive] = R.useState<SkinId>(deps.current());
    const pick = (id: SkinId): void => {
      deps.select(id);
      setActive(id);
    };
    return R.createElement(
      'div',
      { className: 'dshskin', 'data-dsh-ui-shell-settings': '' },
      R.createElement('div', { className: 'dshskin-fullscreen' },
        R.createElement(FullscreenControl, null),
        R.createElement('span', { className: 'dshskin-foot' }, '隐藏浏览器栏，更沉浸地阅读；按 Esc 或手机返回键可退出。')),
      R.createElement(
        'div',
        { className: 'dshskin-foot' },
        '皮肤同时切换画面与配色；文字和输入区保留阅读底色。无皮肤恢复原主题；系统开启「减少动态效果」时停止动画。',
      ),
      ...SKINS.map((skin) =>
        R.createElement(
          'label',
          {
            key: skin.id,
            className: `dshskin-row${active === skin.id ? ' on' : ''}`,
            'data-dsh-ui-shell-skin-option': skin.id,
            style: { borderLeft: `6px solid ${skin.colors?.[5] ?? 'var(--dsw-alias-border-l2)'}` },
          },
          R.createElement('input', {
            type: 'radio',
            name: 'dsh-ui-shell-skin',
            checked: active === skin.id,
            onChange: () => pick(skin.id),
          }),
          R.createElement(
            'span',
            null,
            R.createElement('span', { className: 'dshskin-label' }, skin.label),
            R.createElement('span', { className: 'dshskin-hint' }, skin.hint),
          ),
        ),
      ),
    );
  };
}
