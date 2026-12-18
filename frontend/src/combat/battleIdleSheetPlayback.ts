import { positiveAnimConfig } from '../config/animConfig'
import type { ReferenceCatalog } from '../town/catalog'
import type { UnitRow } from '../town/catalog'
import { appendBattleAnimCombatLog } from './battleAnimLogBridge'
import type { BattleUnitAnimSheet, BattleUnitFrame } from './battleUnitSheet'
import { hashStackId } from './proceduralBattleIdle'

const IDLE_PAUSE_MIN_KEY = 'idle_pause_min_sec'
const IDLE_PAUSE_MAX_KEY = 'idle_pause_max_sec'
const IDLE_SLOW_MAX_KEY = 'idle_slow_max_pct'

const warnedIdlePlayback = new Set<string>()

export type BattleIdleSheetPlaybackConfig = {
  enabled: boolean
  pauseMinSec: number
  pauseMaxSec: number
  slowMaxPct: number
}

export function battleIdleSheetPlaybackConfig(
  catalog: ReferenceCatalog | null | undefined,
): BattleIdleSheetPlaybackConfig {
  const pauseMin = positiveAnimConfig(catalog, IDLE_PAUSE_MIN_KEY)
  const pauseMax = positiveAnimConfig(catalog, IDLE_PAUSE_MAX_KEY)
  const slowMax = positiveAnimConfig(catalog, IDLE_SLOW_MAX_KEY)
  if (
    pauseMin == null ||
    pauseMax == null ||
    slowMax == null ||
    pauseMax < pauseMin ||
    slowMax < 100
  ) {
    warnIdlePlaybackOnce(
      'idle_playback',
      `${IDLE_PAUSE_MIN_KEY} / ${IDLE_PAUSE_MAX_KEY} / ${IDLE_SLOW_MAX_KEY} missing or invalid — idle sheets use continuous loop at normal speed.`,
    )
    return {
      enabled: false,
      pauseMinSec: 1,
      pauseMaxSec: 6,
      slowMaxPct: 100,
    }
  }
  return {
    enabled: true,
    pauseMinSec: pauseMin,
    pauseMaxSec: pauseMax,
    slowMaxPct: slowMax,
  }
}

function warnIdlePlaybackOnce(key: string, message: string): void {
  if (warnedIdlePlayback.has(key)) {
    return
  }
  warnedIdlePlayback.add(key)
  appendBattleAnimCombatLog(`[anim_config] ${message}`)
}

export function unitIdleLoopContinuously(
  unit: UnitRow | null | undefined,
): boolean {
  return unit?.idle_loop === true
}

/** Stable 100…slowMaxPct play-length factor (slower = higher). */
export function stackIdlePlayLengthFactorPct(
  stackId: string,
  slowMaxPct: number,
): number {
  const span = Math.max(0, Math.floor(slowMaxPct) - 100)
  if (span === 0) {
    return 100
  }
  const h = hashStackId(`${stackId}:idle-speed`)
  return 100 + (h % (span + 1))
}

export function effectiveBattleIdleFps(
  baseFps: number,
  stackId: string,
  playback: BattleIdleSheetPlaybackConfig,
): number {
  if (!playback.enabled || baseFps <= 0) {
    return baseFps
  }
  const factor = stackIdlePlayLengthFactorPct(stackId, playback.slowMaxPct)
  return (baseFps * 100) / factor
}

function idlePauseDurationSec(
  stackId: string,
  cycleIndex: number,
  minSec: number,
  maxSec: number,
): number {
  if (maxSec <= minSec) {
    return minSec
  }
  const h = hashStackId(`${stackId}:idle-pause:${cycleIndex}`)
  return minSec + ((h & 0xffff) / 0xffff) * (maxSec - minSec)
}

export type OwnIdleSheetPlayback = {
  stackId: string
  unit: UnitRow | null | undefined
  catalog: ReferenceCatalog | null | undefined
  /** False while sliding (continuous loop, still uses speed factor). */
  allowPause: boolean
}

function frameContinuousLoop(
  sheet: BattleUnitAnimSheet,
  fps: number,
  startedMs: number,
  nowMs: number,
  frameOffset: number,
): BattleUnitFrame {
  const loopFrames = sheet.frames
  if (loopFrames.length === 0) {
    return sheet.stand ?? loopFrames[0]!
  }
  const elapsed = Math.max(0, nowMs - startedMs)
  const idx =
    (Math.floor((elapsed / 1000) * fps) + frameOffset) % loopFrames.length
  return loopFrames[idx] ?? loopFrames[0]!
}

/** Own-unit Idle sheet frame from clock only (loop, pause+stand, or legacy sheet.loop). */
export function frameAtOwnIdleSheet(
  sheet: BattleUnitAnimSheet,
  baseFps: number,
  startedMs: number,
  nowMs: number,
  frameOffset: number,
  playback: OwnIdleSheetPlayback,
): BattleUnitFrame {
  const cfg = battleIdleSheetPlaybackConfig(playback.catalog)
  const fps = cfg.enabled
    ? effectiveBattleIdleFps(baseFps, playback.stackId, cfg)
    : baseFps
  const loopFrames = sheet.frames
  if (loopFrames.length === 0) {
    return sheet.stand ?? loopFrames[0]!
  }

  const usePause =
    cfg.enabled &&
    playback.allowPause &&
    !unitIdleLoopContinuously(playback.unit) &&
    loopFrames.length > 1

  if (!usePause) {
    if (cfg.enabled || sheet.loop) {
      return frameContinuousLoop(sheet, fps, startedMs, nowMs, frameOffset)
    }
    return loopFrames[0]!
  }

  const playSec = loopFrames.length / Math.max(1e-6, fps)
  let tSec = Math.max(0, (nowMs - startedMs) / 1000)
  let cycle = 0
  for (;;) {
    const pauseSec = idlePauseDurationSec(
      playback.stackId,
      cycle,
      cfg.pauseMinSec,
      cfg.pauseMaxSec,
    )
    if (tSec < pauseSec) {
      return sheet.stand ?? loopFrames[0]!
    }
    tSec -= pauseSec
    if (tSec < playSec) {
      const idx = Math.min(
        loopFrames.length - 1,
        Math.floor(tSec * fps),
      )
      return loopFrames[idx] ?? loopFrames[0]!
    }
    tSec -= playSec
    cycle += 1
  }
}