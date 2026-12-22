import type { Dispatch, SetStateAction } from 'react'
import type { BattleAnimSettings } from './battleAnimConfig'
import { battleAnimSettings } from './battleAnimConfig'
import { moveEdgeFps, unitMoveEdgeInPlace } from './battleAnimConfig'
import { blinkFadeSec } from './battleAnimConfig'
import { battleHitSettings } from './battleAnimConfig'
import { logBattleReactionTest } from './battleAnimConfig'
import { appendBattleAnimCombatLog } from './battleAnimLogBridge'
import {
  beginBattleTimeline,
  endBattleTimeline,
} from './battleHangWatchdog'
import type { BattleUnitSheetSet } from './battleUnitSheet'
import {
  beginBattleUnitMoveSound,
  playBattleUnitHitSoundIfPresent,
  playBattleUnitSoundOnce,
  stopBattleUnitMoveSound,
  warnBattleUnitSoundMissing,
} from './battleUnitSound'
import type { CombatStack } from './battle'
import { isHeroStack } from './battle'
import { isPolymorphed } from './condition'
import { resolvePaintAppearance } from './coverStackPaint'
import { stackPaintShowLivingUnit } from './combatStackCoverPaint'
import type { CombatTombstone } from './battle'
import {
  defaultStackVisual,
  restoreIdleStackVisual,
  snapshotWalkVisualForInPlaceHit,
  sleepMs,
  type DieFxAnchor,
  type StackBattleVisual,
} from './combatUnitAnimVisual'
import {
  stackUsesNoCorpseWipeDeathVisual,
  unitHasNoCorpseOnWipe,
} from '../town/unitTags'
import {
  disappearDurationMs,
  resolveUnitDisappearStyleKind,
  type UnitDisappearStyleKind,
} from './battleDisappear'
import { updateSession } from '../session/store'
import { combatStackFootprint } from './movement'
import {
  stackArtBox,
  stackArtBoxFoot,
} from './combatStackArtBox'
import type { CombatSide } from './battle'
import {
  battleUnitDieSheetDrawable,
  battleUnitHasOwnDrawableDieSheet,
  battleUnitSheetForUnit,
  flipBattleUnitForSide,
  reportBattleUnitDieNotDrawable,
} from './battleUnitSheet'
import { unitAttackShape, unitById, type ReferenceCatalog } from '../town/catalog'
import {
  moveLoopFramesValid,
  movePhasedPhaseDurationMs,
  moveSlideSyncTiming,
  moveUnitName,
  unitMoveLoopFrames,
  warnMoveLoopFramesFallback,
  type MoveLoopFrames,
} from './moveLoopPlayback'
import {
  battleUnitHasHitSheet,
  formatProceduralHitDevLog,
  rollProceduralHitMotion,
  type ProceduralHitMotion,
} from './proceduralBattleHit'
import {
  applyDieFallbackScheduleVisual,
  dieFallbackEffectNames,
  formatDieFallbackCombatLogLine,
  pickRandomLoadedDieFallbackEffect,
  runBattleDieFallbackAfterHit,
  runBattleDieFallbackTimeline,
  tryPrimeDieFallbackSchedule,
  type DieFallbackEffectSheet,
} from './battleDieFallbackEffect'
import {
  battleAnimSheetForStack,
  stackUsesPolymorphBattleArt,
} from './polymorphBattleArt'
import type { UnitStackView } from '../town/unitStack'

type MoveAnchor = { q: number; r: number; x: number; y: number }

export function buildBattleMovePathFeet(
  anchors: MoveAnchor[],
  hexPx: number,
  footOffsetPct: number,
  footprint: import('./footprint').FootprintCode,
  side: CombatSide,
  startQ: number,
  startR: number,
  steps: Array<{ q: number; r: number }>,
): Array<{ x: number; y: number }> {
  const feet: Array<{ x: number; y: number }> = []
  const add = (q: number, r: number) => {
    const anchor = anchors.find((row) => row.q === q && row.r === r)
    if (!anchor) {
      return
    }
    const box = stackArtBox(anchor, hexPx, footprint, side)
    feet.push({
      x: stackArtBoxFoot(box, hexPx, footOffsetPct).footX,
      y: stackArtBoxFoot(box, hexPx, footOffsetPct).footY,
    })
  }
  add(startQ, startR)
  for (const step of steps) {
    add(step.q, step.r)
  }
  return feet
}

async function sleepUntilMs(
  targetMs: number,
  isCancelled?: () => boolean,
): Promise<void> {
  while (performance.now() < targetMs) {
    if (isCancelled?.()) {
      return
    }
    await sleepMs(Math.min(32, targetMs - performance.now()), isCancelled)
  }
}

function scheduleMoveSoundFadeAtRecoverStart(
  recoverStartMs: number,
  isCancelled?: () => boolean,
): void {
  void (async () => {
    await sleepUntilMs(recoverStartMs, isCancelled)
    if (isCancelled?.()) {
      return
    }
    stopBattleUnitMoveSound(200)
  })()
}

export type BattleMovePathVisualSession = {
  mode: 'slide' | 'blink'
  stackId: string
  /** When phased Move: start of slide (loop) phase; else path visual start. */
  pathStartedMs: number
  secPerHex: number
  useMoveSheet: boolean
  idleFrameCount: number
  setStackVisuals: Dispatch<SetStateAction<Record<string, StackBattleVisual>>>
  movePhased?: {
    loop: MoveLoopFrames
    moveFrameCount: number
    loopFps: number
    edgeFps: number
    pathFeet: Array<{ x: number; y: number }>
    flipX: boolean
    slideSynced?: boolean
  }
}

function stackUsesBlinkMovement(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): boolean {
  const unit = unitById(catalog, stack.unitId)
  return unitAttackShape(unit).blinkMovement === true
}

function travelFlipXForPathFeet(
  pathFeet: Array<{ x: number; y: number }>,
): boolean {
  const first = pathFeet[0]
  const last = pathFeet[pathFeet.length - 1]
  if (!first || !last) {
    return false
  }
  return last.x < first.x
}

