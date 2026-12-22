import type { Axial } from '../hex/hero'
import { axialNeighborDirs } from '../hex/pathfinding'
import type { Hero, Player } from '../session/types'
import {
  abilityCastCost,
  abilityCooldownReady,
  canAffordAbility,
} from '../combat/heroCast'
import {
  abilityAimImpactKeys,
  abilityNeedsHexTarget,
  abilityValidHexKeys,
  parseTarget,
} from '../combat/ability'
import {
  applyStackHeal,
  heroForSide,
  mitigateIncoming,
  type CombatHeroes,
  type DmgKind,
} from '../combat/attack'
import {
  isHeroStack,
  stackMaxDmg,
  stackMaxHealth,
  stackMinDmg,
  type CombatBattle,
  type CombatSide,
  type CombatStack,
  type CombatTile,
} from '../combat/battle'
import { hexKey, stackOccupyingHex } from '../combat/movement'
import { isCreatureArmyUnit, isTerrainBlockerUnit, isUntargetableStack, isWallSegmentUnit } from '../combat/siege'
import {
  heroStatForAbilityResource,
  isEnergyAbilityResource,
} from '../combat/abilityResourcePool'
import {
  abilityMeetsCastGate,
  isSummonStats,
  pickRaiseOnKillUnit,
} from '../combat/summon'
import {
  heroEffectiveStatsForHero,
  minRangePenaltyMult,
  shapePulsesOnMove,
  unitAttackShape,
  unitById,
  unitHasTag,
  type AbilityRow,
  type ReferenceCatalog,
} from '../town/catalog'
import {
  HERO_ABILITY_DECISION,
  type HeroAbilityFactor,
  type ScoredOption,
} from './types'
import { appendAiTrace } from './trace'
import {
  abilityCastWouldHaveEffect,
  logAiSkipsAbility,
} from './abilityUsefulCast'
import {
  beginAiAbilityPreviewBudget,
  endAiAbilityPreviewBudget,
  aiAbilityPreviewTimedOut,
} from './abilityPreviewBudget'
import {
  aiAbilityMinValueRatio,
  aiAbilityRemainingRoundsMax,
  aiDecisionTemperature,
  archName,
  blendedArchWeight,
  pickWeighted,
} from './weights'

export type AbilityEffectKind =
  | 'dmg'
  | 'heal'
  | 'buff'
  | 'debuff'
  | 'condition'
  | 'summon'

export type HeroAbilityIntent = {
  ability: AbilityRow
  aim: { targetId: string | null; hex: Axial; lineDir?: Axial | null }
  kind: AbilityEffectKind
}

type AimOption = {
  aim: { targetId: string | null; hex: Axial; lineDir?: Axial | null }
  stacks: CombatStack[]
}

const BIAS_KEY: Record<AbilityEffectKind, HeroAbilityFactor> = {
  dmg: 'dmg_bias',
  heal: 'heal_bias',
  buff: 'buff_bias',
  debuff: 'debuff_bias',
  condition: 'condition_bias',
  summon: 'summon_bias',
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  return value as Record<string, unknown>
}

function asFinite(value: unknown): number | null {
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : null
}

function asFlag(value: unknown): boolean {
  return value === true || value === 1 || value === '1' || value === 'true'
}

function letter(index: number): string {
  return String.fromCharCode(65 + (index % 26))
}

function livingCreatures(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
): CombatStack[] {
  return battle.stacks.filter(
    (row) =>
      row.qty > 0 &&
      !row.indestructible &&
      !isHeroStack(row) &&
      isCreatureArmyUnit(unitById(catalog, row.unitId)) &&
      !isUntargetableStack(row, catalog),
  )
}

function matchesGroup(
  stack: CombatStack,
  casterSide: CombatSide,
  group: 'friend' | 'enemy' | 'either',
): boolean {
  if (group === 'either') {
    return true
  }
  if (group === 'friend') {
    return stack.side === casterSide
  }
  return stack.side !== casterSide
}

/** Remaining `qty × avg dmg × health`, using live HP so wounded stacks are worth less. */
export function stackUnitValue(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): number {
  const unit = unitById(catalog, stack.unitId)
  if (!unit || stack.qty <= 0) {
    return 0
  }
  const avg = (stackMinDmg(stack, catalog) + stackMaxDmg(stack, catalog)) / 2
  const maxHp = stackMaxHealth(stack, catalog)
  const currentHp = Math.max(0, (stack.qty - 1) * maxHp + stack.topHealth)
  return currentHp * avg
}

function catalogUnitValue(
  catalog: ReferenceCatalog,
  unitId: number,
  qty: number,
): number {
  const unit = unitById(catalog, unitId)
  if (!unit || qty <= 0) {
    return 0
  }
  const avg = (unit.min_dmg + unit.max_dmg) / 2
  return qty * avg * unit.health
}

