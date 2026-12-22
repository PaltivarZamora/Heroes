import type { ReferenceCatalog } from '../town/catalog'
import type { BattleImpactEffectArt } from './battleProjectile'
import type { BattleUnitFrame } from './battleUnitSheet'
import { battleHeroMountFootprint, type BattleAnimSettings } from './battleAnimConfig'
import { positiveAnimConfig } from '../config/animConfig'
import { combatTargetMidBodyY } from './battleProjectile'
import { isHeroStack, type CombatSide, type CombatStack } from './battle'
import { combatStackFootprint } from './movement'
import {
  heroBattleMountArtBox,
  heroBattleMountFoot,
} from './combatHeroMountArt'
import { stackArtBox, stackArtBoxFoot } from './combatStackArtBox'
import { unitDrawnBox } from './unitDrawnBox'
import type { BattleUnitSheetSet } from './battleUnitSheet'
import type { StackBattleVisual } from './combatUnitAnimVisual'
import { combatAimHexCenterPx } from './battlefield'

/** Sheet anchors at or below this Y pin the art at the unit / hex foot line. */
export const SPELL_FX_FOOT_ANCHOR_Y_MIN = 0.75

export function spellFxPinsAtFoot(
  frame: BattleUnitFrame | undefined | null,
): boolean {
  if (!frame) {
    return true
  }
  return frame.anchorY >= SPELL_FX_FOOT_ANCHOR_Y_MIN
}

export type SpellFxPinContext = {
  catalog: ReferenceCatalog
  anchors: Array<{ q: number; r: number; x: number; y: number }>
  hexPx: number
  settings: BattleAnimSettings
  unitSheets: Map<number, BattleUnitSheetSet | null>
  stackVisuals?: Record<string, StackBattleVisual>
  nowMs?: number
}

function anchorAt(
  anchors: SpellFxPinContext['anchors'],
  q: number,
  r: number,
): { x: number; y: number } | null {
  return anchors.find((row) => row.q === q && row.r === r) ?? null
}

export function stackSpellFxFootPoint(
  stack: CombatStack,
  ctx: SpellFxPinContext,
): { x: number; y: number } | null {
  const anchor = anchorAt(ctx.anchors, stack.q, stack.r)
  if (!anchor) {
    return null
  }
  if (isHeroStack(stack)) {
    const footprint = battleHeroMountFootprint(ctx.catalog)
    const foot = heroBattleMountFoot(
      anchor,
      ctx.hexPx,
      ctx.settings.footOffsetPct,
      stack.side,
      footprint,
    )
    return { x: foot.footX, y: foot.footY }
  }
  const fp = combatStackFootprint(stack, ctx.catalog)
  const foot = stackArtBoxFoot(
    stackArtBox(anchor, ctx.hexPx, fp, stack.side),
    ctx.hexPx,
    ctx.settings.footOffsetPct,
  )
  return { x: foot.footX, y: foot.footY }
}

export function stackSpellFxMidBody(
  stack: CombatStack,
  ctx: SpellFxPinContext,
): { x: number; y: number } | null {
  const anchor = anchorAt(ctx.anchors, stack.q, stack.r)
  if (!anchor) {
    return null
  }
  const now = ctx.nowMs ?? performance.now()
  const drawn = unitDrawnBox({
    stack,
    anchor,
    catalog: ctx.catalog,
    hexPx: ctx.hexPx,
    footOffsetPct: ctx.settings.footOffsetPct,
    settings: ctx.settings,
    unitSheets: ctx.unitSheets,
    polymorphBattleSheet: null,
    visual: ctx.stackVisuals?.[stack.id],
    nowMs: now,
  })
  if (drawn) {
    return { x: drawn.footX, y: drawn.midBodyY }
  }
  const y = combatTargetMidBodyY(
    stack,
    ctx.catalog,
    ctx.anchors,
    ctx.hexPx,
    ctx.settings.footOffsetPct,
    ctx.settings,
    ctx.unitSheets,
    null,
    undefined,
    now,
  )
  const foot = stackSpellFxFootPoint(stack, ctx)
  return { x: foot?.x ?? anchor.x, y }
}

export function hexSpellFxFootPoint(
  q: number,
  r: number,
  ctx: SpellFxPinContext,
): { x: number; y: number } | null {
  const anchor = anchorAt(ctx.anchors, q, r)
  if (!anchor) {
    return null
  }
  const foot = stackArtBoxFoot(
    stackArtBox(anchor, ctx.hexPx, '1x1', 'atk'),
    ctx.hexPx,
    ctx.settings.footOffsetPct,
  )
  return { x: foot.footX, y: foot.footY }
}

export function hexSpellFxCenter(
  q: number,
  r: number,
  ctx: SpellFxPinContext,
): { x: number; y: number } | null {
  const anchor = anchorAt(ctx.anchors, q, r)
  if (!anchor) {
    return null
  }
  return combatAimHexCenterPx(anchor, ctx.hexPx)
}

export function spellFxPinForArt(
  art: BattleImpactEffectArt | null | undefined,
  kind: string,
  stack: CombatStack | null | undefined,
  q: number,
  r: number,
  ctx: SpellFxPinContext,
): { x: number; y: number } | null {
  if (kind === 'ground') {
    const hq = stack?.q ?? q
    const hr = stack?.r ?? r
    return hexSpellFxCenter(hq, hr, ctx)
  }
  const pinFoot = spellFxPinsAtFoot(art?.frames[0] ?? null)
  if (stack) {
    return pinFoot
      ? stackSpellFxFootPoint(stack, ctx)
      : stackSpellFxMidBody(stack, ctx)
  }
  return pinFoot
    ? hexSpellFxFootPoint(q, r, ctx)
    : hexSpellFxCenter(q, r, ctx)
}

/** Cast cue: footprint width, pinned at mount foot line (battle_hero_footprint). */
export function heroCastCuePlacement(
  stack: CombatStack,
  casterSide: CombatSide,
  ctx: SpellFxPinContext,
): { x: number; y: number; footprintWidthPx: number } | null {
  const anchor = anchorAt(ctx.anchors, stack.q, stack.r)
  if (!anchor) {
    return null
  }
  const footprint = battleHeroMountFootprint(ctx.catalog)
  const box = heroBattleMountArtBox(
    anchor,
    ctx.hexPx,
    casterSide,
    footprint,
  )
  const foot = stackArtBoxFoot(box, ctx.hexPx, ctx.settings.footOffsetPct)
  const raisePct = positiveAnimConfig(ctx.catalog, 'spell_cue_raise_pct') ?? 0
  const raisePx = (raisePct / 100) * ctx.hexPx
  return {
    x: foot.footX,
    y: foot.footY - raisePx,
    footprintWidthPx: box.width,
  }
}