async function runBlinkMoveFadeOut(
  stackId: string,
  pathFeet: Array<{ x: number; y: number }>,
  fadeSec: number,
  idleFrameCount: number,
  setStackVisuals: Dispatch<SetStateAction<Record<string, StackBattleVisual>>>,
  isCancelled?: () => boolean,
): Promise<void> {
  const flipX = travelFlipXForPathFeet(pathFeet)
  const startedMs = performance.now()
  setStackVisuals((prev) => {
    const base = restoreIdleStackVisual(stackId, idleFrameCount, prev)
    return {
      ...prev,
      [stackId]: {
        ...base,
        flipX,
        blinkFade: {
          phase: 'out',
          phaseStartedMs: startedMs,
          fadeSec,
          flipX,
        },
      },
    }
  })
  if (fadeSec > 0) {
    await sleepMs(fadeSec * 1000, isCancelled)
  }
  if (isCancelled?.()) {
    return
  }
  setStackVisuals((prev) => {
    const row = prev[stackId]
    if (!row?.blinkFade) {
      return prev
    }
    return {
      ...prev,
      [stackId]: {
        ...row,
        blinkFade: {
          ...row.blinkFade,
          phase: 'hidden',
          phaseStartedMs: performance.now(),
        },
      },
    }
  })
}

async function runBlinkMoveFadeIn(
  stackId: string,
  pathFeet: Array<{ x: number; y: number }>,
  fadeSec: number,
  idleFrameCount: number,
  setStackVisuals: Dispatch<SetStateAction<Record<string, StackBattleVisual>>>,
  isCancelled?: () => boolean,
): Promise<void> {
  const flipX = travelFlipXForPathFeet(pathFeet)
  const startedMs = performance.now()
  setStackVisuals((prev) => {
    const base = restoreIdleStackVisual(stackId, idleFrameCount, prev)
    return {
      ...prev,
      [stackId]: {
        ...base,
        flipX,
        blinkFade: {
          phase: 'in',
          phaseStartedMs: startedMs,
          fadeSec,
          flipX,
        },
      },
    }
  })
  if (fadeSec > 0) {
    await sleepMs(fadeSec * 1000, isCancelled)
  }
  if (isCancelled?.()) {
    return
  }
  setStackVisuals((prev) => ({
    ...prev,
    [stackId]: {
      ...restoreIdleStackVisual(stackId, idleFrameCount, prev),
      flipX,
    },
  }))
}

export async function beginBattleMovePathPresentation(opts: {
  stack: CombatStack
  catalog: ReferenceCatalog
  pathFeet: Array<{ x: number; y: number }>
  settings: BattleAnimSettings
  moveSecPerHex?: number
  moveStem: string | null
  movePartnerStem?: string | null
  useMoveSheet: boolean
  moveFrameCount: number
  idleFrameCount: number
  setStackVisuals: Dispatch<SetStateAction<Record<string, StackBattleVisual>>>
  isCancelled?: () => boolean
}): Promise<BattleMovePathVisualSession> {
  if (stackUsesBlinkMovement(opts.stack, opts.catalog)) {
    const configured = blinkFadeSec(opts.catalog)
    const fadeSec = configured ?? 0
    await runBlinkMoveFadeOut(
      opts.stack.id,
      opts.pathFeet,
      fadeSec,
      opts.idleFrameCount,
      opts.setStackVisuals,
      opts.isCancelled,
    )
    return {
      mode: 'blink',
      stackId: opts.stack.id,
      pathStartedMs: performance.now(),
      secPerHex: 0,
      useMoveSheet: false,
      idleFrameCount: opts.idleFrameCount,
      setStackVisuals: opts.setStackVisuals,
    }
  }
  const secPerHex = opts.moveSecPerHex ?? opts.settings.moveSecPerHex
  const unit = unitById(opts.catalog, opts.stack.unitId)
  const loopRaw = unitMoveLoopFrames(opts.catalog, unit)
  const phased =
    loopRaw != null &&
    moveLoopFramesValid(loopRaw, opts.moveFrameCount)
  if (loopRaw != null && !phased && unit) {
    warnMoveLoopFramesFallback(
      opts.stack.unitId,
      moveUnitName(opts.catalog, opts.stack.unitId),
      `invalid for Move sheet (${opts.moveFrameCount} frames, want [${loopRaw[0]},${loopRaw[1]}])`,
    )
  }
  if (
    phased &&
    opts.useMoveSheet &&
    opts.pathFeet.length >= 2
  ) {
    const loop = loopRaw!
    const flipX = travelFlipXForPathFeet(opts.pathFeet)
    const loopFps = opts.settings.moveFps
    const edgeFps = moveEdgeFps(opts.settings)
    const edgeInPlace = unitMoveEdgeInPlace(opts.catalog, unit, opts.settings)
    if (!edgeInPlace) {
      const hexCount = opts.pathFeet.length - 1
      const sync = moveSlideSyncTiming(
        loop,
        opts.moveFrameCount,
        loopFps,
        edgeFps,
        hexCount,
        secPerHex,
      )
      const moveStartedMs = performance.now()
      const timing = {
        moveStartedMs,
        windupMs: sync.windupMs,
        recoverMs: sync.recoverMs,
        totalMs: sync.totalMs,
      }
      opts.setStackVisuals((prev) => ({
        ...prev,
        [opts.stack.id]: {
          kind: 'Move',
          startedMs: moveStartedMs,
          frameOffset: 0,
          flipX,
          movePhased: {
            loopStart: loop[0],
            loopEnd: loop[1],
            phase: 'windup',
            phaseStartedMs: moveStartedMs,
            slideSynced: true,
            timing,
          },
          slide: {
            startedMs: moveStartedMs,
            pathFeet: opts.pathFeet,
            secPerHex: sync.secPerHex,
          },
        },
      }))
      if (opts.moveStem) {
        const soundStart = await beginBattleUnitMoveSound(
          opts.moveStem,
          opts.movePartnerStem,
        )
        if (soundStart === 'missing') {
          updateSession((current) =>
            warnBattleUnitSoundMissing(current, `${opts.moveStem}_Move.mp3`),
          )
        }
      }
      scheduleMoveSoundFadeAtRecoverStart(
        moveStartedMs + sync.totalMs - sync.recoverMs,
        opts.isCancelled,
      )
      return {
        mode: 'slide',
        stackId: opts.stack.id,
        pathStartedMs: moveStartedMs,
        secPerHex: sync.secPerHex,
        useMoveSheet: opts.useMoveSheet,
        idleFrameCount: opts.idleFrameCount,
        setStackVisuals: opts.setStackVisuals,
        movePhased: {
          loop,
          moveFrameCount: opts.moveFrameCount,
          loopFps,
          edgeFps,
          pathFeet: opts.pathFeet,
          flipX,
          slideSynced: true,
        },
      }
    }
    const windupMs = movePhasedPhaseDurationMs(
      'windup',
      loop,
      opts.moveFrameCount,
      loopFps,
      edgeFps,
    )
    const actionStartedMs = performance.now()
    opts.setStackVisuals((prev) => ({
      ...prev,
      [opts.stack.id]: {
        kind: 'Move',
        startedMs: actionStartedMs,
        frameOffset: 0,
        flipX,
        movePhased: {
          loopStart: loop[0],
          loopEnd: loop[1],
          phase: 'windup',
          phaseStartedMs: actionStartedMs,
        },
        slide: {
          startedMs: actionStartedMs,
          pathFeet: opts.pathFeet,
          secPerHex,
        },
      },
    }))
    if (opts.moveStem) {
      const soundStart = await beginBattleUnitMoveSound(
        opts.moveStem,
        opts.movePartnerStem,
      )
      if (soundStart === 'missing') {
        updateSession((current) =>
          warnBattleUnitSoundMissing(current, `${opts.moveStem}_Move.mp3`),
        )
      }
    }
    if (windupMs > 0) {
      await sleepMs(windupMs, opts.isCancelled)
      if (opts.isCancelled?.()) {
        return {
          mode: 'slide',
          stackId: opts.stack.id,
          pathStartedMs: actionStartedMs,
          secPerHex,
          useMoveSheet: opts.useMoveSheet,
          idleFrameCount: opts.idleFrameCount,
          setStackVisuals: opts.setStackVisuals,
        }
      }
    }
    const slideStartedMs = performance.now()
    opts.setStackVisuals((prev) => ({
      ...prev,
      [opts.stack.id]: {
        kind: 'Move',
        startedMs: actionStartedMs,
        frameOffset: 0,
        flipX,
        movePhased: {
          loopStart: loop[0],
          loopEnd: loop[1],
          phase: 'loop',
          phaseStartedMs: slideStartedMs,
        },
        slide: {
          startedMs: slideStartedMs,
          pathFeet: opts.pathFeet,
          secPerHex,
        },
      },
    }))
    return {
      mode: 'slide',
      stackId: opts.stack.id,
      pathStartedMs: slideStartedMs,
      secPerHex,
      useMoveSheet: opts.useMoveSheet,
      idleFrameCount: opts.idleFrameCount,
      setStackVisuals: opts.setStackVisuals,
      movePhased: {
        loop,
        moveFrameCount: opts.moveFrameCount,
        loopFps,
        edgeFps,
        pathFeet: opts.pathFeet,
        flipX,
      },
    }
  }
  const pathStartedMs = await beginBattleMovePathVisual({
    stackId: opts.stack.id,
    pathFeet: opts.pathFeet,
    settings: opts.settings,
    moveSecPerHex: opts.moveSecPerHex,
    moveStem: opts.moveStem,
    movePartnerStem: opts.movePartnerStem,
    useMoveSheet: opts.useMoveSheet,
    moveFrameCount: opts.moveFrameCount,
    setStackVisuals: opts.setStackVisuals,
  })
  return {
    mode: 'slide',
    stackId: opts.stack.id,
    pathStartedMs,
    secPerHex,
    useMoveSheet: opts.useMoveSheet,
    idleFrameCount: opts.idleFrameCount,
    setStackVisuals: opts.setStackVisuals,
  }
}

