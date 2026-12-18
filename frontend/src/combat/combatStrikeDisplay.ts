import type { ReferenceCatalog } from '../town/catalog'
import type { CombatStack } from './battle'
import {
  type CombatDisplayEvent,
  type FctLine,
  type HitDisplayBundle,
  combatDisplayEvent,
  fctDamageLine,
  fctGrowthLine,
  fctKillLine,
  mergeHitBundle,
} from './combatDisplayEvent'
import type { FctInflictOutcome } from './combatDisplayInflict'

export type StrikeFctInput = {
  catalog: ReferenceCatalog
  targetId: string
  targetBefore?: CombatStack | null
  targetAfter: CombatStack
  damage: number
  killed: number
  missed: boolean
  parried: boolean
  fortifyNegated: boolean
  growthOnAttacker?: { stack: CombatStack; amount: number } | null
  attackerAfter?: CombatStack | null
  reflectOnAttacker?: { stack: CombatStack; damage: number } | null
  inflicts: FctInflictOutcome[]
}

export function buildStrikeHitDisplayBundle(
  input: StrikeFctInput,
): HitDisplayBundle {
  const events: CombatDisplayEvent[] = []
  const targetLines: FctLine[] = []
  if (!input.missed && !input.parried && !input.fortifyNegated) {
    const kill = fctKillLine(input.killed)
    if (kill) {
      targetLines.push(kill)
    }
    targetLines.push(fctDamageLine(input.damage))
  }
  for (const row of input.inflicts) {
    if (row.stackId === input.targetId) {
      targetLines.push(...row.lines)
    }
  }
  if (targetLines.length > 0) {
    events.push(combatDisplayEvent(input.targetAfter, targetLines))
  }
  if (input.growthOnAttacker && input.growthOnAttacker.amount > 0) {
    const grow = fctGrowthLine(input.growthOnAttacker.amount)
    if (grow) {
      events.push(
        combatDisplayEvent(input.growthOnAttacker.stack, [grow]),
      )
    }
  }
  if (
    input.reflectOnAttacker &&
    input.reflectOnAttacker.damage > 0 &&
    !input.missed &&
    !input.parried
  ) {
    events.push(
      combatDisplayEvent(input.reflectOnAttacker.stack, [
        fctDamageLine(input.reflectOnAttacker.damage),
      ]),
    )
  }
  if (input.attackerAfter && input.growthOnAttacker) {
    const atkLines = input.inflicts
      .filter((row) => row.stackId === input.attackerAfter!.id)
      .flatMap((row) => row.lines)
    if (atkLines.length > 0) {
      events.push(combatDisplayEvent(input.attackerAfter, atkLines))
    }
  }
  return mergeHitBundle(input.targetId, events)
}

export {
  fctConditionLine,
  fctResistedConditionLine,
  fctResistedStatLine,
  fctStatDeltaLine,
} from './combatDisplayEvent'