import type { ReferenceCatalog } from '../town/catalog'
import type { CombatSide, CombatStack } from './battle'
import type { BattleAnimSettings } from './battleAnimConfig'
import {
  battleUnitStandScaleReference,
  type BattleUnitSheetSet,
} from './battleUnitSheet'
import {
  resolvePaintAppearance,
  type StackPaintAppearance,
} from './coverStackPaint'
import {
  combatBattleUnitScaleForSheetSet,
  combatBattleUnitSpriteScale,
  combatBattleUnitTargetRestHeight,
  stackArtBox,
  stackArtBoxFoot,
  type StackArtBox,
} from './combatStackArtBox'
import { corpseUsesOwnDieSheetHold } from './combatCorpsePaint'
import type { FootprintCode } from './footprint'
import type { StackBattleVisual } from './combatUnitAnimVisual'
import { CORPSE_BODY_REST_HEIGHT_PX } from '../town/unitCorpsePicture'

export type UnitDrawnBox = {
  footX: number
  footY: number
  height: number
  width: number
  top: number
  midBodyY: number
}

/** Layout box for static battle stills (no Stand frame): battle rest height + width cap. */
export function staticStillDrawnDimensions(
  box: StackArtBox,
  hexPx: number,
  settings: BattleAnimSettings,
  unitDrawScalePct: number,
): { width: number; height: number } {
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
  return { width, height }
}

function sheetDrawnDimensions(
  hexPx: number,
  footprint: FootprintCode,
  side: CombatSide,
  set: BattleUnitSheetSet,
  settings: BattleAnimSettings,
  unitDrawScalePct: number,
): { width: number; height: number } | null {
  const ref = battleUnitStandScaleReference(set)
  if (!ref || ref.restHeight < 1) {
    return null
  }
  const scale = combatBattleUnitScaleForSheetSet(
    hexPx,
    footprint,
    side,
    set,
    settings,
    unitDrawScalePct,
  )
  return {
    height: ref.restHeight * scale,
    width: ref.frameWidth * scale,
  }
}

function corpseDrawnDimensions(
  hexPx: number,
  footprint: FootprintCode,
  side: CombatSide,
  unitSet: BattleUnitSheetSet | null | undefined,
  visual: StackBattleVisual | undefined,
  settings: BattleAnimSettings,
  unitDrawScalePct: number,
): { width: number; height: number } {
  if (corpseUsesOwnDieSheetHold(visual, unitSet) && unitSet) {
    const dims = sheetDrawnDimensions(
      hexPx,
      footprint,
      side,
      unitSet,
      settings,
      unitDrawScalePct,
    )
    if (dims) {
      return dims
    }
  }
  const standW =
    (unitSet ? battleUnitStandScaleReference(unitSet)?.frameWidth : null) ??
    CORPSE_BODY_REST_HEIGHT_PX
  const scale = combatBattleUnitSpriteScale(
    hexPx,
    footprint,
    side,
    CORPSE_BODY_REST_HEIGHT_PX,
    standW,
    settings,
    unitDrawScalePct,
  )
  return {
    height: CORPSE_BODY_REST_HEIGHT_PX * scale,
    width: standW * scale,
  }
}

function containUniform(
  innerW: number,
  innerH: number,
  outerW: number,
  outerH: number,
): { width: number; height: number } {
  if (innerW < 1 || innerH < 1 || outerW < 1 || outerH < 1) {
    return { width: outerW, height: outerH }
  }
  const fit = Math.min(outerW / innerW, outerH / innerH)
  return { width: innerW * fit, height: innerH * fit }
}

/** Drawn size of the unit's own art (not polymorph sheep). */
function livingUnitDrawnDimensions(
  input: UnitDrawnBoxInput,
  appearance: StackPaintAppearance,
  box: StackArtBox,
  unitSet: BattleUnitSheetSet | null,
): { width: number; height: number } {
  const drawPct = appearance.spriteDrawScalePct
  if (unitSet?.animated) {
    const dims = sheetDrawnDimensions(
      input.hexPx,
      appearance.footprint,
      input.stack.side,
      unitSet,
      input.settings,
      drawPct,
    )
    if (dims) {
      return dims
    }
  }
  return staticStillDrawnDimensions(
    box,
    input.hexPx,
    input.settings,
    drawPct,
  )
}

function polymorphSheepNaturalDimensions(
  input: UnitDrawnBoxInput,
  appearance: StackPaintAppearance,
  box: StackArtBox,
): { width: number; height: number } {
  const drawPct = appearance.spriteDrawScalePct
  const sheepSet = appearance.polymorphBattleSheet
  if (sheepSet) {
    const dims = sheetDrawnDimensions(
      input.hexPx,
      appearance.footprint,
      input.stack.side,
      sheepSet,
      input.settings,
      drawPct,
    )
    if (dims) {
      return dims
    }
  }
  return staticStillDrawnDimensions(
    box,
    input.hexPx,
    input.settings,
    drawPct,
  )
}