function otherSide(side: CombatSide): CombatSide {
  return side === 'atk' ? 'def' : 'atk'
}

function sideArmyValue(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  side: CombatSide,
): number {
  return livingCreatures(battle, catalog).reduce(
    (sum, row) => (row.side === side ? sum + stackUnitValue(row, catalog) : sum),
    0,
  )
}

function remainingRoundsEstimate(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  casterSide: CombatSide,
): { rounds: number; own: number; enemy: number } {
  const max = aiAbilityRemainingRoundsMax(catalog)
  const own = sideArmyValue(battle, catalog, casterSide)
  const enemy = sideArmyValue(battle, catalog, otherSide(casterSide))
  if (enemy <= 0) {
    return { rounds: max, own, enemy }
  }
  const scaled = max * Math.min(1, own / enemy)
  return {
    rounds: Math.max(1, Math.min(max, Math.round(scaled))),
    own,
    enemy,
  }
}

function casterStat(
  catalog: ReferenceCatalog,
  caster: Hero,
  resourceId: number,
): number {
  const stats = heroEffectiveStatsForHero(catalog, caster)
  return heroStatForAbilityResource(catalog, stats, resourceId)
}

function rawAbilityDamage(
  stats: Record<string, unknown>,
  catalog: ReferenceCatalog,
  caster: Hero,
): number | null {
  const flat = asFinite(stats.flat_dmg)
  if (flat != null) {
    return Math.max(0, Math.floor(flat))
  }
  const str = asFinite(stats.str_dmg)
  if (str != null) {
    return Math.max(0, Math.floor(str * casterStat(catalog, caster, 1)))
  }
  const intel = asFinite(stats.int_dmg)
  if (intel != null) {
    return Math.max(0, Math.floor(intel * casterStat(catalog, caster, 2)))
  }
  const minD = asFinite(stats.min_dmg)
  const maxD = asFinite(stats.max_dmg)
  if (minD != null || maxD != null) {
    const lo = Math.floor(minD ?? maxD ?? 0)
    const hi = Math.floor(maxD ?? minD ?? 0)
    return Math.max(0, Math.floor((lo + hi) / 2))
  }
  return null
}

function abilityKind(
  catalog: ReferenceCatalog,
  ability: AbilityRow,
): DmgKind {
  return isEnergyAbilityResource(catalog, ability.resource_id)
    ? 'physical'
    : 'magic'
}

function classify(
  ability: AbilityRow,
  stats: Record<string, unknown>,
  catalog: ReferenceCatalog,
): AbilityEffectKind {
  if (isSummonStats(stats)) {
    return 'summon'
  }
  // Seeds of Shadow: utility scatter, not a damage spell.
  if (asFinite(stats.seed_count_stat) != null) {
    return 'buff'
  }
  const cond = Math.floor(asFinite(stats.inflicts_condition) ?? 0)
  if (cond > 0) {
    return 'condition'
  }
  const nested = asRecord(stats.enemy_effect) ?? asRecord(stats.ally_effect)
  const probe = nested ?? stats
  if (
    probe.flat_dmg != null ||
    probe.str_dmg != null ||
    probe.int_dmg != null ||
    probe.min_dmg != null ||
    probe.max_dmg != null
  ) {
    return 'dmg'
  }
  if (probe.flat_heal != null || probe.drain_heal === true || probe.heals_to_full === true) {
    return 'heal'
  }
  const typeName =
    catalog.ability_type
      .find((row) => row.id === ability.ability_type_id)
      ?.value.trim()
      .toLowerCase() ?? ''
  if (typeName === 'debuff') {
    return 'debuff'
  }
  if (typeName === 'summon') {
    return 'summon'
  }
  if (typeName === 'attack') {
    return 'dmg'
  }
  return 'buff'
}

export function effectStats(
  stats: Record<string, unknown>,
  kind: AbilityEffectKind,
): Record<string, unknown> {
  if (kind === 'dmg' || kind === 'debuff' || kind === 'condition') {
    return asRecord(stats.enemy_effect) ?? stats
  }
  if (kind === 'heal' || kind === 'buff') {
    return asRecord(stats.ally_effect) ?? stats
  }
  return stats
}

function hasSpeedMod(stats: Record<string, unknown>): boolean {
  return Object.keys(stats).some((key) =>
    /^speed_(buff|debuff)_stat_div$/.test(key),
  )
}

function hasDamageMod(stats: Record<string, unknown>): boolean {
  if (
    asFinite(stats.dmg_buff_pct_stat) != null ||
    asFinite(stats.min_dmg_mult) != null ||
    asFinite(stats.max_dmg_mult) != null ||
    asFinite(stats.crit_pct_flat_stat) != null ||
    asFinite(stats.crit_amt_flat_stat) != null ||
    asFinite(stats.grants_second_attack_pct) != null ||
    stats.guaranteed_max_dmg === true
  ) {
    return true
  }
  return Object.keys(stats).some((key) =>
    /^(physical|magic)_dmg_/.test(key),
  )
}

