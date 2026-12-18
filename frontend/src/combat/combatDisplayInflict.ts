import type { ReferenceCatalog } from '../town/catalog'
import {
  fctConditionLine,
  fctResistedConditionLine,
  fctResistedStatLine,
  fctStatDeltaLine,
  type FctLine,
} from './combatDisplayEvent'
import type { InflictSpec } from './condition'
import { tryInflictSpec } from './condition'

export type FctInflictOutcome = {
  stackId: string
  lines: FctLine[]
}

export function fctFromInflictSpec(
  targetId: string,
  catalog: ReferenceCatalog,
  resisted: boolean,
  landed: boolean,
  conditionId: number,
  statResistLabel?: string,
): FctInflictOutcome {
  const lines: FctLine[] = []
  if (resisted && statResistLabel) {
    lines.push(fctResistedStatLine(statResistLabel))
  } else if (resisted) {
    lines.push(fctResistedConditionLine(catalog, conditionId))
  } else if (landed) {
    lines.push(fctConditionLine(catalog, conditionId))
  }
  return { stackId: targetId, lines }
}

export function tryInflictSpecWithFct(
  target: import('./battle').CombatStack,
  catalog: ReferenceCatalog,
  spec: InflictSpec,
  random: () => number,
): {
  stack: import('./battle').CombatStack
  lines: string[]
  fct: FctInflictOutcome
} {
  const before = target
  const result = tryInflictSpec(target, catalog, spec, random)
  const fctLines: FctLine[] = []
  if (result.lines.some((l) => l.includes('resisted'))) {
    fctLines.push(fctResistedConditionLine(catalog, spec.conditionId))
  } else if (
    result.lines.some((l) => l.includes('afflicted')) ||
    result.lines.some((l) => l.includes('are slowed')) ||
    (result.stack.conditions?.[spec.conditionId] ?? 0) >
      (before.conditions?.[spec.conditionId] ?? 0)
  ) {
    fctLines.push(fctConditionLine(catalog, spec.conditionId))
  }
  return {
    ...result,
    fct: { stackId: target.id, lines: fctLines },
  }
}

export function fctFromStatShredDelta(
  stackId: string,
  catalog: ReferenceCatalog,
  statKey: string,
  before: number,
  after: number,
  resisted: boolean,
): FctInflictOutcome {
  const lines: FctLine[] = []
  if (resisted) {
    lines.push(fctResistedStatLine(statKey))
  } else {
    const line = fctStatDeltaLine(catalog, statKey, before, after)
    if (line) {
      lines.push(line)
    }
  }
  return { stackId, lines }
}