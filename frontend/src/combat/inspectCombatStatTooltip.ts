import type { ReferenceCatalog } from '../town/catalog'
import type { CombatBattle, CombatStack } from './battle'
import {
  scaleBySignedPct,
  stackCombatSpeed,
  stackDefense,
  stackMaxHealth,
  stackResistance,
} from './battle'
import type { CombatHeroes } from './attack'
import { inspectDamageRange } from './inspect'

type CombatStatField =
  | 'defense'
  | 'resistance'
  | 'speed'
  | 'minDmg'
  | 'maxDmg'
  | 'maxHp'

function signedBracket(delta: number): string {
  if (delta === 0) {
    return ''
  }
  const sign = delta > 0 ? '+' : '−'
  return ` (${sign}${Math.abs(delta)})`
}

export function formatTooltipCombatStat(
  effective: number,
  delta: number,
): string {
  if (delta === 0) {
    return String(effective)
  }
  return `${effective}${signedBracket(delta)}`
}

/** Stack snapshot without temporary combat buffs/debuffs for tooltip deltas. */
function baselineStackForTooltip(stack: CombatStack): CombatStack {
  return {
    ...stack,
    defenseBonus: undefined,
    resistanceBonus: undefined,
    defenseMult: undefined,
    resistanceMult: undefined,
    defensePct: undefined,
    resistancePct: undefined,
    defenseFloor: undefined,
    defenseDiv: undefined,
    defenseSet: undefined,
    resistanceSet: undefined,
    statFlat: undefined,
    timedDamagePct: undefined,
    minDmgMult: undefined,
    maxDmgMult: undefined,
    outputMods: undefined,
    speedBoost: undefined,
    speedLock: undefined,
    speedUses: undefined,
  }
}

function combatStatValue(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  field: CombatStatField,
): number {
  switch (field) {
    case 'defense':
      return stackDefense(stack, catalog)
    case 'resistance':
      return stackResistance(stack, catalog)
    case 'speed':
      return stackCombatSpeed(stack, catalog) ?? 0
    case 'maxHp':
      return stackMaxHealth(stack, catalog)
    case 'minDmg':
    case 'maxDmg':
      return 0
  }
}

export function combatStatTooltipDelta(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  field: CombatStatField,
): number {
  const baseline = baselineStackForTooltip(stack)
  return (
    combatStatValue(stack, catalog, field) -
    combatStatValue(baseline, catalog, field)
  )
}

export function formatMitStatForTooltip(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  field: 'defense' | 'resistance',
  mitPct: number,
): string {
  const baseline = baselineStackForTooltip(stack)
  const raw =
    field === 'defense'
      ? stackDefense(stack, catalog)
      : stackResistance(stack, catalog)
  const baseRaw =
    field === 'defense'
      ? stackDefense(baseline, catalog)
      : stackResistance(baseline, catalog)
  const effective = mitPct ? scaleBySignedPct(raw, mitPct) : raw
  const baseEffective = mitPct ? scaleBySignedPct(baseRaw, mitPct) : baseRaw
  return formatTooltipCombatStat(effective, effective - baseEffective)
}

export function formatInspectStatForTooltip(
  effective: number,
  stack: CombatStack,
  catalog: ReferenceCatalog,
  field: CombatStatField,
): string {
  return formatTooltipCombatStat(
    effective,
    combatStatTooltipDelta(stack, catalog, field),
  )
}

export function formatInspectDamageRangeForTooltip(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  battle?: CombatBattle,
  heroes?: CombatHeroes,
): string {
  const { minDmg, maxDmg } = inspectDamageRange(stack, catalog, battle, heroes)
  const bare = inspectDamageRange(
    baselineStackForTooltip(stack),
    catalog,
    battle,
    heroes,
  )
  const deltaMin = minDmg - bare.minDmg
  const deltaMax = maxDmg - bare.maxDmg
  const range = `${minDmg}–${maxDmg}`
  if (deltaMin === 0 && deltaMax === 0) {
    return range
  }
  if (deltaMin === deltaMax) {
    return `${range}${signedBracket(deltaMin)}`
  }
  return `${minDmg}${signedBracket(deltaMin)}–${maxDmg}${signedBracket(deltaMax)}`
}