function unitCanSufferMinRangePenalty(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): boolean {
  if (stack.ignoreMinRangePenalty === true) {
    return false
  }
  const unit = unitById(catalog, stack.unitId)
  if (!unit || unit.min_range <= 1) {
    return false
  }
  return !shapePulsesOnMove(unitAttackShape(unit).shape)
}

/**
 * True when this buff/debuff's actual effect can change this stack.
 * Stats keys, not ability names — Steady Aim is `disable_min_range_penalty`.
 */
export function buffAppliesToStack(
  stats: Record<string, unknown>,
  stack: CombatStack,
  catalog: ReferenceCatalog,
): boolean {
  const unit = unitById(catalog, stack.unitId)
  if (!unit) {
    return false
  }
  const checks: boolean[] = []
  if (stats.disable_min_range_penalty === true) {
    checks.push(unitCanSufferMinRangePenalty(stack, catalog))
  }
  if (hasSpeedMod(stats)) {
    checks.push(unit.speed != null)
  }
  if (stats.movement === 'max_distance') {
    checks.push(!unit.stationary && (unit.speed ?? 0) > 0)
  }
  if (stats.grants_extra_turn === true) {
    checks.push(unit.speed != null && stack.extraTurnThisRound !== true)
  }
  if (stats.grants_kill_on_overflow === true) {
    checks.push(unit.max_dmg > 0 && stack.killOnOverflow !== true)
  }
  if (asFinite(stats.grants_second_attack_pct) != null) {
    checks.push(
      unit.max_dmg > 0 &&
        (stack.barrageUsesLeft == null || stack.barrageUsesLeft > 0),
    )
  }
  if (hasDamageMod(stats)) {
    checks.push(unit.max_dmg > 0)
  }
  if (checks.length > 0) {
    return checks.some(Boolean)
  }
  return true
}

/** Timed buffs may expire and be worth recasting; charge budgets spend down. */
function abilityHasTimedDuration(stats: Record<string, unknown>): boolean {
  if (asFinite(stats.duration) != null || asFinite(stats.duration_stat_div) != null) {
    return true
  }
  for (const nested of [asRecord(stats.ally_effect), asRecord(stats.enemy_effect)]) {
    if (!nested) {
      continue
    }
    if (
      asFinite(nested.duration) != null ||
      asFinite(nested.duration_stat_div) != null
    ) {
      return true
    }
  }
  return false
}

function abilityHasChargeBudget(stats: Record<string, unknown>): boolean {
  for (const row of [stats, asRecord(stats.ally_effect), asRecord(stats.enemy_effect)]) {
    if (!row) {
      continue
    }
    if (
      asFinite(row.uses) != null ||
      asFinite(row.uses_stat_div) != null ||
      asFinite(row.hit_count_stat_div) != null
    ) {
      return true
    }
  }
  return false
}

/**
 * No-duration Buff-type effects that persist for the whole battle (Expose,
 * Brisk Renewal, Steady Aim, …). Short-duration and charge-based buffs stay
 * eligible for normal re-evaluation.
 */
function isBattleLongBuff(
  stats: Record<string, unknown>,
  kind: AbilityEffectKind,
): boolean {
  if (kind !== 'buff') {
    return false
  }
  // Terrain clears are utilities, not persistent army buffs.
  if (
    stats.clears_terrain === true ||
    stats.clears_los_blockers === true
  ) {
    return false
  }
  if (abilityHasTimedDuration(stats) || abilityHasChargeBudget(stats)) {
    return false
  }
  return true
}

function statsLayers(
  stats: Record<string, unknown>,
): Record<string, unknown>[] {
  const layers: Record<string, unknown>[] = [stats]
  const ally = asRecord(stats.ally_effect)
  const enemy = asRecord(stats.enemy_effect)
  if (ally) {
    layers.push(ally)
  }
  if (enemy) {
    layers.push(enemy)
  }
  return layers
}

/** Idempotent stack flags — recasting after these are set adds nothing. */
export function stackHasFullIdempotentBuff(
  stats: Record<string, unknown>,
  stack: CombatStack,
): boolean {
  const preds = idempotentBuffPredicates(stats)
  return preds.length > 0 && preds.every((fn) => fn(stack))
}

