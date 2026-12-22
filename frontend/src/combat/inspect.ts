import type { CombatBattle, CombatSide, CombatStack } from './battle'
import {
  formatInspectDamageRangeForTooltip,
  formatInspectStatForTooltip,
  formatMitStatForTooltip,
} from './inspectCombatStatTooltip'
import { siegePhysBonusPctForHero } from './siegeBonus'
import {
  combatStackDisplayName,
  scaleBySignedPct,
  stackCombatSpeed,
  stackMaxDmg,
  stackMaxHealth,
  stackMaxRange,
  stackMinDmg,
} from './battle'
import type { CombatHeroes } from './attack'
import {
  deathKnightShadowDamageBonusPct,
  necromancerShadowDamageBonusPct,
} from './shadow'
import { polymorphConditionName, vanishConditionId } from './condition'
import { visibleGroundEffects } from './groundEvasion'
import { occupancyKey, stackFootprint } from './occupancy'
import type { ReferenceCatalog, UnitCombatAbilities, UnitRetaliation } from '../town/catalog'
import {
  conditionName,
  debugSeeEnemyStats,
  moveTypeDisplay,
  unitById,
  unitRetaliation,
} from '../town/catalog'
import { isTerrainLosBlockerStack } from './terrainLosBlocker'

function formatRetaliation(row: UnitRetaliation): string {
  const dmg = row.dmgPct === 'max' ? 'max dmg' : `${row.dmgPct}%`
  const times = row.times === 'unlimited' ? 'unlimited' : `${row.times}×`
  const shape =
    row.shape != null && row.shape !== 'single'
      ? `, ${row.shape}${row.radius != null ? ` r${row.radius}` : ''}`
      : ''
  return `${dmg}, ${times}${row.preemptive ? ', preemptive' : ''}${shape}`
}

function formatAbilities(abilities: UnitCombatAbilities): string {
  return JSON.stringify(abilities, null, 0)
}

function countLabel(n: number, unit: string): string {
  return `${n} ${unit}${n === 1 ? '' : 's'}`
}

function signedPct(n: number): string {
  return `${n > 0 ? '+' : ''}${n}%`
}

function signedFlat(n: number): string {
  return `${n > 0 ? '+' : ''}${n}`
}

/** Effect row: name | (qty/duration) — renders as "Last Stand (min 1)" on tip. */
function effect(name: string, detail?: string | null): InspectRow {
  if (detail == null || detail === '') {
    return { label: name, value: '' }
  }
  return { label: name, value: `(${detail})` }
}

/** Per-creature min/max after output mods + Shadow passives. */
export function inspectDamageRange(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  battle?: CombatBattle,
  heroes?: CombatHeroes,
): { minDmg: number; maxDmg: number; shadowPct: number; siegePct: number } {
  const unit = unitById(catalog, stack.unitId)
  const magic = (unit?.dmg_type ?? '').toLowerCase() === 'magic'
  const out = stack.outputMods
  const minPct = magic ? (out?.magicMin ?? 0) : (out?.physicalMin ?? 0)
  const maxPct = magic ? (out?.magicMax ?? 0) : (out?.physicalMax ?? 0)
  const necroPct =
    battle != null
      ? necromancerShadowDamageBonusPct(stack, battle, catalog, heroes)
      : 0
  const dkPct =
    !magic && battle != null
      ? deathKnightShadowDamageBonusPct(stack, battle, catalog, heroes)
      : 0
  const shadowPct = necroPct + dkPct
  const siegePct =
    !magic && battle != null
      ? siegePhysBonusPctForHero(
          catalog,
          stack.unitId,
          heroes
            ? stack.side === 'atk'
              ? heroes.atk
              : heroes.def
            : undefined,
          battle,
        )
      : 0
  const totalPct =
    (magic ? (out?.magicTotal ?? 0) : (out?.physicalTotal ?? 0)) +
    shadowPct +
    siegePct
  return {
    minDmg: scaleBySignedPct(
      scaleBySignedPct(stackMinDmg(stack, catalog), minPct),
      totalPct,
    ),
    maxDmg: scaleBySignedPct(
      scaleBySignedPct(stackMaxDmg(stack, catalog), maxPct),
      totalPct,
    ),
    shadowPct,
    siegePct,
  }
}

