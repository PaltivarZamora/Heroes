import type { Dispatch, SetStateAction } from 'react'
import type { ReferenceCatalog } from '../town/catalog'
import type { CombatStack, CombatTombstone } from './battle'
import type { BattleAnimSettings } from './battleAnimConfig'
import type { DieFallbackEffectSheet } from './battleDieFallbackEffect'
import type { BattleUnitSheetSet } from './battleUnitSheet'
import type { CoverDisplayCue } from './coverSwapDisplay'
import type { HitDisplayBundle } from './combatDisplayEvent'
import { runTargetReactionAnims } from './combatUnitAnimPlayback'
import type { StackBattleVisual } from './combatUnitAnimVisual'
import { awaitCoverRuntimesForStacks } from './coverRuntimeRegistry'
type MoveAnchor = { q: number; r: number; x: number; y: number }

export type EmitFctPresentationOpts = {
  /** False when attack presentation already plays Hit/Die (default true). */
  playTargetReactions?: boolean
  /** Start Hit/Die, then emit FCT in the same turn (spell landing). */
  reactionsAlongsideFct?: boolean
  /** Ground-effect damage while path-walking: Hit in place on the live slide foot, no knockback. */
  inPlaceHitStackIds?: ReadonlySet<string>
  isCancelled?: () => boolean
  /** Fired when FCT lines are emitted (spell landing log). */
  onFctEmitted?: () => void
  /** Fired when a rez/poly cover starts on this present. */
  onCoverStarted?: () => void
}

export function coverStackIdsFromBundles(
  bundles: HitDisplayBundle[],
): string[] {
  const ids = new Set<string>()
  for (const bundle of bundles) {
    for (const ev of bundle.events) {
      if (ev.cover) {
        ids.add(ev.stackId)
      }
    }
  }
  return [...ids]
}

/** After FCT emit: wait for spell Hit/Die and any cover swap started on this present. */
export async function awaitPresentedDisplayReactions(opts: {
  beforeById: Map<string, CombatStack>
  afterStacks: CombatStack[]
  tombstones: CombatTombstone[]
  cuedBundles: HitDisplayBundle[]
  immediateBundles: HitDisplayBundle[]
  catalog: ReferenceCatalog
  settings: BattleAnimSettings
  sheets: Map<number, BattleUnitSheetSet | null>
  dieFallbackEffects: Map<string, DieFallbackEffectSheet | null>
  setStackVisuals: Dispatch<SetStateAction<Record<string, StackBattleVisual>>>
  hexPx: number
  anchors: MoveAnchor[]
  playTargetReactions?: boolean
  isCancelled?: () => boolean
  shouldSkipReaction?: (stackId: string) => boolean
  inPlaceHitStackIds?: ReadonlySet<string>
  peekStackVisual?: (stackId: string) => StackBattleVisual | undefined
  onWipedTargets?: (stackIds: string[]) => void
}): Promise<void> {
  const coverIds = coverStackIdsFromBundles(opts.cuedBundles)
  const waits: Promise<void>[] = []
  if (opts.playTargetReactions !== false && opts.immediateBundles.length > 0) {
    waits.push(
      runSpellDisplayTargetReactions({
        beforeById: opts.beforeById,
        afterStacks: opts.afterStacks,
        tombstones: opts.tombstones,
        bundles: opts.immediateBundles,
        catalog: opts.catalog,
        settings: opts.settings,
        sheets: opts.sheets,
        dieFallbackEffects: opts.dieFallbackEffects,
        setStackVisuals: opts.setStackVisuals,
        hexPx: opts.hexPx,
        anchors: opts.anchors,
        isCancelled: opts.isCancelled,
        shouldSkipReaction: opts.shouldSkipReaction,
        inPlaceHitStackIds: opts.inPlaceHitStackIds,
        peekStackVisual: opts.peekStackVisual,
      }),
    )
  }
  if (coverIds.length > 0) {
    waits.push(
      awaitCoverRuntimesForStacks(coverIds, opts.isCancelled),
    )
  }
  if (waits.length > 0) {
    await Promise.all(waits)
  }
  if (opts.playTargetReactions !== false && opts.immediateBundles.length > 0) {
    opts.onWipedTargets?.(
      spellDisplayWipedTargetIds(
        opts.beforeById,
        opts.afterStacks,
        opts.tombstones,
        opts.immediateBundles,
      ),
    )
  }
}

