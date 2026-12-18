import type { ReferenceCatalog } from '../town/catalog'
import type { CombatStack } from './battle'
import { isPolymorphed } from './condition'
import { conditionName } from '../town/catalog'

export function stackHasPolymorphCondition(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): boolean {
  if (isPolymorphed(stack, catalog)) {
    return true
  }
  for (const [rawId, left] of Object.entries(stack.conditions ?? {})) {
    if ((left ?? 0) <= 0) {
      continue
    }
    const id = Number(rawId)
    if (
      id === 7 ||
      (Number.isInteger(id) &&
        conditionName(catalog, id).trim().toLowerCase() === 'polymorph')
    ) {
      return true
    }
  }
  return false
}