export async function awaitBattleMovePathPresentationWaypoint(
  session: BattleMovePathVisualSession,
  waypointIndex: number,
  isCancelled?: () => boolean,
): Promise<void> {
  if (session.mode === 'blink') {
    return
  }
  await awaitBattleMovePathWaypoint(
    session.pathStartedMs,
    session.secPerHex,
    waypointIndex,
    isCancelled,
  )
}

export async function endBattleMovePathPresentation(
  session: BattleMovePathVisualSession,
  pathFeet: Array<{ x: number; y: number }>,
  catalog: ReferenceCatalog,
  isCancelled?: () => boolean,
): Promise<void> {
  if (session.mode === 'slide' && session.movePhased) {
    if (session.movePhased.slideSynced) {
      session.setStackVisuals((prev) => ({
        ...prev,
        [session.stackId]: restoreIdleStackVisual(
          session.stackId,
          session.idleFrameCount,
          prev,
        ),
      }))
      return
    }
    const { loop, moveFrameCount, loopFps, edgeFps, flipX } =
      session.movePhased
    const feet = session.movePhased.pathFeet
    const recoverMs = movePhasedPhaseDurationMs(
      'recover',
      loop,
      moveFrameCount,
      loopFps,
      edgeFps,
    )
    if (session.useMoveSheet) {
      stopBattleUnitMoveSound(200)
    }
    const recoverStartedMs = performance.now()
    session.setStackVisuals((prev) => ({
      ...prev,
      [session.stackId]: {
        kind: 'Move',
        startedMs: recoverStartedMs,
        frameOffset: 0,
        flipX,
        movePhased: {
          loopStart: loop[0],
          loopEnd: loop[1],
          phase: 'recover',
          phaseStartedMs: recoverStartedMs,
        },
        slide: {
          startedMs: recoverStartedMs,
          pathFeet: feet,
          secPerHex: session.secPerHex,
        },
      },
    }))
    if (recoverMs > 0) {
      await sleepMs(recoverMs, isCancelled)
    }
    if (isCancelled?.()) {
      return
    }
    session.setStackVisuals((prev) => ({
      ...prev,
      [session.stackId]: restoreIdleStackVisual(
        session.stackId,
        session.idleFrameCount,
        prev,
      ),
    }))
    return
  }
  if (session.mode === 'blink') {
    if (isCancelled?.()) {
      session.setStackVisuals((prev) => ({
        ...prev,
        [session.stackId]: restoreIdleStackVisual(
          session.stackId,
          session.idleFrameCount,
          prev,
        ),
      }))
      return
    }
    const fadeSec = blinkFadeSec(catalog) ?? 0
    await runBlinkMoveFadeIn(
      session.stackId,
      pathFeet,
      fadeSec,
      session.idleFrameCount,
      session.setStackVisuals,
      isCancelled,
    )
    return
  }
  await endBattleMovePathVisual({
    stackId: session.stackId,
    idleFrameCount: session.idleFrameCount,
    useMoveSheet: session.useMoveSheet,
    setStackVisuals: session.setStackVisuals,
  })
}

