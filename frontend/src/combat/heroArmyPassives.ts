import { logConfigOnce } from '../session/configLog'
import type { Hero } from '../session/types'
import type { ReferenceCatalog, UnitRow } from '../town/catalog'
import { heroEffectiveStatsForHero, unitById, unitHasTag } from '../town/catalog'
import {
  TAG_AIR_TOTEM,
  TAG_EARTH_TOTEM,
  TAG_FIRE_TOTEM,
  firstUnitWithNamedTag,
  unitHasNamedTag,
} from '../town/unitTags'
import { isTerrainLosBlockerStack } from './terrainLosBlocker'
import {
  missingPassiveStatKey,
  passiveStatNumber,
  passiveStatSourceValue,
  passiveStatString,
  requirePassiveStats,
} from '../town/heroPassiveStats'
import { hasPassiveKey, PASSIVE_KEY } from '../town/heroPassiveKey'
import type {
  ArmyTownCounts,
  CombatBattle,
  CombatOutputMods,
  CombatSide,
  CombatStack,
} from './battle'
import { isHeroStack } from './battle'
import {
  isUnitOfHeroFaction,
  isUnitOfTownId,
  passiveTownIdFromFilter,
} from './heroFactionUnits'
import { poolMax } from './heroCast'
import { isCreatureArmyUnit } from './siege'

const ENERGY_RESOURCE_ID = 1

function tagIdByName(
  catalog: ReferenceCatalog,
  name: string,
): number | null {
  const needle = name.trim().toLowerCase()
  return (
    catalog.unit_tag.find((row) => row.value.trim().toLowerCase() === needle)
      ?.id ?? null
  )
}

export function isNonLivingFactoryUnit(
  catalog: ReferenceCatalog,
  unitId: number,
): boolean {
  const unit = unitById(catalog, unitId)
  if (!unit?.town_id) {
    return false
  }
  const nonLiving = tagIdByName(catalog, 'Non-Living')
  if (nonLiving == null) {
    return false
  }
  return unitHasTag(unit, nonLiving)
}

/** Match unit_filter like "Non-Living Factory" (tag-based). */
function matchesUnitFilter(
  catalog: ReferenceCatalog,
  unitId: number,
  filter: string | null,
): boolean {
  if (!filter) {
    return false
  }
  const lower = filter.trim().toLowerCase()
  if (lower === 'non-living factory') {
    return isNonLivingFactoryUnit(catalog, unitId)
  }
  return false
}

/** Count matching army stacks (slots), not summed headcount within stacks. */
function countMatchingStacks(
  stacks: CombatStack[],
  side: CombatSide,
  match: (unitId: number) => boolean,
): number {
  let total = 0
  for (const stack of stacks) {
    if (stack.side !== side || stack.qty <= 0 || isHeroStack(stack)) {
      continue
    }
    if (!match(stack.unitId)) {
      continue
    }
    total += 1
  }
  return total
}

/** Snapshot faction town stack counts — frozen at battle start. */
export function freezeArmyTownCounts(
  stacks: CombatStack[],
  catalog: ReferenceCatalog,
): ArmyTownCounts {
  const townIds = new Set<number>()
  for (const stack of stacks) {
    const unit = unitById(catalog, stack.unitId)
    if (unit?.town_id) {
      townIds.add(unit.town_id)
    }
  }
  const sides: CombatSide[] = ['atk', 'def']
  const out: ArmyTownCounts = {}
  for (const townId of townIds) {
    const per: Partial<Record<CombatSide, number>> = {}
    for (const side of sides) {
      per[side] = countMatchingStacks(stacks, side, (unitId) =>
        isUnitOfTownId(catalog, unitId, townId),
      )
    }
    out[townId] = per
  }
  return out
}

export function frozenTownStackCount(
  counts: ArmyTownCounts | undefined,
  townId: number | null,
  side: CombatSide,
): number {
  if (townId == null || townId <= 0) {
    return 0
  }
  return Math.max(0, counts?.[townId]?.[side] ?? 0)
}

function emptyOutput(): CombatOutputMods {
  return {
    physicalTotal: 0,
    magicTotal: 0,
    physicalMin: 0,
    magicMin: 0,
    physicalMax: 0,
    magicMax: 0,
  }
}