export type InspectRow = {
  label: string
  value: string
}

export type InspectCondition = {
  name: string
  remaining: string
}

/** Full combat stats for allies, Expose, or debug_see_enemy_stats. */
export function canInspectFullStats(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  viewerSide: CombatSide | null | undefined,
): boolean {
  if (debugSeeEnemyStats(catalog)) {
    return true
  }
  if (viewerSide == null || stack.side === viewerSide) {
    return true
  }
  return stack.exposed === true
}

export function inspectConditions(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): InspectCondition[] {
  return Object.entries(stack.conditions ?? {})
    .filter(([, remaining]) => (remaining ?? 0) > 0)
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([id, remaining]) => {
      const extra = stack.conditionExtra?.[Number(id)]
      const unit = extra?.hitTick
        ? 'hit'
        : extra?.roundTick
          ? 'turn'
          : extra?.untilOwnNextTurn
            ? 'activation'
            : 'turn'
      return {
        name: conditionName(catalog, Number(id)),
        remaining:
          remaining === 1 ? `this ${unit}` : countLabel(remaining, unit),
      }
    })
}

function groundZonesUnderStack(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  battle: CombatBattle | undefined,
  viewerSide: CombatSide | null | undefined,
): InspectRow[] {
  if (!battle) {
    return []
  }
  const keys = new Set(
    stackFootprint(stack, catalog).map((hex) => occupancyKey(hex.q, hex.r)),
  )
  const side = viewerSide ?? stack.side
  const rows: InspectRow[] = []
  const seen = new Set<string>()
  for (const zone of visibleGroundEffects(battle, side)) {
    if (!zone.hexKeys.some((key) => keys.has(key))) {
      continue
    }
    const name = zone.name?.trim() || 'Ground effect'
    if (seen.has(name)) {
      continue
    }
    seen.add(name)
    const bits: string[] = []
    if (zone.roundsLeft != null && zone.roundsLeft > 0) {
      bits.push(countLabel(zone.roundsLeft, 'round'))
    }
    if (zone.evasionPct > 0) {
      bits.push(`${zone.evasionPct}% evade`)
    }
    if (zone.blocksMovement) {
      bits.push('blocks movement')
    }
    rows.push(effect(name, bits.length > 0 ? bits.join(', ') : 'standing in'))
  }
  return rows
}

/**
 * Active buffs, debuffs, conditions, and ground zones for tip / inspect.
 * Values use parentheses so UI reads as "Last Stand (min 1)".
 */
