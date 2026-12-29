export const PLUGIN_ID = 'dsh-agent-status'

export const VERSION = '0.1.6'

export const TAB_ID = 'dsh-agent-status'

export const OVERVIEW_SECTION_ID = 'agent-overview'

export const OVERVIEW_SECTION_ORDER = 50

export const TAB_KIND = 'agent-status'

export const TAB_TITLE = 'Agent 动态'

export const ROUTES = {
  state: '/api/agent-status.state',
} as const

export const PANEL_POLL_MS = 1_000

export const IDLE_POLL_MS = 3_000

export const STATE_TTL_MS = 500

export const TOOL_NAMES = {
  show: 'show_agent_status',
} as const

export const SUBAGENT_CHAT_ADDRESS = 'dsh-resource://subagentchat/session/'
