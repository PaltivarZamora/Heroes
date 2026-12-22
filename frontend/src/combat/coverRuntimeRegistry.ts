import type { CoverSwapRuntime, CoverSwapStep } from './battleCoverSwap'
import { flushCoverSwapDeferredFct } from './coverSwapFctBridge'
import {
  clearCoverRuntimeKeys,
  noteCoverRuntimeEnded,
} from './coverDevTrace'
import { sleepMs } from './combatUnitAnimVisual'

/** Running covers, keyed by stack id. Visual replacements do not touch this. */

const covers = new Map<string, CoverSwapRuntime>()

type CoverRuntimeStartedHook = (stackId: string, step: CoverSwapStep) => void
type CoverRuntimeSwappedHook = (stackId: string) => void

let coverRuntimeStartedHook: CoverRuntimeStartedHook | null = null
let coverRuntimeSwappedHook: CoverRuntimeSwappedHook | null = null

export function setCoverRuntimeHandoffHooks(opts: {
  onStarted?: CoverRuntimeStartedHook | null
  onSwapped?: CoverRuntimeSwappedHook | null
}): void {
  if ('onStarted' in opts) {
    coverRuntimeStartedHook = opts.onStarted ?? null
  }
  if ('onSwapped' in opts) {
    coverRuntimeSwappedHook = opts.onSwapped ?? null
  }
}

/** BR S13-93 temporary. */
export function coverRuntimeCount(): number {
  return covers.size
}

function coverSequenceDone(cover: CoverSwapRuntime, nowMs: number): boolean {
  if (cover.timing === 'die' && cover.dieSchedule) {
    return nowMs >= cover.dieSchedule.sequenceEndMs
  }
  return nowMs >= cover.startedMs + cover.durationMs
}

export function putCoverRuntime(
  stackId: string,
  runtime: CoverSwapRuntime,
): void {
  const first = !covers.has(stackId)
  covers.set(stackId, runtime)
  if (first) {
    coverRuntimeStartedHook?.(stackId, runtime.step)
    if (runtime.swapped) {
      coverRuntimeSwappedHook?.(stackId)
    }
  }
}

export function getCoverRuntime(
  stackId: string,
): CoverSwapRuntime | undefined {
  return covers.get(stackId)
}

export function clearCoverRuntimes(): void {
  covers.clear()
  clearCoverRuntimeKeys()
}

/** Mark swap once, drop the entry when the sequence ends. */
/** Block until presented cover sequences finish (ticks swap + deferred FCT). */
export async function awaitCoverRuntimesForStacks(
  stackIds: Iterable<string>,
  isCancelled?: () => boolean,
): Promise<void> {
  const pending = new Set(stackIds)
  if (pending.size === 0) {
    return
  }
  for (;;) {
    const nowMs = performance.now()
    for (const id of [...pending]) {
      if (!getCoverRuntime(id)) {
        pending.delete(id)
        continue
      }
      tickCoverRuntime(id, nowMs)
      if (!getCoverRuntime(id)) {
        pending.delete(id)
      }
    }
    if (pending.size === 0) {
      return
    }
    if (isCancelled?.()) {
      return
    }
    await sleepMs(16, isCancelled)
  }
}

export function tickCoverRuntime(
  stackId: string,
  nowMs: number,
): CoverSwapRuntime | undefined {
  const cover = covers.get(stackId)
  if (!cover) {
    return undefined
  }
  if (!cover.swapped && nowMs >= cover.swapAtMs) {
    cover.swapped = true
    flushCoverSwapDeferredFct(stackId)
    coverRuntimeSwappedHook?.(stackId)
  }
  if (coverSequenceDone(cover, nowMs)) {
    covers.delete(stackId)
    noteCoverRuntimeEnded(stackId, cover.step)
    return undefined
  }
  return cover
}