export function inspectActiveEffects(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  viewerSide?: CombatSide | null,
  battle?: CombatBattle,
  heroes?: CombatHeroes,
): InspectRow[] {
  const rows: InspectRow[] = []

  if (battle) {
    const hero =
      heroes == null
        ? undefined
        : stack.side === 'atk'
          ? heroes.atk
          : heroes.def
    const siegePct = siegePhysBonusPctForHero(
      catalog,
      stack.unitId,
      hero,
      battle,
    )
    if (siegePct > 0) {
      rows.push(effect('Siege bonus', `${signedPct(Math.round(siegePct))} physical`))
    }
    if (battle.rallyEndAfterStackId === stack.id) {
      rows.push(effect('Rally', "Round ends after this unit's turn"))
    }
    for (const entry of battle.recurringHeals ?? []) {
      const abilityId = entry.sourceAbilityId
      if (
        abilityId == null ||
        entry.side !== stack.side ||
        isTerrainLosBlockerStack(stack, catalog)
      ) {
        continue
      }
      const abilityRow = catalog.ability.find((row) => row.id === abilityId)
      const label = abilityRow?.name?.trim()
      if (!label) {
        continue
      }
      if (stack.effectSourceAbilityId?.[label] !== abilityId) {
        continue
      }
      if (rows.some((row) => row.label.trim() === label)) {
        continue
      }
      rows.push(effect(label, 'each round'))
    }
  }

  for (const cond of inspectConditions(stack, catalog)) {
    rows.push(effect(cond.name, cond.remaining))
  }

  const out = stack.outputMods
  if (out) {
    const parts: string[] = []
    if (out.physicalTotal) {
      parts.push(`phys ${signedPct(out.physicalTotal)}`)
    }
    if (out.magicTotal) {
      parts.push(`magic ${signedPct(out.magicTotal)}`)
    }
    if (out.physicalMin) {
      parts.push(`phys min ${signedPct(out.physicalMin)}`)
    }
    if (out.magicMin) {
      parts.push(`magic min ${signedPct(out.magicMin)}`)
    }
    if (out.physicalMax) {
      parts.push(`phys max ${signedPct(out.physicalMax)}`)
    }
    if (out.magicMax) {
      parts.push(`magic max ${signedPct(out.magicMax)}`)
    }
    if (parts.length > 0) {
      rows.push(effect('Dmg mod', parts.join(', ')))
    }
  }

  const mit = stack.mitigationPct
  if (mit) {
    const parts: string[] = []
    if (mit.defense) {
      parts.push(`def ${signedPct(mit.defense)}`)
    }
    if (mit.resistance) {
      parts.push(`res ${signedPct(mit.resistance)}`)
    }
    if (parts.length > 0) {
      rows.push(effect('Mitigation', parts.join(', ')))
    }
  }

  if (stack.speedMod) {
    rows.push(effect('Speed mod', signedFlat(stack.speedMod)))
  }

  if (stack.minDmgMult != null && stack.minDmgMult !== 1) {
    rows.push(effect('Min dmg', `×${stack.minDmgMult}`))
  }
  if (stack.maxDmgMult != null && stack.maxDmgMult !== 1) {
    rows.push(effect('Max dmg', `×${stack.maxDmgMult}`))
  }
  if (stack.defenseSet != null) {
    const rounds =
      stack.defenseSetRoundsLeft != null
        ? `, ${countLabel(stack.defenseSetRoundsLeft, 'round')}`
        : ''
    rows.push(effect('Defense set', `${stack.defenseSet}${rounds}`))
  }
  if (stack.resistanceSet != null) {
    const rounds =
      stack.resistanceSetRoundsLeft != null
        ? `, ${countLabel(stack.resistanceSetRoundsLeft, 'round')}`
        : ''
    rows.push(effect('Resistance set', `${stack.resistanceSet}${rounds}`))
  }
  if (stack.defenseBonus) {
    rows.push(
      effect(
        'Guard',
        `def +${stack.defenseBonus.amount}, ${countLabel(stack.defenseBonus.roundsLeft, 'round')}`,
      ),
    )
  }
  if (stack.resistanceBonus) {
    rows.push(
      effect(
        'Stoneskin',
        `res +${stack.resistanceBonus.amount}, ${countLabel(stack.resistanceBonus.roundsLeft, 'round')}`,
      ),
    )
  }
  if (stack.defenseDiv) {
    rows.push(
      effect(
        'Defense',
        `÷${stack.defenseDiv.divisor} (floor ${stack.defenseDiv.floor}, ${countLabel(stack.defenseDiv.roundsLeft, 'round')})`,
      ),
    )
  }
  if (stack.timedDamagePct) {
    rows.push(
      effect(
        'Damage',
        `+${stack.timedDamagePct.pct}%, ${countLabel(stack.timedDamagePct.roundsLeft, 'round')}`,
      ),
    )
  }
  if (stack.defensePct) {
    const floor =
      stack.defenseFloor != null ? `, floor ${stack.defenseFloor}` : ''
    rows.push(effect('Defense', `${signedPct(stack.defensePct)}${floor}`))
  }
  if (stack.resistancePct) {
    rows.push(effect('Resistance', signedPct(stack.resistancePct)))
  }

  const flat = stack.statFlat
  if (flat) {
    const parts: string[] = []
    if (flat.speed) {
      parts.push(`spd ${signedFlat(flat.speed)}`)
    }
    if (flat.defense) {
      parts.push(`def ${signedFlat(flat.defense)}`)
    }
    if (flat.resistance) {
      parts.push(`res ${signedFlat(flat.resistance)}`)
    }
    if (flat.minDmg) {
      parts.push(`min ${signedFlat(flat.minDmg)}`)
    }
    if (flat.maxDmg) {
      parts.push(`max ${signedFlat(flat.maxDmg)}`)
    }
    if (flat.maxRange) {
      parts.push(`range ${signedFlat(flat.maxRange)}`)
    }
    if (flat.health) {
      parts.push(`HP ${signedFlat(flat.health)}`)
    }
    if (parts.length > 0) {
      rows.push(
        effect(stack.statFlatSource?.trim() || 'Mutation', parts.join(', ')),
      )
    }
  }

  if (stack.vampiricStrike) {
    rows.push(effect('Vampiric Strike'))
  }
  if (stack.killOnOverflow) {
    rows.push(effect('Execute'))
  }
  if (stack.critPctBonus) {
    rows.push(effect('Crit chance', signedPct(stack.critPctBonus)))
  }
  if (stack.critAmtBonus) {
    rows.push(effect('Crit damage', signedPct(stack.critAmtBonus)))
  }
  if (stack.minCritBonusDmg) {
    rows.push(effect('Crit floor', String(stack.minCritBonusDmg)))
  }
  if (stack.speedUses) {
    rows.push(
      effect(
        'Adrenaline Rush',
        `${signedFlat(stack.speedUses.amount)}, ${countLabel(stack.speedUses.usesLeft, 'use')}`,
      ),
    )
  }
  if (stack.chargeRush) {
    rows.push(
      effect(
        'Furious Rush',
        `×${stack.chargeRush.coefficient}, ${countLabel(stack.chargeRush.usesLeft, 'use')}`,
      ),
    )
  }
  if (stack.ignoreMinRangePenalty) {
    rows.push(effect('Steady Aim'))
  }
  if (stack.parryPhysicalUses) {
    const note = stack.parryIgnoresRetaliation ? ', ignores retaliation' : ''
    rows.push(
      effect(
        'Parry',
        `${countLabel(stack.parryPhysicalUses, 'physical hit')}${note}`,
      ),
    )
  }
  if ((stack.conditionImmunityUsesLeft ?? 0) > 0) {
    rows.push(
      effect(
        'Hyper Focus',
        countLabel(stack.conditionImmunityUsesLeft ?? 0, 'condition block'),
      ),
    )
  }
  if ((stack.debuffImmunityRoundsLeft ?? 0) > 0) {
    rows.push(
      effect(
        'Iron Will',
        countLabel(stack.debuffImmunityRoundsLeft ?? 0, 'round'),
      ),
    )
  }
  if (stack.speedLock) {
    rows.push(
      effect(
        'Temporal Bolt',
        `Speed ${stack.speedLock.value}, ${countLabel(stack.speedLock.roundsLeft, 'round')}`,
      ),
    )
  }
  if (stack.guardianAngel) {
    rows.push(
      effect(
        'Guardian Angel',
        `restore to ${stack.guardianAngel.snapshotQty} once`,
      ),
    )
  }
  if (stack.ignoresSublethal) {
    rows.push(effect('Fortify'))
  }
  if (stack.lastStand) {
    rows.push(
      effect(
        'Last Stand',
        `min ${stack.lastStand.minQty}, last @${stack.lastStand.lastUnitHp} HP`,
      ),
    )
  }
  if (stack.barragePct) {
    const left =
      stack.barrageUsesLeft != null
        ? `, ${countLabel(stack.barrageUsesLeft, 'use')}`
        : ''
    rows.push(effect('Barrage', `${stack.barragePct}% before retaliation${left}`))
  }
  if (stack.battleCryRetaliation) {
    rows.push(
      effect(
        'Battle Cry',
        `retaliation ${stack.battleCryRetaliation.pct}%, ${countLabel(stack.battleCryRetaliation.usesLeft, 'use')}`,
      ),
    )
  }
  if (stack.deflect) {
    rows.push(
      effect(
        'Deflect',
        `${stack.deflect.pct}% of attacker min, ${countLabel(stack.deflect.usesLeft, 'use')}`,
      ),
    )
  }
  if (stack.immunityHitsLeft) {
    rows.push(
      effect('Immunity', countLabel(stack.immunityHitsLeft, 'hit')),
    )
  }
  if (stack.doubleTapUsesLeft) {
    rows.push(
      effect('Double Tap', countLabel(stack.doubleTapUsesLeft, 'use')),
    )
  }
  if (stack.preemptiveStrikeUsesLeft) {
    rows.push(
      effect(
        'Preemptive Strike',
        countLabel(stack.preemptiveStrikeUsesLeft, 'use'),
      ),
    )
  }
  if (stack.speedBoost) {
    const amt = stack.speedBoost.amount
    rows.push(
      effect(
        amt < 0 ? 'Slow' : 'Charge',
        `${amt < 0 ? '' : '+'}${amt} speed, ${countLabel(stack.speedBoost.roundsLeft, 'round')}`,
      ),
    )
  }
  if (stack.defenseMult && stack.resistanceMult) {
    rows.push(
      effect(
        'Shield Wall',
        `def ×${stack.defenseMult.mult}, res ×${stack.resistanceMult.mult}, ${countLabel(stack.defenseMult.roundsLeft, 'round')}`,
      ),
    )
  } else if (stack.defenseMult) {
    rows.push(
      effect(
        'Guard',
        `def ×${stack.defenseMult.mult}, ${countLabel(stack.defenseMult.roundsLeft, 'round')}`,
      ),
    )
  } else if (stack.resistanceMult) {
    rows.push(
      effect(
        'Shield Wall',
        `res ×${stack.resistanceMult.mult}, ${countLabel(stack.resistanceMult.roundsLeft, 'round')}`,
      ),
    )
  }
  if (stack.evasion) {
    rows.push(
      effect(
        'Camouflage',
        `${stack.evasion.pct}% evade, ${countLabel(stack.evasion.roundsLeft, 'round')}`,
      ),
    )
  }
  if (stack.markHitsLeft) {
    rows.push(
      effect('Marked', countLabel(stack.markHitsLeft, 'max-dmg hit')),
    )
  }
  if (stack.disarm) {
    rows.push(
      effect(
        'Disarmed',
        `${countLabel(stack.disarm.roundsLeft, 'round')}, ${
          stack.disarm.physicalOnly ? 'Physical min dmg' : 'min dmg'
        }`,
      ),
    )
  }
  if ((stack.preventsCriticalRoundsLeft ?? 0) > 0) {
    rows.push(
      effect(
        'No crits',
        countLabel(stack.preventsCriticalRoundsLeft!, 'round'),
      ),
    )
  }
  if (stack.ignoreTargetArmor) {
    const rounds =
      stack.ignoreTargetArmorRoundsLeft != null
        ? `, ${countLabel(stack.ignoreTargetArmorRoundsLeft, 'round')}`
        : ''
    rows.push(
      effect(
        'Sunder',
        `${
          stack.ignoreTargetArmorPhysicalOnly
            ? 'ignore armor (Physical)'
            : 'ignore armor'
        }${rounds}`,
      ),
    )
  }
  if (stack.reflect) {
    const phys = stack.reflect.physicalOnly ? ', Physical' : ''
    rows.push(
      effect(
        'Reflect',
        `${stack.reflect.pct}%, ${countLabel(stack.reflect.hitsLeft, 'hit')}${phys}`,
      ),
    )
  }
  if (stack.spellReflect) {
    rows.push(
      effect(
        'Spell Reflect',
        countLabel(stack.spellReflect.usesLeft, 'use'),
      ),
    )
  }
  if (stack.exposed) {
    rows.push(effect('Expose', 'stats revealed'))
  }
  if (stack.fervor) {
    const streak =
      stack.fervor.streak != null && stack.fervor.streak > 0
        ? `, streak ${stack.fervor.streak}`
        : ''
    rows.push(
      effect(
        'Fervor',
        `${stack.fervor.chancePct}% chain, ${countLabel(stack.fervor.roundsLeft, 'round')}${streak}`,
      ),
    )
  }
  if (stack.extraTurnThisRound) {
    rows.push(effect('Time Warp', 'extra turn'))
  }
  if (stack.silenceShotsLeft != null && stack.silenceShotsLeft > 0) {
    rows.push(
      effect(
        'Rift',
        `${stack.silenceShotsLeft} shot${stack.silenceShotsLeft === 1 ? '' : 's'} left`,
      ),
    )
  }

  const zones = groundZonesUnderStack(stack, catalog, battle, viewerSide)
  const { shadowPct } = inspectDamageRange(stack, catalog, battle, heroes)
  if (shadowPct > 0) {
    const idx = zones.findIndex(
      (row) => row.label.trim().toLowerCase() === 'shadow',
    )
    if (idx >= 0) {
      const prior = zones[idx].value.replace(/^\(|\)$/g, '')
      const bits = [prior, `+${shadowPct}% dmg`].filter((part) => part.length > 0)
      zones[idx] = effect('Shadow', bits.join(', '))
    } else {
      zones.push(effect('Shadow', `+${shadowPct}% dmg`))
    }
  }
  rows.push(...zones)

  return rows
}

