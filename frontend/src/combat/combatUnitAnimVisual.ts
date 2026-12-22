import {
  battleUnitSheetFps,
  type BattleAnimSettings,
  type BattleIdleSettings,
} from './battleAnimConfig'
import type { FootprintCode } from './footprint'
import { stackArtBox, stackArtBoxFoot } from './combatStackArtBox'
import type { BattleUnitAnimKind, BattleUnitSheetSet } from './battleUnitSheet'
import { frameAtProgress } from './battleUnitSheet'
import {
  frameAtOwnIdleSheet,
  type OwnIdleSheetPlayback,
} from './battleIdleSheetPlayback'
import { chargeAttackFrameIndex } from './chargeAttackPlayback'
import { moveEdgeFps } from './battleAnimConfig'
import {
  movePhasedFrameIndex,
  movePhasedVisualAtSlideSync,
} from './moveLoopPlayback'
import type { ProceduralHitMotion } from './proceduralBattleHit'
import type { DieFallbackFxSchedule } from './battleDieFallbackEffect'
import { battleUnitHasHitSheet, pickProceduralHitFrame } from './proceduralBattleHit'
import {
  battleProceduralIdleStand,
  battleUnitHasIdleSheet,
  proceduralIdleEligible,
  proceduralIdleMotionForStack,
  type ProceduralIdleMotion,
} from './proceduralBattleIdle'
import type { CombatSide, CombatStack } from './battle'
import type { ReferenceCatalog, UnitRow } from '../town/catalog'
import { unitById } from '../town/catalog'

export type StackBattleVisualKind = BattleUnitAnimKind | 'idle'

/** Hex anchor for die fallback FX when the stack leaves no tombstone. */
export type DieFxAnchor = {
  q: number
  r: number
  side: CombatSide
  unitId: number
}

export type StackBattleVisual = {
  kind: StackBattleVisualKind
  startedMs: number
  /** When set, overrides default side-based horizontal flip (Attack faces target). */
  flipX?: boolean
  /** Looping anims (idle/move) start on a random frame index. */
  frameOffset: number
  /** Slide between hex anchors (move). */
  slide?: {
    startedMs: number
    /** Whole-path slide: foot at each hex centre in order. */
    pathFeet?: Array<{ x: number; y: number }>
    secPerHex?: number
    /** Single-segment slide (one hex). */
    fromX?: number
    fromY?: number
    toX?: number
    toY?: number
    durationMs?: number
  }
  /** Hold last die frame instead of tombstone art. */
  dieHoldFrame?: boolean
  /** Override grid position (attack wind-up stand). */
  footOverride?: { x: number; y: number }
  /** Procedural idle when no Idle sheet (phase/period fixed for this stack). */
  proceduralIdle?: ProceduralIdleMotion
  /** Procedural Hit when no Hit sheet (rolled per hit). */
  proceduralHit?: ProceduralHitMotion
  /** Shared die FX when the unit has no Die sheet. */
  dieFallbackFx?: DieFallbackFxSchedule
  dieFxAnchor?: DieFxAnchor
  /** Static _Dead.png corpse after die fallback (or tomb without Die sheet). */
  corpseBody?: boolean
  /** charge_line: wind-up / loop / recover Attack frame phases (display only). */
  chargeAttack?: import('./chargeAttackPlayback').ChargeAttackVisual
  /** Move sheet start / loop / end (display only). */
  movePhased?: import('./moveLoopPlayback').MovePhasedVisual
  /** BR G22-3 cover-and-swap (display-only art transition). */
  coverSwap?: import('./battleCoverSwap').CoverSwapRuntime
  /** Blink movement (G14-27): display-only alpha fade between hexes. */
  blinkFade?: {
    phase: 'out' | 'hidden' | 'in'
    phaseStartedMs: number
    fadeSec: number
    flipX: boolean
  }
  /** no_corpse wipe: same disappear styles as mid-battle leave-field. */
  wipeDisappear?: {
    startedMs: number
    kind: import('./battleDisappear').UnitDisappearStyleKind
    durationMs: number
  }
}

/** Alpha for blink fade; 1 when not in a blink fade phase. */
export function stackBattlePaintOpacity(
  visual: StackBattleVisual | undefined,
  nowMs: number,
  vanishFactor = 1,
): number {
  const bf = visual?.blinkFade
  if (!bf) {
    return vanishFactor
  }
  if (bf.phase === 'hidden') {
    return 0
  }
  const durMs = bf.fadeSec * 1000
  if (durMs <= 0) {
    return (bf.phase === 'out' ? 0 : 1) * vanishFactor
  }
  const t = Math.min(1, Math.max(0, (nowMs - bf.phaseStartedMs) / durMs))
  const blink = bf.phase === 'out' ? 1 - t : t
  return blink * vanishFactor
}

