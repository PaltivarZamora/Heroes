import type { ReferenceCatalog } from '../town/catalog'
import {
  abilityStatsIconLineKey,
  conditionIconLineKey,
  conditionIsBuff,
  conditionName,
  unitById,
} from '../town/catalog'
import type { CombatHeroes } from './attack'
import type {
  CombatBattle,
  CombatOutputMods,
  CombatSide,
  CombatStack,
} from './battle'
import { inspectActiveEffectsForIconLine } from './inspect'
import { isTerrainLosBlockerStack } from './terrainLosBlocker'

export type IconLineEffect = {
  iconKey: string
  good: boolean
}

function ownSideCasterGood(
  casterSide: CombatSide | undefined,
  stack: CombatStack,
): boolean {
  if (casterSide != null) {
    return casterSide === stack.side
  }
  return false
}

function signedTotalsGood(
  values: Array<number | null | undefined>,
): boolean {
  const nonzero = values.filter(
    (value): value is number => value != null && value !== 0,
  )
  if (nonzero.length === 0) {
    return false
  }
  if (nonzero.every((value) => value > 0)) {
    return true
  }
  if (nonzero.every((value) => value < 0)) {
    return false
  }
  return nonzero.reduce((sum, value) => sum + value, 0) >= 0
}

function outputModsGood(out: CombatOutputMods): boolean {
  return signedTotalsGood([
    out.physicalTotal,
    out.magicTotal,
    out.physicalMin,
    out.magicMin,
    out.physicalMax,
    out.magicMax,
  ])
}

function conditionGoodForLabel(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  label: string,
): boolean | null {
  for (const [id, remaining] of Object.entries(stack.conditions ?? {})) {
    if ((remaining ?? 0) <= 0) {
      continue
    }
    if (conditionName(catalog, Number(id)).trim() === label.trim()) {
      return conditionIsBuff(catalog, Number(id))
    }
  }
  return null
}

export function stackEffectToneGood(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  label: string,
): boolean {
  const conditionGood = conditionGoodForLabel(stack, catalog, label)
  if (conditionGood != null) {
    return conditionGood
  }
  switch (label) {
    case 'Siege bonus':
      return true
    case 'Dmg mod':
      return stack.outputMods ? outputModsGood(stack.outputMods) : false
    case 'Mitigation': {
      const mit = stack.mitigationPct
      if (!mit) {
        return false
      }
      return signedTotalsGood([mit.defense, mit.resistance])
    }
    case 'Speed mod':
      return (stack.speedMod ?? 0) >= 0
    case 'Min dmg':
      return (stack.minDmgMult ?? 1) >= 1
    case 'Max dmg':
      return (stack.maxDmgMult ?? 1) >= 1
    case 'Defense set': {
      const unit = unitById(catalog, stack.unitId)
      const base = unit?.defense ?? 0
      return (stack.defenseSet ?? base) >= base
    }
    case 'Resistance set': {
      const unit = unitById(catalog, stack.unitId)
      const base = unit?.resistance ?? 0
      return (stack.resistanceSet ?? base) >= base
    }
    case 'Guard':
      if (stack.defenseBonus) {
        return ownSideCasterGood(stack.defenseBonus.casterSide, stack)
      }
      if (stack.defenseMult) {
        return ownSideCasterGood(stack.defenseMult.casterSide, stack)
      }
      return false
    case 'Stoneskin':
      return ownSideCasterGood(stack.resistanceBonus?.casterSide, stack)
    case 'Shield Wall':
      if (stack.defenseMult) {
        return ownSideCasterGood(stack.defenseMult.casterSide, stack)
      }
      return ownSideCasterGood(stack.resistanceMult?.casterSide, stack)
    case 'Damage':
      return ownSideCasterGood(stack.timedDamagePct?.casterSide, stack)
    case 'Defense':
      if (stack.defenseDiv) {
        return ownSideCasterGood(stack.defenseDiv.casterSide, stack)
      }
      if (stack.defensePct != null) {
        return stack.defensePct >= 0
      }
      return false
    case 'Resistance':
      return (stack.resistancePct ?? 0) >= 0
    case 'Mutation':
    case 'Shaman totems': {
      const flat = stack.statFlat
      if (!flat) {
        return false
      }
      return signedTotalsGood([
        flat.speed,
        flat.defense,
        flat.resistance,
        flat.minDmg,
        flat.maxDmg,
        flat.maxRange,
        flat.health,
      ])
    }
    case 'Charge':
    case 'Slow':
      if (stack.speedBoost?.casterSide != null) {
        return ownSideCasterGood(stack.speedBoost.casterSide, stack)
      }
      return (stack.speedBoost?.amount ?? 0) > 0
    case 'Camouflage':
      return ownSideCasterGood(stack.evasion?.casterSide, stack)
    case 'Disarmed':
      return ownSideCasterGood(stack.disarm?.casterSide, stack)
    case 'Temporal Bolt':
      return ownSideCasterGood(stack.speedLock?.casterSide, stack)
    case 'Fervor':
      return ownSideCasterGood(stack.fervor?.casterSide, stack)
    case 'Expose':
    case 'Forced Retreat':
    case 'Marked':
    case 'Rift':
    case 'No crits':
      return false
    case 'Vampiric Strike':
    case 'Execute':
    case 'Steady Aim':
    case 'Fortify':
    case 'Last Stand':
    case 'Guardian Angel':
    case 'Hyper Focus':
    case 'Iron Will':
    case 'Time Warp':
    case 'Adrenaline Rush':
    case 'Furious Rush':
    case 'Parry':
    case 'Barrage':
    case 'Battle Cry':
    case 'Brisk Renewal':
    case 'Deflect':
    case 'Immunity':
    case 'Double Tap':
    case 'Preemptive Strike':
    case 'Reflect':
    case 'Spell Reflect':
    case 'Sunder':
      return true
    case 'Crit chance':
      return (stack.critPctBonus ?? 0) > 0
    case 'Crit damage':
      return (stack.critAmtBonus ?? 0) > 0
    case 'Crit floor':
      return (stack.minCritBonusDmg ?? 0) > 0
    default:
      break
  }
  return false
}

