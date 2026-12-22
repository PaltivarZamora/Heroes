import type { ReferenceCatalog } from '../town/catalog'
import type { CombatStack } from './battle'
import {
  GUARDIAN_ANGEL_ABILITY_ID,
  pushSpellFxMoment,
  type SpellFxMoment,
} from './spellFxMoments'

export function queueGuardianAngelSaveMoment(
  out: SpellFxMoment[],
  catalog: ReferenceCatalog,
  stack: CombatStack,
): void {
  pushSpellFxMoment(
    out,
    catalog,
    GUARDIAN_ANGEL_ABILITY_ID,
    'trigger',
    {
      saved: [stack.id],
      targets: [stack.id],
      aim: { q: stack.q, r: stack.r },
      aim_points: [{ q: stack.q, r: stack.r }],
    },
    { syncStackId: stack.id },
  )
}

export function noteGuardianAngelSaveFromDamage(
  out: SpellFxMoment[],
  catalog: ReferenceCatalog,
  applied: { guardianSaved?: boolean; stack: CombatStack | null },
): void {
  if (applied.guardianSaved !== true || !applied.stack || applied.stack.qty <= 0) {
    return
  }
  queueGuardianAngelSaveMoment(out, catalog, applied.stack)
}