export async function beginBattleMovePathVisual(opts: {
  stackId: string
  pathFeet: Array<{ x: number; y: number }>
  settings: BattleAnimSettings
  moveStem: string | null
  movePartnerStem?: string | null
  useMoveSheet: boolean
  moveFrameCount: number
  /** Per-hex slide duration; defaults to settings.moveSecPerHex. */
  moveSecPerHex?: number
  setStackVisuals: Dispatch<SetStateAction<Record<string, StackBattleVisual>>>
}): Promise<number> {
  if (opts.pathFeet.length < 2) {
    return performance.now()
  }
  const secPerHex = opts.moveSecPerHex ?? opts.settings.moveSecPerHex
  const startedMs = performance.now()
  const first = opts.pathFeet[0]!
  const second = opts.pathFeet[1]!
  opts.setStackVisuals((prev) => ({
    ...prev,
    [opts.stackId]: {
      kind: opts.useMoveSheet ? 'Move' : 'idle',
      startedMs,
      frameOffset: defaultStackVisual(opts.moveFrameCount).frameOffset,
      flipX: second.x < first.x,
      slide: {
        startedMs,
        pathFeet: opts.pathFeet,
        secPerHex,
      },
    },
  }))
  if (opts.useMoveSheet && opts.moveStem) {
    const soundStart = await beginBattleUnitMoveSound(
      opts.moveStem,
      opts.movePartnerStem,
    )
    if (soundStart === 'missing') {
      updateSession((current) =>
        warnBattleUnitSoundMissing(current, `${opts.moveStem}_Move.mp3`),
      )
    }
  }
  return startedMs
}

export async function awaitBattleMovePathWaypoint(
  pathStartedMs: number,
  secPerHex: number,
  waypointIndex: number,
  isCancelled?: () => boolean,
): Promise<void> {
  if (waypointIndex <= 0) {
    return
  }
  const targetMs = pathStartedMs + waypointIndex * secPerHex * 1000
  await sleepUntilMs(targetMs, isCancelled)
}

export async function endBattleMovePathVisual(opts: {
  stackId: string
  idleFrameCount: number
  useMoveSheet: boolean
  setStackVisuals: Dispatch<SetStateAction<Record<string, StackBattleVisual>>>
}): Promise<void> {
  if (opts.useMoveSheet) {
    stopBattleUnitMoveSound(200)
  }
  opts.setStackVisuals((prev) => ({
    ...prev,
    [opts.stackId]: restoreIdleStackVisual(
      opts.stackId,
      opts.idleFrameCount,
      prev,
    ),
  }))
}

export function stackUsesBattleAnim(
  stack: CombatStack,
  catalog: ReferenceCatalog | null | undefined,
  sheets: Map<number, BattleUnitSheetSet | null>,
  polymorphSheet?: BattleUnitSheetSet | null,
): boolean {
  if (!catalog || stack.qty <= 0) {
    return false
  }
  if (stackUsesPolymorphBattleArt(stack, catalog, polymorphSheet)) {
    return true
  }
  return Boolean(sheets.get(stack.unitId)?.animated)
}

/** Battle sprite layer (incl. procedural Hit on a stack wiped mid-beat, before tomb). */
export function stackShowsBattleSprites(
  stack: CombatStack,
  catalog: ReferenceCatalog | null | undefined,
  sheets: Map<number, BattleUnitSheetSet | null>,
  visual: StackBattleVisual | undefined,
  paintNowMs?: number,
  polymorphSheet?: BattleUnitSheetSet | null,
): boolean {
  if (!catalog || isHeroStack(stack)) {
    return false
  }
  const now = paintNowMs ?? performance.now()
  const appearance = resolvePaintAppearance(
    stack,
    catalog,
    visual,
    now,
    polymorphSheet,
  )
  if (!stackPaintShowLivingUnit(stack, visual, catalog, now)) {
    return false
  }
  if (
    appearance.picture.polymorphArt &&
    !appearance.polymorphBattleSheet
  ) {
    return false
  }
  const stackSet =
    appearance.polymorphBattleSheet ??
    battleAnimSheetForStack(stack, catalog, sheets, polymorphSheet)
  if (!stackSet?.animated) {
    return false
  }
  if (!appearance.picture.showLiving) {
    return false
  }
  if (stack.qty > 0) {
    return true
  }
  if (!visual) {
    return false
  }
  if (visual.kind === 'idle' && !visual.slide) {
    return false
  }
  return (
    visual.kind === 'Hit' ||
    visual.kind === 'Die' ||
    visual.kind === 'Attack' ||
    visual.kind === 'Move'
  )
}

/** Footboxed static still in the battle sprite layer (not sheet sprites). */
export function stackPaintsLivingFootboxedArt(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  sheets: Map<number, BattleUnitSheetSet | null>,
  sheetsPreloadActive: boolean,
  visual: StackBattleVisual | undefined,
  polymorphSheet: BattleUnitSheetSet | null | undefined,
  view: UnitStackView | null | undefined,
  paintNowMs?: number,
): boolean {
  if (isHeroStack(stack)) {
    return false
  }
  const now = paintNowMs ?? performance.now()
  const appearance = resolvePaintAppearance(
    stack,
    catalog,
    visual,
    now,
    polymorphSheet,
  )
  if (!appearance.picture.showLiving || appearance.picture.showCorpse) {
    return false
  }
  if (stack.qty <= 0 && !appearance.picture.showLiving) {
    return false
  }
  if (!view || view.empty) {
    return false
  }
  if (
    stackShowsBattleSprites(
      stack,
      catalog,
      sheets,
      visual,
      now,
      polymorphSheet,
    )
  ) {
    return false
  }
  if (
    stackHidesFootprintBoxChrome(
      stack,
      catalog,
      sheets,
      sheetsPreloadActive,
      visual,
      polymorphSheet,
    )
  ) {
    return false
  }
  if (appearance.usePolymorphStaticStill && !view.preferFilename) {
    return false
  }
  return true
}

/** Hide the static footprint box chrome while battle sheets load or when sprites draw. */
export function stackHidesFootprintBoxChrome(
  stack: CombatStack,
  catalog: ReferenceCatalog | null | undefined,
  sheets: Map<number, BattleUnitSheetSet | null>,
  sheetsPreloadActive: boolean,
  visual?: StackBattleVisual,
  polymorphSheet?: BattleUnitSheetSet | null,
): boolean {
  if (!catalog || isHeroStack(stack)) {
    return false
  }
  if (
    stackShowsBattleSprites(
      stack,
      catalog,
      sheets,
      visual,
      undefined,
      polymorphSheet,
    )
  ) {
    return true
  }
  if (
    isPolymorphed(stack, catalog) &&
    !stackUsesPolymorphBattleArt(stack, catalog, polymorphSheet)
  ) {
    return false
  }
  if (stack.qty <= 0) {
    return false
  }
  if (!sheetsPreloadActive) {
    return false
  }
  return !sheets.has(stack.unitId)
}

