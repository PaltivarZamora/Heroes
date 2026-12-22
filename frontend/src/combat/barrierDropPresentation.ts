import type { Dispatch, SetStateAction } from 'react'
import type { ReferenceCatalog } from '../town/catalog'
import {
  appearDurationMs,
  appearEffectTriggerMs,
  appearMotionProgress,
  latestAppearEndMs,
  stackHiddenBeforeAppear,
  stackInAppearMotion,
  type ScheduledMidBattleAppear,
} from './battleAppear'
import { appearRainFallDistancePx } from './combatAppearPaint'
import { appearStaggerSec } from './battleAppearConfig'
import { battleAnimSettings, type BattleAnimSettings } from './battleAnimConfig'
import { spawnBattleImpactVisual } from './attackPresentation'
import { loadBattleImpactEffectArt } from './battleProjectile'
import { groundEffectFootPoint } from './groundEffectArt'
import type { MidBattleAppearPaint } from './battleAppearPresentation'

const BARRIER_LAND_EFFECT = 'Earth_Burst'

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms)
  })
}

export function groundEffectBarrierDropVisual(
  placementId: string,
  dropPaint: MidBattleAppearPaint | null | undefined,
  paintNowMs: number,
  fieldHeightPx: number,
  hexPx: number,
): { hidden: boolean; offsetY: number } {
  const scheduled = dropPaint?.scheduled ?? []
  if (scheduled.length === 0) {
    return { hidden: false, offsetY: 0 }
  }
  if (stackHiddenBeforeAppear(placementId, paintNowMs, scheduled)) {
    return { hidden: true, offsetY: 0 }
  }
  if (stackInAppearMotion(placementId, paintNowMs, scheduled)) {
    const progress = appearMotionProgress(placementId, paintNowMs, scheduled)
    const fall = appearRainFallDistancePx(fieldHeightPx, hexPx)
    return { hidden: false, offsetY: -(1 - progress) * fall }
  }
  return { hidden: false, offsetY: 0 }
}

export function scheduleBarrierSectionDrops(
  catalog: ReferenceCatalog,
  settings: BattleAnimSettings,
  placementIds: string[],
  originMs: number,
  hexPx: number,
): ScheduledMidBattleAppear[] {
  if (placementIds.length === 0) {
    return []
  }
  const staggerSec = appearStaggerSec(catalog)
  const staggerMs = staggerSec != null ? staggerSec * 1000 : 0
  const durationMs = appearDurationMs(
    catalog,
    settings,
    null,
    null,
    'rain',
    hexPx,
  )
  return placementIds.map((placementId, index) => ({
    stackId: placementId,
    unitId: 0,
    startMs: originMs + index * staggerMs,
    kind: 'rain' as const,
    durationMs,
    effectName: BARRIER_LAND_EFFECT,
  }))
}

function hexFromPlacementId(placementId: string): { q: number; r: number } | null {
  const sep = placementId.indexOf(':')
  if (sep < 0) {
    return null
  }
  const key = placementId.slice(sep + 1)
  const comma = key.indexOf(',')
  if (comma < 0) {
    return null
  }
  const q = Number(key.slice(0, comma))
  const r = Number(key.slice(comma + 1))
  if (!Number.isFinite(q) || !Number.isFinite(r)) {
    return null
  }
  return { q, r }
}

export async function runBarrierDropPresentation(opts: {
  catalog: ReferenceCatalog
  placementIds: string[]
  originMs: number
  hexPx: number
  fieldHeight: number
  anchors: Array<{ q: number; r: number; x: number; y: number }>
  setPaint: (paint: MidBattleAppearPaint | null) => void
  setImpacts: Dispatch<SetStateAction<import('./combatUnitAnimVisual').CombatImpactVisual[]>>
  isCancelled: () => boolean
}): Promise<void> {
  const { catalog, placementIds, originMs, setPaint, isCancelled } = opts
  if (placementIds.length === 0) {
    return
  }
  const settings = battleAnimSettings(catalog)
  const scheduled = scheduleBarrierSectionDrops(
    catalog,
    settings,
    placementIds,
    originMs,
    opts.hexPx,
  )
  let sessionEndMs = latestAppearEndMs(scheduled)
  const art = await loadBattleImpactEffectArt(BARRIER_LAND_EFFECT)
  const impactMs = art ? art.durationMs(settings.moveFps) : 0
  for (const row of scheduled) {
    sessionEndMs = Math.max(
      sessionEndMs,
      appearEffectTriggerMs(row) + impactMs,
    )
  }

  setPaint({ scheduled, startedMs: originMs })
  const effectsPlayed = new Set<string>()
  const impactWaits: Promise<void>[] = []

  const anchorAt = (q: number, r: number) =>
    opts.anchors.find((hex) => hex.q === q && hex.r === r) ?? null

  const tryLandDust = (row: ScheduledMidBattleAppear, now: number) => {
    if (effectsPlayed.has(row.stackId)) {
      return
    }
    if (now < appearEffectTriggerMs(row)) {
      return
    }
    const hex = hexFromPlacementId(row.stackId)
    const anchor = hex ? anchorAt(hex.q, hex.r) : null
    if (!hex || !anchor) {
      effectsPlayed.add(row.stackId)
      return
    }
    effectsPlayed.add(row.stackId)
    const foot = groundEffectFootPoint(anchor, opts.hexPx, catalog)
    const displayHeightPx = Math.max(8, Math.round(opts.hexPx))
    impactWaits.push(
      spawnBattleImpactVisual({
        id: `barrier-land:${row.stackId}:${Math.round(appearEffectTriggerMs(row))}`,
        x: foot.footX,
        y: foot.footY,
        effectName: BARRIER_LAND_EFFECT,
        displayHeightPx,
        animFps: settings.moveFps,
        setImpacts: opts.setImpacts,
        isCancelled: opts.isCancelled,
      }),
    )
  }

  while (!isCancelled()) {
    const now = performance.now()
    for (const row of scheduled) {
      tryLandDust(row, now)
    }
    if (now >= sessionEndMs) {
      break
    }
    await sleepMs(16)
  }
  if (!isCancelled()) {
    for (const row of scheduled) {
      tryLandDust(row, appearEffectTriggerMs(row))
    }
  }
  await Promise.all(impactWaits)
  setPaint(null)
}