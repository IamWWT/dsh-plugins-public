export interface NavigateTarget {
  readonly sessionId: string
  readonly parentSessionId?: string
}

let navigate: ((target: NavigateTarget) => void) | undefined

export function setNavigate(next: ((target: NavigateTarget) => void) | undefined): () => void {
  navigate = next
  return () => {
    if (navigate === next) navigate = undefined
  }
}

export function openTarget(target: NavigateTarget): void {
  try {
    navigate?.(target)
  } catch {
  }
}