function idempotentBuffPredicates(
  stats: Record<string, unknown>,
): Array<(stack: CombatStack) => boolean> {
  const preds: Array<(stack: CombatStack) => boolean> = []
  for (const layer of statsLayers(stats)) {
    if (layer.reveals_enemy_stats === true) {
      preds.push((row) => row.exposed === true)
    }
    if (layer.disable_min_range_penalty === true) {
      preds.push((row) => row.ignoreMinRangePenalty === true)
    }
    if (layer.grants_kill_on_overflow === true) {
      preds.push((row) => row.killOnOverflow === true)
    }
    if (
      layer.vampiric_strike === true ||
      layer.revive_on_dmg_dealt === true
    ) {
      preds.push((row) => row.vampiricStrike === true)
    }
    if (layer.grants_ignore_target_armor === true) {
      preds.push((row) => row.ignoreTargetArmor === true)
    }
    if (layer.ignores_sublethal_damage === true) {
      preds.push((row) => row.ignoresSublethal === true)
    }
    const setDef = asFinite(layer.set_defense)
    if (setDef != null) {
      const want = Math.floor(setDef)
      preds.push((row) => row.defenseSet === want)
    }
    const setRes = asFinite(layer.set_resistance)
    if (setRes != null) {
      const want = Math.floor(setRes)
      preds.push((row) => row.resistanceSet === want)
    }
    const maxMult = asFinite(layer.max_dmg_mult)
    if (maxMult != null && maxMult > 0) {
      preds.push((row) => row.maxDmgMult === maxMult)
    }
    const minMult = asFinite(layer.min_dmg_mult)
    if (minMult != null && minMult > 0) {
      preds.push((row) => row.minDmgMult === minMult)
    }
    if (asFinite(layer.def_bonus_stat_div) != null) {
      preds.push((row) => (row.defenseBonus?.amount ?? 0) > 0)
    }
    if (asFinite(layer.res_bonus_stat_div) != null) {
      preds.push((row) => (row.resistanceBonus?.amount ?? 0) > 0)
    }
    if (asFinite(layer.def_divisor) != null) {
      preds.push((row) => row.defenseDiv != null)
    }
  }
  return preds
}

/**
 * True when this battle-long buff's live effect is already fully active, so
 * the ability should be dropped from hero_ability candidates (like a cooldown).
 */
function battleLongBuffAlreadyActive(
  ability: AbilityRow,
  stats: Record<string, unknown>,
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  casterSide: CombatSide,
): boolean {
  for (const layer of statsLayers(stats)) {
    if (layer.recurring_trigger !== 'end_of_round') {
      continue
    }
    const pct = asFinite(layer.heal_pct_stat)
    return (battle.recurringHeals ?? []).some(
      (row) =>
        row.side === casterSide &&
        (pct == null || row.healPctStat === pct),
    )
  }
  const preds = idempotentBuffPredicates(stats)
  if (preds.length === 0) {
    // Additive / placement / unknown shapes may still gain value on recast.
    return false
  }
  const probe = effectStats(stats, 'buff')
  const parsed = parseTarget(catalog, ability)
  const living = livingCreatures(battle, catalog).filter((row) =>
    matchesGroup(row, casterSide, parsed.group),
  )
  const applicable = living.filter((row) =>
    buffAppliesToStack(probe, row, catalog),
  )
  if (applicable.length === 0) {
    return true
  }
  return applicable.every((row) => preds.every((fn) => fn(row)))
}

function buffMagnitude(
  stats: Record<string, unknown>,
  catalog: ReferenceCatalog,
  caster: Hero,
  ability: AbilityRow,
): number {
  const div =
    asFinite(stats.dmg_buff_pct_stat) ??
    asFinite(stats.def_debuff_pct_stat) ??
    asFinite(stats.def_divisor) ??
    asFinite(stats.def_bonus_stat_div) ??
    asFinite(stats.res_bonus_stat_div) ??
    asFinite(stats.unit_defense_pct_stat) ??
    asFinite(stats.unit_resistance_pct_stat)
  if (div != null && div > 0) {
    const pct = casterStat(catalog, caster, ability.resource_id) / div
    return Math.max(0.05, Math.min(1, pct / 100))
  }
  if (stats.disable_min_range_penalty === true) {
    return Math.max(0, 1 - minRangePenaltyMult(catalog))
  }
  const evade = asFinite(stats.evasion_pct)
  if (evade != null && evade > 0) {
    return Math.min(1, evade / 100)
  }
  const barrage = asFinite(stats.grants_second_attack_pct)
  if (barrage != null && barrage > 0) {
    const flat = asFinite(stats.second_attack_pct_flat_stat) ?? 0
    const pct = barrage + casterStat(catalog, caster, ability.resource_id) * flat
    return Math.min(1, Math.max(0, pct / 100))
  }
  return 0.2
}

