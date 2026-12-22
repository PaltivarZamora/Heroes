import type { BattleAnimSettings } from './battleAnimConfig'
import {
  combatBattleUnitScaleForSheetSet,
  combatBattleUnitSpriteScale,
} from './combatStackArtBox'
import type { CombatSide, CombatTombstone } from './battle'
import type { FootprintCode } from './footprint'
import {
  battleUnitOwnDieSheetDrawable,
  battleUnitStandScaleReference,
  type BattleUnitSheetSet,
} from './battleUnitSheet'
import { resolveStandPictureLayout } from './standPictureFoot'
import {
  combatUnitDrawFootPosition,
  isDieCorpseVisual,
  pickVisualFrame,
  type StackBattleVisual,
} from './combatUnitAnimVisual'
import type { ReferenceCatalog } from '../town/catalog'
import { tombCorpseArtFootprintCode } from './tombstone'
import {
  combatBattleUnitTargetRestHeight,
  stackArtBox,
} from './combatStackArtBox'

export {
  tombBlockingFootprintCode,
  tombCorpseArtFootprintCode,
  tombFootprintCode,
} from './tombstone'

/** Die last frame only when this unit has its own Die sheet (not partner borrow). */
export function corpseUsesOwnDieSheetHold(
  visual: StackBattleVisual | undefined,
  set: BattleUnitSheetSet | null | undefined,
): boolean {
  if (!isDieCorpseVisual(visual)) {
    return false
  }
  return battleUnitOwnDieSheetDrawable(set)
}

export function tombCorpseDrawFoot(
  tomb: CombatTombstone,
  anchor: { x: number; y: number },
  hexPx: number,
  footOffsetPct: number,
  side: CombatSide,
  catalog: ReferenceCatalog,
  visual: StackBattleVisual | undefined,
  nowMs: number,
): { footX: number; footY: number } {
  return combatUnitDrawFootPosition(
    { x: anchor.x, y: anchor.y },
    hexPx,
    footOffsetPct,
    tombCorpseArtFootprintCode(tomb, catalog),
    side,
    visual,
    nowMs,
  )
}

/** Same unit scale as live battle sprites (Stand-based). */
export function corpseBattleSpriteScale(
  hexPx: number,
  footprint: FootprintCode,
  side: CombatSide,
  set: BattleUnitSheetSet,
  settings: BattleAnimSettings,
  unitDrawScalePct = 100,
): number {
  return combatBattleUnitScaleForSheetSet(
    hexPx,
    footprint,
    side,
    set,
    settings,
    unitDrawScalePct,
  )
}

/** Same rest_height / stand width reference as living Stand (sheet or layout cache). */
export function corpseStandScaleReference(
  unitId: number,
  set: BattleUnitSheetSet | null | undefined,
): { restHeight: number; frameWidth: number } | null {
  if (set) {
    const fromSheet = battleUnitStandScaleReference(set)
    if (fromSheet) {
      return fromSheet
    }
  }
  const layout = resolveStandPictureLayout(unitId, set)
  if (layout) {
    return {
      restHeight: layout.restHeight,
      frameWidth: layout.standWidth,
    }
  }
  return null
}

/** Footprint rest target when no Stand layout is loaded (matches static living still). */
export function corpseFootprintStandReference(
  hexPx: number,
  footprint: FootprintCode,
  side: CombatSide,
  settings: BattleAnimSettings,
  unitDrawScalePct: number,
): { restHeight: number; frameWidth: number } {
  const box = stackArtBox({ x: 0, y: hexPx }, hexPx, footprint, side)
  const height =
    combatBattleUnitTargetRestHeight(
      box.height,
      hexPx,
      settings.spriteScalePct,
    ) *
    (unitDrawScalePct / 100)
  const maxPct = settings.spriteMaxWidthPct
  const width =
    maxPct != null ? box.width * (maxPct / 100) : box.width
  return { restHeight: height, frameWidth: width }
}

export function corpseStaticImageScale(
  hexPx: number,
  footprint: FootprintCode,
  side: CombatSide,
  standRestHeight: number,
  standFrameWidth: number,
  settings: BattleAnimSettings,
  unitDrawScalePct = 100,
): number {
  return combatBattleUnitSpriteScale(
    hexPx,
    footprint,
    side,
    standRestHeight,
    standFrameWidth,
    settings,
    unitDrawScalePct,
  )
}

export function pickCorpseDieFrame(
  set: BattleUnitSheetSet,
  visual: StackBattleVisual,
  settings: BattleAnimSettings,
  nowMs: number,
) {
  return pickVisualFrame(set, visual, settings, nowMs)
}