function resolveTargetFoot(
  before: CombatStack | undefined,
  catalog: ReferenceCatalog,
  hexPx: number,
  footOffsetPct: number,
  anchors: MoveAnchor[],
): { x: number; y: number } {
  if (!before || hexPx <= 0 || anchors.length === 0) {
    return { x: 0, y: 0 }
  }
  const anchor = anchors.find((row) => row.q === before.q && row.r === before.r)
  if (!anchor) {
    return { x: 0, y: 0 }
  }
  const footprint = combatStackFootprint(before, catalog)
  const box = stackArtBox(anchor, hexPx, footprint, before.side)
  const foot = stackArtBoxFoot(box, hexPx, footOffsetPct)
  return { x: foot.footX, y: foot.footY }
}

export async function runBattleHitReactionPhase(opts: {
  stackId: string
  set: BattleUnitSheetSet
  settings: BattleAnimSettings
  sideFlipX: boolean
  proceduralHit: ProceduralHitMotion | null
  walkCarryover?: StackBattleVisual | null
  setStackVisuals: Dispatch<SetStateAction<Record<string, StackBattleVisual>>>
  isCancelled?: () => boolean
  unitName?: string
  actionStartedMs?: number
}): Promise<boolean> {
  const hasHitSheet = battleUnitHasHitSheet(opts.set)
  if (!hasHitSheet && !opts.proceduralHit) {
    return false
  }
  const hitSheet = opts.set.sheets.Hit
  const durationMs = opts.settings.hitSec * 1000
  const sheet = hasHitSheet ? hitSheet! : null
  const soundPct =
    sheet && Number.isFinite(sheet.soundStartPct) && sheet.soundStartPct >= 0
      ? sheet.soundStartPct
      : 0
  const soundDelayMs = durationMs * soundPct
  const startedMs = opts.actionStartedMs ?? performance.now()
  opts.setStackVisuals((prev) => {
    const prior = prev[opts.stackId]
    const dieFallbackFx = prior?.dieFallbackFx
    const walk = opts.walkCarryover
    return {
      ...prev,
      [opts.stackId]: {
        kind: 'Hit',
        startedMs,
        frameOffset: 0,
        flipX: walk?.flipX ?? opts.sideFlipX,
        ...(walk?.slide ? { slide: walk.slide } : {}),
        ...(walk?.movePhased ? { movePhased: walk.movePhased } : {}),
        ...(opts.proceduralHit ? { proceduralHit: opts.proceduralHit } : {}),
        ...(dieFallbackFx ? { dieFallbackFx } : {}),
      },
    }
  })
  if (opts.proceduralHit) {
    appendBattleAnimCombatLog(
      formatProceduralHitDevLog(
        opts.unitName ?? opts.stackId,
        opts.proceduralHit,
        opts.sideFlipX,
      ),
    )
  }
  await sleepMs(soundDelayMs, opts.isCancelled)
  const soundHandle =
    !hasHitSheet && opts.proceduralHit
      ? await playBattleUnitHitSoundIfPresent(
          opts.set.stem,
          opts.set.partnerSoundStem ?? null,
        )
      : await playBattleUnitSoundOnce(
          opts.set.stem,
          'Hit',
          opts.unitName
            ? { unitName: opts.unitName, actionStartedMs: startedMs }
            : undefined,
          opts.set.partnerSoundStem ?? null,
        )
  if (!soundHandle && !(!hasHitSheet && opts.proceduralHit)) {
    updateSession((current) =>
      warnBattleUnitSoundMissing(current, `${opts.set.stem}_Hit.mp3`),
    )
  }
  const animTailMs = Math.max(0, durationMs - soundDelayMs)
  await sleepMs(animTailMs, opts.isCancelled)
  return true
}

export async function runBattleDieReactionPhase(opts: {
  stackId: string
  set: BattleUnitSheetSet
  catalog: ReferenceCatalog
  unitId: number
  settings: BattleAnimSettings
  sideFlipX: boolean
  setStackVisuals: Dispatch<SetStateAction<Record<string, StackBattleVisual>>>
  isCancelled?: () => boolean
  unitName?: string
  onLogged?: (detail: string) => void
}): Promise<boolean> {
  const dieSheet = opts.set.sheets.Die
  if (!dieSheet) {
    return false
  }
  if (!battleUnitDieSheetDrawable(dieSheet)) {
    updateSession((current) =>
      reportBattleUnitDieNotDrawable(current, opts.set.stem),
    )
    opts.onLogged?.('Die: sheet not drawable, sound skipped')
    return false
  }
  const durationMs = opts.settings.dieSec * 1000
  const soundPct =
    Number.isFinite(dieSheet!.soundStartPct) && dieSheet!.soundStartPct >= 0
      ? dieSheet!.soundStartPct
      : 0
  const soundDelayMs = durationMs * soundPct
  const startedMs = performance.now()
  opts.setStackVisuals((prev) => ({
    ...prev,
    [opts.stackId]: {
      kind: 'Die',
      startedMs,
      frameOffset: 0,
      flipX: opts.sideFlipX,
    },
  }))
  await sleepMs(soundDelayMs, opts.isCancelled)
  const soundHandle = await playBattleUnitSoundOnce(
    opts.set.stem,
    'Die',
    opts.unitName
      ? { unitName: opts.unitName, actionStartedMs: startedMs }
      : undefined,
    opts.set.partnerSoundStem ?? null,
  )
  const soundOk = soundHandle != null
  if (!soundOk) {
    updateSession((current) =>
      warnBattleUnitSoundMissing(current, `${opts.set.stem}_Die.mp3`),
    )
  }
  const animTailMs = Math.max(0, durationMs - soundDelayMs)
  const dieSound = beginBattleTimeline('die-sound', opts.stackId)
  try {
    await Promise.all([
      sleepMs(animTailMs, opts.isCancelled),
      soundHandle ? soundHandle.waitUntilDone() : Promise.resolve(),
    ])
  } finally {
    endBattleTimeline(dieSound)
  }
  const unit = unitById(opts.catalog, opts.unitId)
  if (unitHasNoCorpseOnWipe(opts.catalog, unit)) {
    opts.setStackVisuals((prev) => {
      const { [opts.stackId]: _drop, ...rest } = prev
      return rest
    })
    opts.onLogged?.(
      `Die: sheet found, sound ${soundOk ? 'played' : 'missing'}, no corpse`,
    )
  } else {
    opts.setStackVisuals((prev) => ({
      ...prev,
      [opts.stackId]: {
        kind: 'Die',
        startedMs,
        frameOffset: 0,
        dieHoldFrame: true,
        flipX: opts.sideFlipX,
      },
    }))
    opts.onLogged?.(
      `Die: sheet found, sound ${soundOk ? 'played' : 'missing'}, last frame held`,
    )
  }
  return true
}

