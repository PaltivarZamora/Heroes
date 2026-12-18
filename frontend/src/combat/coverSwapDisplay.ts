import type { Dispatch, SetStateAction } from 'react'
import type { ReferenceCatalog } from '../town/catalog'
import { updateSession } from '../session/store'
import {
  coverPolymorphConfig,
  coverRezConfig,
  coverRezPhoenixConfig,
  warnCoverConfigOnce,
  type CoverConfigPair,
} from './battleCoverSwapConfig'
import {
  coverEffectDurationMs,
  loadCoverEffect,
  makeSheetCoverRuntime,
  playCoverSoundOnce,
  type CoverEffectSheet,
  type CoverSwapRuntime,
  type CoverSwapStep,
} from './battleCoverSwap'
import { buildCoverPaintPair } from './coverStackPaint'
import { isPolymorphed } from './condition'
import {
  coverRuntimeAlreadyLive,
  noteCoverRuntimeStarted,
} from './coverDevTrace'
import { unitAttackShape, unitById } from '../town/catalog'
import {
  fctReviveLine,
  mergeHitBundle,
  type CombatDisplayEvent,
  type FctLine,
  type HitDisplayBundle,
} from './combatDisplayEvent'
import { queueCoverSwapDeferredFct } from './coverSwapFctBridge'
import { putCoverRuntime } from './coverRuntimeRegistry'
import { clearStaleDieVisualForStack } from './combatStackCoverPaint'
import type { StackBattleVisual } from './combatUnitAnimVisual'
import type { CombatStack } from './battle'

export type CoverDisplayCue = {
  step: CoverSwapStep
  pairKey: 'cover_polymorph' | 'cover_rez' | 'cover_rez_phoenix'
}

export function coverCueForPolymorphIn(
  catalog: ReferenceCatalog,
): CoverDisplayCue | null {
  return coverPolymorphConfig(catalog)
    ? { step: 'polymorph_in', pairKey: 'cover_polymorph' }
    : null
}

export function coverCueForPolymorphOut(
  catalog: ReferenceCatalog,
): CoverDisplayCue | null {
  return coverPolymorphConfig(catalog)
    ? { step: 'polymorph_out', pairKey: 'cover_polymorph' }
    : null
}

export function coverCueForRez(
  catalog: ReferenceCatalog,
): CoverDisplayCue | null {
  return coverRezConfig(catalog) ? { step: 'rez', pairKey: 'cover_rez' } : null
}

export function coverCueForPhoenixRez(
  catalog: ReferenceCatalog,
): CoverDisplayCue | null {
  return coverRezPhoenixConfig(catalog)
    ? { step: 'rez_phoenix', pairKey: 'cover_rez_phoenix' }
    : null
}

function resolvePair(
  catalog: ReferenceCatalog,
  pairKey: CoverDisplayCue['pairKey'],
): CoverConfigPair | null {
  if (pairKey === 'cover_polymorph') {
    return coverPolymorphConfig(catalog)
  }
  if (pairKey === 'cover_rez') {
    return coverRezConfig(catalog)
  }
  return coverRezPhoenixConfig(catalog)
}

export function combatDisplayEventWithCover(
  stack: CombatStack,
  lines: FctLine[],
  cover: CoverDisplayCue | null | undefined,
): CombatDisplayEvent {
  return {
    stackId: stack.id,
    lines,
    badgeQty: stack.qty,
    ...(cover ? { cover } : {}),
  }
}

function applyCoverCueToVisual(
  prev: StackBattleVisual | undefined,
  runtime: CoverSwapRuntime,
  step: CoverSwapStep,
): StackBattleVisual {
  let base = prev ?? {
    kind: 'idle' as const,
    startedMs: runtime.startedMs,
    frameOffset: 0,
  }
  if (step === 'rez' || step === 'rez_phoenix') {
    const cleared = clearStaleDieVisualForStack(base) ?? base
    base = {
      ...cleared,
      corpseBody: true,
      dieFallbackFx: undefined,
      dieFxAnchor: undefined,
    }
  }
  return {
    ...base,
  }
}

