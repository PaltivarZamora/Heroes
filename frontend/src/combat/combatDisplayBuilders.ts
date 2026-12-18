import type { CombatStack } from './battle'
import {
  combatDisplayEvent,
  fctDamageLine,
  fctGrowthLine,
  fctHealLine,
  fctKillLine,
  fctReviveLine,
  mergeHitBundle,
  type FctLine,
  type HitDisplayBundle,
} from './combatDisplayEvent'
import type { FctInflictOutcome } from './combatDisplayInflict'
import { buildStrikeHitDisplayBundle, type StrikeFctInput } from './combatStrikeDisplay'

export function stackDisplayBundle(
  stack: CombatStack,
  lines: FctLine[],
): HitDisplayBundle {
  return mergeHitBundle(stack.id, [
    combatDisplayEvent(stack, lines),
  ])
}

export function emptyDisplayBundle(targetId: string): HitDisplayBundle {
  return { targetId, events: [] }
}

export function damageKillStackBundle(
  stackAfter: CombatStack,
  damage: number,
  killed: number,
  extra: FctLine[] = [],
  opts?: { missed?: boolean; parried?: boolean; fortifyNegated?: boolean },
): HitDisplayBundle {
  const lines: FctLine[] = []
  if (!opts?.missed && !opts?.parried && !opts?.fortifyNegated) {
    const k = fctKillLine(killed)
    if (k) {
      lines.push(k)
    }
    lines.push(fctDamageLine(damage))
  }
  lines.push(...extra)
  return stackDisplayBundle(stackAfter, lines)
}

export function healStackBundle(
  stack: CombatStack,
  healed: number,
  revived = 0,
): HitDisplayBundle {
  const lines: FctLine[] = []
  const r = fctReviveLine(revived)
  if (r) {
    lines.push(r)
  }
  const h = fctHealLine(healed)
  if (h) {
    lines.push(h)
  }
  return stackDisplayBundle(stack, lines)
}

export function growthStackBundle(
  stack: CombatStack,
  amount: number,
): HitDisplayBundle | null {
  const g = fctGrowthLine(amount)
  return g ? stackDisplayBundle(stack, [g]) : null
}

export function strikeHitBundle(input: StrikeFctInput): HitDisplayBundle {
  return buildStrikeHitDisplayBundle(input)
}

export function inflictsToOutcomes(
  rows: FctInflictOutcome[],
): FctInflictOutcome[] {
  return rows.filter((row) => row.lines.length > 0)
}

export function bundlesWithLines(
  bundles: HitDisplayBundle[],
): HitDisplayBundle[] {
  return bundles.filter((bundle) =>
    bundle.events.some((ev) => ev.lines.length > 0),
  )
}