function expectedDamageTo(
  raw: number,
  target: CombatStack,
  catalog: ReferenceCatalog,
  ability: AbilityRow,
  heroes: CombatHeroes,
): number {
  const mit = mitigateIncoming(
    raw,
    target,
    catalog,
    abilityKind(catalog, ability),
    heroForSide(target.side, heroes),
  )
  return Math.max(0, mit.damage)
}

function impactDamage(
  raw: number,
  targets: CombatStack[],
  catalog: ReferenceCatalog,
  ability: AbilityRow,
  heroes: CombatHeroes,
): number {
  let total = 0
  for (const target of targets) {
    const value = stackUnitValue(target, catalog)
    total += Math.min(expectedDamageTo(raw, target, catalog, ability, heroes), value)
  }
  return total
}

function impactHeal(
  pool: number,
  targets: CombatStack[],
  catalog: ReferenceCatalog,
): number {
  let remaining = Math.max(0, Math.floor(pool))
  let impact = 0
  const ordered = [...targets].sort(
    (a, b) => stackMaxHealth(a, catalog) - stackMaxHealth(b, catalog),
  )
  for (const target of ordered) {
    if (remaining <= 0) {
      break
    }
    const full = stackMaxHealth(target, catalog)
    const applied = applyStackHeal(target, remaining, full)
    remaining -= applied.healed
    const avg =
      (stackMinDmg(target, catalog) + stackMaxDmg(target, catalog)) / 2
    impact += applied.healed * avg
  }
  return impact
}

function deathsForTag(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  tagId: number,
): number {
  let total = 0
  for (const [rawId, killed] of Object.entries(battle.unitDeaths ?? {})) {
    const unitId = Number(rawId)
    if (!Number.isInteger(unitId) || killed <= 0) {
      continue
    }
    if (unitHasTag(unitById(catalog, unitId), tagId)) {
      total += killed
    }
  }
  return total
}

function impactSummon(
  stats: Record<string, unknown>,
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  caster: Hero,
  ability: AbilityRow,
): number {
  const heroStats = heroEffectiveStatsForHero(catalog, caster)
  const scale = heroStatForAbilityResource(
    catalog,
    heroStats,
    ability.resource_id,
  )
  const unitId = Math.floor(asFinite(stats.summon_unit_id) ?? 0)
  if (unitId > 0) {
    const count = Math.max(1, Math.floor(asFinite(stats.summon_count) ?? 0))
    const qtyDiv = asFinite(stats.summon_qty_stat_div)
    const qty =
      count > 1
        ? count
        : qtyDiv != null && qtyDiv > 0
          ? Math.max(0, Math.floor(scale / qtyDiv))
          : Math.max(0, Math.floor(heroStats.intel * (asFinite(stats.summon_qty_int_stat) ?? 1)))
    return catalogUnitValue(catalog, unitId, qty)
  }
  const killTag = Math.floor(asFinite(stats.kill_tag) ?? 0)
  const pct = asFinite(stats.kill_pct_stat) ?? 0
  const deaths = killTag > 0 ? deathsForTag(battle, catalog, killTag) : 0
  const qty = Math.max(0, Math.floor(scale * (pct / 100) * deaths))
  const casterSide =
    battle.stacks.find((row) => row.heroId === caster.id)?.side ?? 'atk'
  const unit = pickRaiseOnKillUnit(
    catalog,
    caster,
    battle,
    casterSide,
    stats,
    Math.random,
    ability.id,
  )
  if (!unit || qty <= 0) {
    return 0
  }
  return catalogUnitValue(catalog, unit.id, qty)
}

function impactClearTerrain(
  stats: Record<string, unknown>,
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  caster: Hero,
  ability: AbilityRow,
): number {
  const clearsTerrain = stats.clears_terrain === true
  const clearsLos = stats.clears_los_blockers === true
  if (!clearsTerrain && !clearsLos) {
    return 0
  }
  let blockers = 0
  for (const stack of battle.stacks) {
    if (stack.qty <= 0 || isHeroStack(stack)) {
      continue
    }
    const unit = unitById(catalog, stack.unitId)
    if (!unit) {
      continue
    }
    const shape = unitAttackShape(unit)
    // Match resolveAbility: Arcane Shield / Illusions are not terrain clears.
    if (shape.immuneToMagicDmg === true || shape.aiTreatAsThreat === true) {
      continue
    }
    let match = false
    if (
      clearsTerrain &&
      (isTerrainBlockerUnit(unit) ||
        (stack.indestructible === true &&
          unit.stationary === true &&
          (unit.speed ?? 0) <= 0 &&
          !isWallSegmentUnit(unit)))
    ) {
      match = true
    }
    if (clearsLos && (unit.blocks_los === true || isWallSegmentUnit(unit))) {
      match = true
    }
    if (match) {
      blockers += 1
    }
  }
  let geHexes = 0
  if (clearsTerrain) {
    for (const zone of battle.groundEffects ?? []) {
      geHexes += zone.hexKeys.length
    }
  }
  if (blockers + geHexes <= 0) {
    return 0
  }
  // Unit blockers may be chance-gated; ground effects always clear for Gaia.
  const clearChanceStat = asFinite(stats.clear_chance_pct_stat)
  let expectedBlockers = blockers
  if (clearChanceStat != null && clearChanceStat > 0 && blockers > 0) {
    const intel = casterStat(catalog, caster, ability.resource_id)
    const chance = Math.min(1, Math.max(0, (intel * clearChanceStat) / 100))
    expectedBlockers = blockers * chance
  }
  // Modest board-control weight — never inflate like a full-army buff.
  return expectedBlockers * 80 + geHexes * 25
}