function addOutput(
  current: CombatOutputMods | undefined,
  physicalTotal: number,
  magicTotal: number,
): CombatOutputMods {
  const next = { ...(current ?? emptyOutput()) }
  next.physicalTotal += physicalTotal
  next.magicTotal += magicTotal
  return next
}

/**
 * Bake army-wide / tag-scoped passive % onto stacks at battle start.
 * Tunables from hero_type.passive_stats (BR S7-2).
 */
export function applyBattleStartArmyPassives(
  stacks: CombatStack[],
  catalog: ReferenceCatalog,
  heroes: { atk?: Hero; def?: Hero },
  townCounts: ArmyTownCounts,
): CombatStack[] {
  return stacks.map((stack) => {
    if (
      stack.qty <= 0 ||
      isHeroStack(stack) ||
      stack.indestructible ||
      isTerrainLosBlockerStack(stack, catalog)
    ) {
      return stack
    }
    if (!isCreatureArmyUnit(unitById(catalog, stack.unitId))) {
      return stack
    }
    const hero = heroes[stack.side]
    if (!hero) {
      return stack
    }
    let next = stack

    if (hasPassiveKey(catalog, hero, PASSIVE_KEY.BARBARIAN_ARMY_PHYS)) {
      const stats = requirePassiveStats(catalog, hero, 'Barbarian army passive')
      const stackMult = passiveStatNumber(stats, 'stack_multiplier')
      const townFilter = stats?.town_filter
      const statSource = passiveStatString(stats, 'stat_source')
      if (stackMult == null) {
        missingPassiveStatKey(catalog, hero, 'stack_multiplier', 'Barbarian')
      } else {
        const townId = passiveTownIdFromFilter(catalog, hero, townFilter)
        const stacksN = frozenTownStackCount(townCounts, townId, stack.side)
        const base = passiveStatSourceValue(catalog, hero, statSource ?? 'STR')
        const phys = Math.max(0, base + stacksN * stackMult)
        if (phys > 0) {
          next = {
            ...next,
            outputMods: addOutput(next.outputMods, phys, 0),
          }
        }
      }
    }

    if (hasPassiveKey(catalog, hero, PASSIVE_KEY.FORGE_MASTER_ARMY_PHYS)) {
      const stats = requirePassiveStats(catalog, hero, 'Forge Master passive')
      const stackMult = passiveStatNumber(stats, 'stack_multiplier')
      const unitFilter = passiveStatString(stats, 'unit_filter')
      const statSource = passiveStatString(stats, 'stat_source')
      if (stackMult == null) {
        missingPassiveStatKey(catalog, hero, 'stack_multiplier', 'Forge Master')
      } else if (matchesUnitFilter(catalog, stack.unitId, unitFilter)) {
        const count = countMatchingStacks(stacks, stack.side, (unitId) =>
          isNonLivingFactoryUnit(catalog, unitId),
        )
        const base = passiveStatSourceValue(catalog, hero, statSource ?? 'STR')
        const phys = Math.max(0, base + count * stackMult)
        if (phys > 0) {
          next = {
            ...next,
            outputMods: addOutput(next.outputMods, phys, 0),
          }
        }
      }
    }

    if (hasPassiveKey(catalog, hero, PASSIVE_KEY.CONJURER_ARMY_MAGIC)) {
      const stats = requirePassiveStats(catalog, hero, 'Conjurer passive')
      const stackMult = passiveStatNumber(stats, 'stack_multiplier')
      const unitFilter = passiveStatString(stats, 'unit_filter')
      const statSource = passiveStatString(stats, 'stat_source')
      if (stackMult == null) {
        missingPassiveStatKey(catalog, hero, 'stack_multiplier', 'Conjurer')
      } else if (matchesUnitFilter(catalog, stack.unitId, unitFilter)) {
        const count = countMatchingStacks(stacks, stack.side, (unitId) =>
          isNonLivingFactoryUnit(catalog, unitId),
        )
        const base = passiveStatSourceValue(catalog, hero, statSource ?? 'INT')
        const mag = Math.max(0, base + count * stackMult)
        if (mag > 0) {
          next = {
            ...next,
            outputMods: addOutput(next.outputMods, 0, mag),
          }
        }
      }
    }

    if (hasPassiveKey(catalog, hero, PASSIVE_KEY.PALADIN_ARMY_BONUS)) {
      const stats = requirePassiveStats(catalog, hero, 'Paladin passive')
      const stackMult = passiveStatNumber(stats, 'stack_multiplier')
      const townFilter = stats?.town_filter
      const physSource = passiveStatString(stats, 'physical_stat_source')
      const magSource = passiveStatString(stats, 'magic_stat_source')
      const factionTownId = passiveTownIdFromFilter(catalog, hero, townFilter)
      if (stackMult == null) {
        missingPassiveStatKey(catalog, hero, 'stack_multiplier', 'Paladin')
      } else if (isUnitOfTownId(catalog, stack.unitId, factionTownId)) {
        const temple = frozenTownStackCount(townCounts, factionTownId, stack.side)
        const phys = Math.max(
          0,
          passiveStatSourceValue(catalog, hero, physSource ?? 'STR') +
            temple * stackMult,
        )
        const mag = Math.max(
          0,
          passiveStatSourceValue(catalog, hero, magSource ?? 'INT') +
            temple * stackMult,
        )
        if (phys > 0 || mag > 0) {
          next = {
            ...next,
            outputMods: addOutput(next.outputMods, phys, mag),
          }
        }
      }
    }

    return next
  })
}

