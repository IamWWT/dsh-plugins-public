export type RfbEventName =
  | 'connect'
  | 'disconnect'
  | 'credentialsrequired'
  | 'securityfailure'
  | 'desktopname'
  | 'clipboard'
  | 'bell'

export interface RfbOptions {

  credentials?: { password?: string; username?: string; target?: string }

  shared?: boolean

  viewOnly?: boolean

  wsProtocols?: string[]
}

export default class RFB {
  constructor(target: HTMLElement, urlOrChannel: string | WebSocket, options?: RfbOptions)

  viewOnly: boolean

  scaleViewport: boolean

  resizeSession: boolean

  clipViewport: boolean

  focusOnClick: boolean

  background: string

  qualityLevel: number

  compressionLevel: number

  readonly _fbWidth?: number
  readonly _fbHeight?: number

  disconnect(): void

  sendCredentials(credentials: { password?: string; username?: string; target?: string }): void
  addEventListener(type: RfbEventName, listener: (event: Event) => void): void
  removeEventListener(type: RfbEventName, listener: (event: Event) => void): void
}