function impactOf(
  kind: AbilityEffectKind,
  stats: Record<string, unknown>,
  targets: CombatStack[],
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  caster: Hero,
  ability: AbilityRow,
  heroes: CombatHeroes,
  roundsLeft: number,
): number {
  const probe = effectStats(stats, kind)
  if (kind === 'summon') {
    return impactSummon(stats, battle, catalog, caster, ability)
  }
  // Seeds of Shadow: value ≈ tile count × modest board-control weight.
  const seedFactor = asFinite(stats.seed_count_stat)
  if (seedFactor != null) {
    const intel = casterStat(catalog, caster, 2)
    return Math.max(0, Math.floor(intel * seedFactor)) * 8
  }
  // Gift of Gaia / Sanctify Grounds: score real clearable clutter only.
  // Treating these as generic buffs made impact enormous and caused AI
  // no-op cast loops when nothing was on the board to clear.
  if (
    stats.clears_terrain === true ||
    stats.clears_los_blockers === true
  ) {
    return impactClearTerrain(stats, battle, catalog, caster, ability)
  }
  if (kind === 'dmg') {
    const raw = rawAbilityDamage(probe, catalog, caster)
    if (raw == null) {
      return 0
    }
    return impactDamage(raw, targets, catalog, ability, heroes)
  }
  if (kind === 'heal') {
    if (probe.heals_to_full === true) {
      let impact = 0
      for (const target of targets) {
        const full = stackMaxHealth(target, catalog)
        const missing = Math.max(0, full - target.topHealth)
        if (missing <= 0) {
          continue
        }
        const avg =
          (stackMinDmg(target, catalog) + stackMaxDmg(target, catalog)) / 2
        impact += missing * avg
      }
      return impact
    }
    const pool =
      probe.drain_heal === true
        ? rawAbilityDamage(stats, catalog, caster) ?? 0
        : Math.max(0, Math.floor(asFinite(probe.flat_heal) ?? 0))
    return impactHeal(pool, targets, catalog)
  }
  if (kind === 'condition') {
    const duration = Math.max(1, Math.floor(asFinite(probe.duration) ?? 1))
    return targets.reduce(
      (sum, row) => sum + stackUnitValue(row, catalog) * duration,
      0,
    )
  }
  const magnitude = buffMagnitude(probe, catalog, caster, ability)
  const army = targets.reduce((sum, row) => {
    if (!buffAppliesToStack(probe, row, catalog)) {
      return sum
    }
    return sum + stackUnitValue(row, catalog)
  }, 0)
  return magnitude * army * roundsLeft
}

function stacksFromKeys(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  keys: string[],
  casterSide: CombatSide,
  group: 'friend' | 'enemy' | 'either',
): CombatStack[] {
  const want = new Set(keys)
  return livingCreatures(battle, catalog).filter((row) => {
    if (!matchesGroup(row, casterSide, group)) {
      return false
    }
    return want.has(hexKey(row.q, row.r))
  })
}

