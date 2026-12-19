import type { ReferenceCatalog, UnitRow } from '../town/catalog'
import { unitById } from '../town/catalog'
import { basicPartnerForAdvanced } from '../town/unitUpgrade'
import { logConfigOnce } from '../session/configLog'
import {
  chargeAttackFrameIndex,
  chargePhaseDurationMs,
  chargeSlideDurationMs,
  type ChargeAttackPhase,
  type ChargeLoopFrames,
} from './chargeAttackPlayback'

export type MoveLoopFrames = ChargeLoopFrames
export type MovePhasedPhase = ChargeAttackPhase

export type MoveSlideSyncTiming = {
  moveStartedMs: number
  windupMs: number
  recoverMs: number
  totalMs: number
}

export type MovePhasedVisual = {
  loopStart: number
  loopEnd: number
  phase: MovePhasedPhase
  phaseStartedMs: number
  /** Ground/Hover: whole-path slide with start/loop/end synced to travel time. */
  slideSynced?: boolean
  timing?: MoveSlideSyncTiming
}

export function unitMoveLoopFrames(
  catalog: ReferenceCatalog,
  unit: UnitRow | null | undefined,
): MoveLoopFrames | null {
  if (!unit) {
    return null
  }
  if (unit.move_loop_frames) {
    return unit.move_loop_frames
  }
  const partner = basicPartnerForAdvanced(catalog, unit)
  return partner?.move_loop_frames ?? null
}

export function moveLoopFramesValid(
  loop: MoveLoopFrames,
  moveFrameCount: number,
): boolean {
  if (moveFrameCount <= 0) {
    return false
  }
  const [loopStart, loopEnd] = loop
  if (loopStart < 0 || loopEnd < loopStart) {
    return false
  }
  if (loopEnd >= moveFrameCount) {
    return false
  }
  return true
}

const warnedMoveLoopUnits = new Set<number>()

export function warnMoveLoopFramesFallback(
  unitId: number,
  unitName: string,
  reason: string,
): void {
  if (warnedMoveLoopUnits.has(unitId)) {
    return
  }
  warnedMoveLoopUnits.add(unitId)
  logConfigOnce(
    `move_loop_frames:${unitId}`,
    `[Dev] move_loop_frames: unit ${unitId} (${unitName}) — ${reason}; using legacy Move sheet loop.`,
  )
}

export const movePhaseDurationMs = chargePhaseDurationMs

export function movePhasedFpsForPhase(
  phase: MovePhasedPhase,
  loopFps: number,
  edgeFps: number,
): number {
  return phase === 'loop' ? loopFps : edgeFps
}

export function movePhasedFrameIndex(
  phase: MovePhasedPhase,
  loop: MoveLoopFrames,
  moveFrameCount: number,
  phaseStartedMs: number,
  loopFps: number,
  edgeFps: number,
  now = performance.now(),
): number {
  return chargeAttackFrameIndex(
    phase,
    loop,
    moveFrameCount,
    phaseStartedMs,
    movePhasedFpsForPhase(phase, loopFps, edgeFps),
    now,
  )
}

export function movePhasedPhaseDurationMs(
  phase: MovePhasedPhase,
  loop: MoveLoopFrames,
  moveFrameCount: number,
  loopFps: number,
  edgeFps: number,
): number {
  return chargePhaseDurationMs(
    phase,
    loop,
    moveFrameCount,
    movePhasedFpsForPhase(phase, loopFps, edgeFps),
  )
}

export function moveSlideSyncTiming(
  loop: MoveLoopFrames,
  moveFrameCount: number,
  loopFps: number,
  edgeFps: number,
  hexCount: number,
  secPerHex: number,
): Omit<MoveSlideSyncTiming, 'moveStartedMs'> & {
  loopMs: number
  secPerHex: number
} {
  const windupMs = movePhasedPhaseDurationMs(
    'windup',
    loop,
    moveFrameCount,
    loopFps,
    edgeFps,
  )
  const recoverMs = movePhasedPhaseDurationMs(
    'recover',
    loop,
    moveFrameCount,
    loopFps,
    edgeFps,
  )
  const pathMs = chargeSlideDurationMs(hexCount, secPerHex)
  const totalMs = Math.max(pathMs, windupMs + recoverMs)
  const loopMs = Math.max(0, totalMs - windupMs - recoverMs)
  const secPerHexAdjusted =
    hexCount > 0 ? totalMs / hexCount / 1000 : secPerHex
  return {
    windupMs,
    recoverMs,
    totalMs,
    loopMs,
    secPerHex: secPerHexAdjusted,
  }
}

/** Phase + phaseStartedMs for slide-synced Move at `now` (display only). */
export function movePhasedVisualAtSlideSync(
  visual: Pick<MovePhasedVisual, 'loopStart' | 'loopEnd' | 'timing'>,
  now = performance.now(),
): Pick<MovePhasedVisual, 'loopStart' | 'loopEnd' | 'phase' | 'phaseStartedMs'> {
  const timing = visual.timing!
  const { moveStartedMs, windupMs, recoverMs, totalMs } = timing
  const loopStart = visual.loopStart
  const loopEnd = visual.loopEnd
  const elapsed = now - moveStartedMs
  if (elapsed < windupMs) {
    return {
      loopStart,
      loopEnd,
      phase: 'windup',
      phaseStartedMs: moveStartedMs,
    }
  }
  if (elapsed < totalMs - recoverMs) {
    return {
      loopStart,
      loopEnd,
      phase: 'loop',
      phaseStartedMs: moveStartedMs + windupMs,
    }
  }
  return {
    loopStart,
    loopEnd,
    phase: 'recover',
    phaseStartedMs: moveStartedMs + totalMs - recoverMs,
  }
}

export function moveUnitName(
  catalog: ReferenceCatalog,
  unitId: number,
): string {
  return unitById(catalog, unitId)?.name ?? `unit ${unitId}`
}