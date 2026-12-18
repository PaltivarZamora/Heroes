/** Monotonic battle paint time; advanced from the battle RAF without CombatScreen setState. */

let paintNowMs = performance.now()
const listeners = new Set<() => void>()

export const battlePaintNowMsRef = { get current() {
  return paintNowMs
}, set current(v: number) {
  paintNowMs = v
} }

export function subscribeBattlePaint(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getBattlePaintSnapshot(): number {
  return paintNowMs
}

export function advanceBattlePaintClock(nowMs: number): void {
  paintNowMs = nowMs
  for (const listener of listeners) {
    listener()
  }
}