export type CombatProjectileVisual = {
  id: string
  fromX: number
  fromY: number
  toX: number
  toY: number
  startedMs: number
  durationMs: number
  /** Render height in px from scale_pct × hex height. */
  displayHeightPx: number
  /** When set (spell flight), render width in px (length along travel). */
  displayWidthPx?: number
  flipY: boolean
  /** null = drawn streak fallback */
  staticUrl: string | null
  sheetFrames: import('./battleUnitSheet').BattleUnitFrame[] | null
  sheetLoop: boolean
  animFps: number
  blend?: SpellFxBlendMode
  tint?: string
  spellFx?: boolean
}

export type CombatShapeVisual = {
  id: string
  x: number
  y: number
  startedMs: number
  durationMs: number
  displayWidthPx: number
  displayHeightPx: number
  angleDeg: number
  flipY: boolean
  rotate: boolean
  frames: import('./battleUnitSheet').BattleUnitFrame[]
  animFps: number
  /** When false, stretch width and height independently. */
  scaleUniform?: boolean
  /** Override frame anchor for placement (reach: blade at 1, 0.5). */
  pinAnchorX?: number
  pinAnchorY?: number
}

export type SpellFxBlendMode = 'normal' | 'additive' | 'multiply'

export type CombatImpactVisual = {
  id: string
  x: number
  y: number
  startedMs: number
  durationMs: number
  displayHeightPx: number
  frames: import('./battleUnitSheet').BattleUnitFrame[]
  animFps: number
  blend?: SpellFxBlendMode
  tint?: string
  /** Follow this stack each paint frame (glow). */
  attachStackId?: string
  /** Hero spell impact: world pin only (not tied to stack sprite). */
  spellFx?: boolean
  spellFxStill?: boolean
  staticUrl?: string | null
  sheetLoop?: boolean
}

export type CombatSpellBoltVisual = {
  id: string
  fromX: number
  fromY: number
  toX: number
  toY: number
  startedMs: number
  holdMs: number
  fadeMs: number
  thicknessPx: number
  staticUrl: string
  frame: import('./battleUnitSheet').BattleUnitFrame
  tint?: string
  blend?: SpellFxBlendMode
}

export type CombatSpellUnitGlowVisual = {
  id: string
  stackId: string
  startedMs: number
  durationMs: number
  displayHeightPx: number
  frames: import('./battleUnitSheet').BattleUnitFrame[]
  animFps: number
  blend?: SpellFxBlendMode
  tint?: string
  sheetLoop?: boolean
  pinX: number
  pinY: number
  spellFxStill?: boolean
}

/** Spell ground ring — below units, on the battlefield floor. */
export type CombatSpellGroundVisual = {
  id: string
  x: number
  y: number
  startedMs: number
  durationMs: number
  displayHeightPx: number
  frames: import('./battleUnitSheet').BattleUnitFrame[]
  animFps: number
  blend?: SpellFxBlendMode
  tint?: string
  spellFxStill?: boolean
}

/** G22-14: unit-attached effect drawn under the living sprite (behind). */
export type CombatSpellBehindVisual = {
  id: string
  stackId: string
  startedMs: number
  durationMs: number
  displayHeightPx: number
  frames: import('./battleUnitSheet').BattleUnitFrame[]
  animFps: number
  blend?: SpellFxBlendMode
  tint?: string
  sheetLoop?: boolean
  pinX: number
  pinY: number
  spellFxStill?: boolean
}

export function randomIdleFrameOffset(frameCount: number): number {
  if (frameCount <= 1) {
    return 0
  }
  return Math.floor(Math.random() * frameCount)
}

export function defaultStackVisual(
  frameCount: number,
  proceduralIdle?: ProceduralIdleMotion,
): StackBattleVisual {
  return {
    kind: 'idle',
    startedMs: performance.now(),
    frameOffset: randomIdleFrameOffset(frameCount),
    proceduralIdle,
  }
}

