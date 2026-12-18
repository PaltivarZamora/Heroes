import type { CombatDisplayEvent } from './combatDisplayEvent'

const pendingByStack = new Map<string, CombatDisplayEvent[]>()

export type CoverSwapFctEmitter = (
  stackId: string,
  events: CombatDisplayEvent[],
) => void

let emitter: CoverSwapFctEmitter | null = null

export function setCoverSwapFctEmitter(fn: CoverSwapFctEmitter | null): void {
  emitter = fn
}

export function queueCoverSwapDeferredFct(event: CombatDisplayEvent): void {
  if (!event.cover) {
    return
  }
  const list = pendingByStack.get(event.stackId) ?? []
  list.push(event)
  pendingByStack.set(event.stackId, list)
}

export function flushCoverSwapDeferredFct(stackId: string): void {
  if (!emitter) {
    pendingByStack.delete(stackId)
    return
  }
  const events = pendingByStack.get(stackId)
  if (!events || events.length === 0) {
    return
  }
  pendingByStack.delete(stackId)
  emitter(stackId, events)
}

export function clearCoverSwapDeferredFct(): void {
  pendingByStack.clear()
}