function polymorphSheepContainedDrawnDimensions(
  input: UnitDrawnBoxInput,
  appearance: StackPaintAppearance,
  box: StackArtBox,
  unitSet: BattleUnitSheetSet | null,
): { width: number; height: number } {
  const normal = livingUnitDrawnDimensions(input, appearance, box, unitSet)
  const natural = polymorphSheepNaturalDimensions(input, appearance, box)
  return containUniform(
    natural.width,
    natural.height,
    normal.width,
    normal.height,
  )
}

function isPolymorphLivingPicture(appearance: StackPaintAppearance): boolean {
  return (
    appearance.picture.polymorphArt &&
    appearance.picture.showLiving &&
    !appearance.picture.showCorpse
  )
}

export type UnitDrawnBoxInput = {
  stack: CombatStack
  anchor: { x: number; y: number }
  catalog: ReferenceCatalog
  hexPx: number
  footOffsetPct: number
  settings: BattleAnimSettings
  unitSheets: Map<number, BattleUnitSheetSet | null>
  polymorphBattleSheet?: BattleUnitSheetSet | null
  visual?: StackBattleVisual
  nowMs?: number
}

/** Sheet sprite scale for polymorph sheep (uniform fit inside the unit's normal drawn box). */
export function polymorphSheepBattleSpriteScale(
  input: UnitDrawnBoxInput,
  sheepSet: BattleUnitSheetSet,
): number {
  const nowMs = input.nowMs ?? 0
  const appearance = resolvePaintAppearance(
    input.stack,
    input.catalog,
    input.visual,
    nowMs,
    input.polymorphBattleSheet,
  )
  const box = stackArtBox(
    input.anchor,
    input.hexPx,
    appearance.footprint,
    input.stack.side,
  )
  const unitSet = input.unitSheets.get(input.stack.unitId) ?? null
  const contained = polymorphSheepContainedDrawnDimensions(
    input,
    appearance,
    box,
    unitSet,
  )
  const ref = battleUnitStandScaleReference(sheepSet)
  if (!ref || ref.restHeight < 1) {
    return 1
  }
  return contained.height / ref.restHeight
}

/**
 * On-screen box for the stack's current battle picture (living sheet, polymorph,
 * corpse, or static still) — same scale rules as paint.
 */
export function unitDrawnBox(input: UnitDrawnBoxInput): UnitDrawnBox {
  const nowMs = input.nowMs ?? 0
  const appearance = resolvePaintAppearance(
    input.stack,
    input.catalog,
    input.visual,
    nowMs,
    input.polymorphBattleSheet,
  )
  const box = stackArtBox(
    input.anchor,
    input.hexPx,
    appearance.footprint,
    input.stack.side,
  )
  const foot = stackArtBoxFoot(box, input.hexPx, input.footOffsetPct)
  const unitSet = input.unitSheets.get(input.stack.unitId) ?? null

  let width: number
  let height: number

  if (appearance.picture.showCorpse) {
    const corpseDims = corpseDrawnDimensions(
      input.hexPx,
      appearance.footprint,
      input.stack.side,
      unitSet,
      input.visual,
      input.settings,
      appearance.spriteDrawScalePct,
    )
    width = corpseDims.width
    height = corpseDims.height
  } else if (isPolymorphLivingPicture(appearance)) {
    const contained = polymorphSheepContainedDrawnDimensions(
      input,
      appearance,
      box,
      unitSet,
    )
    width = contained.width
    height = contained.height
  } else if (unitSet?.animated) {
    const dims = sheetDrawnDimensions(
      input.hexPx,
      appearance.footprint,
      input.stack.side,
      unitSet,
      input.settings,
      appearance.spriteDrawScalePct,
    )
    if (dims) {
      width = dims.width
      height = dims.height
    } else {
      const still = staticStillDrawnDimensions(
        box,
        input.hexPx,
        input.settings,
        appearance.spriteDrawScalePct,
      )
      width = still.width
      height = still.height
    }
  } else {
    const still = staticStillDrawnDimensions(
      box,
      input.hexPx,
      input.settings,
      appearance.spriteDrawScalePct,
    )
    width = still.width
    height = still.height
  }

  return {
    footX: foot.footX,
    footY: foot.footY,
    height,
    width,
    top: foot.footY - height,
    midBodyY: foot.footY - height / 2,
  }
}