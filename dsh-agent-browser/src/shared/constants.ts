
export const PLUGIN_ID = 'dsh-agent-browser'

export const VERSION = '0.2.4'

export const TAB_ID = 'dsh-agent-browser'

export const TAB_KIND = 'agent-browser'

export const TAB_TITLE = 'Agent 浏览器'

export const ROUTES = {
  health: '/api/agent-browser.health',
  state: '/api/agent-browser.state',
  screenshot: '/api/agent-browser.screenshot',
} as const

export const PANEL_POLL_MS = 500

export const IDLE_POLL_MS = 3_000

export const ACTIVITY_GRACE_MS = 8_000

export const TOOL_NAMES = {
  open: 'browser_open',
  snapshot: 'browser_snapshot',
  click: 'browser_click',
  fill: 'browser_fill',
  press: 'browser_press',
  screenshot: 'browser_screenshot',
  login: 'browser_login',
  close: 'browser_close',
  dialog: 'browser_dialog',
  console: 'browser_console',
  evaluate: 'browser_evaluate',
  hover: 'browser_hover',
  drag: 'browser_drag',
  waitForText: 'browser_wait_for_text',
  navigateHistory: 'browser_navigate_history',
  network: 'browser_network',
  upload: 'browser_upload',
  tabs: 'browser_tabs',
} as const

export const CONSOLE_BUFFER_LIMIT = 200

export const NETWORK_BUFFER_LIMIT = 300

export const PAGE_SIZE_DEFAULT = 50

export const PAGE_SIZE_MAX = 100

export const CONSOLE_TEXT_LIMIT = 500

export const WAIT_TEXT_DEFAULT_TIMEOUT_MS = 5_000

export const WAIT_TEXT_POLL_MS = 150

export const WAIT_TEXT_MAX_CHARS = 20_000

export const WAIT_TEXT_SAMPLE_CHARS = 500

export const EVALUATE_VALUE_LIMIT = 20_000

export const UPLOAD_MAX_BYTES = 50 * 1024 * 1024

export const MAX_TABS_DEFAULT = 8

export const MAX_TABS_MIN = 1

export const MAX_TABS_MAX = 16

export const SHOT_DIR_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1_000