export function attachProceduralIdleToVisual(
  visual: StackBattleVisual,
  stackId: string,
  set: BattleUnitSheetSet | null | undefined,
  unit: UnitRow | null | undefined,
  idleSettings: BattleIdleSettings,
): StackBattleVisual {
  if (!proceduralIdleEligible(set, unit, idleSettings)) {
    const { proceduralIdle: _drop, ...rest } = visual
    return rest
  }
  return {
    ...visual,
    proceduralIdle: proceduralIdleMotionForStack(stackId, idleSettings.periodSec),
  }
}

export function defaultIdleVisualForStack(
  stack: CombatStack,
  set: BattleUnitSheetSet | null | undefined,
  unit: UnitRow | null | undefined,
  idleSettings: BattleIdleSettings,
): StackBattleVisual {
  const frameCount = set?.sheets.Idle?.frames.length ?? 1
  return attachProceduralIdleToVisual(
    defaultStackVisual(frameCount),
    stack.id,
    set,
    unit,
    idleSettings,
  )
}

export function restoreIdleStackVisual(
  stackId: string,
  idleFrameCount: number,
  prev: Record<string, StackBattleVisual>,
): StackBattleVisual {
  return defaultStackVisual(idleFrameCount, prev[stackId]?.proceduralIdle)
}

/** Path-walk slide state to keep through an in-place Hit (ground-effect entry damage). */
export function snapshotWalkVisualForInPlaceHit(
  visual: StackBattleVisual | undefined,
): StackBattleVisual | null {
  if (!visual?.slide) {
    return null
  }
  return {
    kind: visual.kind,
    startedMs: visual.startedMs,
    frameOffset: visual.frameOffset,
    flipX: visual.flipX,
    slide: visual.slide,
    movePhased: visual.movePhased,
  }
}

/** Seed Idle without clobbering Move / Attack / Hit / Die in progress. */
export function mergeIdleSeedVisuals(
  prev: Record<string, StackBattleVisual>,
  seeds: Record<string, StackBattleVisual>,
): Record<string, StackBattleVisual> {
  const next = { ...prev }
  for (const [id, vis] of Object.entries(seeds)) {
    const cur = next[id]
    if (!cur || cur.kind === 'idle') {
      next[id] = vis
    }
  }
  return next
}

export function idleVisualsForLivingStacks(
  stacks: CombatStack[],
  sheets: Map<number, BattleUnitSheetSet | null>,
  usesAnim: (stack: CombatStack) => boolean,
  catalog: ReferenceCatalog,
  idleSettings: BattleIdleSettings,
  sheetForStack?: (
    stack: CombatStack,
  ) => BattleUnitSheetSet | null | undefined,
): Record<string, StackBattleVisual> {
  const out: Record<string, StackBattleVisual> = {}
  for (const stack of stacks) {
    if (stack.qty <= 0 || !usesAnim(stack)) {
      continue
    }
    const set = sheetForStack?.(stack) ?? sheets.get(stack.unitId)
    const unit = unitById(catalog, stack.unitId)
    out[stack.id] = defaultIdleVisualForStack(stack, set, unit, idleSettings)
  }
  return out
}

export function progressForTimedAnim(
  startedMs: number,
  durationMs: number,
  now = performance.now(),
): number {
  if (durationMs <= 0) {
    return 1
  }
  return Math.min(1, Math.max(0, (now - startedMs) / durationMs))
}

export function slideFootPosition(
  slide: NonNullable<StackBattleVisual['slide']>,
  now = performance.now(),
  movePhased?: import('./moveLoopPlayback').MovePhasedVisual,
): { x: number; y: number } {
  const pathFeet = slide.pathFeet
  if (
    movePhased?.slideSynced &&
    movePhased.timing &&
    pathFeet &&
    pathFeet.length >= 2
  ) {
    const { moveStartedMs, totalMs } = movePhased.timing
    if (totalMs > 0) {
      const t = progressForTimedAnim(moveStartedMs, totalMs, now)
      const lastIdx = pathFeet.length - 1
      const along = t * lastIdx
      const seg = Math.min(lastIdx - 1, Math.floor(along))
      const localT = along - seg
      const a = pathFeet[seg]!
      const b = pathFeet[seg + 1]!
      return {
        x: a.x + (b.x - a.x) * localT,
        y: a.y + (b.y - a.y) * localT,
      }
    }
  }
  if (movePhased && pathFeet && pathFeet.length >= 1 && !movePhased.slideSynced) {
    const last = pathFeet[pathFeet.length - 1]!
    if (movePhased.phase === 'windup') {
      return pathFeet[0]!
    }
    if (movePhased.phase === 'recover') {
      return last
    }
  }
  if (pathFeet && pathFeet.length >= 2 && slide.secPerHex != null) {
    const perMs = slide.secPerHex * 1000
    const elapsed = now - slide.startedMs
    if (elapsed <= 0) {
      return pathFeet[0]!
    }
    const last = pathFeet.length - 1
    const seg = Math.floor(elapsed / perMs)
    if (seg >= last) {
      return pathFeet[last]!
    }
    const t = (elapsed - seg * perMs) / perMs
    const a = pathFeet[seg]!
    const b = pathFeet[seg + 1]!
    return {
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
    }
  }
  const fromX = slide.fromX ?? 0
  const fromY = slide.fromY ?? 0
  const toX = slide.toX ?? fromX
  const toY = slide.toY ?? fromY
  const durationMs = slide.durationMs ?? 0
  const t = progressForTimedAnim(slide.startedMs, durationMs, now)
  return {
    x: fromX + (toX - fromX) * t,
    y: fromY + (toY - fromY) * t,
  }
}