/** Hover tip effects: inspectActiveEffects without ground zones under the stack. */
export function inspectActiveEffectsForHover(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  viewerSide?: CombatSide | null,
  battle?: CombatBattle,
  heroes?: CombatHeroes,
): InspectRow[] {
  const rows = inspectActiveEffects(
    stack,
    catalog,
    viewerSide,
    battle,
    heroes,
  )
  const zoneLabels = new Set(
    groundZonesUnderStack(stack, catalog, battle, viewerSide).map((row) =>
      row.label.trim(),
    ),
  )
  return rows.filter((row) => !zoneLabels.has(row.label.trim()))
}

/** Icon line: same rows as inspectActiveEffects, minus Polymorph, Vanish, ground zones. */
export function inspectActiveEffectsForIconLine(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  viewerSide?: CombatSide | null,
  battle?: CombatBattle,
  heroes?: CombatHeroes,
): InspectRow[] {
  if (isTerrainLosBlockerStack(stack, catalog)) {
    return []
  }
  const rows = inspectActiveEffects(
    stack,
    catalog,
    viewerSide,
    battle,
    heroes,
  )
  const zoneLabels = new Set(
    groundZonesUnderStack(stack, catalog, battle, viewerSide).map((row) =>
      row.label.trim(),
    ),
  )
  const poly = polymorphConditionName(catalog).trim().toLowerCase()
  const vanishName = conditionName(catalog, vanishConditionId(catalog))
    .trim()
    .toLowerCase()
  return rows.filter((row) => {
    const lower = row.label.trim().toLowerCase()
    if (lower === poly || lower === vanishName) {
      return false
    }
    if (zoneLabels.has(row.label.trim())) {
      return false
    }
    return true
  })
}

