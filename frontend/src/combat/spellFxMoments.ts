import type { ReferenceCatalog } from '../town/catalog'
import type { HitDisplayBundle } from './combatDisplayEvent'
import type { SpellFxTargetSnapshot, SpellFxWhen } from './spellFxTypes'

export const GUARDIAN_ANGEL_ABILITY_ID = 23
export const VAMPIRIC_STRIKE_ABILITY_ID = 7
export const BRISK_RENEWAL_ABILITY_ID = 10
export const EXPLOSIVE_TRAP_ABILITY_ID = 61

export type SpellFxMoment = {
  abilityId: number
  when: Exclude<SpellFxWhen, 'cast'>
  snapshot: Partial<SpellFxTargetSnapshot>
  /** Present FCT / reactions with trigger FX on this stack. */
  syncStackId?: string
  bundles?: HitDisplayBundle[]
}

export function emptySpellFxSnapshot(
  aim?: { q: number; r: number },
): SpellFxTargetSnapshot {
  const hex = aim ?? { q: 0, r: 0 }
  return {
    targets: [],
    damage_hits: [],
    enemies_hit: [],
    friends_healed: [],
    healed: [],
    revived: [],
    saved: [],
    summoned: [],
    placed: [],
    cleared: [],
    cleared_stack_at: {},
    aim: hex,
    aim_points: [hex],
    hero: hex,
    moved_from: [],
    moved_to: [],
    trap_hex: [],
    condition_applied: [],
  }
}

export function mergeSpellFxSnapshot(
  partial: Partial<SpellFxTargetSnapshot>,
  aim?: { q: number; r: number },
): SpellFxTargetSnapshot {
  const base = emptySpellFxSnapshot(aim ?? partial.aim)
  return {
    ...base,
    ...partial,
    aim: partial.aim ?? base.aim,
    aim_points:
      partial.aim_points && partial.aim_points.length > 0
        ? partial.aim_points
        : base.aim_points,
    hero: partial.hero ?? base.hero,
  }
}

export function pushSpellFxMoment(
  out: SpellFxMoment[],
  catalog: ReferenceCatalog,
  abilityId: number,
  when: SpellFxMoment['when'],
  snapshot: Partial<SpellFxTargetSnapshot>,
  opts?: {
    syncStackId?: string
    bundles?: HitDisplayBundle[]
  },
): void {
  if (abilityId <= 0) {
    return
  }
  const ability = catalog.ability.find((row) => row.id === abilityId)
  if (!ability?.fx) {
    return
  }
  const steps = ability.fx.steps ?? []
  if (!steps.some((row) => (row.when ?? 'cast') === when)) {
    return
  }
  out.push({
    abilityId,
    when,
    snapshot,
    ...(opts?.syncStackId ? { syncStackId: opts.syncStackId } : {}),
    ...(opts?.bundles && opts.bundles.length > 0
      ? { bundles: opts.bundles }
      : {}),
  })
}