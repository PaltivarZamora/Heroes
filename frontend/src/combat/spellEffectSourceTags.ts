import type { ReferenceCatalog } from '../town/catalog'
import { conditionName } from '../town/catalog'
import type { CombatStack } from './battle'
import {
  snapshotSpellDisplayStack,
  spellOneOffPayload,
  type SpellDisplaySnapshot,
} from './spellEffectFct'

function jsonEq(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

function tagLabel(
  stack: CombatStack,
  label: string,
  abilityId: number,
): CombatStack {
  return {
    ...stack,
    effectSourceAbilityId: {
      ...stack.effectSourceAbilityId,
      [label]: abilityId,
    },
  }
}

function tagIfChanged(
  stack: CombatStack,
  abilityId: number,
  label: string,
  beforeVal: unknown,
  afterVal: unknown,
): CombatStack {
  if (afterVal == null || afterVal === false) {
    return stack
  }
  if (typeof afterVal === 'number' && afterVal <= 0) {
    return stack
  }
  if (jsonEq(beforeVal, afterVal)) {
    return stack
  }
  return tagLabel(stack, label, abilityId)
}

export function applySpellEffectSourceTags(
  catalog: ReferenceCatalog,
  abilityId: number,
  before: SpellDisplaySnapshot,
  after: CombatStack,
): CombatStack {
  let stack = after
  const beforeCond = before.conditions ?? {}
  const afterCond = after.conditions ?? {}
  for (const [idRaw, remaining] of Object.entries(afterCond)) {
    const id = Number(idRaw)
    const prev = beforeCond[id] ?? 0
    const next = remaining ?? 0
    if (next > 0 && next > prev) {
      const name = conditionName(catalog, id)
      stack = tagLabel(stack, name, abilityId)
    }
  }

  const beforePick = JSON.parse(before.oneOffJson) as Record<string, unknown>
  const afterPick = spellOneOffPayload(stack)

  const simpleLabels: [string, string][] = [
    ['vampiricStrike', 'Vampiric Strike'],
    ['killOnOverflow', 'Execute'],
    ['ignoreMinRangePenalty', 'Steady Aim'],
    ['ignoresSublethal', 'Fortify'],
    ['exposed', 'Expose'],
    ['extraTurnThisRound', 'Time Warp'],
  ]
  for (const [key, label] of simpleLabels) {
    stack = tagIfChanged(
      stack,
      abilityId,
      label,
      beforePick[key],
      afterPick[key],
    )
  }

  stack = tagIfChanged(
    stack,
    abilityId,
    'Hyper Focus',
    beforePick.conditionImmunityUsesLeft,
    afterPick.conditionImmunityUsesLeft,
  )
  stack = tagIfChanged(
    stack,
    abilityId,
    'Iron Will',
    beforePick.debuffImmunityRoundsLeft,
    afterPick.debuffImmunityRoundsLeft,
  )
  stack = tagIfChanged(
    stack,
    abilityId,
    'Parry',
    beforePick.parryPhysicalUses,
    afterPick.parryPhysicalUses,
  )
  stack = tagIfChanged(
    stack,
    abilityId,
    'Barrage',
    beforePick.barragePct,
    afterPick.barragePct,
  )
  stack = tagIfChanged(
    stack,
    abilityId,
    'Marked',
    beforePick.markHitsLeft,
    afterPick.markHitsLeft,
  )
  stack = tagIfChanged(
    stack,
    abilityId,
    'No crits',
    beforePick.preventsCriticalRoundsLeft,
    afterPick.preventsCriticalRoundsLeft,
  )
  stack = tagIfChanged(
    stack,
    abilityId,
    'Immunity',
    beforePick.immunityHitsLeft,
    afterPick.immunityHitsLeft,
  )
  stack = tagIfChanged(
    stack,
    abilityId,
    'Double Tap',
    beforePick.doubleTapUsesLeft,
    afterPick.doubleTapUsesLeft,
  )
  stack = tagIfChanged(
    stack,
    abilityId,
    'Preemptive Strike',
    beforePick.preemptiveStrikeUsesLeft,
    afterPick.preemptiveStrikeUsesLeft,
  )
  stack = tagIfChanged(
    stack,
    abilityId,
    'Guardian Angel',
    beforePick.guardianAngel,
    afterPick.guardianAngel,
  )
  stack = tagIfChanged(
    stack,
    abilityId,
    'Last Stand',
    beforePick.lastStand,
    afterPick.lastStand,
  )
  stack = tagIfChanged(
    stack,
    abilityId,
    'Crit chance',
    beforePick.critPctBonus,
    afterPick.critPctBonus,
  )
  stack = tagIfChanged(
    stack,
    abilityId,
    'Crit damage',
    beforePick.critAmtBonus,
    afterPick.critAmtBonus,
  )
  stack = tagIfChanged(
    stack,
    abilityId,
    'Crit floor',
    beforePick.minCritBonusDmg,
    afterPick.minCritBonusDmg,
  )
  stack = tagIfChanged(
    stack,
    abilityId,
    'Adrenaline Rush',
    beforePick.speedUses,
    afterPick.speedUses,
  )
  stack = tagIfChanged(
    stack,
    abilityId,
    'Furious Rush',
    beforePick.chargeRush,
    afterPick.chargeRush,
  )

  stack = tagIfChanged(
    stack,
    abilityId,
    'Dmg mod',
    beforePick.outputMods,
    afterPick.outputMods,
  )
  stack = tagIfChanged(
    stack,
    abilityId,
    'Mitigation',
    beforePick.mitigationPct,
    afterPick.mitigationPct,
  )
  stack = tagIfChanged(
    stack,
    abilityId,
    'Speed mod',
    beforePick.speedMod,
    afterPick.speedMod,
  )
  stack = tagIfChanged(
    stack,
    abilityId,
    'Min dmg',
    beforePick.minDmgMult,
    afterPick.minDmgMult,
  )
  stack = tagIfChanged(
    stack,
    abilityId,
    'Max dmg',
    beforePick.maxDmgMult,
    afterPick.maxDmgMult,
  )
  stack = tagIfChanged(
    stack,
    abilityId,
    'Defense set',
    beforePick.defenseSet,
    afterPick.defenseSet,
  )
  stack = tagIfChanged(
    stack,
    abilityId,
    'Resistance set',
    beforePick.resistanceSet,
    afterPick.resistanceSet,
  )
  stack = tagIfChanged(
    stack,
    abilityId,
    'Mutation',
    beforePick.statFlat,
    afterPick.statFlat,
  )

  if (!jsonEq(beforePick.fervor, afterPick.fervor) && stack.fervor) {
    stack = {
      ...stack,
      fervor: { ...stack.fervor, sourceAbilityId: abilityId },
    }
    stack = tagLabel(stack, 'Fervor', abilityId)
  }
  if (!jsonEq(beforePick.speedBoost, afterPick.speedBoost) && stack.speedBoost) {
    const label = stack.speedBoost.amount < 0 ? 'Slow' : 'Charge'
    stack = {
      ...stack,
      speedBoost: { ...stack.speedBoost, sourceAbilityId: abilityId },
    }
    stack = tagLabel(stack, label, abilityId)
  }
  if (!jsonEq(beforePick.defenseBonus, afterPick.defenseBonus) && stack.defenseBonus) {
    stack = {
      ...stack,
      defenseBonus: { ...stack.defenseBonus, sourceAbilityId: abilityId },
    }
    stack = tagLabel(stack, 'Guard', abilityId)
  }
  if (
    !jsonEq(beforePick.resistanceBonus, afterPick.resistanceBonus) &&
    stack.resistanceBonus
  ) {
    stack = {
      ...stack,
      resistanceBonus: { ...stack.resistanceBonus, sourceAbilityId: abilityId },
    }
    stack = tagLabel(stack, 'Stoneskin', abilityId)
  }
  if (!jsonEq(beforePick.defenseMult, afterPick.defenseMult) && stack.defenseMult) {
    stack = {
      ...stack,
      defenseMult: { ...stack.defenseMult, sourceAbilityId: abilityId },
    }
    stack = tagLabel(
      stack,
      stack.resistanceMult ? 'Shield Wall' : 'Guard',
      abilityId,
    )
  }
  if (
    !jsonEq(beforePick.resistanceMult, afterPick.resistanceMult) &&
    stack.resistanceMult
  ) {
    stack = {
      ...stack,
      resistanceMult: { ...stack.resistanceMult, sourceAbilityId: abilityId },
    }
    stack = tagLabel(stack, 'Shield Wall', abilityId)
  }
  if (!jsonEq(beforePick.defenseDiv, afterPick.defenseDiv) && stack.defenseDiv) {
    stack = {
      ...stack,
      defenseDiv: { ...stack.defenseDiv, sourceAbilityId: abilityId },
    }
    stack = tagLabel(stack, 'Defense', abilityId)
  }
  if (
    !jsonEq(beforePick.timedDamagePct, afterPick.timedDamagePct) &&
    stack.timedDamagePct
  ) {
    stack = {
      ...stack,
      timedDamagePct: { ...stack.timedDamagePct, sourceAbilityId: abilityId },
    }
    stack = tagLabel(stack, 'Damage', abilityId)
  }
  if (!jsonEq(beforePick.evasion, afterPick.evasion) && stack.evasion) {
    stack = {
      ...stack,
      evasion: { ...stack.evasion, sourceAbilityId: abilityId },
    }
    stack = tagLabel(stack, 'Camouflage', abilityId)
  }
  if (!jsonEq(beforePick.disarm, afterPick.disarm) && stack.disarm) {
    stack = {
      ...stack,
      disarm: { ...stack.disarm, sourceAbilityId: abilityId },
    }
    stack = tagLabel(stack, 'Disarmed', abilityId)
  }
  if (!jsonEq(beforePick.reflect, afterPick.reflect) && stack.reflect) {
    stack = tagLabel(stack, 'Reflect', abilityId)
  }
  if (!jsonEq(beforePick.spellReflect, afterPick.spellReflect) && stack.spellReflect) {
    stack = tagLabel(stack, 'Spell Reflect', abilityId)
  }
  if (!jsonEq(beforePick.deflect, afterPick.deflect) && stack.deflect) {
    stack = tagLabel(stack, 'Deflect', abilityId)
  }
  if (
    !jsonEq(beforePick.battleCryRetaliation, afterPick.battleCryRetaliation) &&
    stack.battleCryRetaliation
  ) {
    stack = tagLabel(stack, 'Battle Cry', abilityId)
  }
  if (
    !jsonEq(beforePick.ignoreTargetArmor, afterPick.ignoreTargetArmor) &&
    stack.ignoreTargetArmor
  ) {
    stack = tagLabel(stack, 'Sunder', abilityId)
  }
  if (
    !jsonEq(beforePick.defensePct, afterPick.defensePct) ||
    !jsonEq(beforePick.defenseFloor, afterPick.defenseFloor)
  ) {
    if (stack.defensePct != null || stack.defenseFloor != null) {
      stack = tagLabel(stack, 'Defense', abilityId)
    }
  }
  if (!jsonEq(beforePick.resistancePct, afterPick.resistancePct) && stack.resistancePct) {
    stack = tagLabel(stack, 'Resistance', abilityId)
  }
  if (!jsonEq(beforePick.speedLock, afterPick.speedLock) && stack.speedLock) {
    stack = {
      ...stack,
      speedLock: { ...stack.speedLock, sourceAbilityId: abilityId },
    }
    stack = tagLabel(stack, 'Temporal Bolt', abilityId)
  }

  const afterSnap = snapshotSpellDisplayStack(stack, catalog)
  if (before.speed !== afterSnap.speed && afterSnap.speed != null) {
    if (stack.speedBoost) {
      const label = stack.speedBoost.amount < 0 ? 'Slow' : 'Charge'
      stack = tagLabel(stack, label, abilityId)
    } else if (stack.speedMod) {
      stack = tagLabel(stack, 'Speed mod', abilityId)
    } else if (stack.speedUses) {
      stack = tagLabel(stack, 'Adrenaline Rush', abilityId)
    }
  }

  return stack
}