/** Horizontal flip while sliding: face direction of current path segment. */
export function travelFlipXForSlide(
  slide: NonNullable<StackBattleVisual['slide']>,
  now = performance.now(),
): boolean {
  const pathFeet = slide.pathFeet
  if (pathFeet && pathFeet.length >= 2 && slide.secPerHex != null) {
    const perMs = slide.secPerHex * 1000
    const elapsed = Math.max(0, now - slide.startedMs)
    const seg = Math.min(
      pathFeet.length - 2,
      Math.floor(elapsed / perMs),
    )
    const a = pathFeet[seg]!
    const b = pathFeet[seg + 1]!
    return b.x < a.x
  }
  const fromX = slide.fromX ?? 0
  const toX = slide.toX ?? fromX
  return toX < fromX
}

/** Foot anchor for battle unit art / stack chrome (hex anchor + slide override). */
export function combatUnitDrawFootPosition(
  hexAnchor: { x: number; y: number },
  hexPx: number,
  footOffsetPct: number,
  footprint: FootprintCode,
  side: CombatSide,
  visual: StackBattleVisual | undefined,
  now = performance.now(),
): { footX: number; footY: number } {
  const box = stackArtBox(hexAnchor, hexPx, footprint, side)
  let { footX, footY } = stackArtBoxFoot(box, hexPx, footOffsetPct)
  if (visual?.footOverride) {
    footX = visual.footOverride.x
    footY = visual.footOverride.y
  }
  if (visual?.slide) {
    const pos = slideFootPosition(visual.slide, now, visual.movePhased)
    footX = pos.x
    footY = pos.y
  }
  return { footX, footY }
}

export function isDieCorpseVisual(
  visual: StackBattleVisual | undefined,
): boolean {
  return Boolean(visual && (visual.kind === 'Die' || visual.dieHoldFrame))
}