/** Kills / wipes in these bundles (for tomb bookkeeping). */
export function spellDisplayWipedTargetIds(
  beforeById: Map<string, CombatStack>,
  afterStacks: CombatStack[],
  tombstones: CombatTombstone[],
  bundles: HitDisplayBundle[],
): string[] {
  const ids = new Set<string>()
  for (const bundle of bundles) {
    for (const ev of bundle.events) {
      if (coverSkipsReactionAtPresent(ev.cover)) {
        continue
      }
      const before = beforeById.get(ev.stackId)
      const after = afterStacks.find((row) => row.id === ev.stackId)
      const tomb = tombstones.find((row) => row.id === ev.stackId)
      const hasKill = ev.lines.some(
        (line) => line.kind === 'kill' && line.count > 0,
      )
      const wiped =
        hasKill ||
        tomb != null ||
        (before != null &&
          before.qty > 0 &&
          (after == null || after.qty <= 0))
      if (wiped) {
        ids.add(ev.stackId)
      }
    }
  }
  return [...ids]
}

function coverSkipsReactionAtPresent(cover: CoverDisplayCue | undefined): boolean {
  if (!cover) {
    return false
  }
  if (cover.step === 'rez' || cover.step === 'rez_phoenix') {
    return true
  }
  if (cover.step === 'polymorph_in' || cover.step === 'polymorph_out') {
    return true
  }
  return false
}

/** Targets that should play Hit / Die when these bundles present (same moment as FCT). */
export function spellDisplayReactionTargetIds(
  beforeById: Map<string, CombatStack>,
  afterStacks: CombatStack[],
  tombstones: CombatTombstone[],
  bundles: HitDisplayBundle[],
): string[] {
  const ids = new Set<string>()
  for (const bundle of bundles) {
    for (const ev of bundle.events) {
      if (coverSkipsReactionAtPresent(ev.cover)) {
        continue
      }
      const before = beforeById.get(ev.stackId)
      const after = afterStacks.find((row) => row.id === ev.stackId)
      const tomb = tombstones.find((row) => row.id === ev.stackId)
      const hasDamage = ev.lines.some((line) => line.kind === 'damage')
      const hasKill = ev.lines.some(
        (line) => line.kind === 'kill' && line.count > 0,
      )
      const wiped =
        hasKill ||
        tomb != null ||
        (before != null &&
          before.qty > 0 &&
          (after == null || after.qty <= 0))
      if (wiped) {
        ids.add(ev.stackId)
        continue
      }
      if (after != null && after.qty > 0 && hasDamage) {
        ids.add(ev.stackId)
      }
    }
  }
  return [...ids]
}

export function runSpellDisplayTargetReactions(opts: {
  beforeById: Map<string, CombatStack>
  afterStacks: CombatStack[]
  tombstones: CombatTombstone[]
  bundles: HitDisplayBundle[]
  catalog: ReferenceCatalog
  settings: BattleAnimSettings
  sheets: Map<number, BattleUnitSheetSet | null>
  dieFallbackEffects: Map<string, DieFallbackEffectSheet | null>
  setStackVisuals: Dispatch<SetStateAction<Record<string, StackBattleVisual>>>
  hexPx: number
  anchors: MoveAnchor[]
  isCancelled?: () => boolean
  shouldSkipReaction?: (stackId: string) => boolean
  inPlaceHitStackIds?: ReadonlySet<string>
  peekStackVisual?: (stackId: string) => StackBattleVisual | undefined
}): Promise<void> {
  const targetIds = spellDisplayReactionTargetIds(
    opts.beforeById,
    opts.afterStacks,
    opts.tombstones,
    opts.bundles,
  )
  if (targetIds.length === 0) {
    return Promise.resolve()
  }
  const beforeStacks = [...opts.beforeById.values()]
  return runTargetReactionAnims({
    beforeStacks,
    afterStacks: opts.afterStacks,
    tombstones: opts.tombstones,
    targetIds,
    catalog: opts.catalog,
    settings: opts.settings,
    sheets: opts.sheets,
    dieFallbackEffects: opts.dieFallbackEffects,
    setStackVisuals: opts.setStackVisuals,
    isCancelled: opts.isCancelled,
    hexPx: opts.hexPx,
    anchors: opts.anchors,
    shouldSkipReaction: opts.shouldSkipReaction,
    inPlaceHitStackIds: opts.inPlaceHitStackIds,
    peekStackVisual: opts.peekStackVisual,
  })
}