export type UnitHoverTipContent = {
  title: string
  scoutLimited: boolean
  qty: string
  topHp: string
  speed: string
  dmg: string
  defRes: string
  /** Move type name only (army sidebar); battle hover omits. */
  move?: string
  effects: InspectRow[]
}

/** Minimal stack for out-of-combat unit tooltips (catalog stats, full HP). */
export function catalogUnitTooltipStack(
  catalog: ReferenceCatalog,
  unitId: number,
  qty: number,
): CombatStack {
  const unit = unitById(catalog, unitId)
  const hp = Math.max(1, unit?.health ?? 1)
  const count = Math.max(1, qty)
  return {
    id: 'unit-tip',
    side: 'atk',
    slot: 0,
    unitId,
    qty: count,
    startingQty: count,
    topHealth: hp,
    q: 0,
    r: 0,
    hasActedThisRound: false,
    retaliationsLeft: 0,
  }
}

/** Town / world army slot tooltip (same stat lines as battle; Move at end). */
export function sessionUnitHoverContent(
  catalog: ReferenceCatalog,
  unitId: number,
  qty: number,
): UnitHoverTipContent {
  const stack = catalogUnitTooltipStack(catalog, unitId, qty)
  const unit = unitById(catalog, unitId)
  const move = moveTypeDisplay(catalog, unit?.move_type_id)
  const content = unitBattleHoverContent(
    stack,
    catalog,
    'atk',
    undefined,
    undefined,
  )
  return {
    ...content,
    move: move?.name,
    effects: [],
  }
}