/** Ranger: chance% from passive_stats (stat + stacks×mult, min/max clamped). */
export function rangerSuppressChancePct(
  catalog: ReferenceCatalog,
  hero: Hero | null | undefined,
  battle: CombatBattle,
  side: CombatSide,
): number {
  if (!hasPassiveKey(catalog, hero, PASSIVE_KEY.RANGER_SURPRISE) || !hero) {
    return 0
  }
  const stats = requirePassiveStats(catalog, hero, 'Ranger passive')
  if (!stats) {
    return 0
  }
  const stackMult = passiveStatNumber(stats, 'stack_multiplier')
  const minPct = passiveStatNumber(stats, 'min_pct')
  const maxPct = passiveStatNumber(stats, 'max_pct')
  const townFilter = stats.town_filter
  const statSource = passiveStatString(stats, 'stat_source')
  if (stackMult == null || minPct == null || maxPct == null) {
    if (stackMult == null) {
      missingPassiveStatKey(catalog, hero, 'stack_multiplier', 'Ranger')
    }
    if (minPct == null) {
      missingPassiveStatKey(catalog, hero, 'min_pct', 'Ranger')
    }
    if (maxPct == null) {
      missingPassiveStatKey(catalog, hero, 'max_pct', 'Ranger')
    }
    return 0
  }
  const townId = passiveTownIdFromFilter(catalog, hero, townFilter)
  const grove = frozenTownStackCount(battle.armyTownCounts, townId, side)
  const base = passiveStatSourceValue(catalog, hero, statSource ?? 'STR')
  const raw = base + grove * stackMult
  return Math.min(maxPct, Math.max(minPct, raw))
}

export function groveUnitGetsPassives(
  catalog: ReferenceCatalog,
  hero: Hero | null | undefined,
  stack: CombatStack | null | undefined,
): boolean {
  return (
    stack != null &&
    hero != null &&
    isUnitOfHeroFaction(catalog, hero, stack.unitId)
  )
}

/** +amount Energy, capped at the Hero's max Energy pool. */
export function grantHeroEnergy(
  catalog: ReferenceCatalog,
  hero: Hero,
  amount: number,
): Hero {
  if (amount <= 0) {
    return hero
  }
  const max = poolMax(catalog, hero, ENERGY_RESOURCE_ID)
  const next = Math.min(max, hero.current_energy + amount)
  if (next === hero.current_energy) {
    return hero
  }
  return { ...hero, current_energy: next }
}

export function isRogueHero(
  catalog: ReferenceCatalog,
  hero: Hero | null | undefined,
): boolean {
  return hasPassiveKey(catalog, hero, PASSIVE_KEY.ROGUE_ENERGY)
}

