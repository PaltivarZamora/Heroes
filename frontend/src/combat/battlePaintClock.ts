/** Monotonic battle paint time; single RAF loop advances clock without CombatScreen setState. */

let paintNowMs = performance.now()
const listeners = new Set<() => void>()
const frameHooks = new Set<(nowMs: number) => void>()

let loopEnabled = false
let rafId = 0

export const battlePaintNowMsRef = {
  get current() {
    return paintNowMs
  },
  set current(v: number) {
    paintNowMs = v
  },
}

function stopBattlePaintRaf(): void {
  if (rafId !== 0) {
    cancelAnimationFrame(rafId)
    rafId = 0
  }
}

function battlePaintRafTick(now: number): void {
  rafId = 0
  if (!loopEnabled && listeners.size === 0 && frameHooks.size === 0) {
    return
  }
  paintNowMs = now
  battlePaintNowMsRef.current = now
  for (const listener of listeners) {
    listener()
  }
  for (const hook of frameHooks) {
    hook(now)
  }
  rafId = requestAnimationFrame(battlePaintRafTick)
}

function ensureBattlePaintRaf(): void {
  if (rafId === 0) {
    rafId = requestAnimationFrame(battlePaintRafTick)
  }
}

/** CombatScreen: enable while an active battle should animate paint (~60 Hz). */
export function setBattlePaintLoopEnabled(enabled: boolean): void {
  loopEnabled = enabled
  if (enabled) {
    ensureBattlePaintRaf()
  } else if (listeners.size === 0 && frameHooks.size === 0) {
    stopBattlePaintRaf()
  }
}

/** Imperative hooks (FCT tick) on the same RAF as the paint clock. */
export function registerBattlePaintFrameHook(
  hook: (nowMs: number) => void,
): () => void {
  frameHooks.add(hook)
  ensureBattlePaintRaf()
  return () => {
    frameHooks.delete(hook)
    if (!loopEnabled && listeners.size === 0 && frameHooks.size === 0) {
      stopBattlePaintRaf()
    }
  }
}

export function subscribeBattlePaint(listener: () => void): () => void {
  listeners.add(listener)
  ensureBattlePaintRaf()
  return () => {
    listeners.delete(listener)
    if (!loopEnabled && listeners.size === 0 && frameHooks.size === 0) {
      stopBattlePaintRaf()
    }
  }
}

export function getBattlePaintSnapshot(): number {
  return paintNowMs
}

/** @deprecated Prefer singleton RAF via setBattlePaintLoopEnabled. */
export function advanceBattlePaintClock(nowMs: number): void {
  paintNowMs = nowMs
  battlePaintNowMsRef.current = nowMs
  for (const listener of listeners) {
    listener()
  }
}