export function pickVisualFrame(
  set: BattleUnitSheetSet,
  visual: StackBattleVisual,
  settings: BattleAnimSettings,
  now = performance.now(),
  idleFps = settings.idleFps,
  ownIdlePlayback?: OwnIdleSheetPlayback | null,
): { frame: ReturnType<typeof frameAtProgress>; sheetKind: BattleUnitAnimKind } | null {
  const kind: BattleUnitAnimKind =
    visual.kind === 'idle' ? 'Idle' : (visual.kind as BattleUnitAnimKind)
  if (visual.kind === 'idle' && !battleUnitHasIdleSheet(set)) {
    const stand = battleProceduralIdleStand(set)
    if (!stand) {
      return null
    }
    return { frame: stand.frame, sheetKind: stand.sheetKind }
  }
  if (visual.kind === 'Hit' && !battleUnitHasHitSheet(set)) {
    if (!visual.proceduralHit) {
      return null
    }
    return pickProceduralHitFrame(set)
  }
  const sheet = set.sheets[kind] ?? set.sheets.Idle
  if (!sheet) {
    return null
  }
  if (
    kind === 'Attack' &&
    visual.chargeAttack &&
    set.sheets.Attack
  ) {
    const attackSheet = set.sheets.Attack
    const loopFrames = attackSheet.frames
    if (loopFrames.length > 0) {
      const charge = visual.chargeAttack
      const idx = chargeAttackFrameIndex(
        charge.phase,
        [charge.loopStart, charge.loopEnd],
        loopFrames.length,
        charge.phaseStartedMs,
        settings.moveFps,
        now,
      )
      const frame = loopFrames[idx] ?? loopFrames[0]!
      return { frame, sheetKind: 'Attack' }
    }
  }
  if (visual.slide && (kind === 'Move' || visual.kind === 'Move')) {
    const moveSheet = set.sheets.Move ?? sheet
    if (visual.movePhased && moveSheet.frames.length > 0) {
      const mp = visual.movePhased
      const phaseVisual =
        mp.slideSynced && mp.timing
          ? movePhasedVisualAtSlideSync(mp, now)
          : mp
      const idx = movePhasedFrameIndex(
        phaseVisual.phase,
        [phaseVisual.loopStart, phaseVisual.loopEnd],
        moveSheet.frames.length,
        phaseVisual.phaseStartedMs,
        settings.moveFps,
        moveEdgeFps(settings),
        now,
      )
      const frame = moveSheet.frames[idx] ?? moveSheet.frames[0]!
      return { frame, sheetKind: 'Move' }
    }
    const frame = frameAtProgress(
      moveSheet,
      0,
      settings.moveFps,
      visual.startedMs,
      visual.frameOffset,
    )
    return { frame, sheetKind: 'Move' }
  }
  if (visual.slide && visual.kind === 'idle') {
    const idleSheet = set.sheets.Idle ?? sheet
    const frame = ownIdlePlayback
      ? frameAtOwnIdleSheet(
          idleSheet,
          idleFps,
          visual.startedMs,
          now,
          visual.frameOffset,
          { ...ownIdlePlayback, allowPause: false },
        )
      : frameAtProgress(
          idleSheet,
          0,
          idleFps,
          visual.startedMs,
          visual.frameOffset,
        )
    return { frame, sheetKind: 'Idle' }
  }
  let progress = 0
  let durationMs = 1000
  if (kind === 'Move') {
    durationMs = settings.moveSecPerHex * 1000
    if (visual.slide?.durationMs != null) {
      progress = progressForTimedAnim(
        visual.slide.startedMs,
        visual.slide.durationMs,
        now,
      )
    } else if (visual.slide?.secPerHex != null) {
      progress = 0
    }
  } else if (kind === 'Attack') {
    if (visual.chargeAttack) {
      durationMs = 0
      progress = 0
    } else {
      durationMs = settings.attackSec * 1000
      progress = progressForTimedAnim(visual.startedMs, durationMs, now)
    }
  } else if (kind === 'Hit') {
    durationMs = settings.hitSec * 1000
    progress = progressForTimedAnim(visual.startedMs, durationMs, now)
  } else if (kind === 'Die') {
    durationMs = settings.dieSec * 1000
    progress = progressForTimedAnim(visual.startedMs, durationMs, now)
    if (visual.dieHoldFrame && progress >= 1) {
      progress = 1
    }
  }
  const sheetFps =
    kind === 'Idle' ? idleFps : battleUnitSheetFps(settings, kind)
  let frame =
    kind === 'Idle' &&
    visual.kind === 'idle' &&
    battleUnitHasIdleSheet(set) &&
    ownIdlePlayback
      ? frameAtOwnIdleSheet(
          sheet,
          idleFps,
          visual.startedMs,
          now,
          visual.frameOffset,
          ownIdlePlayback,
        )
      : frameAtProgress(
          sheet,
          progress,
          sheetFps,
          visual.startedMs,
          visual.frameOffset,
        )
  if (kind === 'Die' && visual.dieHoldFrame && !sheet.loop && progress >= 1) {
    const loopFrames = sheet.frames
    if (loopFrames.length > 0) {
      frame = loopFrames[loopFrames.length - 1]!
    } else if (sheet.stand) {
      frame = sheet.stand
    }
  }
  return { frame, sheetKind: kind }
}

export function sleepMs(ms: number, isCancelled?: () => boolean): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    const start = performance.now()
    const tick = () => {
      if (isCancelled?.()) {
        resolve()
        return
      }
      if (performance.now() - start >= ms) {
        resolve()
        return
      }
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
}

export function hexDistancePx(
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  return Math.hypot(bx - ax, by - ay)
}

export function projectileDurationMs(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  hexPx: number,
  hexPerSec: number,
): number {
  const distHex = hexDistancePx(fromX, fromY, toX, toY) / Math.max(1, hexPx)
  return (distHex / Math.max(0.01, hexPerSec)) * 1000
}

export function flipBattleUnit(side: CombatSide): boolean {
  return side === 'def'
}