export function isDruidHero(
  catalog: ReferenceCatalog,
  hero: Hero | null | undefined,
): boolean {
  return hasPassiveKey(catalog, hero, PASSIVE_KEY.DRUID_MANA)
}

/** Rogue energy gain amount from passive_stats.energy_per_trigger. */
export function rogueEnergyPerTrigger(
  catalog: ReferenceCatalog,
  hero: Hero | null | undefined,
): number {
  if (!hero || !isRogueHero(catalog, hero)) {
    return 0
  }
  const stats = requirePassiveStats(catalog, hero, 'Rogue energy')
  const n = passiveStatNumber(stats, 'energy_per_trigger')
  if (n == null) {
    missingPassiveStatKey(catalog, hero, 'energy_per_trigger', 'Rogue energy')
    return 0
  }
  return Math.max(0, n)
}

/** Wizard/Sorcerer/Druid mana gain from passive_stats.mana_per_attack. */
export function passiveManaPerAttack(
  catalog: ReferenceCatalog,
  hero: Hero | null | undefined,
  context: string,
): number {
  if (!hero) {
    return 0
  }
  const stats = requirePassiveStats(catalog, hero, context)
  const n = passiveStatNumber(stats, 'mana_per_attack')
  if (n == null) {
    missingPassiveStatKey(catalog, hero, 'mana_per_attack', context)
    return 0
  }
  return Math.max(0, n)
}

/**
 * Evoker spell bonus % from passive_stats.
 * stack_operator "add": (stat + stacks × stack_multiplier)% — stack_multiplier
 *   defaults to 1 when omitted (INT + Confluence stacks).
 * stack_operator "multiply": (stat × stacks × stack_multiplier)% (legacy; mult required).
 */
export function applyEvokerSpellBonus(
  raw: number,
  catalog: ReferenceCatalog,
  caster: Hero,
  casterSide: CombatSide,
  battle: CombatBattle,
): number {
  if (raw <= 0 || !hasPassiveKey(catalog, caster, PASSIVE_KEY.EVOKER_SPELL_BONUS)) {
    return raw
  }
  const stats = requirePassiveStats(catalog, caster, 'Evoker spell bonus')
  if (!stats) {
    return raw
  }
  const opRaw = passiveStatString(stats, 'stack_operator')
  if (!opRaw) {
    missingPassiveStatKey(catalog, caster, 'stack_operator', 'Evoker')
    return raw
  }
  const op = opRaw.trim().toLowerCase()
  const stackMult = passiveStatNumber(stats, 'stack_multiplier')
  const townFilter = stats.town_filter
  const statSource = passiveStatString(stats, 'stat_source')
  const townId = passiveTownIdFromFilter(catalog, caster, townFilter)
  const count = frozenTownStackCount(battle.armyTownCounts, townId, casterSide)
  const base = passiveStatSourceValue(catalog, caster, statSource ?? 'INT')

  let pct = 0
  if (op === 'add') {
    const mult = stackMult ?? 1
    pct = Math.max(0, base + count * mult)
  } else {
    if (stackMult == null) {
      missingPassiveStatKey(catalog, caster, 'stack_multiplier', 'Evoker')
      return raw
    }
    pct = Math.max(0, base * count * stackMult)
  }
  if (pct <= 0) {
    return raw
  }
  return Math.max(0, Math.floor((raw * (100 + pct)) / 100))
}

export type TotemUnitName = 'Fire Totem' | 'Air Totem' | 'Earth Totem'

const TOTEM_TAG_BY_KIND: Record<TotemUnitName, string> = {
  'Fire Totem': TAG_FIRE_TOTEM,
  'Air Totem': TAG_AIR_TOTEM,
  'Earth Totem': TAG_EARTH_TOTEM,
}

/** Catalog unit names for default Fire/Air/Earth totem pool (tag lookup). */
export function defaultShamanTotemUnits(catalog: ReferenceCatalog): UnitRow[] {
  const pool: UnitRow[] = []
  for (const tag of [TAG_FIRE_TOTEM, TAG_AIR_TOTEM, TAG_EARTH_TOTEM]) {
    const unit = firstUnitWithNamedTag(catalog, tag)
    if (unit) {
      pool.push(unit)
    }
  }
  return pool
}