function aimOptions(
  ability: AbilityRow,
  _stats: Record<string, unknown>,
  catalog: ReferenceCatalog,
  battle: CombatBattle,
  tiles: CombatTile[],
  casterSide: CombatSide,
  heroHex: Axial,
  caster?: Hero | null,
): AimOption[] {
  const parsed = parseTarget(catalog, ability)
  const living = livingCreatures(battle, catalog).filter((row) =>
    matchesGroup(row, casterSide, parsed.group),
  )
  if (!abilityNeedsHexTarget(catalog, ability) || parsed.spread === 'all') {
    return [{ aim: { targetId: null, hex: heroHex }, stacks: living }]
  }
  // Explosive Trap / Barrier: score empty standable hexes (never use explosion radius).
  if (asFlag(_stats.targets_empty_hexes)) {
    const valid = abilityValidHexKeys(
      catalog,
      ability,
      casterSide,
      battle,
      tiles,
    )
    // Barrier: try each unique wall axis (±dir is the same line).
    const dirs: Array<Axial | null> =
      asFinite(_stats.line_length_stat_div) != null
        ? axialNeighborDirs().slice(0, 3).map((dir) => ({ ...dir }))
        : [null]
    return valid.flatMap((key) => {
      const [qs, rs] = key.split(',')
      const hex = { q: Number(qs), r: Number(rs) }
      return dirs.map((lineDir) => ({
        aim: { targetId: null, hex, lineDir },
        stacks: [] as CombatStack[],
      }))
    })
  }
  if (parsed.spread === 'aoe') {
    const options: AimOption[] = []
    const seen = new Set<string>()
    const isGroundPlace = asFinite(_stats.ground_effect_id) != null
    for (const tile of tiles) {
      const keys = abilityAimImpactKeys(
        catalog,
        ability,
        casterSide,
        battle,
        tiles,
        { q: tile.q, r: tile.r },
        caster,
      )
      const stacks = stacksFromKeys(
        battle,
        catalog,
        keys,
        casterSide,
        parsed.group,
      )
      // Smoke: prefer covering friendlies; still allow empty aims for cover.
      if (stacks.length === 0 && !isGroundPlace) {
        continue
      }
      const sig = isGroundPlace
        ? keys.slice().sort().join('|')
        : stacks
            .map((row) => row.id)
            .sort()
            .join('|')
      if (seen.has(sig)) {
        continue
      }
      seen.add(sig)
      const occupant =
        stackOccupyingHex(battle.stacks, tile.q, tile.r, catalog) ??
        battle.stacks.find((row) => row.q === tile.q && row.r === tile.r) ??
        null
      options.push({
        aim: {
          targetId: occupant && !isHeroStack(occupant) ? occupant.id : null,
          hex: { q: tile.q, r: tile.r },
        },
        stacks,
      })
    }
    return options
  }
  const valid = new Set(
    abilityValidHexKeys(catalog, ability, casterSide, battle, tiles),
  )
  const options: AimOption[] = []
  for (const stack of living) {
    if (!valid.has(hexKey(stack.q, stack.r))) {
      continue
    }
    options.push({
      aim: { targetId: stack.id, hex: { q: stack.q, r: stack.r } },
      stacks: [stack],
    })
  }
  return options
}

function bestAim(
  ability: AbilityRow,
  stats: Record<string, unknown>,
  kind: AbilityEffectKind,
  catalog: ReferenceCatalog,
  battle: CombatBattle,
  tiles: CombatTile[],
  caster: Hero,
  casterSide: CombatSide,
  heroes: CombatHeroes,
  heroHex: Axial,
  roundsLeft: number,
): { aim: AimOption['aim']; impact: number } | null {
  const options = aimOptions(
    ability,
    stats,
    catalog,
    battle,
    tiles,
    casterSide,
    heroHex,
    caster,
  )
  if (kind === 'summon') {
    const aim = options[0]?.aim ?? { targetId: null, hex: heroHex }
    const useful = abilityCastWouldHaveEffect(
      battle,
      catalog,
      tiles,
      ability,
      caster,
      casterSide,
      aim,
      heroes,
      [],
      kind,
    )
    if (!useful.ok) {
      return null
    }
    const impact = impactOf(
      kind,
      stats,
      [],
      battle,
      catalog,
      caster,
      ability,
      heroes,
      roundsLeft,
    )
    return { aim, impact }
  }
  let best: { aim: AimOption['aim']; impact: number } | null = null
  for (const option of options) {
    const useful = abilityCastWouldHaveEffect(
      battle,
      catalog,
      tiles,
      ability,
      caster,
      casterSide,
      option.aim,
      heroes,
      option.stacks,
      kind,
    )
    if (!useful.ok) {
      continue
    }
    const impact = impactOf(
      kind,
      stats,
      option.stacks,
      battle,
      catalog,
      caster,
      ability,
      heroes,
      roundsLeft,
    )
    if (!best || impact > best.impact) {
      best = { aim: option.aim, impact }
    }
  }
  return best
}

/**
 * Score learned, affordable, off-cooldown abilities. Null = decline this
 * opportunity (below threshold, or nothing legal).
 */
export function decideHeroAbility(
  hero: Hero,
  heroStack: CombatStack,
  battle: CombatBattle,
  tiles: CombatTile[],
  catalog: ReferenceCatalog,
  player: Player,
  heroes: CombatHeroes,
): HeroAbilityIntent | null {
  beginAiAbilityPreviewBudget()
  try {
    return decideHeroAbilityInner(
      hero,
      heroStack,
      battle,
      tiles,
      catalog,
      player,
      heroes,
    )
  } finally {
    endAiAbilityPreviewBudget()
  }
}

