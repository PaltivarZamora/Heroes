import type { Dispatch, SetStateAction } from 'react'
import type { ReferenceCatalog } from '../town/catalog'
import { unitById } from '../town/catalog'
import type { CombatBattle } from './battle'
import {
  battleAnimSettings,
  battleIdleSettings,
  pushSlideSecPerHex,
  type BattleAnimSettings,
} from './battleAnimConfig'
import {
  battleUnitSheetForUnit,
  flipBattleUnitForSide,
  type BattleUnitSheetSet,
} from './battleUnitSheet'
import { buildBattleMovePathFeet } from './combatUnitAnimPlayback'
import { combatStackFootprint } from './movement'
import {
  defaultIdleVisualForStack,
  restoreIdleStackVisual,
  sleepMs,
  type StackBattleVisual,
} from './combatUnitAnimVisual'
import {
  logPushSlideDone,
  logPushSlideSkipped,
  logPushSlideStart,
} from './pushSlideDevLog'

export type PushSlidePresentation = {
  stackId: string
  from: { q: number; r: number }
  path: Array<{ q: number; r: number }>
}

type MoveAnchor = { q: number; r: number; x: number; y: number }

export function battleWithStackAt(
  battle: CombatBattle,
  stackId: string,
  q: number,
  r: number,
): CombatBattle {
  return {
    ...battle,
    stacks: battle.stacks.map((row) =>
      row.id === stackId ? { ...row, q, r } : row,
    ),
  }
}

/** Resolved battle with pushed stacks shown at knockback origin (paint / FX only). */
export function battleAtPushSlidesOrigin(
  battle: CombatBattle,
  slides: PushSlidePresentation[] | undefined,
): CombatBattle {
  if (!slides?.length) {
    return battle
  }
  let out = battle
  for (const slide of slides) {
    out = battleWithStackAt(out, slide.stackId, slide.from.q, slide.from.r)
  }
  return out
}

/** Display-only: hit first (caller), then slide along `path` at push_slide_sec_per_hex. */
export async function runPushSlidePresentations(opts: {
  slides: PushSlidePresentation[]
  battle: CombatBattle
  catalog: ReferenceCatalog
  settings?: BattleAnimSettings
  anchors: MoveAnchor[]
  hexPx: number
  sheets: Map<number, BattleUnitSheetSet | null>
  setStackVisuals: Dispatch<SetStateAction<Record<string, StackBattleVisual>>>
  setAttackDisplayBattle: Dispatch<SetStateAction<CombatBattle | null>>
  isCancelled?: () => boolean
  cancelReason?: () => string
}): Promise<void> {
  const stacks = opts.battle.stacks
  if (opts.slides.length === 0) {
    return
  }
  if (opts.hexPx <= 0) {
    for (const slide of opts.slides) {
      logPushSlideSkipped(
        opts.catalog,
        stacks,
        slide.stackId,
        'hexPx<=0',
      )
    }
    return
  }
  const settings = opts.settings ?? battleAnimSettings(opts.catalog)
  const secPerHex = pushSlideSecPerHex(opts.catalog)
  const idleSettings = battleIdleSettings(opts.catalog)

  for (const slide of opts.slides) {
    if (opts.isCancelled?.()) {
      logPushSlideSkipped(
        opts.catalog,
        stacks,
        slide.stackId,
        opts.cancelReason?.() ?? 'cancelled',
      )
      return
    }
    const stack = opts.battle.stacks.find((row) => row.id === slide.stackId)
    if (!stack || stack.qty <= 0) {
      logPushSlideSkipped(
        opts.catalog,
        stacks,
        slide.stackId,
        !stack ? 'stack missing' : 'qty<=0',
      )
      continue
    }
    if (slide.path.length === 0) {
      logPushSlideSkipped(opts.catalog, stacks, slide.stackId, 'no path')
      continue
    }
    const unit = unitById(opts.catalog, stack.unitId)
    const set =
      opts.sheets.get(stack.unitId) ??
      battleUnitSheetForUnit(opts.catalog, unit)
    const footprint = combatStackFootprint(stack, opts.catalog)
    const pathFeet = buildBattleMovePathFeet(
      opts.anchors,
      opts.hexPx,
      settings.footOffsetPct,
      footprint,
      stack.side,
      slide.from.q,
      slide.from.r,
      slide.path,
    )
    if (pathFeet.length < 2) {
      logPushSlideSkipped(
        opts.catalog,
        stacks,
        slide.stackId,
        `pathFeet.length=${pathFeet.length}`,
      )
      continue
    }
    const displayBattle = battleWithStackAt(
      opts.battle,
      slide.stackId,
      slide.from.q,
      slide.from.r,
    )
    opts.setAttackDisplayBattle(displayBattle)
    const priorFlip = flipBattleUnitForSide(stack.side)
    const idleSeed = defaultIdleVisualForStack(
      stack,
      set,
      unit,
      idleSettings,
    )
    const slideStartedMs = performance.now()
    opts.setStackVisuals((prev) => {
      const prior = prev[slide.stackId]
      return {
        ...prev,
        [slide.stackId]: {
          kind: 'idle',
          startedMs: slideStartedMs,
          frameOffset: prior?.frameOffset ?? idleSeed.frameOffset,
          flipX: prior?.flipX ?? priorFlip,
          proceduralIdle: prior?.proceduralIdle ?? idleSeed.proceduralIdle,
          slide: {
            startedMs: slideStartedMs,
            pathFeet,
            secPerHex,
          },
        },
      }
    })
    const durationMs = (pathFeet.length - 1) * secPerHex * 1000
    logPushSlideStart(opts.catalog, stacks, slide.stackId, durationMs)
    await sleepMs(Math.max(0, durationMs), opts.isCancelled)
    if (opts.isCancelled?.()) {
      logPushSlideSkipped(
        opts.catalog,
        stacks,
        slide.stackId,
        opts.cancelReason?.() ?? 'cancelled mid-slide',
      )
      return
    }
    const idleFrameCount = set?.sheets.Idle?.frames.length ?? 1
    opts.setStackVisuals((prev) => {
      const keptFlip = prev[slide.stackId]?.flipX
      const base = restoreIdleStackVisual(slide.stackId, idleFrameCount, prev)
      return {
        ...prev,
        [slide.stackId]:
          keptFlip !== undefined ? { ...base, flipX: keptFlip } : base,
      }
    })
    logPushSlideDone(opts.catalog, stacks, slide.stackId)
  }
}