/** Battle hover unit block (full stats + non-zone effects). */
export function unitBattleHoverContent(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  viewerSide?: CombatSide | null,
  battle?: CombatBattle,
  heroes?: CombatHeroes,
): UnitHoverTipContent {
  const unit = unitById(catalog, stack.unitId)
  const title = combatStackDisplayName(catalog, stack)
  if (!canInspectFullStats(stack, catalog, viewerSide)) {
    return {
      title,
      scoutLimited: true,
      qty: String(stack.qty),
      topHp: '',
      speed: '',
      dmg: '',
      defRes: '',
      effects: inspectActiveEffectsForHover(
        stack,
        catalog,
        viewerSide,
        battle,
        heroes,
      ),
    }
  }
  const mit = stack.mitigationPct
  const maxHp = stackMaxHealth(stack, catalog)
  const defVal = formatMitStatForTooltip(
    stack,
    catalog,
    'defense',
    mit?.defense ?? 0,
  )
  const resVal = formatMitStatForTooltip(
    stack,
    catalog,
    'resistance',
    mit?.resistance ?? 0,
  )
  const speedVal =
    unit?.speed == null
      ? '—'
      : formatInspectStatForTooltip(
          stackCombatSpeed(stack, catalog) ?? unit.speed,
          stack,
          catalog,
          'speed',
        )
  return {
    title,
    scoutLimited: false,
    qty: `${stack.qty} / ${stack.startingQty}`,
    topHp: `${stack.topHealth} / ${maxHp}`,
    speed: speedVal,
    dmg: formatInspectDamageRangeForTooltip(stack, catalog, battle, heroes),
    defRes: `${defVal} / ${resVal}`,
    effects: inspectActiveEffectsForHover(
      stack,
      catalog,
      viewerSide,
      battle,
      heroes,
    ),
  }
}