function dieFxAnchorForWipe(
  before: CombatStack | undefined,
  tomb: CombatTombstone | undefined,
): DieFxAnchor | undefined {
  if (before) {
    return {
      q: before.q,
      r: before.r,
      side: before.side,
      unitId: before.unitId,
    }
  }
  if (tomb) {
    return {
      q: tomb.q,
      r: tomb.r,
      side: tomb.side,
      unitId: tomb.unitId,
    }
  }
  return undefined
}

async function runNoCorpseWipeDisappearAnim(opts: {
  stackId: string
  set: BattleUnitSheetSet | null
  catalog: ReferenceCatalog
  settings: BattleAnimSettings
  sideFlipX: boolean
  setStackVisuals: Dispatch<SetStateAction<Record<string, StackBattleVisual>>>
  isCancelled?: () => boolean
}): Promise<void> {
  const style = resolveUnitDisappearStyleKind(opts.set)
  let kind: UnitDisappearStyleKind = style
  let durationMs = disappearDurationMs(
    opts.catalog,
    opts.settings,
    opts.set,
    style,
  )
  if (durationMs <= 0) {
    kind = 'instant'
  }
  if (kind === 'instant') {
    opts.setStackVisuals((prev) => {
      const { [opts.stackId]: _drop, ...rest } = prev
      return rest
    })
    return
  }
  const startedMs = performance.now()
  opts.setStackVisuals((prev) => {
    const prior = prev[opts.stackId]
    return {
      ...prev,
      [opts.stackId]: {
        kind: 'idle',
        startedMs,
        frameOffset: prior?.frameOffset ?? 0,
        flipX: opts.sideFlipX,
        wipeDisappear: { startedMs, kind, durationMs },
      },
    }
  })
  await sleepMs(durationMs, opts.isCancelled)
  opts.setStackVisuals((prev) => {
    const { [opts.stackId]: _drop, ...rest } = prev
    return rest
  })
}

async function runBattleWipedDeathAnim(opts: {
  stackId: string
  unitId: number
  set: BattleUnitSheetSet | null
  catalog: ReferenceCatalog
  settings: BattleAnimSettings
  sideFlipX: boolean
  setStackVisuals: Dispatch<SetStateAction<Record<string, StackBattleVisual>>>
  dieFallbackEffects: Map<string, DieFallbackEffectSheet | null>
  isCancelled?: () => boolean
  unitName?: string
  onLogged?: (detail: string) => void
  strikeKill: boolean
  proceduralHit: ProceduralHitMotion | null
  onDieStart?: () => void
  dieFxAnchor?: DieFxAnchor
  mirrorImageCopy?: boolean
  /** Stack row for die-cover paint (chain hops must pass the victim). */
  coverStack?: CombatStack | null
}): Promise<void> {
  const hasDieSheet = battleUnitHasOwnDrawableDieSheet(opts.set)
  const hasHitSheet = opts.set ? battleUnitHasHitSheet(opts.set) : false
  const unit = unitById(opts.catalog, opts.unitId)
  const noCorpseWipe = stackUsesNoCorpseWipeDeathVisual(opts.catalog, unit, {
    mirrorImageCopy: opts.mirrorImageCopy,
  })

  if (noCorpseWipe) {
    if (
      opts.strikeKill &&
      opts.set &&
      (hasHitSheet || opts.proceduralHit)
    ) {
      const hitStartMs = performance.now()
      const hitPlayed = await runBattleHitReactionPhase({
        stackId: opts.stackId,
        set: opts.set,
        settings: opts.settings,
        sideFlipX: opts.sideFlipX,
        proceduralHit: opts.proceduralHit,
        setStackVisuals: opts.setStackVisuals,
        isCancelled: opts.isCancelled,
        unitName: opts.unitName,
        actionStartedMs: hitStartMs,
      })
      if (hitPlayed) {
        opts.onLogged?.('Hit: played before no_corpse disappear')
      }
    }
    await runNoCorpseWipeDisappearAnim({
      stackId: opts.stackId,
      set: opts.set,
      catalog: opts.catalog,
      settings: opts.settings,
      sideFlipX: opts.sideFlipX,
      setStackVisuals: opts.setStackVisuals,
      isCancelled: opts.isCancelled,
    })
    opts.onDieStart?.()
    opts.onLogged?.('Wipe: no_corpse disappear (no Die/skull)')
    return
  }

  let hitStartMs: number | null = null
  let primedSchedule: ReturnType<typeof tryPrimeDieFallbackSchedule> = null

  if (
    opts.strikeKill &&
    opts.set &&
    (hasHitSheet || opts.proceduralHit)
  ) {
    hitStartMs = performance.now()
    if (!hasDieSheet) {
      primedSchedule = tryPrimeDieFallbackSchedule(
        opts.catalog,
        opts.settings,
        opts.dieFallbackEffects,
        hitStartMs,
      )
      if (primedSchedule) {
        applyDieFallbackScheduleVisual(
          opts.setStackVisuals,
          opts.stackId,
          primedSchedule.schedule,
          undefined,
          opts.dieFxAnchor,
          opts.catalog,
          opts.coverStack ?? null,
        )
        const logLine = formatDieFallbackCombatLogLine(
          opts.unitName ?? opts.stackId,
          primedSchedule.effect.name,
          primedSchedule.effect,
        )
        appendBattleAnimCombatLog(logLine)
      } else if (dieFallbackEffectNames(opts.catalog).length > 0) {
        const pickName =
          dieFallbackEffectNames(opts.catalog)[0] ?? 'Effect_Die_Skull'
        const logLine = formatDieFallbackCombatLogLine(
          opts.unitName ?? opts.stackId,
          pickName,
          opts.dieFallbackEffects.get(pickName),
        )
        appendBattleAnimCombatLog(logLine)
      }
    }
    const hitPlayed = await runBattleHitReactionPhase({
      stackId: opts.stackId,
      set: opts.set,
      settings: opts.settings,
      sideFlipX: opts.sideFlipX,
      proceduralHit: opts.proceduralHit,
      setStackVisuals: opts.setStackVisuals,
      isCancelled: opts.isCancelled,
      unitName: opts.unitName,
      actionStartedMs: hitStartMs,
    })
    if (hitPlayed) {
      opts.onLogged?.('Hit: played before Die on killing blow')
    }
  }

  if (hasDieSheet && opts.set) {
    opts.onDieStart?.()
    await runBattleDieReactionPhase({
      stackId: opts.stackId,
      set: opts.set,
      catalog: opts.catalog,
      unitId: opts.unitId,
      settings: opts.settings,
      sideFlipX: opts.sideFlipX,
      setStackVisuals: opts.setStackVisuals,
      isCancelled: opts.isCancelled,
      unitName: opts.unitName,
      onLogged: opts.onLogged,
    })
    return
  }

  if (primedSchedule) {
    await runBattleDieFallbackAfterHit({
      stackId: opts.stackId,
      unitId: opts.unitId,
      catalog: opts.catalog,
      settings: opts.settings,
      schedule: primedSchedule.schedule,
      setStackVisuals: opts.setStackVisuals,
      onDieStart: opts.onDieStart,
      isCancelled: opts.isCancelled,
    })
    return
  }

  const effect = pickRandomLoadedDieFallbackEffect(
    opts.catalog,
    opts.dieFallbackEffects,
  )
  if (effect) {
    const logLine = formatDieFallbackCombatLogLine(
      opts.unitName ?? opts.stackId,
      effect.name,
      effect,
    )
    appendBattleAnimCombatLog(logLine)
  }
  const played = await runBattleDieFallbackTimeline({
    stackId: opts.stackId,
    unitId: opts.unitId,
    catalog: opts.catalog,
    settings: opts.settings,
    loadedEffects: opts.dieFallbackEffects,
    setStackVisuals: opts.setStackVisuals,
    hitPhaseStartMs: null,
    onDieStart: opts.onDieStart,
    isCancelled: opts.isCancelled,
    dieFxAnchor: opts.dieFxAnchor,
  })
  if (!played) {
    opts.onDieStart?.()
    const unit = unitById(opts.catalog, opts.unitId)
    opts.onLogged?.(
      unitHasNoCorpseOnWipe(opts.catalog, unit)
        ? 'Die: fallback unavailable, wipe only'
        : 'Die: fallback unavailable, tombstone only',
    )
  }
}

