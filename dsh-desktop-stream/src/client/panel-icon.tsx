import { createElement, type ReactElement } from 'react'

export function panelMenuIcon(): ReactElement {
  return createElement(
    'svg',
    {
      xmlns: 'http://www.w3.org/2000/svg',
      width: 16,
      height: 16,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.7,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': 'true',
      focusable: 'false',
    },
    createElement('rect', { x: 3, y: 4, width: 18, height: 12, rx: 2 }),
    createElement('path', { d: 'M12 16v4' }),
    createElement('path', { d: 'M8 20h8' }),
  )
}
