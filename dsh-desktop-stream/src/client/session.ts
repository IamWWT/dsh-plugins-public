import { useSyncExternalStore } from 'react'

export interface ControlSnapshot {

  control: boolean

  label: string

  disconnectRequests: number
}

let snapshot: ControlSnapshot = { control: false, label: '本机桌面', disconnectRequests: 0 }
const listeners = new Set<() => void>()

function publish(next: ControlSnapshot): void {
  snapshot = next
  for (const listener of listeners) listener()
}

export function setControl(control: boolean, label?: string): void {
  if (snapshot.control === control && (label === undefined || snapshot.label === label)) return
  publish({ ...snapshot, control, ...(label === undefined ? {} : { label }) })
}

export function requestDisconnect(): void {
  publish({ ...snapshot, disconnectRequests: snapshot.disconnectRequests + 1 })
}

export function subscribeControl(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function getControlSnapshot(): ControlSnapshot {
  return snapshot
}

export function useControl(): ControlSnapshot {
  return useSyncExternalStore(subscribeControl, getControlSnapshot, getControlSnapshot)
}