/** Compact mouseover tip (Expose / ally / debug_see_enemy_stats). */
export function inspectHoverRows(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  viewerSide?: CombatSide | null,
  battle?: CombatBattle,
  heroes?: CombatHeroes,
): InspectRow[] {
  const unit = unitById(catalog, stack.unitId)
  if (!unit) {
    return [{ label: 'name', value: `unit ${stack.unitId}` }]
  }
  const displayName = combatStackDisplayName(catalog, stack)
  if (!canInspectFullStats(stack, catalog, viewerSide)) {
    return [
      { label: 'name', value: displayName },
      { label: 'qty', value: String(stack.qty) },
      { label: 'scout', value: 'unknown — cast Expose to reveal' },
    ]
  }
  const mit = stack.mitigationPct
  const maxHp = stackMaxHealth(stack, catalog)
  const effects = inspectActiveEffects(
    stack,
    catalog,
    viewerSide,
    battle,
    heroes,
  )
  const move = moveTypeDisplay(catalog, unit.move_type_id)
  return [
    { label: 'name', value: displayName },
    { label: 'qty', value: `${stack.qty} / ${stack.startingQty}` },
    { label: 'top HP', value: `${stack.topHealth} / ${maxHp}` },
    {
      label: 'dmg',
      value: formatInspectDamageRangeForTooltip(stack, catalog, battle, heroes),
    },
    {
      label: 'defense',
      value: formatMitStatForTooltip(
        stack,
        catalog,
        'defense',
        mit?.defense ?? 0,
      ),
    },
    {
      label: 'resistance',
      value: formatMitStatForTooltip(
        stack,
        catalog,
        'resistance',
        mit?.resistance ?? 0,
      ),
    },
    {
      label: 'speed',
      value:
        unit.speed == null
          ? '—'
          : formatInspectStatForTooltip(
              stackCombatSpeed(stack, catalog) ?? unit.speed,
              stack,
              catalog,
              'speed',
            ),
    },
    ...(move
      ? [
          {
            label: 'move',
            value: move.description
              ? `${move.name} — ${move.description}`
              : move.name,
          },
        ]
      : []),
    ...effects,
  ]
}