function conditionIdForName(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  name: string,
): number | null {
  const target = name.trim()
  for (const [id, remaining] of Object.entries(stack.conditions ?? {})) {
    if ((remaining ?? 0) <= 0) {
      continue
    }
    if (conditionName(catalog, Number(id)).trim() === target) {
      return Number(id)
    }
  }
  return null
}

function sourceAbilityIdForLabel(
  stack: CombatStack,
  label: string,
): number | undefined {
  const fromMap = stack.effectSourceAbilityId?.[label.trim()]
  if (fromMap != null) {
    return fromMap
  }
  const trimmed = label.trim()
  switch (trimmed) {
    case 'Fervor':
      return stack.fervor?.sourceAbilityId
    case 'Charge':
    case 'Slow':
      return stack.speedBoost?.sourceAbilityId
    case 'Guard':
      if (stack.defenseBonus) {
        return stack.defenseBonus.sourceAbilityId
      }
      return stack.defenseMult?.sourceAbilityId
    case 'Shield Wall':
      return (
        stack.defenseMult?.sourceAbilityId ??
        stack.resistanceMult?.sourceAbilityId
      )
    case 'Stoneskin':
      return stack.resistanceBonus?.sourceAbilityId
    case 'Defense':
      return stack.defenseDiv?.sourceAbilityId
    case 'Damage':
      return stack.timedDamagePct?.sourceAbilityId
    case 'Camouflage':
      return stack.evasion?.sourceAbilityId
    case 'Disarmed':
      return stack.disarm?.sourceAbilityId
    case 'Temporal Bolt':
      return stack.speedLock?.sourceAbilityId
    default:
      return undefined
  }
}

export function resolveIconLineIconKey(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  effectLabel: string,
): string | null {
  const label = effectLabel.trim()
  const abilityId = sourceAbilityIdForLabel(stack, label)
  if (abilityId != null) {
    const fromStats = abilityStatsIconLineKey(catalog, abilityId)
    if (fromStats === 'none') {
      return null
    }
    if (fromStats) {
      return fromStats
    }
  }
  const conditionId = conditionIdForName(stack, catalog, label)
  if (conditionId != null) {
    const fromCond = conditionIconLineKey(catalog, conditionId)
    if (fromCond === 'none') {
      return null
    }
    if (fromCond) {
      return fromCond
    }
  }
  const good = stackEffectToneGood(stack, catalog, label)
  return good ? 'Up' : 'Down'
}

function iconLineActiveIcons(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  viewerSide?: null,
  battle?: CombatBattle,
  heroes?: CombatHeroes,
): IconLineEffect[] {
  const rows = inspectActiveEffectsForIconLine(
    stack,
    catalog,
    viewerSide,
    battle,
    heroes,
  )
  const byKey = new Map<string, boolean>()
  for (const row of rows) {
    const iconKey = resolveIconLineIconKey(stack, catalog, row.label)
    if (!iconKey) {
      continue
    }
    const good = stackEffectToneGood(stack, catalog, row.label)
    const prev = byKey.get(iconKey)
    byKey.set(iconKey, prev == null ? good : prev || good)
  }
  return [...byKey.entries()].map(([iconKey, good]) => ({ iconKey, good }))
}

export function iconLineInspectableEffects(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  viewerSide?: null,
  battle?: CombatBattle,
  heroes?: CombatHeroes,
): IconLineEffect[] {
  if (isTerrainLosBlockerStack(stack, catalog)) {
    return []
  }
  return iconLineActiveIcons(stack, catalog, viewerSide, battle, heroes)
}