async function runTargetReactionAnims(opts: {
  beforeStacks: CombatStack[]
  afterStacks: CombatStack[]
  tombstones: CombatTombstone[]
  targetIds: string[]
  catalog: ReferenceCatalog
  settings: BattleAnimSettings
  sheets: Map<number, BattleUnitSheetSet | null>
  dieFallbackEffects: Map<string, DieFallbackEffectSheet | null>
  setStackVisuals: Dispatch<SetStateAction<Record<string, StackBattleVisual>>>
  isCancelled?: () => boolean
  attackerFootX?: number | null
  attackerFootY?: number | null
  hexPx?: number
  anchors?: MoveAnchor[]
  shouldSkipReaction?: (stackId: string) => boolean
  inPlaceHitStackIds?: ReadonlySet<string>
  peekStackVisual?: (stackId: string) => StackBattleVisual | undefined
}): Promise<void> {
  const uniqueTargets = [...new Set(opts.targetIds)]
  await Promise.all(
    uniqueTargets.map((id) =>
      runOneTargetReactionAnim({
        stackId: id,
        beforeStacks: opts.beforeStacks,
        afterStacks: opts.afterStacks,
        tombstones: opts.tombstones,
        catalog: opts.catalog,
        settings: opts.settings,
        sheets: opts.sheets,
        dieFallbackEffects: opts.dieFallbackEffects,
        setStackVisuals: opts.setStackVisuals,
        isCancelled: opts.isCancelled,
        attackerFootX: opts.attackerFootX ?? null,
        attackerFootY: opts.attackerFootY ?? null,
        hexPx: opts.hexPx ?? 0,
        anchors: opts.anchors ?? [],
        shouldSkipReaction: opts.shouldSkipReaction,
        inPlaceHitStackIds: opts.inPlaceHitStackIds,
        peekStackVisual: opts.peekStackVisual,
      }),
    ),
  )
}

async function runOneTargetReactionAnim(opts: {
  stackId: string
  beforeStacks: CombatStack[]
  afterStacks: CombatStack[]
  tombstones: CombatTombstone[]
  catalog: ReferenceCatalog
  settings: BattleAnimSettings
  sheets: Map<number, BattleUnitSheetSet | null>
  dieFallbackEffects: Map<string, DieFallbackEffectSheet | null>
  setStackVisuals: Dispatch<SetStateAction<Record<string, StackBattleVisual>>>
  isCancelled?: () => boolean
  attackerFootX: number | null
  attackerFootY: number | null
  hexPx: number
  anchors: MoveAnchor[]
  shouldSkipReaction?: (stackId: string) => boolean
  inPlaceHitStackIds?: ReadonlySet<string>
  peekStackVisual?: (stackId: string) => StackBattleVisual | undefined
}): Promise<void> {
  if (opts.shouldSkipReaction?.(opts.stackId)) {
    return
  }
  const living = opts.afterStacks.find((row) => row.id === opts.stackId)
  const before = opts.beforeStacks.find((row) => row.id === opts.stackId)
  const tomb = opts.tombstones.find((row) => row.id === opts.stackId)
  const unitId = living?.unitId ?? tomb?.unitId ?? before?.unitId
  const unitName =
    unitId != null
      ? (unitById(opts.catalog, unitId)?.name ?? `unit ${unitId}`)
      : opts.stackId
  const logReaction = (detail: string) => {
    updateSession((current) =>
      logBattleReactionTest(current, `${unitName} ${detail}`),
    )
  }
  if (unitId == null) {
    logReaction('reaction skipped: no unit id')
    return
  }
  let set = opts.sheets.get(unitId) ?? null
  if (!set) {
    const unit = unitById(opts.catalog, unitId)
    set = unit ? battleUnitSheetForUnit(opts.catalog, unit) : null
  }
  if (!set) {
    const wipedEarly =
      Boolean(tomb) ||
      (before != null && (living == null || living.qty <= 0))
    if (wipedEarly) {
      await runBattleWipedDeathAnim({
        stackId: opts.stackId,
        unitId,
        set: null,
        catalog: opts.catalog,
        settings: opts.settings,
        sideFlipX: flipBattleUnitForSide(
          tomb?.side ?? before?.side ?? 'def',
        ),
        setStackVisuals: opts.setStackVisuals,
        dieFallbackEffects: opts.dieFallbackEffects,
        isCancelled: opts.isCancelled,
        unitName,
        onLogged: logReaction,
        strikeKill: before != null,
        proceduralHit: null,
        dieFxAnchor: dieFxAnchorForWipe(before, tomb),
        mirrorImageCopy: before?.mirrorImageCopy,
      })
    } else {
      logReaction('reaction skipped: no sheet set loaded')
    }
    return
  }
  const wiped =
    Boolean(tomb) ||
    (before != null && (living == null || living.qty <= 0))
  const strikeKill = wiped && before != null
  const hasHitSheet = battleUnitHasHitSheet(set)
  const unit = unitById(opts.catalog, unitId)
  const hitSettings = battleHitSettings(opts.catalog)
  const inPlaceHit = opts.inPlaceHitStackIds?.has(opts.stackId) ?? false
  const walkRestore = inPlaceHit
    ? snapshotWalkVisualForInPlaceHit(opts.peekStackVisual?.(opts.stackId))
    : null
  const footStack = inPlaceHit ? (living ?? before) : before
  const targetFoot = resolveTargetFoot(
    footStack,
    opts.catalog,
    opts.hexPx,
    opts.settings.footOffsetPct,
    opts.anchors,
  )
  const originFoot = {
    x: opts.attackerFootX ?? targetFoot.x,
    y: opts.attackerFootY ?? targetFoot.y,
  }
  const proceduralHit =
    inPlaceHit || hasHitSheet || !unit || !set.animated
      ? null
      : rollProceduralHitMotion(
          hitSettings,
          unit,
          opts.hexPx,
          originFoot,
          targetFoot,
        )
  if (!wiped) {
    appendBattleAnimCombatLog(
      `${unitName} (${set.stem}) Die sound skipped: stack survived`,
    )
  }
  const stackSide =
    tomb?.side ?? before?.side ?? living?.side ?? ('def' as const)
  const sideFlipX = flipBattleUnitForSide(stackSide)

  if (strikeKill || wiped) {
    await runBattleWipedDeathAnim({
      stackId: opts.stackId,
      unitId,
      set,
      catalog: opts.catalog,
      settings: opts.settings,
      sideFlipX,
      setStackVisuals: opts.setStackVisuals,
      dieFallbackEffects: opts.dieFallbackEffects,
      isCancelled: opts.isCancelled,
      unitName,
      onLogged: logReaction,
      strikeKill,
      proceduralHit,
      dieFxAnchor: dieFxAnchorForWipe(before, tomb),
      mirrorImageCopy: before?.mirrorImageCopy,
    })
    return
  }

  const hitPlayed = await runBattleHitReactionPhase({
    stackId: opts.stackId,
    set,
    settings: opts.settings,
    sideFlipX,
    proceduralHit,
    walkCarryover: walkRestore,
    setStackVisuals: opts.setStackVisuals,
    isCancelled: opts.isCancelled,
    unitName,
  })
  if (!hitPlayed) {
    logReaction('Hit: sheet missing, sound skipped')
    return
  }
  logReaction('Hit: sheet found, sound played')
  opts.setStackVisuals((prev) => ({
    ...prev,
    [opts.stackId]:
      walkRestore ??
      restoreIdleStackVisual(
        opts.stackId,
        set.sheets.Idle?.frames.length ?? 1,
        prev,
      ),
  }))
}

