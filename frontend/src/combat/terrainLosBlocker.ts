import type { ReferenceCatalog, UnitRow } from '../town/catalog'
import { unitById } from '../town/catalog'
import { unitHasNamedTag } from '../town/unitTags'
import type { CombatStack } from './battle'
import { stackOccupyingHex } from './occupancy'

export const TAG_TERRAIN_LOS_BLOCKER = 'terrain_los_blocker'

export function isTerrainLosBlockerUnit(
  catalog: ReferenceCatalog | null | undefined,
  unit: UnitRow | null | undefined,
): boolean {
  return unitHasNamedTag(catalog, unit, TAG_TERRAIN_LOS_BLOCKER)
}

export function isTerrainLosBlockerStack(
  stack: CombatStack | null | undefined,
  catalog: ReferenceCatalog,
): boolean {
  if (!stack || stack.qty <= 0) {
    return false
  }
  return isTerrainLosBlockerUnit(catalog, unitById(catalog, stack.unitId))
}

const STRIP_COMBAT_MOD_KEYS: (keyof CombatStack)[] = [
  'outputMods',
  'mitigationPct',
  'vampiricStrike',
  'conditions',
  'effectSourceAbilityId',
  'conditionExtra',
  'conditionImmunityUsesLeft',
  'debuffImmunityRoundsLeft',
  'speedMod',
  'maxDmgMult',
  'minDmgMult',
  'defenseSet',
  'defenseSetRoundsLeft',
  'resistanceSet',
  'resistanceSetRoundsLeft',
  'defensePct',
  'defenseFloor',
  'defenseDiv',
  'timedDamagePct',
  'dmgMultRoundsLeft',
  'resistancePct',
  'critPctBonus',
  'critAmtBonus',
  'minCritBonusDmg',
  'speedUses',
  'chargeRush',
  'ignoreMinRangePenalty',
  'parryPhysicalUses',
  'parryIgnoresRetaliation',
  'barragePct',
  'barrageUsesLeft',
  'deflect',
  'doubleTapUsesLeft',
  'preemptiveStrikeUsesLeft',
  'battleCryRetaliation',
  'speedBoost',
  'defenseMult',
  'defenseBonus',
  'resistanceMult',
  'resistanceBonus',
  'immunityHitsLeft',
  'skipRetaliationOnce',
  'evasion',
  'markHitsLeft',
  'disarm',
  'ignoreTargetArmor',
  'ignoreTargetArmorPhysicalOnly',
  'ignoreTargetArmorRoundsLeft',
  'reflect',
  'spellReflect',
  'exposed',
  'speedLock',
  'fervor',
  'killOnOverflow',
  'guardianAngel',
  'ignoresSublethal',
  'lastStand',
  'statFlat',
  'statFlatSource',
  'statShred',
  'statBuff',
  'extraTurnThisRound',
  'extraTurnChanceChain',
  'silenced',
  'preventsCriticalRoundsLeft',
]

/** Removes spell/buff/debuff state terrain fixtures must not retain. */
export function stripTerrainLosBlockerEffects(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): CombatStack {
  if (!isTerrainLosBlockerStack(stack, catalog)) {
    return stack
  }
  const next = { ...stack }
  for (const key of STRIP_COMBAT_MOD_KEYS) {
    delete next[key]
  }
  return next
}

export function stripTerrainLosBlockerEffectsOnStacks(
  stacks: CombatStack[],
  catalog: ReferenceCatalog,
): CombatStack[] {
  return stacks.map((row) => stripTerrainLosBlockerEffects(row, catalog))
}

export function aimKeysExcludingTerrainBlockerOccupants(
  keys: string[],
  battle: { stacks: CombatStack[] },
  catalog: ReferenceCatalog,
): string[] {
  return keys.filter((key) => {
    const parts = key.split(',')
    if (parts.length !== 2) {
      return true
    }
    const q = Number(parts[0])
    const r = Number(parts[1])
    if (!Number.isFinite(q) || !Number.isFinite(r)) {
      return true
    }
    const occupant =
      stackOccupyingHex(battle.stacks, q, r, catalog) ??
      battle.stacks.find((row) => row.q === q && row.r === r && row.qty > 0) ??
      null
    if (!occupant) {
      return true
    }
    return !isTerrainLosBlockerStack(occupant, catalog)
  })
}