/** Live post-modifier stats for the inspect popup. */
export function inspectRows(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  viewerSide?: CombatSide | null,
  battle?: CombatBattle,
  heroes?: CombatHeroes,
): InspectRow[] {
  const unit = unitById(catalog, stack.unitId)
  if (!unit) {
    return [{ label: 'name', value: `unit ${stack.unitId}` }]
  }
  const displayName = combatStackDisplayName(catalog, stack)
  if (!canInspectFullStats(stack, catalog, viewerSide)) {
    return [
      { label: 'name', value: displayName },
      { label: 'qty', value: String(stack.qty) },
      { label: 'scout', value: 'unknown — cast Expose to reveal' },
    ]
  }
  const mit = stack.mitigationPct
  const { minDmg, maxDmg } = inspectDamageRange(
    stack,
    catalog,
    battle,
    heroes,
  )
  const maxHp = stackMaxHealth(stack, catalog)
  const move = moveTypeDisplay(catalog, unit.move_type_id)
  return [
    { label: 'name', value: displayName },
    { label: 'qty', value: `${stack.qty} / ${stack.startingQty}` },
    {
      label: 'health (max per creature)',
      value: formatInspectStatForTooltip(maxHp, stack, catalog, 'maxHp'),
    },
    { label: 'top HP', value: `${stack.topHealth} / ${maxHp}` },
    { label: 'dmg_type', value: unit.dmg_type ?? '—' },
    {
      label: 'min_dmg',
      value: formatInspectStatForTooltip(minDmg, stack, catalog, 'minDmg'),
    },
    {
      label: 'max_dmg',
      value: formatInspectStatForTooltip(maxDmg, stack, catalog, 'maxDmg'),
    },
    { label: 'min_range', value: String(unit.min_range) },
    { label: 'max_range', value: String(stackMaxRange(stack, catalog)) },
    {
      label: 'defense',
      value: formatMitStatForTooltip(
        stack,
        catalog,
        'defense',
        mit?.defense ?? 0,
      ),
    },
    {
      label: 'resistance',
      value: formatMitStatForTooltip(
        stack,
        catalog,
        'resistance',
        mit?.resistance ?? 0,
      ),
    },
    {
      label: 'speed',
      value:
        unit.speed == null
          ? '—'
          : formatInspectStatForTooltip(
              stackCombatSpeed(stack, catalog) ?? unit.speed,
              stack,
              catalog,
              'speed',
            ),
    },
    ...(move
      ? [
          {
            label: 'move_type',
            value: move.description
              ? `${move.name} — ${move.description}`
              : move.name,
          },
        ]
      : []),
    { label: 'retaliation', value: formatRetaliation(unitRetaliation(unit, catalog)) },
    { label: 'stationary', value: unit.stationary ? 'true' : 'false' },
    ...(unit.abilities.killOnOverflow
      ? [{ label: 'kill on overflow', value: 'true' }]
      : []),
    ...(unit.abilities.chancePct != null && unit.abilities.extraAttackOnAttackOnly
      ? [
          {
            label: 'assassinate',
            value: `${unit.abilities.chancePct}% extra attack`,
          },
        ]
      : []),
    ...(unit.abilities.chanceHalvesEachAttempt ||
    (unit.abilities.grantsSecondAttack &&
      unit.abilities.chancePctFlatStat != null)
      ? [
          {
            label: 'bonus attack chain',
            value: `STR × ${unit.abilities.chancePctFlatStat ?? 2}%${
              unit.abilities.chanceHalvesEachAttempt
                ? ', halves each success'
                : ''
            }`,
          },
        ]
      : []),
    { label: 'abilities', value: formatAbilities(unit.abilities) },
  ]
}
