import type { BattleAnimSettings } from './battleAnimConfig'
import { battleUnitSheetFps } from './battleAnimConfig'
import type { BattleUnitFrame, BattleUnitSheetSet } from './battleUnitSheet'
import type { ScheduledMidBattleDisappear } from './battleDisappear'
import { disappearMotionProgress } from './battleDisappear'
import type { StackBattleVisual } from './combatUnitAnimVisual'

export type DisappearPaintTransform = {
  disappearSheetFrame: BattleUnitFrame | null
  /** When set, multiply living art opacity (fade fallback). */
  fadeOpacity: number | null
}

export function resolveDisappearPaintTransform(
  row: ScheduledMidBattleDisappear,
  scheduled: ScheduledMidBattleDisappear[],
  paintNowMs: number,
  set: BattleUnitSheetSet | null | undefined,
  settings: BattleAnimSettings,
): DisappearPaintTransform | null {
  const progress = disappearMotionProgress(row.stackId, paintNowMs, scheduled)
  if (progress >= 1) {
    return null
  }
  if (row.kind === 'sheet' && set?.disappearSheet) {
    const sheet = set.disappearSheet
    const elapsed = Math.max(0, paintNowMs - row.startMs)
    const fps = battleUnitSheetFps(settings, 'Disappear')
    const frameMs = 1000 / Math.max(1, fps)
    const idx = Math.min(
      sheet.frames.length - 1,
      Math.floor(elapsed / frameMs),
    )
    const frame = sheet.frames[idx] ?? sheet.frames[0] ?? null
    return { disappearSheetFrame: frame, fadeOpacity: null }
  }
  if (row.kind === 'reverse_appear' && set?.appearSheet) {
    const sheet = set.appearSheet
    const elapsed = Math.max(0, paintNowMs - row.startMs)
    const fps = battleUnitSheetFps(settings, 'Appear')
    const frameMs = 1000 / Math.max(1, fps)
    const fromEnd = sheet.frames.length - 1 - Math.floor(elapsed / frameMs)
    const idx = Math.max(0, fromEnd)
    const frame = sheet.frames[idx] ?? sheet.frames[0] ?? null
    return { disappearSheetFrame: frame, fadeOpacity: null }
  }
  if (row.kind === 'fade') {
    return {
      disappearSheetFrame: null,
      fadeOpacity: 1 - progress,
    }
  }
  return null
}

export function stackInWipeDisappearMotion(
  visual: StackBattleVisual | undefined,
  paintNowMs: number,
): boolean {
  const row = visual?.wipeDisappear
  if (!row || row.durationMs <= 0) {
    return false
  }
  return (
    paintNowMs >= row.startedMs &&
    paintNowMs < row.startedMs + row.durationMs
  )
}

export function resolveStackWipeDisappearPaint(
  stackId: string,
  visual: StackBattleVisual | undefined,
  paintNowMs: number,
  set: BattleUnitSheetSet | null | undefined,
  settings: BattleAnimSettings,
): DisappearPaintTransform | null {
  const wd = visual?.wipeDisappear
  if (!wd || wd.durationMs <= 0) {
    return null
  }
  const scheduled: ScheduledMidBattleDisappear = {
    stackId,
    unitId: 0,
    startMs: wd.startedMs,
    kind: wd.kind,
    durationMs: wd.durationMs,
  }
  return resolveDisappearPaintTransform(
    scheduled,
    [scheduled],
    paintNowMs,
    set,
    settings,
  )
}