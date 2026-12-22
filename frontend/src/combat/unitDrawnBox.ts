import type { ReferenceCatalog } from '../town/catalog'
import type { CombatSide, CombatStack } from './battle'
import type { BattleAnimSettings } from './battleAnimConfig'
import {
  battleUnitStandScaleReference,
  type BattleUnitSheetSet,
} from './battleUnitSheet'
import {
  resolveStandPictureLayout,
  standPictureDrawnSpriteBox,
  type StandPictureLayoutInfo,
} from './standPictureFoot'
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
import {
  corpseFootprintStandReference,
  corpseStandScaleReference,
  corpseUsesOwnDieSheetHold,
} from './combatCorpsePaint'
import type { FootprintCode } from './footprint'
import type { StackBattleVisual } from './combatUnitAnimVisual'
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
  standLayout: StandPictureLayoutInfo | null,
): { width: number; height: number } | null {
  const ref =
    standLayout != null
      ? {
          restHeight: standLayout.restHeight,
          frameWidth: standLayout.standWidth,
        }
      : battleUnitStandScaleReference(set)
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
  unitId: number,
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
      null,
    )
    if (dims) {
      return dims
    }
  }
  const ref =
    corpseStandScaleReference(unitId, unitSet) ??
    corpseFootprintStandReference(
      hexPx,
      footprint,
      side,
      settings,
      unitDrawScalePct,
    )
  const scale = combatBattleUnitSpriteScale(
    hexPx,
    footprint,
    side,
    ref.restHeight,
    ref.frameWidth,
    settings,
    unitDrawScalePct,
  )
  return {
    height: ref.restHeight * scale,
    width: ref.frameWidth * scale,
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
function standPicturePoseActive(
  unitSet: BattleUnitSheetSet | null | undefined,
  layout: StandPictureLayoutInfo | null,
  visual: StackBattleVisual | undefined,
): boolean {
  if (!layout || !unitSet || unitSet.sheets.Idle) {
    return false
  }
  if (!visual || visual.kind === 'idle') {
    return true
  }
  if (visual.kind === 'Hit' && visual.proceduralHit) {
    return true
  }
  return false
}

function livingUnitDrawnDimensions(
  input: UnitDrawnBoxInput,
  appearance: StackPaintAppearance,
  box: StackArtBox,
  unitSet: BattleUnitSheetSet | null,
  standLayout: StandPictureLayoutInfo | null,
): { width: number; height: number } {
  const drawPct = appearance.spriteDrawScalePct
  const standPose = standPicturePoseActive(
    unitSet,
    standLayout,
    input.visual,
  )
  if (unitSet?.animated) {
    const dims = sheetDrawnDimensions(
      input.hexPx,
      appearance.footprint,
      input.stack.side,
      unitSet,
      input.settings,
      drawPct,
      standPose ? standLayout : null,
    )
    if (dims) {
      return dims
    }
  } else if (standLayout) {
    const scale = combatBattleUnitSpriteScale(
      input.hexPx,
      appearance.footprint,
      input.stack.side,
      standLayout.restHeight,
      standLayout.standWidth,
      input.settings,
      drawPct,
    )
    return {
      width: standLayout.standWidth * scale,
      height: standLayout.restHeight * scale,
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
      null,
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
  const standLayout = resolveStandPictureLayout(
    input.stack.unitId,
    unitSet,
  )
  const normal = livingUnitDrawnDimensions(
    input,
    appearance,
    box,
    unitSet,
    standLayout,
  )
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
  const standLayout = resolveStandPictureLayout(
    input.stack.unitId,
    unitSet,
  )
  const standPose = standPicturePoseActive(
    unitSet,
    standLayout,
    input.visual,
  )

  let width: number
  let height: number

  if (appearance.picture.showCorpse) {
    const corpseDims = corpseDrawnDimensions(
      input.hexPx,
      appearance.footprint,
      input.stack.side,
      input.stack.unitId,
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
  } else {
    const dims = livingUnitDrawnDimensions(
      input,
      appearance,
      box,
      unitSet,
      standLayout,
    )
    width = dims.width
    height = dims.height
  }

  if (
    standPose &&
    standLayout &&
    !appearance.picture.showCorpse &&
    !isPolymorphLivingPicture(appearance)
  ) {
    const spriteScale = combatBattleUnitSpriteScale(
      input.hexPx,
      appearance.footprint,
      input.stack.side,
      standLayout.restHeight,
      standLayout.standWidth,
      input.settings,
      appearance.spriteDrawScalePct,
    )
    const spriteBox = standPictureDrawnSpriteBox(
      foot.footX,
      foot.footY,
      standLayout,
      spriteScale,
    )
    return {
      footX: foot.footX,
      footY: foot.footY,
      width: spriteBox.width,
      height: spriteBox.height,
      top: spriteBox.top,
      midBodyY: spriteBox.top + spriteBox.height / 2,
    }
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