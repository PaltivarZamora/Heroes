import type { ReferenceCatalog } from '../town/catalog'
import type { CombatStack } from './battle'
import { getCoverRuntime, tickCoverRuntime } from './coverRuntimeRegistry'
import {
  resolveCoverPaintPicture,
  resolvePaintAppearance,
  type StackPaintAppearance,
} from './coverStackPaint'
import type { StackBattleVisual } from './combatUnitAnimVisual'
import { battleAnimSheetForStack } from './polymorphBattleArt'
import type { BattleUnitSheetSet } from './battleUnitSheet'

function paintPicture(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  visual: StackBattleVisual | undefined,
  nowMs: number,
) {
  return resolveCoverPaintPicture(stack, catalog, visual, nowMs)
}

/** Display-only polymorph art (sheep still) — cover-owned or battle state. */
export function stackPaintAsPolymorphed(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  visual: StackBattleVisual | undefined,
  nowMs?: number,
): boolean {
  const pic = paintPicture(
    stack,
    catalog,
    visual,
    nowMs ?? performance.now(),
  )
  return pic.showLiving && pic.polymorphArt
}

export function stackPaintShowLivingUnit(
  stack: CombatStack,
  visual: StackBattleVisual | undefined,
  catalog?: ReferenceCatalog | null,
  nowMs?: number,
): boolean {
  const now = nowMs ?? performance.now()
  if (catalog) {
    const pic = paintPicture(stack, catalog, visual, now)
    return pic.showLiving && !pic.showCorpse
  }
  if (stack.qty <= 0) {
    return false
  }
  return true
}

export function stackPaintShowCorpseBody(
  visual: StackBattleVisual | undefined,
  nowMs: number,
  diePhaseVisible: boolean,
  stack?: CombatStack,
  catalog?: ReferenceCatalog | null,
): boolean {
  if (stack && catalog) {
    const pic = paintPicture(stack, catalog, visual, nowMs)
    if (getCoverRuntime(stack.id)?.paintPair) {
      return pic.showCorpse
    }
  }
  if (visual?.corpseBody) {
    const cover = stack ? getCoverRuntime(stack.id) : undefined
    if (cover?.step === 'rez' || cover?.step === 'rez_phoenix') {
      return !(cover.swapped || nowMs >= cover.swapAtMs)
    }
    if (cover?.step === 'die' && cover.dieSchedule) {
      return nowMs >= cover.dieSchedule.diePhaseStartMs
    }
    return diePhaseVisible
  }
  return false
}

export function battleSheetForStackPaint(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  unitSheets: Map<number, BattleUnitSheetSet | null>,
  polymorphSheet: BattleUnitSheetSet | null | undefined,
  visual: StackBattleVisual | undefined,
  nowMs?: number,
): BattleUnitSheetSet | null {
  const now = nowMs ?? performance.now()
  const appearance = resolvePaintAppearance(
    stack,
    catalog,
    visual,
    now,
    polymorphSheet,
  )
  if (appearance.polymorphBattleSheet) {
    return appearance.polymorphBattleSheet
  }
  if (appearance.picture.polymorphArt && appearance.picture.showLiving) {
    return polymorphSheet ?? unitSheets.get(stack.unitId) ?? null
  }
  return battleAnimSheetForStack(stack, catalog, unitSheets, polymorphSheet)
}

export { resolvePaintAppearance, type StackPaintAppearance }

export function clearStaleDieVisualForStack(
  visual: StackBattleVisual | undefined,
): StackBattleVisual | undefined {
  if (!visual) {
    return visual
  }
  const { dieFallbackFx: _a, dieFxAnchor: _b, corpseBody: _c, ...rest } =
    visual
  return { ...rest, kind: visual.kind === 'Die' ? 'idle' : visual.kind }
}

export function reviveLineCount(
  lines: import('./combatDisplayEvent').FctLine[],
): number {
  let n = 0
  for (const line of lines) {
    if (line.kind === 'revive' && line.count > 0) {
      n += line.count
    }
  }
  return n
}

export function syncCoverSwapSwappedFlag(
  _visual: StackBattleVisual,
  nowMs: number,
  stackId?: string,
): StackBattleVisual {
  if (stackId) {
    tickCoverRuntime(stackId, nowMs)
  }
  return _visual
}