function immediateSwappedRuntime(
  pair: CoverConfigPair,
  cue: CoverDisplayCue,
  startedMs: number,
  catalog: ReferenceCatalog,
  stack: CombatStack | null | undefined,
): CoverSwapRuntime {
  return {
    effectName: pair.effectName,
    step: cue.step,
    startedMs,
    durationMs: 0,
    swapPct: 0,
    swapAtMs: startedMs,
    swapped: true,
    growPct: 0,
    fadePct: 0,
    sizePct: 100,
    timing: 'sheet',
    paintPair: buildCoverPaintPair(cue.step, stack, catalog),
  }
}

/** Synchronous cover start (preloaded sheet). Missing effect → warn once, swap picture immediately. */
export function startCoverSwapForStackSync(opts: {
  catalog: ReferenceCatalog
  stackId: string
  stack?: CombatStack | null
  cue: CoverDisplayCue
  startedMs?: number
  setStackVisuals: Dispatch<SetStateAction<Record<string, StackBattleVisual>>>
  loadedEffects: Map<string, CoverEffectSheet | null>
}): boolean {
  if (coverRuntimeAlreadyLive(opts.stackId, opts.cue.step)) {
    return true
  }
  const pair = resolvePair(opts.catalog, opts.cue.pairKey)
  if (!pair) {
    updateSession((session) =>
      warnCoverConfigOnce(session, opts.cue.pairKey, 'missing or invalid'),
    )
    return false
  }
  const startedMs = opts.startedMs ?? performance.now()
  const sheet =
    opts.loadedEffects.get(pair.effectName) ??
    opts.loadedEffects.get(pair.effectName.trim()) ??
    null
  if (!sheet) {
    updateSession((session) =>
      warnCoverConfigOnce(
        session,
        opts.cue.pairKey,
        `effect ${pair.effectName} missing`,
      ),
    )
    noteCoverRuntimeStarted(opts.stackId, opts.cue.step)
    putCoverRuntime(
      opts.stackId,
      immediateSwappedRuntime(
        pair,
        opts.cue,
        startedMs,
        opts.catalog,
        opts.stack,
      ),
    )
    if (opts.cue.step === 'rez' || opts.cue.step === 'rez_phoenix') {
      opts.setStackVisuals((prev) => ({
        ...prev,
        [opts.stackId]: applyCoverCueToVisual(
          prev[opts.stackId],
          immediateSwappedRuntime(
            pair,
            opts.cue,
            startedMs,
            opts.catalog,
            opts.stack,
          ),
          opts.cue.step,
        ),
      }))
    }
    return false
  }
  void playCoverSoundOnce(pair.effectName)
  const runtime = makeSheetCoverRuntime(
    pair,
    opts.cue.step,
    startedMs,
    sheet,
    opts.catalog,
    opts.stack,
  )
  noteCoverRuntimeStarted(opts.stackId, opts.cue.step)
  putCoverRuntime(opts.stackId, runtime)
  if (opts.cue.step === 'rez' || opts.cue.step === 'rez_phoenix') {
    opts.setStackVisuals((prev) => ({
      ...prev,
      [opts.stackId]: applyCoverCueToVisual(
        prev[opts.stackId],
        runtime,
        opts.cue.step,
      ),
    }))
  }
  return true
}

export async function startCoverSwapForStack(opts: {
  catalog: ReferenceCatalog
  stackId: string
  stack?: CombatStack | null
  cue: CoverDisplayCue
  startedMs?: number
  setStackVisuals: Dispatch<SetStateAction<Record<string, StackBattleVisual>>>
  loadedEffects?: Map<string, CoverEffectSheet | null>
}): Promise<boolean> {
  if (opts.loadedEffects) {
    return startCoverSwapForStackSync({
      catalog: opts.catalog,
      stackId: opts.stackId,
      stack: opts.stack,
      cue: opts.cue,
      startedMs: opts.startedMs,
      setStackVisuals: opts.setStackVisuals,
      loadedEffects: opts.loadedEffects,
    })
  }
  const pair = resolvePair(opts.catalog, opts.cue.pairKey)
  if (!pair) {
    updateSession((session) =>
      warnCoverConfigOnce(session, opts.cue.pairKey, 'missing or invalid'),
    )
    return false
  }
  const sheet = await loadCoverEffect(pair.effectName)
  const map = new Map<string, CoverEffectSheet | null>([
    [pair.effectName, sheet],
  ])
  return startCoverSwapForStackSync({
    catalog: opts.catalog,
    stackId: opts.stackId,
    stack: opts.stack,
    cue: opts.cue,
    startedMs: opts.startedMs,
    setStackVisuals: opts.setStackVisuals,
    loadedEffects: map,
  })
}

