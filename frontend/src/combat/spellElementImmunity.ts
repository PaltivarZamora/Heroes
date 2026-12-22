import type { ReferenceCatalog } from '../town/catalog'
import { unitAttackShape, unitById } from '../town/catalog'
import type { CombatStack } from './battle'
import { isHeroStack } from './battle'

export type SpellDamageElement = 'fire' | 'lightning' | 'nature'

/** ability.stats.element — fire / lightning / nature (and aliases). */
export function spellDamageElementFromStats(
  stats: Record<string, unknown>,
): SpellDamageElement | null {
  const raw = stats.element
  if (typeof raw !== 'string') {
    return null
  }
  const key = raw.trim().toLowerCase()
  if (key === 'fire') {
    return 'fire'
  }
  if (key === 'lightning' || key === 'storm') {
    return 'lightning'
  }
  if (key === 'nature') {
    return 'nature'
  }
  return null
}

export function spellElementImmunityLogLabel(
  element: SpellDamageElement,
): string {
  return element
}

export function stackImmuneToSpellElement(
  catalog: ReferenceCatalog,
  stack: CombatStack,
  element: SpellDamageElement,
): boolean {
  if (isHeroStack(stack)) {
    return false
  }
  const unit = unitById(catalog, stack.unitId)
  if (!unit) {
    return false
  }
  const spec = unitAttackShape(unit)
  switch (element) {
    case 'fire':
      return spec.immuneToFire === true
    case 'lightning':
      return spec.immuneToLightning === true
    case 'nature':
      return spec.immuneToNature === true
    default:
      return false
  }
}