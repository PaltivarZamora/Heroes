import type { ReferenceCatalog } from '../town/catalog'
import type { BattleUnitSheetSet } from './battleUnitSheet'
import { appearStaggerSec, disappearFadeSec } from './battleAppearConfig'
import { battleUnitSheetFps, type BattleAnimSettings } from './battleAnimConfig'
import type { MidBattleLeaveFieldSlot } from './battleLeaveField'

export type UnitDisappearStyleKind =
  | 'sheet'
  | 'reverse_appear'
  | 'fade'
  | 'instant'

export type ScheduledMidBattleDisappear = {
  stackId: string
  unitId: number
  startMs: number
  kind: UnitDisappearStyleKind
  durationMs: number
}

export function resolveUnitDisappearStyleKind(
  set: BattleUnitSheetSet | null | undefined,
): 'sheet' | 'reverse_appear' | 'fade' {
  const disappear = set?.disappearSheet
  if (disappear && disappear.frames.length > 0) {
    return 'sheet'
  }
  const appear = set?.appearSheet
  if (appear && appear.frames.length > 0) {
    return 'reverse_appear'
  }
  return 'fade'
}

export function disappearDurationMs(
  catalog: ReferenceCatalog,
  settings: BattleAnimSettings,
  set: BattleUnitSheetSet | null | undefined,
  kind: ReturnType<typeof resolveUnitDisappearStyleKind>,
): number {
  if (kind === 'sheet') {
    const sheet = set?.disappearSheet
    const frames = sheet?.frames.length ?? 0
    if (frames <= 0) {
      return 0
    }
    const fps = battleUnitSheetFps(settings, 'Disappear')
    return (frames / Math.max(1, fps)) * 1000
  }
  if (kind === 'reverse_appear') {
    const sheet = set?.appearSheet
    const frames = sheet?.frames.length ?? 0
    if (frames <= 0) {
      return 0
    }
    const fps = battleUnitSheetFps(settings, 'Appear')
    return (frames / Math.max(1, fps)) * 1000
  }
  const sec = disappearFadeSec(catalog)
  return sec != null ? sec * 1000 : 0
}

export function scheduleMidBattleDisappears(
  catalog: ReferenceCatalog,
  settings: BattleAnimSettings,
  slots: MidBattleLeaveFieldSlot[],
  originMs: number,
  sheets: Map<number, BattleUnitSheetSet | null>,
): ScheduledMidBattleDisappear[] {
  if (slots.length === 0) {
    return []
  }
  const staggerSec = appearStaggerSec(catalog)
  const staggerMs = staggerSec != null ? staggerSec * 1000 : 0
  const out: ScheduledMidBattleDisappear[] = []
  for (let i = 0; i < slots.length; i += 1) {
    const slot = slots[i]!
    const set = sheets.get(slot.unitId) ?? null
    const style = resolveUnitDisappearStyleKind(set)
    const durationMs = disappearDurationMs(catalog, settings, set, style)
    const kind: UnitDisappearStyleKind =
      durationMs <= 0 && style === 'fade'
        ? 'instant'
        : durationMs <= 0
          ? 'instant'
          : style
    out.push({
      stackId: slot.stackId,
      unitId: slot.unitId,
      startMs: originMs + i * staggerMs,
      kind,
      durationMs: kind === 'instant' ? 0 : durationMs,
    })
  }
  return out
}

export function latestDisappearEndMs(
  scheduled: ScheduledMidBattleDisappear[],
): number {
  let end = 0
  for (const row of scheduled) {
    end = Math.max(end, row.startMs + row.durationMs)
  }
  return end
}

export function stackInDisappearMotion(
  stackId: string,
  paintNowMs: number,
  scheduled: ScheduledMidBattleDisappear[],
): boolean {
  const row = scheduled.find((entry) => entry.stackId === stackId)
  if (!row || row.kind === 'instant') {
    return false
  }
  if (row.durationMs <= 0) {
    return false
  }
  return (
    paintNowMs >= row.startMs && paintNowMs < row.startMs + row.durationMs
  )
}

export function disappearMotionProgress(
  stackId: string,
  paintNowMs: number,
  scheduled: ScheduledMidBattleDisappear[],
): number {
  const row = scheduled.find((entry) => entry.stackId === stackId)
  if (!row || row.durationMs <= 0) {
    return 1
  }
  const t = (paintNowMs - row.startMs) / row.durationMs
  return Math.min(1, Math.max(0, t))
}