function decideHeroAbilityInner(
  hero: Hero,
  heroStack: CombatStack,
  battle: CombatBattle,
  tiles: CombatTile[],
  catalog: ReferenceCatalog,
  player: Player,
  heroes: CombatHeroes,
): HeroAbilityIntent | null {
  if (heroStack.hasActedThisRound) {
    return null
  }
  // Strict: only abilities this hero has actually learned (Library / debug).
  // Do not fall back to the full class list — that was combat UI test padding.
  const learned = new Set(hero.learned_abilities ?? [])
  if (learned.size === 0) {
    return null
  }
  const minRatio = aiAbilityMinValueRatio(catalog)
  const length = remainingRoundsEstimate(battle, catalog, heroStack.side)
  const roundsLeft = length.rounds
  const options: ScoredOption<HeroAbilityIntent>[] = []

  for (const ability of catalog.ability) {
    if (!learned.has(ability.id) || !ability.stats) {
      continue
    }
    if (!abilityCooldownReady(hero, ability) || !canAffordAbility(hero, ability)) {
      continue
    }
    if (!abilityMeetsCastGate(catalog, ability, battle, heroStack.side)) {
      continue
    }
    const stats = asRecord(ability.stats)
    if (!stats) {
      continue
    }
    const kind = classify(ability, stats, catalog)
    if (
      isBattleLongBuff(stats, kind) &&
      battleLongBuffAlreadyActive(
        ability,
        stats,
        battle,
        catalog,
        heroStack.side,
      )
    ) {
      continue
    }
    const picked = bestAim(
      ability,
      stats,
      kind,
      catalog,
      battle,
      tiles,
      hero,
      heroStack.side,
      heroes,
      { q: heroStack.q, r: heroStack.r },
      roundsLeft,
    )
    if (aiAbilityPreviewTimedOut()) {
      logAiSkipsAbility(ability.name, 'preview time budget')
      break
    }
    if (!picked || picked.impact <= 0) {
      if (!picked) {
        logAiSkipsAbility(ability.name, 'no legal aim with effect')
      } else {
        logAiSkipsAbility(ability.name, 'zero impact score')
      }
      continue
    }
    const cost = Math.max(1, abilityCastCost(ability))
    const raw = picked.impact / cost
    const biasKey = BIAS_KEY[kind]
    const bias = blendedArchWeight(
      player,
      hero,
      HERO_ABILITY_DECISION,
      biasKey,
      catalog,
    )
    const score = raw * (bias <= 0 ? 1 : bias)
    const factors: Record<string, number> = { [biasKey]: 1 }
    const weights: Record<string, number> = { [biasKey]: bias }
    options.push({
      id: `${ability.id}:${picked.aim.hex.q},${picked.aim.hex.r}`,
      label: `${ability.name} (${kind}) impact=${picked.impact.toFixed(1)} cost=${cost} ratio=${raw.toFixed(2)} bias=${bias.toFixed(2)} → ${score.toFixed(2)}`,
      factors,
      weights,
      score,
      data: { ability, aim: picked.aim, kind },
    })
  }

  const playerArch = archName(catalog, player.arch_id)
  const header = [
    `AI hero_ability — ${hero.name} (P${player.id.replace('player-', '')}) round=${battle.round} remain_est=${roundsLeft} own=${length.own.toFixed(0)} enemy=${length.enemy.toFixed(0)} ratio=${length.enemy > 0 ? (length.own / length.enemy).toFixed(2) : 'inf'}`,
    `  player_arch=${playerArch} min_ratio=${minRatio} T=${aiDecisionTemperature(catalog).toFixed(2)} candidates=${options.length}`,
  ]

  if (options.length === 0) {
    appendAiTrace([...header, '  no legal abilities (cooldown/cost/gate)'].join('\n'))
    return null
  }

  const peak = Math.max(...options.map((row) => row.score))
  if (peak < minRatio) {
    appendAiTrace(
      [
        ...header,
        ...options.map(
          (row, index) => `  ${letter(index)} ${row.label}`,
        ),
        `  decline — best ${peak.toFixed(2)} < min_ratio ${minRatio}`,
      ].join('\n'),
    )
    return null
  }

  const viable = options.filter((row) => row.score >= minRatio)
  const pick = pickWeighted(viable, catalog)
  if (!pick) {
    appendAiTrace([...header, '  pick failed'].join('\n'))
    return null
  }

  const body = viable.map((option, index) => {
    const mark = option.id === pick.picked.id ? ' ← chosen' : ''
    const sm = pick.optionWeights[index]?.toFixed(3) ?? '?'
    return `  ${letter(index)} ${option.label} softmax=${sm}${mark}`
  })
  appendAiTrace(
    [
      ...header,
      ...body,
      `  roll=${pick.roll.toFixed(3)} / ${pick.weightSum.toFixed(3)} → ${pick.picked.label}`,
    ].join('\n'),
  )
  return pick.picked.data
}