export function earthTotemLogPrefix(catalog: ReferenceCatalog): string {
  return totemUnitByName(catalog, 'Earth Totem')?.name ?? 'Earth totem'
}

export function totemUnitByName(
  catalog: ReferenceCatalog,
  name: TotemUnitName,
): UnitRow | null {
  const tag = TOTEM_TAG_BY_KIND[name]
  const unit = tag ? firstUnitWithNamedTag(catalog, tag) : null
  if (tag && !unit) {
    logConfigOnce(
      `totem_tag:${tag}`,
      `[Shaman totems] no unit with unit_tag "${tag}" (${name}) — skipped.`,
    )
  }
  return unit
}

/** Map passive_stats totem_types entry → unit name. */
export function totemTypeToUnitName(type: string): TotemUnitName | null {
  const key = type.trim().toLowerCase()
  if (key === 'fire' || key === 'fire totem') {
    return 'Fire Totem'
  }
  if (key === 'air' || key === 'air totem') {
    return 'Air Totem'
  }
  if (key === 'earth' || key === 'earth totem') {
    return 'Earth Totem'
  }
  logConfigOnce(
    `totem_type:${key}`,
    `[Shaman totems] unknown totem_types entry "${type.trim()}" — skipped.`,
  )
  return null
}

/** Totem HP override extras from summoning hero INT. */
export function totemSpawnExtras(
  _unit: UnitRow,
  intel: number,
): Partial<CombatStack> {
  const hp = Math.max(1, Math.floor(intel))
  return {
    topHealth: hp,
    startingQty: 1,
    spawnedRound: 0,
    statBuff: { maxHp: hp },
  }
}

/** Target totem count from passive_stats (floor(INT/divisor), min totem_min). */
export function shamanTotemCount(
  catalog: ReferenceCatalog,
  hero: Hero,
): number {
  const stats = requirePassiveStats(catalog, hero, 'Shaman totems')
  const divisor = passiveStatNumber(stats, 'totem_int_divisor')
  const minTotems = passiveStatNumber(stats, 'totem_min')
  if (divisor == null || divisor <= 0) {
    missingPassiveStatKey(catalog, hero, 'totem_int_divisor', 'Shaman totems')
    return 0
  }
  if (minTotems == null) {
    missingPassiveStatKey(catalog, hero, 'totem_min', 'Shaman totems')
    return 0
  }
  const intel = heroEffectiveStatsForHero(catalog, hero).intel
  return Math.max(minTotems, Math.floor(intel / divisor))
}

/** Living Fire/Air/Earth Totem stacks on this side (Shaman summons). */
export function isShamanTotemStack(
  catalog: ReferenceCatalog,
  stack: { unitId: number; qty: number },
): boolean {
  if (stack.qty <= 0) {
    return false
  }
  const unit = unitById(catalog, stack.unitId)
  if (!unit) {
    return false
  }
  return (
    unitHasNamedTag(catalog, unit, TAG_FIRE_TOTEM) ||
    unitHasNamedTag(catalog, unit, TAG_AIR_TOTEM) ||
    unitHasNamedTag(catalog, unit, TAG_EARTH_TOTEM)
  )
}

export function isEarthTotemStack(
  catalog: ReferenceCatalog,
  stack: { unitId: number; qty: number },
): boolean {
  if (stack.qty <= 0) {
    return false
  }
  const unit = unitById(catalog, stack.unitId)
  return Boolean(unit && unitHasNamedTag(catalog, unit, TAG_EARTH_TOTEM))
}

/** How many totems to spawn this round when below max (default 1). */
export function shamanTotemSpawnPerRound(
  catalog: ReferenceCatalog,
  hero: Hero,
): number {
  const stats = requirePassiveStats(catalog, hero, 'Shaman totems')
  const n = passiveStatNumber(stats, 'totem_spawn_per_round')
  if (n == null || n < 0) {
    missingPassiveStatKey(catalog, hero, 'totem_spawn_per_round', 'Shaman totems')
    return 1
  }
  return Math.floor(n)
}