/** FCT + badge deferred until cover swap (tomb → living). */
export function tombReviveDisplayBundle(
  catalog: ReferenceCatalog,
  stack: CombatStack,
  revivedQty: number,
): HitDisplayBundle | null {
  const revived = Math.max(0, Math.floor(revivedQty))
  if (revived <= 0) {
    return null
  }
  const r = fctReviveLine(revived)
  if (!r) {
    return null
  }
  const cue = coverCueForRez(catalog)
  return mergeHitBundle(stack.id, [
    combatDisplayEventWithCover(stack, [r], cue ?? undefined),
  ])
}

/** One check for every presented display event: before stack vs after stack. */
export function cueCoversOnPresentedEvents(opts: {
  catalog: ReferenceCatalog
  beforeById: Map<string, CombatStack>
  afterStacks: CombatStack[]
  bundles: HitDisplayBundle[]
  setStackVisuals: Dispatch<SetStateAction<Record<string, StackBattleVisual>>>
  loadedEffects: Map<string, CoverEffectSheet | null>
}): HitDisplayBundle[] {
  const started = new Set<string>()
  const cued = opts.bundles.map((bundle) => {
    const events = bundle.events.map((ev) => {
      const before = opts.beforeById.get(ev.stackId)
      const after = opts.afterStacks.find((row) => row.id === ev.stackId)
      const had = before != null && isPolymorphed(before, opts.catalog)
      const has =
        after != null && after.qty > 0 && isPolymorphed(after, opts.catalog)
      let cue: CoverDisplayCue | null = null
      if (before && after && after.qty > 0 && !had && has) {
        cue = coverCueForPolymorphIn(opts.catalog)
      } else if (before && after && after.qty > 0 && had && !has) {
        cue = coverCueForPolymorphOut(opts.catalog)
      } else if (before && before.qty <= 0 && after && after.qty > 0) {
        const shape = unitAttackShape(unitById(opts.catalog, after.unitId))
        cue = shape.selfRezOnWipe
          ? coverCueForPhoenixRez(opts.catalog)
          : coverCueForRez(opts.catalog)
      }
      const next = cue && !ev.cover ? { ...ev, cover: cue } : ev
      if (cue && after && !started.has(ev.stackId)) {
        started.add(ev.stackId)
        startCoverSwapForStackSync({
          catalog: opts.catalog,
          stackId: ev.stackId,
          stack: after,
          cue,
          setStackVisuals: opts.setStackVisuals,
          loadedEffects: opts.loadedEffects,
        })
      }
      return next
    })
    return { ...bundle, events }
  })
  return cued
}

/** Split bundle: FCT/badge for covered events fire at swap. Covers are started by the emit check. */
export function routeCoverDisplayBundles(opts: {
  catalog: ReferenceCatalog
  stacks?: CombatStack[]
  bundles: HitDisplayBundle[]
  loadedEffects: Map<string, CoverEffectSheet | null>
  setStackVisuals: import('react').Dispatch<
    import('react').SetStateAction<
      Record<string, import('./combatUnitAnimVisual').StackBattleVisual>
    >
  >
  stackVisuals?: Record<string, StackBattleVisual>
  startedMs?: number
}): HitDisplayBundle[] {
  const immediate: HitDisplayBundle[] = []
  for (const bundle of opts.bundles) {
    const nowEvents: CombatDisplayEvent[] = []
    for (const ev of bundle.events) {
      if (ev.cover) {
        queueCoverSwapDeferredFct(ev)
      } else {
        nowEvents.push(ev)
      }
    }
    if (nowEvents.length > 0) {
      immediate.push({ ...bundle, events: nowEvents })
    }
  }
  return immediate
}

export { coverEffectDurationMs }