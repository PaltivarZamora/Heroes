import {
  conditionName,
  unitAttackShape,
  unitById,
  type ReferenceCatalog,
} from '../town/catalog'
import type { CombatBattle, CombatStack } from './battle'
import {
  clearCondition,
  conditionRemaining,
  vanishConditionId,
} from './condition'

export function clearVanishOnAttack(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): CombatStack {
  const id = vanishConditionId(catalog)
  if (conditionRemaining(stack, id) <= 0) {
    return stack
  }
  return clearCondition(stack, id, catalog)
}

export function tryVanishOnMoveNoAttack(
  battle: CombatBattle,
  stackId: string,
  catalog: ReferenceCatalog,
): { battle: CombatBattle; lines: string[] } {
  const stack = battle.stacks.find((row) => row.id === stackId)
  if (!stack || stack.qty <= 0 || stack.movedThisTurn !== true) {
    return { battle, lines: [] }
  }
  if (stack.attackedThisTurn === true) {
    return { battle, lines: [] }
  }
  const spec = unitAttackShape(unitById(catalog, stack.unitId))
  if (!spec.vanishOnMoveNoAttack) {
    return { battle, lines: [] }
  }
  const id = vanishConditionId(catalog)
  const name = unitById(catalog, stack.unitId)?.name ?? 'Unknown'
  const next: CombatStack = {
    ...stack,
    conditions: { ...(stack.conditions ?? {}), [id]: 1 },
    conditionExtra: {
      ...(stack.conditionExtra ?? {}),
      [id]: { untilOwnNextTurn: true },
    },
  }
  return {
    battle: {
      ...battle,
      stacks: battle.stacks.map((row) => (row.id === stackId ? next : row)),
    },
    lines: [`${name} vanishes`],
  }
}

/** Move-no-attack Vanish: drop when this stack's activation begins (not at round start). */
export function expireVanishUntilOwnNextTurnOnStack(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): { stack: CombatStack; lines: string[] } {
  const id = vanishConditionId(catalog)
  const spec = stack.conditionExtra?.[id]
  if (!spec?.untilOwnNextTurn || conditionRemaining(stack, id) <= 0) {
    return { stack, lines: [] }
  }
  const name = unitById(catalog, stack.unitId)?.name ?? 'Unknown'
  const label = conditionName(catalog, id)
  return {
    stack: clearCondition(stack, id, catalog),
    lines: [`${label} fades from ${stack.qty} ${name}.`],
  }
}

export function expireVanishUntilOwnNextTurnAtTurnStart(
  battle: CombatBattle,
  stackId: string,
  catalog: ReferenceCatalog,
): { battle: CombatBattle; lines: string[] } {
  const stack = battle.stacks.find((row) => row.id === stackId)
  if (!stack || stack.qty <= 0) {
    return { battle, lines: [] }
  }
  const expired = expireVanishUntilOwnNextTurnOnStack(stack, catalog)
  if (expired.lines.length === 0) {
    return { battle, lines: [] }
  }
  return {
    battle: {
      ...battle,
      stacks: battle.stacks.map((row) =>
        row.id === stackId ? expired.stack : row,
      ),
    },
    lines: expired.lines,
  }
}
