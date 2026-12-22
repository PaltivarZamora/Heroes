import type { ReferenceCatalog } from '../town/catalog'
import { unitById } from '../town/catalog'
import { appendBattleAnimCombatLog } from './battleAnimLogBridge'
import type { CombatStack } from './battle'
import type { PushSlidePresentation } from './pushSlidePresentation'

function pushSlideUnitLabel(
  catalog: ReferenceCatalog,
  stacks: CombatStack[],
  stackId: string,
): string {
  const stack = stacks.find((row) => row.id === stackId)
  if (!stack) {
    return stackId
  }
  return unitById(catalog, stack.unitId)?.name ?? stackId
}

function pushSlideDest(slide: PushSlidePresentation): { q: number; r: number } {
  if (slide.path.length > 0) {
    return slide.path[slide.path.length - 1]!
  }
  return slide.from
}

/** Dev combat log — knockback queued at resolve time. */
export function logPushSlideQueued(
  catalog: ReferenceCatalog,
  stacks: CombatStack[],
  slides: PushSlidePresentation[],
): void {
  for (const slide of slides) {
    const name = pushSlideUnitLabel(catalog, stacks, slide.stackId)
    const to = pushSlideDest(slide)
    const hexes = slide.path.length
    appendBattleAnimCombatLog(
      `Push slide: queued ${name} (${slide.from.q},${slide.from.r}) → (${to.q},${to.r}), ${hexes} hexes`,
    )
  }
}

export function logPushSlideFinishHeroCastMeta(meta: {
  via: string
  path: string
  pushGen: number
  walkGen: number
  slideCount: number
}): void {
  appendBattleAnimCombatLog(
    `Push slide: finishHeroCast via=${meta.via} path=${meta.path} pushGen=${meta.pushGen} walkGen=${meta.walkGen} slides=${meta.slideCount}`,
  )
}

export function logPushSlideStart(
  catalog: ReferenceCatalog,
  stacks: CombatStack[],
  stackId: string,
  durationMs: number,
): void {
  const name = pushSlideUnitLabel(catalog, stacks, stackId)
  appendBattleAnimCombatLog(
    `Push slide: start ${name}, ${Math.round(durationMs)} ms`,
  )
}

export function logPushSlideDone(
  catalog: ReferenceCatalog,
  stacks: CombatStack[],
  stackId: string,
): void {
  const name = pushSlideUnitLabel(catalog, stacks, stackId)
  appendBattleAnimCombatLog(`Push slide: done ${name}`)
}

export function logPushSlideSkipped(
  catalog: ReferenceCatalog,
  stacks: CombatStack[],
  stackId: string,
  reason: string,
): void {
  const name = pushSlideUnitLabel(catalog, stacks, stackId)
  appendBattleAnimCombatLog(`Push slide: skipped ${name} — ${reason}`)
}