/** Die animation for tombstones created outside an attack reaction (hazards, spells, etc.). */
export async function runWipeDieAnimsForTombs(opts: {
  tombs: CombatTombstone[]
  catalog: ReferenceCatalog
  settings: BattleAnimSettings
  sheets: Map<number, BattleUnitSheetSet | null>
  dieFallbackEffects: Map<string, DieFallbackEffectSheet | null>
  setStackVisuals: Dispatch<SetStateAction<Record<string, StackBattleVisual>>>
  isCancelled?: () => boolean
  shouldSkipReaction?: (stackId: string) => boolean
}): Promise<void> {
  const tombs = opts.tombs.filter((t) => !opts.shouldSkipReaction?.(t.id))
  const ids = tombs.map((t) => t.id)
  const wipe = beginBattleTimeline('wipe-tombs', ids.join(',') || 'none')
  try {
  await runTargetReactionAnims({
    beforeStacks: [],
    afterStacks: [],
    tombstones: tombs,
    targetIds: ids,
    catalog: opts.catalog,
    settings: opts.settings,
    sheets: opts.sheets,
    dieFallbackEffects: opts.dieFallbackEffects,
    setStackVisuals: opts.setStackVisuals,
    isCancelled: opts.isCancelled,
    shouldSkipReaction: opts.shouldSkipReaction,
  })
  } finally {
    endBattleTimeline(wipe)
  }
}

export function anyTargetReactionAnimNeeded(
  targetIds: string[],
  beforeStacks: CombatStack[],
  afterStacks: CombatStack[],
  tombstones: CombatTombstone[],
  sheets: Map<number, BattleUnitSheetSet | null>,
  catalog?: ReferenceCatalog,
): boolean {
  for (const id of targetIds) {
    const living = afterStacks.find((row) => row.id === id)
    const before = beforeStacks.find((row) => row.id === id)
    const tomb = tombstones.find((row) => row.id === id)
    const unitId = living?.unitId ?? tomb?.unitId ?? before?.unitId
    if (unitId == null) {
      continue
    }
    let set = sheets.get(unitId) ?? null
    if (!set && catalog) {
      const unit = unitById(catalog, unitId)
      set = unit ? battleUnitSheetForUnit(catalog, unit) : null
    }
    const wiped = Boolean(tomb) || (before != null && (living == null || living.qty <= 0))
    const strikeKill = wiped && before != null
    const unit = catalog ? unitById(catalog, unitId) : null
    const stackHint = before ?? living ?? null
    if (
      wiped &&
      catalog &&
      stackUsesNoCorpseWipeDeathVisual(catalog, unit, stackHint)
    ) {
      if (
        strikeKill &&
        set &&
        (battleUnitHasHitSheet(set) ||
          (unit && set.animated && battleHitSettings(catalog).enabled))
      ) {
        return true
      }
      const animSettings = battleAnimSettings(catalog)
      if (
        disappearDurationMs(
          catalog,
          animSettings,
          set,
          resolveUnitDisappearStyleKind(set),
        ) > 0
      ) {
        return true
      }
      continue
    }
    if (!set && catalog && wiped) {
      if (dieFallbackEffectNames(catalog).length > 0) {
        return true
      }
      continue
    }
    if (!set) {
      continue
    }
    if (strikeKill) {
      if (
        battleUnitHasHitSheet(set) ||
        (unit && set.animated && battleHitSettings(catalog).enabled)
      ) {
        return true
      }
    }
    if (wiped && battleUnitHasOwnDrawableDieSheet(set)) {
      return true
    }
    if (wiped && catalog && dieFallbackEffectNames(catalog).length > 0) {
      return true
    }
    if (!wiped && (battleUnitHasHitSheet(set) || battleHitSettings(catalog).enabled)) {
      return true
    }
  }
  return false
}

export { runTargetReactionAnims, runBattleWipedDeathAnim }
