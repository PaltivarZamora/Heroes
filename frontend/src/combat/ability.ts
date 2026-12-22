import type { GameSession, Hero } from '../session/types'
import type {
  AbilityRow,
  AttackShapeKind,
  ReferenceCatalog,
  UnitCombatAbilities,
} from '../town/catalog'
import {
  DEFAULT_UNIT_ABILITIES,
  conditionName,
  heroEffectiveStatsForHero,
  parseAttackShape,
  unitAttackShape,
  unitById,
  unitHasTag,
} from '../town/catalog'
import {
  addStatFlat,
  clearStatDebuffs,
  combatSpeedChangedSides,
  hasDebuffImmunity,
  isHeroStack,
  noteUnitDeaths,
  resortBattleAfterCombatSpeedChange,
  combatStackDisplayName,
  resortRemainingInitiative,
  stackCombatSpeed,
  stackMaxDmg,
  stackMaxHealth,
  type CombatBattle,
  type CombatMitigationPct,
  type CombatOutputMods,
  type CombatSide,
  type CombatStack,
  type CombatTile,
} from './battle'
import {
  ENERGY_RESOURCE_ID,
} from './abilityStatMath'
import type { SpellFxMoment } from './spellFxMoments'
import { queueGuardianAngelSaveMoment } from './guardianAngelSave'
import {
  heroStatForAbilityResource,
  isEnergyAbilityResource,
} from './abilityResourcePool'
import {
  MANA_RESOURCE_ID,
  STR_OVER_BASE,
  barrageSecondAttackPct,
  fervorChainChancePct,
  formatStatBonus,
  multiBoltCount,
  hitCountFromStatDiv,
  pushBackDistance,
  scaledResourceStat,
  statDiv,
} from './abilityStatMath'
import { chanceRollLog, formatChancePct, rollChancePct } from './combatLog'

import { hexDistance } from '../hex/pathfinding'
import {
  relocateAwayFrom,
  relocateNearestTo,
  relocateRandom,
  relocateToHex,
  relocateTowardOwnEdge,
  landableHexes,
} from './relocate'
import {
  barrierAxisFromPointer,
  barrierLineDir,
  barrierLineHexes,
} from './factory'
import {
  applyStackDamage,
  applyStackHeal,
  applyStrike,
  heroForSide,
  mitigateIncoming,
  rollAttackDamage,
  writeCombatStack,
  type CombatHeroes,
  type DmgKind,
  type HitFlashColor,
} from './attack'
import { occupancyKey, occupiedHexes, stackFootprint } from './occupancy'
import {
  boardKeys,
  chargeLineHexes,
  geometricHexes,
  resolveShapeHits,
  type ShapeHit,
} from './shapes'
import {
  closedDrawbridgeKeys,
  isCreatureArmyUnit,
  isDrawbridgeUnit,
  isTerrainBlockerUnit,
  isUntargetableStack,
  isWallSegmentUnit,
  liveWallLosKeys,
} from './siege'
import {
  aimKeysExcludingTerrainBlockerOccupants,
  isTerrainLosBlockerStack,
} from './terrainLosBlocker'
import { combatCanLandOn, stackOccupyingHex } from './movement'
import {
  applyIceShardPlacement,
  applyMirrorImage,
  applyRadiusBlockerPlacement,
  applySummonFromStats,
  isIceShardStats,
  isRadiusTerrainDropStats,
  isRandomPlacementSummon,
  isSummonStats,
  placeBlockerAtHex,
} from './summon'
import { type MidBattleAppearSlot } from './battleAppear'
import { applyEvokerSpellBonus } from './heroArmyPassives'
import { scatterShadowSeeds } from './shadow'
import {
  applyTombToLivingStack,
  syncTombstonesFromWipes,
  tombstoneHexKeys,
  tombstoneAt,
  tombstoneMatchesReviveTarget,
  nearestReviveAnchorForTombstone,
  tombstoneFootprintHexes,
} from './tombstone'
import {
  applyBreaksOnDamage,
  applyHitTickConditions,
  BLIND_MISS_PCT,
  clearNegativeConditions,
  hasNegativeCondition,
  isVanished,
  liveResistance,
  tryInflictSpec,
  resumeConditionRoundTicks,
} from './condition'
import type { HitDisplayBundle } from './combatDisplayEvent'
import { tombReviveDisplayBundle } from './coverSwapDisplay'
import {
  fctResistedAbilityLine,
  SpellFctSink,
} from './spellEffectFct'
import {
  buildGroundEffectFromAbility,
  clearGroundEffectsOnKeys,
  placeFireOnHexKeys,
} from './groundEffect'
import { tryPlaceGroundEffectFromAbilityHits } from './attackTrail'
import {
  placeGroundEffectOnBattle,
  tryTriggerGroundEffectsOnEnter,
} from './groundEffect'
import { zoneEvasionPctForStack } from './groundEvasion'
import {
  spellDamageElementFromStats,
  spellElementImmunityLogLabel,
  stackImmuneToSpellElement,
} from './spellElementImmunity'
import type { Axial } from '../hex/hero'

export const ABILITY_TYPE_BUFF = 2
export const ABILITY_TYPE_DEBUFF = 3

const OUTPUT_KEY =
  /^(physical|magic)_dmg_(total|min|max)_(stat|flat)$/
const MITIGATION_KEY = /^unit_(defense|resistance)_pct_(stat|flat)$/
const ROLL_MIN_KEY = /^(physical|magic)_dmg_(total|min|max)_roll_min$/
const SPEED_DIV_KEY = /^speed_(buff|debuff)_stat_div$/
const SPEED_PCT_KEY = /^speed_(buff|debuff)_pct_stat$/

export type AbilityFlash = {
  keys: string[]
  color: HitFlashColor
}

/** One paced multi-hit beat (Earth Spikes): flash pacing only — never setBattle. */
export type AbilityBeat = {
  lines: string[]
  flashes: AbilityFlash[]
  /** Stacks that should begin appear on this beat (display only). */
  appearStackIds?: string[]
  displayBundles?: import('./combatDisplayEvent').HitDisplayBundle[]
}

export type AbilityResolve = {
  battle: CombatBattle
  log: { lines: string[]; holdTurn?: boolean }
  flashes: AbilityFlash[]
  /** When set, CombatScreen plays these ~0.5s apart instead of applying all at once. */
  beats?: AbilityBeat[]
  /** Mid-battle stack ids that need appear presentation (display only). */
  appears?: import('./battleAppear').MidBattleAppearSlot[]
  applySession?: (session: GameSession) => GameSession
  /** When true, the cast should not spend resource/cooldown/turn. */
  noOp?: boolean
  /** Rally: new round already started — do not mark the hero acted in it. */
  endsRound?: boolean
  /** Shadow Step: wait this many ms before revealing the landed unit. */
  moveDelayMs?: number
  /** Battle state before the teleport landing (unit still at origin). */
  preMoveBattle?: CombatBattle
  /** Barrier / Barricade / terrain stamps: updated combat tiles for the field. */
  tiles?: CombatTile[]
  displayBundles?: import('./combatDisplayEvent').HitDisplayBundle[]
  /** G22-14: deferred trigger/tick spell FX moments from this resolve. */
  spellFxMoments?: import('./spellFxMoments').SpellFxMoment[]
  /** Occupancy keys in path order for reveal_ground trail (Wildfire). */
  spellPlacedTrailKeys?: string[]
  /** Every multi-hex bolt landing, hit or empty (Meteor aim_points). */
  spellAimHexes?: Array<{ q: number; r: number }>
  /** Chain jumps in resolve order, including a stack hit more than once. */
  chainHitStackIds?: string[]
  /** Per-hex placement ids (`ge-n:q,r`) in cast order for Barrier drop-in. */
  barrierDropPlacementIds?: string[]
  /** Display-only knockback slides (hit first, then slide). */
  pushSlides?: import('./pushSlidePresentation').PushSlidePresentation[]
}

export type TargetGroup = 'friend' | 'enemy' | 'either'
export type TargetSpread = 'single' | 'aoe' | 'all'

export type ParsedTarget = {
  group: TargetGroup
  spread: TargetSpread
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

/** JSON/DB flags may be true, 1, or "true". */
function asFlag(value: unknown): boolean {
  if (value === true || value === 1) {
    return true
  }
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase()
    return text === 'true' || text === 't' || text === '1'
  }
  return false
}

function pickRandomSubset<T>(
  items: T[],
  count: number,
  random: () => number,
): T[] {
  if (count <= 0 || items.length === 0) {
    return []
  }
  const copy = items.slice()
  const n = Math.min(count, copy.length)
  for (let i = 0; i < n; i += 1) {
    const j = i + Math.floor(random() * (copy.length - i))
    const a = copy[i]
    const b = copy[j]
    if (a === undefined || b === undefined) {
      continue
    }
    copy[i] = b
    copy[j] = a
  }
  return copy.slice(0, n)
}

function casterStat(
  catalog: ReferenceCatalog,
  caster: Hero,
  resourceId: number,
): number {
  const stats = heroEffectiveStatsForHero(catalog, caster)
  return heroStatForAbilityResource(catalog, stats, resourceId)
}

function abilityKind(
  catalog: ReferenceCatalog,
  ability: AbilityRow,
): DmgKind {
  return isEnergyAbilityResource(catalog, ability.resource_id)
    ? 'physical'
    : 'magic'
}

export function parseTarget(
  catalog: ReferenceCatalog,
  ability: AbilityRow,
): ParsedTarget {
  const row = catalog.ability_target.find((entry) => entry.id === ability.target_id)
  if (!row) {
    if (ability.ability_type_id === ABILITY_TYPE_BUFF) {
      return { group: 'friend', spread: 'all' }
    }
    return { group: 'enemy', spread: 'single' }
  }
  const text = row.value.trim().toLowerCase().replaceAll(' ', '_')
  const group: TargetGroup =
    text.startsWith('all_') ||
    text.startsWith('any_') ||
    text.includes('either')
      ? 'either'
      : text.includes('friend')
        ? 'friend'
        : text.includes('enemy')
          ? 'enemy'
          : 'either'
  const spread: TargetSpread = text.endsWith('_all')
    ? 'all'
    : text.includes('aoe')
      ? 'aoe'
      : 'single'
  return { group, spread }
}

/** Shape + radius for a hero cast — same inputs as collectTargets / AoE preview. */
export function abilityCastShapeSpec(
  catalog: ReferenceCatalog,
  ability: AbilityRow,
  caster: Hero | null | undefined,
): UnitCombatAbilities {
  const parsed = parseTarget(catalog, ability)
  const stats = asRecord(ability.stats) ?? {}
  return shapeSpecFromStats(
    stats,
    parsed.spread,
    caster ?? null,
    catalog,
    ability.resource_id ?? MANA_RESOURCE_ID,
  )
}

/** AoE cast radius in hexes (for spell ground rings at aim); null when not an area target. */
export function abilitySpellAreaRadius(
  catalog: ReferenceCatalog,
  ability: AbilityRow,
  caster: Hero | null | undefined,
): number | null {
  const parsed = parseTarget(catalog, ability)
  if (parsed.spread !== 'aoe') {
    return null
  }
  const spec = abilityCastShapeSpec(catalog, ability, caster)
  if (spec.shape !== 'aoe') {
    return null
  }
  return Math.max(1, spec.radius)
}

export function abilityNeedsHexTarget(
  catalog: ReferenceCatalog,
  ability: AbilityRow,
): boolean {
  if (!ability.stats) {
    return false
  }
  // Ice Shards: enemy_single click even though summon_count looks summon-like.
  if (isIceShardStats(ability.stats)) {
    return true
  }
  if (asFlag(ability.stats.self_teleport)) {
    return true
  }
  if (asFlag(ability.stats.targets_empty_hexes)) {
    return true
  }
  // Seeds of Shadow: board-wide scatter — no aim hex (despite ground_effect_id).
  if (isSeedsOfShadowStats(ability.stats)) {
    return false
  }
  // Meteor: whole-board random barrage — no aim (ground_effect_id is Fire drop only).
  if (isMeteorStats(ability.stats)) {
    return false
  }
  if (asFinite(ability.stats.ground_effect_id) != null) {
    return true
  }
  if (isRandomPlacementSummon(ability.stats)) {
    return false
  }
  if (ability.stats.ends_round_immediately === true) {
    return false
  }
  return parseTarget(catalog, ability).spread !== 'all'
}

/** Seeds of Shadow: scatter N Shadow tiles from intel (`seed_count_stat`). */
export function isSeedsOfShadowStats(
  stats: Record<string, unknown> | null | undefined,
): boolean {
  if (!stats) {
    return false
  }
  return asFinite(stats.seed_count_stat) != null
}

function isChargeStats(stats: Record<string, unknown>): boolean {
  return stats.movement === 'max_distance'
}

function isInstantPulse(stats: Record<string, unknown>): boolean {
  return (
    stats.guaranteed_max_dmg === true &&
    !isChargeStats(stats) &&
    (stats.instant === true ||
      stats.no_turn_cost === true ||
      (typeof stats.shape === 'string' &&
        stats.shape.trim().toLowerCase() === 'pulse'))
  )
}

function statsForcesReturnToStart(stats: Record<string, unknown>): boolean {
  return (
    stats.forces_return_to_start === true || stats.return_to_start === true
  )
}

function casterAbilityHitCount(
  catalog: ReferenceCatalog,
  caster: Hero,
  ability: AbilityRow,
  stats: Record<string, unknown>,
): number | null {
  return hitCountFromStatDiv(
    casterStat(catalog, caster, ability.resource_id),
    stats,
  )
}

/** `_stat_div` = raw stat / div. Distinct from `_stat` multiply keys. */
function chargeCoefficient(
  stats: Record<string, unknown>,
  raw: number,
): number {
  const div =
    statDiv(stats, 'max_dmg_mult_stat_div') ??
    statDiv(stats, 'speed_bonus_stat_div') ??
    statDiv(stats, 'crit_pct_flat_stat_div') ??
    statDiv(stats, 'crit_amt_flat_stat_div')
  if (div == null) {
    return 0
  }
  return raw / div
}

/** Occupied hexes the player may click for this ability's `target_id`. */
export function abilityValidHexKeys(
  catalog: ReferenceCatalog,
  ability: AbilityRow,
  casterSide: CombatSide,
  battle: CombatBattle,
  tiles?: CombatTile[],
  teleportUnitId?: string | null,
): string[] {
  const stats = asRecord(ability.stats)
  // Shadow Step phase 2: empty hexes the chosen unit can fit on.
  if (asFlag(stats?.self_teleport) && teleportUnitId && tiles && tiles.length > 0) {
    const mover = battle.stacks.find((row) => row.id === teleportUnitId)
    const unit = mover ? unitById(catalog, mover.unitId) : null
    if (!mover || !unit || mover.qty <= 0 || isHeroStack(mover)) {
      return []
    }
    const fromKey = occupancyKey(mover.q, mover.r)
    return landableHexes(battle, catalog, tiles, mover, unit)
      .filter((hex) => occupancyKey(hex.q, hex.r) !== fromKey)
      .map((hex) => occupancyKey(hex.q, hex.r))
  }
  // Explosive Trap-style: any unoccupied standable hex on the whole board.
  // Do NOT use radius_stat_div here — that key is effect-only for traps.
  if (asFlag(stats?.targets_empty_hexes) && tiles && tiles.length > 0) {
    const occupied = occupiedHexes(battle.stacks, catalog)
    const keys: string[] = []
    for (const tile of tiles) {
      const key = occupancyKey(tile.q, tile.r)
      if (occupied.has(key)) {
        continue
      }
      if (!combatCanLandOn(tile, 'ground')) {
        continue
      }
      keys.push(key)
    }
    return keys
  }
  const parsed = parseTarget(catalog, ability)
  if (parsed.spread === 'all') {
    return []
  }
  if (parsed.spread === 'aoe' && tiles && tiles.length > 0) {
    return tiles.map((tile) => occupancyKey(tile.q, tile.r))
  }
  const requiredTag = asFinite(stats?.target_tag_required)
  const keys: string[] = []
  for (const stack of livingCreatures(battle, catalog)) {
    if (!matchesGroup(stack, casterSide, parsed.group)) {
      continue
    }
    if (isVanished(stack, catalog)) {
      continue
    }
    if (
      requiredTag != null &&
      requiredTag > 0 &&
      !unitHasTag(unitById(catalog, stack.unitId), requiredTag)
    ) {
      continue
    }
    for (const hex of stackFootprint(stack, catalog)) {
      keys.push(occupancyKey(hex.q, hex.r))
    }
  }
  // Resurrection: own-side tombstones only (never enemy/ally corpses).
  if (isResurrectionStats(stats)) {
    keys.push(
      ...tombstoneHexKeys(battle, casterSide, catalog, requiredTag ?? null),
    )
  }
  return keys
}

function isResurrectionStats(
  stats: Record<string, unknown> | null | undefined,
): boolean {
  if (!stats) {
    return false
  }
  return (
    asFinite(stats.revive_pct_stat) != null &&
    asFinite(stats.revive_pct_min) != null &&
    asFinite(stats.revive_pct_max) != null
  )
}

export function abilityUsesLocalizedEmptyHexAim(
  ability: AbilityRow,
): boolean {
  return isUnlimitedEmptyHexPlacement(asRecord(ability.stats))
}

/** Barrier-style line placement: preview the resolved line, not all empty hexes. */
export function abilityUsesLinePlacementPreview(
  ability: AbilityRow,
): boolean {
  const stats = asRecord(ability.stats)
  return isBarrierStats(stats) || isWildfireStats(stats)
}

export function abilityIsBarrierPlacement(ability: AbilityRow): boolean {
  return isBarrierStats(asRecord(ability.stats))
}

function isUnlimitedEmptyHexPlacement(
  stats: Record<string, unknown> | null | undefined,
): boolean {
  if (!stats) {
    return false
  }
  return (
    asFlag(stats.targets_empty_hexes) && asFinite(stats.ground_effect_id) != null
  )
}

/** Explosion / effect radius for trap preview — uses Strength for Energy casts. */
function groundEffectPreviewRadius(
  stats: Record<string, unknown>,
  caster: Hero | null | undefined,
  catalog: ReferenceCatalog | null | undefined,
  ability?: AbilityRow | null,
): number {
  const div = asFinite(stats.radius_stat_div)
  if (div == null || div <= 0 || !caster || !catalog) {
    return Math.max(0, Math.floor(asFinite(stats.radius) ?? 0))
  }
  const resourceId = ability?.resource_id ?? ENERGY_RESOURCE_ID
  const raw = casterStat(catalog, caster, resourceId)
  return Math.max(0, Math.floor(raw / div))
}

/**
 * Red overlay while aiming. Single = valid stacks. AoE = the shape around
 * the hovered hex (plus valid stacks so friends stay visible for `friend_*`).
 * Optional `caster` supplies intel for `radius_stat_div` preview.
 *
 * Explosive Trap: unlimited empty-hex *placement range*, but the red preview
 * is only the localized explosion disk (STR / radius_stat_div) — never the
 * whole board of valid tiles.
 */
function isBarrierStats(
  stats: Record<string, unknown> | null | undefined,
): boolean {
  if (!stats) {
    return false
  }
  return (
    asFinite(stats.ground_effect_id) != null &&
    asFinite(stats.line_length_stat_div) != null
  )
}

function isWildfireStats(
  stats: Record<string, unknown> | null | undefined,
): boolean {
  if (!stats) {
    return false
  }
  return (
    asFinite(stats.ground_effect_id) != null &&
    asFlag(stats.line_from_caster_to_target)
  )
}

function isFireballStats(
  stats: Record<string, unknown> | null | undefined,
): boolean {
  if (!stats) {
    return false
  }
  return (
    asFinite(stats.fire_drop_chance_pct) != null ||
    asFinite(stats.fire_radius_stat_div) != null
  )
}

function isMeteorStats(
  stats: Record<string, unknown> | null | undefined,
): boolean {
  if (!stats) {
    return false
  }
  return (
    asFlag(stats.drops_fire_on_hit) ||
    (asFlag(stats.targets_hexes) && asFlag(stats.avoids_friendly_hexes))
  )
}

/** Smoke/Trap-style: place zone only — not hybrid Fireball/Meteor/Wildfire. */
function isPlaceOnlyGroundEffect(
  stats: Record<string, unknown> | null | undefined,
): boolean {
  if (!stats || asFinite(stats.ground_effect_id) == null) {
    return false
  }
  if (isWildfireStats(stats) || isFireballStats(stats) || isMeteorStats(stats)) {
    return false
  }
  if (asFinite(stats.int_dmg) != null || asFinite(stats.str_dmg) != null) {
    return false
  }
  if (asFlag(stats.targets_hexes)) {
    return false
  }
  return true
}

function heroCasterHex(
  battle: CombatBattle,
  casterSide: CombatSide,
): Axial | null {
  const hero = battle.stacks.find(
    (row) => isHeroStack(row) && row.side === casterSide && row.qty > 0,
  )
  return hero ? { q: hero.q, r: hero.r } : null
}

export function abilityAimImpactKeys(
  catalog: ReferenceCatalog,
  ability: AbilityRow,
  casterSide: CombatSide,
  battle: CombatBattle,
  tiles: CombatTile[],
  hover: Axial,
  caster?: Hero | null,
  lineDir?: Axial | null,
  lineAnchor?: Axial | null,
): string[] {
  const parsed = parseTarget(catalog, ability)
  const valid = abilityValidHexKeys(catalog, ability, casterSide, battle, tiles)
  const stats = asRecord(ability.stats)
  const resourceId = ability.resource_id ?? MANA_RESOURCE_ID
  if (stats && isBarrierStats(stats) && caster) {
    const lengthDiv = asFinite(stats.line_length_stat_div) ?? 5
    const length = Math.max(
      1,
      Math.floor(casterStat(catalog, caster, resourceId) / lengthDiv),
    )
    if (!lineAnchor) {
      const hoverKey = occupancyKey(hover.q, hover.r)
      if (!valid.includes(hoverKey)) {
        return []
      }
      return [hoverKey]
    }
    const centerKey = occupancyKey(lineAnchor.q, lineAnchor.r)
    if (!valid.includes(centerKey)) {
      return []
    }
    const dir =
      lineDir ?? barrierAxisFromPointer(lineAnchor, hover)
    const occupied = occupiedHexes(battle.stacks, catalog)
    const line = barrierLineHexes(
      lineAnchor,
      length,
      dir,
      boardKeys(tiles),
      occupied,
      asFlag(stats.avoids_occupied_hexes),
    )
    return line.map((hex) => occupancyKey(hex.q, hex.r))
  }
  if (stats && isUnlimitedEmptyHexPlacement(stats)) {
    const hoverKey = occupancyKey(hover.q, hover.r)
    if (!valid.includes(hoverKey)) {
      return []
    }
    const radius = groundEffectPreviewRadius(stats, caster, catalog, ability)
    const keys: string[] = []
    for (const tile of tiles) {
      if (hexDistance(hover, { q: tile.q, r: tile.r }) <= radius) {
        keys.push(occupancyKey(tile.q, tile.r))
      }
    }
    return keys
  }
  // Wildfire: caster→target line preview (stops at aim; excludes hero origin).
  if (stats && isWildfireStats(stats)) {
    const hoverKey = occupancyKey(hover.q, hover.r)
    if (!valid.includes(hoverKey)) {
      return []
    }
    const from = heroCasterHex(battle, casterSide)
    if (!from) {
      return []
    }
    const board = boardKeys(tiles)
    const blocked = new Set(
      tiles
        .filter((tile) => tile.blocksLos)
        .map((tile) => occupancyKey(tile.q, tile.r)),
    )
    for (const key of liveWallLosKeys(battle.stacks, catalog, tiles)) {
      blocked.add(key)
    }
    // Same path as placement: chargeLine-style stop at target (Pangolin precedent).
    return chargeLineHexes(from, hover, board)
      .filter((hex) => !blocked.has(occupancyKey(hex.q, hex.r)))
      .map((hex) => occupancyKey(hex.q, hex.r))
  }
  if (stats && isInstantPulse(stats) && shapeFromStats(stats) === 'pulse') {
    const occupant =
      stackOccupyingHex(battle.stacks, hover.q, hover.r, catalog) ??
      battle.stacks.find((row) => row.q === hover.q && row.r === hover.r) ??
      null
    if (
      occupant &&
      valid.includes(occupancyKey(occupant.q, occupant.r))
    ) {
      const spec = shapeSpecFromStats(
        stats,
        parsed.spread,
        caster,
        catalog,
        resourceId,
      )
      const hexes = geometricHexes(
        spec,
        { q: occupant.q, r: occupant.r },
        { q: occupant.q, r: occupant.r },
        battle,
        boardKeys(tiles),
        occupant.side,
        tiles,
        catalog,
      )
      return [...new Set(hexes.map((hex) => occupancyKey(hex.q, hex.r)))]
    }
    return valid
  }
  if (parsed.spread !== 'aoe') {
    if (
      stats &&
      caster &&
      (shapeFromStats(stats) === 'cleave' || shapeFromStats(stats) === 'breath')
    ) {
      const hoverKey = occupancyKey(hover.q, hover.r)
      if (!valid.includes(hoverKey)) {
        return []
      }
      const spec = shapeSpecFromStats(
        stats,
        parsed.spread,
        caster,
        catalog,
        resourceId,
      )
      const from = heroCasterHex(battle, casterSide) ?? hover
      const hexes = geometricHexes(
        spec,
        from,
        hover,
        battle,
        boardKeys(tiles),
        casterSide,
        tiles,
        catalog,
      )
      return [...new Set(hexes.map((hex) => occupancyKey(hex.q, hex.r)))]
    }
    return valid
  }
  if (!stats) {
    return []
  }
  const spec = shapeSpecFromStats(
    stats,
    parsed.spread,
    caster,
    catalog,
    resourceId,
  )
  if (spec.radius <= 0) {
    return []
  }
  const hexes = geometricHexes(
    spec,
    hover,
    hover,
    battle,
    boardKeys(tiles),
    casterSide,
    tiles,
    catalog,
  )
  return [...new Set(hexes.map((hex) => occupancyKey(hex.q, hex.r)))]
}

/** Omit hexes whose sole occupant is a terrain_los_blocker fixture (damage/buff previews). */
export function filterAbilityAimImpactKeys(
  catalog: ReferenceCatalog,
  ability: AbilityRow,
  battle: CombatBattle,
  keys: string[],
): string[] {
  const stats = asRecord(ability.stats)
  if (!stats) {
    return keys
  }
  if (isPlaceOnlyGroundEffect(stats)) {
    return keys
  }
  if (isBarrierStats(stats)) {
    return keys
  }
  if (isUnlimitedEmptyHexPlacement(stats)) {
    return keys
  }
  if (asFlag(stats.targets_empty_hexes) || stats.clears_terrain === true) {
    return keys
  }
  if (isIceShardStats(stats) || isRadiusTerrainDropStats(stats)) {
    return keys
  }
  return aimKeysExcludingTerrainBlockerOccupants(keys, battle, catalog)
}

function matchesGroup(
  stack: CombatStack,
  casterSide: CombatSide,
  group: TargetGroup,
): boolean {
  if (group === 'either') {
    return true
  }
  if (group === 'friend') {
    return stack.side === casterSide
  }
  return stack.side !== casterSide
}

function livingCreatures(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
): CombatStack[] {
  return battle.stacks.filter(
    (row) =>
      row.qty > 0 &&
      !row.indestructible &&
      isCreatureArmyUnit(unitById(catalog, row.unitId)) &&
      !isUntargetableStack(row, catalog) &&
      !isTerrainLosBlockerStack(row, catalog),
  )
}

function shapeFromStats(stats: Record<string, unknown>): AttackShapeKind {
  const raw = stats.shape
  if (typeof raw !== 'string' || !raw.trim()) {
    return 'single'
  }
  return parseAttackShape(raw)
}

function shapeSpecFromStats(
  stats: Record<string, unknown>,
  spread?: TargetSpread,
  caster?: Hero | null,
  catalog?: ReferenceCatalog | null,
  resourceId: number = MANA_RESOURCE_ID,
): UnitCombatAbilities {
  const shape = shapeFromStats(stats)
  const aoeWholeField = spread === 'aoe' && shape === 'single'
  // Explosive Trap keeps radius_stat_div for detonation only — never placement.
  const radiusDiv =
    asFinite(stats.ground_effect_id) != null && asFlag(stats.targets_empty_hexes)
      ? null
      : asFinite(stats.radius_stat_div)
  let radius: number
  if (radiusDiv != null && radiusDiv > 0 && caster && catalog) {
    const raw = casterStat(catalog, caster, resourceId)
    radius = Math.max(0, Math.floor(raw / radiusDiv))
  } else {
    radius = Math.max(
      1,
      Math.floor(asFinite(stats.radius) ?? (aoeWholeField ? 99 : 1)),
    )
  }
  return {
    ...DEFAULT_UNIT_ABILITIES,
    shape: aoeWholeField || spread === 'aoe' ? 'aoe' : shape,
    radius,
    jumps: Math.max(1, Math.floor(asFinite(stats.jumps) ?? 1)),
    falloff: Math.max(0, Math.floor(asFinite(stats.falloff) ?? 0)),
    targets: Math.max(1, Math.floor(asFinite(stats.targets) ?? 1)),
    rows: Math.max(1, Math.floor(asFinite(stats.rows) ?? 2)),
  }
}

function dummyCaster(
  side: CombatSide,
  hex: Axial,
): CombatStack {
  return {
    id: 'hero-cast',
    side,
    slot: 0,
    unitId: 0,
    qty: 1,
    topHealth: 1,
    startingQty: 1,
    q: hex.q,
    r: hex.r,
    hasActedThisRound: false,
    retaliationsLeft: 0,
  }
}

function collectTargets(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  tiles: CombatTile[],
  casterSide: CombatSide,
  ability: AbilityRow,
  stats: Record<string, unknown>,
  aim: { targetId: string | null; hex: Axial },
  group: TargetGroup,
  spread: TargetSpread,
  caster?: Hero | null,
): CombatStack[] {
  // Place-only ground effects (Smoke/Trap/etc.) must not collect living
  // targets — their numbers live on the zone. Hybrids like Fireball keep
  // ground_effect_id for the Fire drop but still need the aimed stack for
  // int_dmg / str_dmg.
  if (isPlaceOnlyGroundEffect(stats)) {
    return []
  }
  const requiredTag = asFinite(stats.target_tag_required)
  const living = livingCreatures(battle, catalog).filter((row) => {
    if (!matchesGroup(row, casterSide, group)) {
      return false
    }
    if (
      requiredTag != null &&
      requiredTag > 0 &&
      !unitHasTag(unitById(catalog, row.unitId), requiredTag)
    ) {
      return false
    }
    return true
  })
  if (spread === 'all') {
    return living
  }
  const aimed =
    (aim.targetId
      ? battle.stacks.find((row) => row.id === aim.targetId)
      : null) ??
    stackOccupyingHex(battle.stacks, aim.hex.q, aim.hex.r, catalog) ??
    battle.stacks.find((row) => row.q === aim.hex.q && row.r === aim.hex.r) ??
    null
  if (spread === 'single') {
    const shape = shapeFromStats(stats)
    // Cleave / breath / chain expand from the hero even with enemy_single aim.
    if (shape !== 'cleave' && shape !== 'breath' && shape !== 'chain') {
      if (
        aimed &&
        aimed.qty > 0 &&
        matchesGroup(aimed, casterSide, group) &&
        !aimed.indestructible &&
        !isUntargetableStack(aimed, catalog) &&
        !isVanished(aimed, catalog)
      ) {
        return [aimed]
      }
      return []
    }
  }
  const spec = abilityCastShapeSpec(catalog, ability, caster)
  const casterHex =
    heroCasterHex(battle, casterSide) ?? aim.hex
  const origin = dummyCaster(casterSide, casterHex)
  // Ground AOE (incl. multi-in-radius like Earth Spikes): disk around aim hex.
  if (spread === 'aoe') {
    const hexes = geometricHexes(
      spec,
      { q: origin.q, r: origin.r },
      aim.hex,
      battle,
      boardKeys(tiles),
      casterSide,
      tiles,
      catalog,
    )
    const hits: CombatStack[] = []
    const seen = new Set<string>()
    for (const hex of hexes) {
      const stack =
        stackOccupyingHex(battle.stacks, hex.q, hex.r, catalog) ??
        battle.stacks.find((row) => row.q === hex.q && row.r === hex.r) ??
        null
      if (
        !stack ||
        seen.has(stack.id) ||
        !living.some((row) => row.id === stack.id)
      ) {
        continue
      }
      seen.add(stack.id)
      hits.push(stack)
    }
    return hits
  }
  if (spec.shape === 'chain' || spec.shape === 'multi' || spec.shape === 'rain') {
    const hits = resolveShapeHits(
      origin,
      aim.hex,
      aimed,
      battle,
      catalog,
      tiles,
      Math.random,
      {
        shape: spec.shape,
        jumps: spec.jumps,
        falloff: spec.falloff,
        targets: spec.targets,
        radius: spec.radius,
        rows: spec.rows,
      },
      false,
      { allowRepeatTarget: asFlag(stats.allow_repeat_target) },
    )
    return uniqueStacks(hits, living)
  }
  const hexes = geometricHexes(
    spec,
    { q: origin.q, r: origin.r },
    aim.hex,
    battle,
    boardKeys(tiles),
    casterSide,
    tiles,
    catalog,
  )
  const hits: CombatStack[] = []
  const seen = new Set<string>()
  for (const hex of hexes) {
    const stack =
      stackOccupyingHex(battle.stacks, hex.q, hex.r, catalog) ??
      battle.stacks.find((row) => row.q === hex.q && row.r === hex.r) ??
      null
    if (
      !stack ||
      seen.has(stack.id) ||
      !living.some((row) => row.id === stack.id)
    ) {
      continue
    }
    seen.add(stack.id)
    hits.push(stack)
  }
  return hits
}

function pulseEnemyStacks(
  source: CombatStack,
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  tiles: CombatTile[],
  stats: Record<string, unknown>,
): CombatStack[] {
  const spec = shapeSpecFromStats(stats)
  const hexes = geometricHexes(
    spec,
    { q: source.q, r: source.r },
    { q: source.q, r: source.r },
    battle,
    boardKeys(tiles),
    source.side,
    tiles,
    catalog,
  )
  const living = new Set(
    livingCreatures(battle, catalog)
      .filter((row) => row.side !== source.side)
      .map((row) => row.id),
  )
  const hits: CombatStack[] = []
  const seen = new Set<string>()
  for (const hex of hexes) {
    const stack =
      stackOccupyingHex(battle.stacks, hex.q, hex.r, catalog) ??
      battle.stacks.find((row) => row.q === hex.q && row.r === hex.r) ??
      null
    if (
      !stack ||
      stack.id === source.id ||
      seen.has(stack.id) ||
      !living.has(stack.id)
    ) {
      continue
    }
    seen.add(stack.id)
    hits.push(stack)
  }
  return hits
}

function uniqueStacks(
  hits: ShapeHit[],
  allowed: CombatStack[],
): CombatStack[] {
  const allow = new Set(allowed.map((row) => row.id))
  const out: CombatStack[] = []
  const seen = new Set<string>()
  for (const hit of hits) {
    const stack = hit.stack
    if (!stack || seen.has(stack.id) || !allow.has(stack.id)) {
      continue
    }
    seen.add(stack.id)
    out.push(stack)
  }
  return out
}

function rawAbilityDamage(
  stats: Record<string, unknown>,
  catalog: ReferenceCatalog,
  caster: Hero,
  random: () => number = Math.random,
): number | null {
  const flat = asFinite(stats.flat_dmg)
  if (flat != null) {
    return Math.max(0, Math.floor(flat))
  }
  const str = asFinite(stats.str_dmg)
  if (str != null) {
    const n = Math.floor(str * casterStat(catalog, caster, ENERGY_RESOURCE_ID))
    return Math.max(0, n)
  }
  const intel = asFinite(stats.int_dmg)
  if (intel != null) {
    const n = Math.floor(intel * casterStat(catalog, caster, MANA_RESOURCE_ID))
    return Math.max(0, n)
  }
  // Same roll as unit basic attacks, sourced from ability.stats min/max.
  const minD = asFinite(stats.min_dmg)
  const maxD = asFinite(stats.max_dmg)
  if (minD != null || maxD != null) {
    const lo = Math.floor(minD ?? maxD ?? 0)
    const hi = Math.floor(maxD ?? minD ?? 0)
    return Math.max(0, rollAttackDamage(1, lo, hi, random))
  }
  return null
}

function abilityUsesDamageRoll(stats: Record<string, unknown>): boolean {
  return asFinite(stats.min_dmg) != null || asFinite(stats.max_dmg) != null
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

function emptyMitigation(): CombatMitigationPct {
  return { defense: 0, resistance: 0 }
}

function addOutput(
  current: CombatOutputMods | undefined,
  patch: Partial<CombatOutputMods>,
): CombatOutputMods {
  const next = { ...(current ?? emptyOutput()) }
  for (const key of Object.keys(patch) as (keyof CombatOutputMods)[]) {
    const extra = patch[key]
    if (extra) {
      next[key] += extra
    }
  }
  return next
}

function addMitigation(
  current: CombatMitigationPct | undefined,
  patch: Partial<CombatMitigationPct>,
): CombatMitigationPct {
  const next = { ...(current ?? emptyMitigation()) }
  if (patch.defense) {
    next.defense += patch.defense
  }
  if (patch.resistance) {
    next.resistance += patch.resistance
  }
  return next
}

function signedMagnitude(
  ability: AbilityRow,
  n: number,
): number {
  const mag = Math.abs(n)
  if (ability.ability_type_id === ABILITY_TYPE_DEBUFF) {
    return -mag
  }
  return mag
}

function scaledN(
  stats: Record<string, unknown>,
  key: string,
  catalog: ReferenceCatalog,
  caster: Hero,
  ability: AbilityRow,
  mode: 'stat' | 'flat',
): number | null {
  const n = asFinite(stats[key])
  if (n == null) {
    return null
  }
  const mag = mode === 'stat' ? n * casterStat(catalog, caster, ability.resource_id) : n
  return signedMagnitude(ability, mag)
}

function applyOutputAndMitigationKeys(
  stats: Record<string, unknown>,
  ability: AbilityRow,
  catalog: ReferenceCatalog,
  caster: Hero,
  target: CombatStack,
): { stack: CombatStack; notes: string[] } {
  let stack = target
  const notes: string[] = []
  const immune = hasDebuffImmunity(target)
  for (const key of Object.keys(stats)) {
    const output = OUTPUT_KEY.exec(key)
    if (output) {
      const kind = output[1] as 'physical' | 'magic'
      const part = output[2] as 'total' | 'min' | 'max'
      const mode = output[3] as 'stat' | 'flat'
      const signed = scaledN(stats, key, catalog, caster, ability, mode)
      if (signed == null || signed === 0) {
        continue
      }
      if (immune && signed < 0) {
        notes.push(
          `${stackName(catalog, target)} immune to damage debuff (Iron Will)`,
        )
        continue
      }
      const field =
        kind === 'magic'
          ? part === 'min'
            ? 'magicMin'
            : part === 'max'
              ? 'magicMax'
              : 'magicTotal'
          : part === 'min'
            ? 'physicalMin'
            : part === 'max'
              ? 'physicalMax'
              : 'physicalTotal'
      stack = {
        ...stack,
        outputMods: addOutput(stack.outputMods, { [field]: signed }),
      }
      const word = signed < 0 ? 'debuff' : 'buff'
      notes.push(
        `${stackName(catalog, target)} ${word}: ${kind} ${part} ${signed}%`,
      )
      continue
    }
    const mit = MITIGATION_KEY.exec(key)
    if (mit) {
      const stat = mit[1] as 'defense' | 'resistance'
      const mode = mit[2] as 'stat' | 'flat'
      const signed = scaledN(stats, key, catalog, caster, ability, mode)
      if (signed == null || signed === 0) {
        continue
      }
      if (immune && signed < 0) {
        notes.push(
          `${stackName(catalog, target)} immune to ${stat} debuff (Iron Will)`,
        )
        continue
      }
      const pct = signed
      stack = {
        ...stack,
        mitigationPct: addMitigation(stack.mitigationPct, { [stat]: pct }),
      }
      notes.push(
        `${stackName(catalog, target)} ${pct < 0 ? 'debuff' : 'buff'}: ${pct}% unit ${stat}`,
      )
    }
  }
  return { stack, notes }
}

function stackName(catalog: ReferenceCatalog, stack: CombatStack): string {
  return combatStackDisplayName(catalog, stack)
}

function outputField(
  kind: 'physical' | 'magic',
  part: 'total' | 'min' | 'max',
): keyof CombatOutputMods {
  if (kind === 'magic') {
    return part === 'min' ? 'magicMin' : part === 'max' ? 'magicMax' : 'magicTotal'
  }
  return part === 'min' ? 'physicalMin' : part === 'max' ? 'physicalMax' : 'physicalTotal'
}

function timedSpeedBuffRounds(
  stats: Record<string, unknown>,
  catalog: ReferenceCatalog,
  caster: Hero,
  ability: AbilityRow,
): number | null {
  const durationDiv = statDiv(stats, 'duration_stat_div')
  if (durationDiv != null && durationDiv > 0) {
    const rounds = Math.floor(
      casterStat(catalog, caster, ability.resource_id) / durationDiv,
    )
    return rounds > 0 ? rounds : null
  }
  const flat = asFinite(stats.duration)
  if (flat != null && flat > 0) {
    return Math.floor(flat)
  }
  return null
}

function mergeTimedSpeedBoost(
  stack: CombatStack,
  casterSide: CombatSide,
  signed: number,
  rounds: number,
): CombatStack {
  const prev = stack.speedBoost
  const amount =
    prev != null && prev.amount > 0 && signed > 0 ? prev.amount : signed
  return {
    ...stack,
    speedMod: undefined,
    speedBoost: {
      amount,
      roundsLeft: rounds,
      casterSide,
    },
  }
}

function applyRollAndSpeedKeys(
  stats: Record<string, unknown>,
  ability: AbilityRow,
  catalog: ReferenceCatalog,
  caster: Hero,
  target: CombatStack,
  random: () => number,
  casterSide: CombatSide,
): { stack: CombatStack; notes: string[] } {
  let stack = target
  const notes: string[] = []
  const immune = hasDebuffImmunity(target)
  const intel = casterStat(catalog, caster, MANA_RESOURCE_ID)
  for (const key of Object.keys(stats)) {
    const rollMin = ROLL_MIN_KEY.exec(key)
    if (rollMin) {
      const kind = rollMin[1] as 'physical' | 'magic'
      const part = rollMin[2] as 'total' | 'min' | 'max'
      const maxKey = `${kind}_dmg_${part}_roll_max_stat`
      const lo = Math.floor(asFinite(stats[key]) ?? 1)
      const hi = Math.floor((asFinite(stats[maxKey]) ?? lo) + intel)
      const span = Math.max(0, hi - lo)
      const rolled = lo + Math.floor(random() * (span + 1))
      const signed = signedMagnitude(ability, rolled)
      if (signed === 0) {
        continue
      }
      if (immune && signed < 0) {
        notes.push(
          `${stackName(catalog, target)} immune to damage debuff (Iron Will)`,
        )
        continue
      }
      const field = outputField(kind, part)
      stack = {
        ...stack,
        outputMods: addOutput(stack.outputMods, { [field]: signed }),
      }
      notes.push(
        `${stackName(catalog, target)} ${signed < 0 ? 'debuff' : 'buff'}: ${kind} ${part} ${signed}% (rolled)`,
      )
      continue
    }
    const speedDiv = SPEED_DIV_KEY.exec(key)
    if (speedDiv) {
      const div = asFinite(stats[key])
      if (div == null || div <= 0) {
        continue
      }
      const scale = casterStat(catalog, caster, ability.resource_id)
      const amt = Math.max(0, Math.floor(scale / div))
      if (amt === 0) {
        continue
      }
      const signed = speedDiv[1] === 'debuff' ? -amt : amt
      if (immune && signed < 0) {
        notes.push(
          `${stackName(catalog, target)} immune to speed debuff (Iron Will)`,
        )
        continue
      }
      const uses = Math.max(0, Math.floor(asFinite(stats.uses) ?? 0))
      const durationRounds = timedSpeedBuffRounds(
        stats,
        catalog,
        caster,
        ability,
      )
      if (durationRounds != null && uses <= 0) {
        stack = mergeTimedSpeedBoost(stack, casterSide, signed, durationRounds)
        notes.push(
          `${stackName(catalog, target)} speed ${signed > 0 ? '+' : ''}${stack.speedBoost!.amount} (${durationRounds} round${durationRounds === 1 ? '' : 's'})`,
        )
      } else if (uses > 0) {
        stack = {
          ...stack,
          speedUses: { amount: signed, usesLeft: uses },
        }
        notes.push(
          `${stackName(catalog, target)} speed ${signed > 0 ? '+' : ''}${signed} (${uses} use${uses === 1 ? '' : 's'})`,
        )
      } else {
        stack = { ...stack, speedMod: (stack.speedMod ?? 0) + signed }
        notes.push(
          `${stackName(catalog, target)} speed ${signed > 0 ? '+' : ''}${signed}`,
        )
      }
      continue
    }
    const speedPct = SPEED_PCT_KEY.exec(key)
    if (speedPct) {
      const factor = asFinite(stats[key])
      if (factor == null || factor <= 0) {
        continue
      }
      const scale = casterStat(catalog, caster, ability.resource_id)
      const pct = Math.max(0, Math.floor(scale * factor))
      if (pct === 0) {
        continue
      }
      const live = stackCombatSpeed(stack, catalog) ?? 0
      let cut = Math.max(0, Math.floor((live * pct) / 100))
      if (cut === 0 && pct > 0 && live > 0) {
        cut = 1
      }
      if (cut === 0) {
        continue
      }
      const signed = speedPct[1] === 'debuff' ? -cut : cut
      if (immune && signed < 0) {
        notes.push(
          `${stackName(catalog, target)} immune to speed debuff (Iron Will)`,
        )
        continue
      }
      stack = { ...stack, speedMod: (stack.speedMod ?? 0) + signed }
      notes.push(
        `${stackName(catalog, target)} speed ${signed > 0 ? '+' : ''}${signed} (${pct}% of ${live})`,
      )
    }
  }
  return { stack, notes }
}

function applyDeltaAllStats(
  stats: Record<string, unknown>,
  catalog: ReferenceCatalog,
  caster: Hero,
  casterSide: CombatSide,
  target: CombatStack,
): { stack: CombatStack; notes: string[] } {
  const factor = asFinite(stats.delta_all_stats_stat)
  if (factor == null) {
    return { stack: target, notes: [] }
  }
  const intel = casterStat(catalog, caster, MANA_RESOURCE_ID)
  const mag = Math.max(1, Math.floor(intel * factor))
  const signed = target.side === casterSide ? mag : -mag
  if (hasDebuffImmunity(target) && signed < 0) {
    return {
      stack: target,
      notes: [
        `${stackName(catalog, target)} immune to stat debuff (Iron Will)`,
      ],
    }
  }
  return {
    stack: { ...target, statFlat: addStatFlat(target.statFlat, signed) },
    notes: [
      `${stackName(catalog, target)} ${signed > 0 ? 'buff' : 'debuff'}: ${signed > 0 ? '+' : ''}${signed} speed, defense, resistance, min/max dmg, max range, and max HP`,
    ],
  }
}

/** Default: max(0, stat-10). `no_stat_threshold` is a per-ability exception. */
function scaledCasterStat(
  catalog: ReferenceCatalog,
  caster: Hero,
  ability: AbilityRow,
  stats: Record<string, unknown>,
): number {
  return scaledResourceStat(
    casterStat(catalog, caster, ability.resource_id),
    stats,
  )
}

function applyCritBonuses(
  stats: Record<string, unknown>,
  catalog: ReferenceCatalog,
  caster: Hero,
  ability: AbilityRow,
  target: CombatStack,
): { stack: CombatStack; notes: string[] } {
  const pctStat = asFinite(stats.crit_pct_flat_stat)
  const amtStat = asFinite(stats.crit_amt_flat_stat)
  if (pctStat == null && amtStat == null) {
    return { stack: target, notes: [] }
  }
  const base = scaledCasterStat(catalog, caster, ability, stats)
  const pctBonus = pctStat != null ? base * pctStat : 0
  const amtBonus = amtStat != null ? base * amtStat : 0
  const minBonus = asFinite(stats.min_crit_bonus_dmg)
  if (pctBonus === 0 && amtBonus === 0 && minBonus == null) {
    return { stack: target, notes: [] }
  }
  const notes: string[] = []
  let stack: CombatStack = {
    ...target,
    critPctBonus: (target.critPctBonus ?? 0) + pctBonus,
    critAmtBonus: (target.critAmtBonus ?? 0) + amtBonus,
  }
  if (minBonus != null) {
    stack = {
      ...stack,
      minCritBonusDmg: Math.max(stack.minCritBonusDmg ?? 1, minBonus),
    }
  }
  if (pctBonus !== 0) {
    notes.push(
      `${stackName(catalog, target)} buff: +${formatStatBonus(pctBonus)}% crit chance`,
    )
  }
  if (amtBonus !== 0) {
    notes.push(
      `${stackName(catalog, target)} buff: +${formatStatBonus(amtBonus)}% crit damage`,
    )
  }
  return { stack, notes }
}

function applyChargeRush(
  stats: Record<string, unknown>,
  catalog: ReferenceCatalog,
  caster: Hero,
  ability: AbilityRow,
  target: CombatStack,
  actingId: string | undefined,
): { stack: CombatStack; notes: string[] } {
  if (!isChargeStats(stats)) {
    return { stack: target, notes: [] }
  }
  const uses = Math.max(1, Math.floor(asFinite(stats.uses) ?? 1))
  const raw = scaledCasterStat(catalog, caster, ability, stats)
  const coefficient = chargeCoefficient(stats, raw)
  if (coefficient <= 0) {
    return { stack: target, notes: [] }
  }
  const now =
    actingId === target.id && target.hasActedThisRound !== true
  return {
    stack: {
      ...target,
      chargeRush: {
        usesLeft: uses,
        coefficient,
        guaranteedHit: stats.guaranteed_hit === true,
        guaranteedMaxDmg: stats.guaranteed_max_dmg === true,
      },
    },
    notes: [
      now
        ? `${stackName(catalog, target)} Furious Rush this turn (×${formatStatBonus(coefficient)})`
        : `${stackName(catalog, target)} Furious Rush on next turn (×${formatStatBonus(coefficient)})`,
    ],
  }
}

function applyPrecisionTraits(
  stats: Record<string, unknown>,
  catalog: ReferenceCatalog,
  caster: Hero,
  ability: AbilityRow,
  target: CombatStack,
  casterSide: CombatSide,
): { stack: CombatStack; notes: string[] } {
  let stack = target
  const notes: string[] = []
  if (stats.disable_min_range_penalty === true) {
    stack = { ...stack, ignoreMinRangePenalty: true }
    notes.push(`${stackName(catalog, target)} ignores min-range penalty`)
  }
  if (stats.guarantees_miss_next_physical_hit === true) {
    const uses = Math.max(1, Math.floor(asFinite(stats.uses) ?? 1))
    stack = {
      ...stack,
      parryPhysicalUses: (stack.parryPhysicalUses ?? 0) + uses,
      parryIgnoresRetaliation:
        stats.ignores_retaliation === true || stack.parryIgnoresRetaliation,
    }
    notes.push(
      `${stackName(catalog, target)} will parry the next physical hit`,
    )
  }
  if (asFlag(stats.condition_immunity)) {
    const uses = Math.max(1, Math.floor(asFinite(stats.uses) ?? 1))
    stack = {
      ...stack,
      conditionImmunityUsesLeft: (stack.conditionImmunityUsesLeft ?? 0) + uses,
    }
    notes.push(
      `${stackName(catalog, target)} Hyper Focus (${uses} condition block${uses === 1 ? '' : 's'})`,
    )
  }
  const barragePct = barrageSecondAttackPct(
    scaledCasterStat(catalog, caster, ability, stats),
    stats,
  )
  if (barragePct != null && barragePct > 0) {
    const pct = barragePct
    const usesDiv = statDiv(stats, 'uses_stat_div')
    const uses =
      usesDiv != null
        ? Math.floor(casterStat(catalog, caster, ability.resource_id) / usesDiv)
        : null
    if (pct > 0 && (uses == null || uses > 0)) {
      stack = {
        ...stack,
        barragePct: pct,
        barrageUsesLeft: uses ?? undefined,
      }
      notes.push(
        uses != null
          ? `${stackName(catalog, target)} barrage: second attack at ${pct}% (${uses} this battle)`
          : `${stackName(catalog, target)} barrage: second attack at ${pct}%`,
      )
    }
  }
  const evadePct = asFinite(stats.evasion_pct)
  const durationDiv = statDiv(stats, 'duration_stat_div')
  if (evadePct != null && evadePct > 0 && durationDiv != null) {
    const rounds = Math.floor(
      casterStat(catalog, caster, ability.resource_id) / durationDiv,
    )
    if (rounds > 0) {
      stack = {
        ...stack,
        evasion: {
          pct: evadePct,
          roundsLeft: rounds,
          casterSide,
        },
      }
      notes.push(
        `${stackName(catalog, target)} camouflaged (${Math.floor(evadePct)}% evade, ${rounds} round${rounds === 1 ? '' : 's'})`,
      )
    }
  }
  if (stats.forces_max_dmg_on_target === true) {
    if (hasDebuffImmunity(stack)) {
      notes.push(`${stackName(catalog, target)} immune to mark (Iron Will)`)
    } else {
      const hits = casterAbilityHitCount(catalog, caster, ability, stats)
      if (hits != null) {
        stack = { ...stack, markHitsLeft: hits }
        notes.push(
          `${stackName(catalog, target)} marked (${hits} max-dmg hit${hits === 1 ? '' : 's'})`,
        )
      }
    }
  }
  if (stats.forces_min_dmg_on_target === true || stats.prevents_critical === true) {
    if (hasDebuffImmunity(stack)) {
      notes.push(
        `${stackName(catalog, target)} immune to disarm/crit-lock (Iron Will)`,
      )
    } else {
      const durationDiv = statDiv(stats, 'duration_stat_div')
      if (durationDiv != null) {
        const rounds = Math.floor(
          casterStat(catalog, caster, ability.resource_id) / durationDiv,
        )
        if (rounds > 0) {
          if (stats.forces_min_dmg_on_target === true) {
            const physicalOnly =
              typeof stats.requires_dmg_type === 'string' &&
              stats.requires_dmg_type.toLowerCase() === 'physical'
            stack = {
              ...stack,
              disarm: {
                roundsLeft: rounds,
                physicalOnly,
                casterSide,
              },
            }
            notes.push(
              `${stackName(catalog, target)} disarmed (${rounds} round${rounds === 1 ? '' : 's'}${physicalOnly ? ', Physical only' : ''})`,
            )
          }
          if (stats.prevents_critical === true) {
            stack = {
              ...stack,
              preventsCriticalRoundsLeft: rounds,
            }
            notes.push(
              `${stackName(catalog, target)} cannot crit (${rounds} round${rounds === 1 ? '' : 's'})`,
            )
          }
        }
      }
    }
  }
  if (stats.grants_ignore_target_armor === true) {
    const durationDiv = statDiv(stats, 'duration_stat_div')
    const rounds =
      durationDiv != null
        ? Math.floor(
            casterStat(catalog, caster, ability.resource_id) / durationDiv,
          )
        : Math.max(0, Math.floor(asFinite(stats.duration) ?? 0))
    stack = {
      ...stack,
      ignoreTargetArmor: true,
      ignoreTargetArmorPhysicalOnly: stats.physical_only === true,
      ignoreTargetArmorRoundsLeft: rounds > 0 ? rounds : undefined,
    }
    notes.push(
      `${stackName(catalog, target)} ignores target armor${
        stats.physical_only === true ? ' (Physical)' : ''
      }${rounds > 0 ? ` (${rounds} round${rounds === 1 ? '' : 's'})` : ''}`,
    )
  }
  const reflectPct = asFinite(stats.reflect_pct)
  if (reflectPct != null && reflectPct > 0) {
    const hits = casterAbilityHitCount(catalog, caster, ability, stats)
    if (hits != null) {
      stack = {
        ...stack,
        reflect: {
          pct: reflectPct,
          hitsLeft: hits,
          physicalOnly: stats.reflects_physical_only === true,
        },
      }
      notes.push(
        `${stackName(catalog, target)} reflects ${Math.floor(reflectPct)}% (${hits} hit${hits === 1 ? '' : 's'}${
          stats.reflects_physical_only === true ? ', Physical' : ''
        })`,
      )
    }
  }
  if (
    stats.redirect_target === 'random_enemy' ||
    (typeof stats.redirects_dmg_type === 'string' &&
      stats.redirects_dmg_type.trim().toLowerCase() === 'magic')
  ) {
    const usesDiv = statDiv(stats, 'uses_stat_div')
    if (usesDiv != null && usesDiv > 0) {
      const uses = Math.floor(
        casterStat(catalog, caster, ability.resource_id) / usesDiv,
      )
      if (uses > 0) {
        stack = {
          ...stack,
          spellReflect: { usesLeft: uses },
        }
        notes.push(
          `${stackName(catalog, target)} Spell Reflect (${uses} use${uses === 1 ? '' : 's'})`,
        )
      }
    }
  }
  if (stats.reveals_enemy_stats === true) {
    stack = { ...stack, exposed: true }
    notes.push(`${stackName(catalog, target)} exposed`)
  }
  const chancePct =
    fervorChainChancePct(
      heroEffectiveStatsForHero(catalog, caster)
        .strength,
      stats,
    ) ?? 0
  if (chancePct > 0) {
    const rounds = Math.max(
      1,
      Math.floor(asFinite(stats.duration) ?? 3),
    )
    stack = {
      ...stack,
      fervor: {
        chancePct,
        roundsLeft: rounds,
        casterSide,
      },
    }
    notes.push(
      `${stackName(catalog, target)} fervor ${chancePct}% (${rounds} round${rounds === 1 ? '' : 's'})`,
    )
  }
  const retalPct = asFinite(stats.retaliation_dmg_pct)
  if (retalPct != null && retalPct > 0) {
    const usesDiv = statDiv(stats, 'uses_stat_div')
    const uses =
      usesDiv != null
        ? Math.floor(
            casterStat(catalog, caster, ability.resource_id) / usesDiv,
          )
        : Math.max(1, Math.floor(asFinite(stats.uses) ?? 1))
    if (uses > 0) {
      stack = {
        ...stack,
        battleCryRetaliation: { pct: retalPct, usesLeft: uses },
      }
      notes.push(
        `${stackName(catalog, target)} battle cry: retaliation ${Math.floor(retalPct)}% (${uses} use${uses === 1 ? '' : 's'})`,
      )
    }
  }
  if (
    stats.takes_dmg_source === 'attacker_min_dmg' &&
    asFlag(stats.ignores_mitigation)
  ) {
    const usesDiv = statDiv(stats, 'uses_stat_div')
    const uses =
      usesDiv != null
        ? Math.floor(
            casterStat(catalog, caster, ability.resource_id) / usesDiv,
          )
        : Math.max(1, Math.floor(asFinite(stats.uses) ?? 1))
    const pct = Math.max(0, Math.floor(asFinite(stats.dmg_taken_pct) ?? 50))
    if (uses > 0 && pct > 0) {
      stack = { ...stack, deflect: { pct, usesLeft: uses } }
      notes.push(
        `${stackName(catalog, target)} deflect ${pct}% of attacker min (${uses} use${uses === 1 ? '' : 's'})`,
      )
    }
  }
  if (asFlag(stats.second_attack_after_retaliation)) {
    const usesDiv = statDiv(stats, 'uses_stat_div')
    const uses =
      usesDiv != null
        ? Math.floor(
            casterStat(catalog, caster, ability.resource_id) / usesDiv,
          )
        : Math.max(1, Math.floor(asFinite(stats.uses) ?? 1))
    if (uses > 0) {
      stack = { ...stack, doubleTapUsesLeft: uses }
      notes.push(
        `${stackName(catalog, target)} double tap (${uses} use${uses === 1 ? '' : 's'})`,
      )
    }
  }
  if (asFlag(stats.retaliates_before_attack_resolves)) {
    const usesDiv = statDiv(stats, 'uses_stat_div')
    const uses =
      usesDiv != null
        ? Math.floor(
            casterStat(catalog, caster, ability.resource_id) / usesDiv,
          )
        : Math.max(1, Math.floor(asFinite(stats.uses) ?? 1))
    if (uses > 0) {
      stack = { ...stack, preemptiveStrikeUsesLeft: uses }
      notes.push(
        `${stackName(catalog, target)} preemptive strike (${uses} use${uses === 1 ? '' : 's'})`,
      )
    }
  }
  const speedFlatStat = asFinite(stats.speed_buff_flat_stat)
  if (speedFlatStat != null && speedFlatStat !== 0) {
    const heroSpeed = heroEffectiveStatsForHero(catalog, caster).speed
    const amount = Math.max(0, Math.floor(heroSpeed * speedFlatStat))
    const rounds =
      timedSpeedBuffRounds(stats, catalog, caster, ability) ??
      Math.max(1, Math.floor(asFinite(stats.duration) ?? 1))
    if (amount > 0 && rounds > 0) {
      stack = mergeTimedSpeedBoost(stack, casterSide, amount, rounds)
      notes.push(
        `${stackName(catalog, target)} speed +${stack.speedBoost!.amount} (${rounds} round${rounds === 1 ? '' : 's'})`,
      )
    }
  }
  const defMult = asFinite(stats.def_mult)
  if (defMult != null && defMult > 0) {
    const durationDiv = statDiv(stats, 'duration_stat_div')
    const rounds =
      durationDiv != null
        ? Math.floor(
            casterStat(catalog, caster, ability.resource_id) / durationDiv,
          )
        : Math.max(1, Math.floor(asFinite(stats.duration) ?? 1))
    if (rounds > 0) {
      stack = {
        ...stack,
        defenseMult: {
          mult: defMult,
          roundsLeft: rounds,
          casterSide,
        },
      }
      notes.push(
        `${stackName(catalog, target)} defense ×${defMult} (${rounds} round${rounds === 1 ? '' : 's'})`,
      )
    }
  }
  // Guard S7-10: flat Def += casterStat / def_bonus_stat_div for duration_stat_div rounds.
  const defBonusDiv = statDiv(stats, 'def_bonus_stat_div')
  if (defBonusDiv != null && defBonusDiv > 0) {
    const scale = casterStat(catalog, caster, ability.resource_id)
    const amount = Math.max(0, Math.floor(scale / defBonusDiv))
    const durationDiv = statDiv(stats, 'duration_stat_div')
    const rounds =
      durationDiv != null
        ? Math.max(0, Math.floor(scale / durationDiv))
        : Math.max(1, Math.floor(asFinite(stats.duration) ?? 1))
    if (amount > 0 && rounds > 0) {
      stack = {
        ...stack,
        defenseBonus: {
          amount,
          roundsLeft: rounds,
          casterSide,
        },
      }
      notes.push(
        `${stackName(catalog, target)} defense +${amount} (${rounds} round${rounds === 1 ? '' : 's'})`,
      )
    }
  }
  // Stoneskin S7-10: flat Res += casterStat / res_bonus_stat_div for duration_stat_div rounds.
  const resBonusDiv = statDiv(stats, 'res_bonus_stat_div')
  if (resBonusDiv != null && resBonusDiv > 0) {
    const scale = casterStat(catalog, caster, ability.resource_id)
    const amount = Math.max(0, Math.floor(scale / resBonusDiv))
    const durationDiv = statDiv(stats, 'duration_stat_div')
    const rounds =
      durationDiv != null
        ? Math.max(0, Math.floor(scale / durationDiv))
        : Math.max(1, Math.floor(asFinite(stats.duration) ?? 1))
    if (amount > 0 && rounds > 0) {
      stack = {
        ...stack,
        resistanceBonus: {
          amount,
          roundsLeft: rounds,
          casterSide,
        },
      }
      notes.push(
        `${stackName(catalog, target)} resistance +${amount} (${rounds} round${rounds === 1 ? '' : 's'})`,
      )
    }
  }
  // Shield Wall: STR-scaled Defense + Resistance multipliers (not Guard's flat def_mult).
  const defMultDiv = statDiv(stats, 'def_mult_stat_div')
  const resMultDiv = statDiv(stats, 'res_mult_stat_div')
  if (defMultDiv != null || resMultDiv != null) {
    const strength = casterStat(catalog, caster, ability.resource_id)
    const durationDiv = statDiv(stats, 'duration_stat_div')
    const rounds =
      durationDiv != null
        ? Math.max(0, Math.floor(strength / durationDiv))
        : Math.max(1, Math.floor(asFinite(stats.duration) ?? 1))
    if (rounds > 0) {
      if (defMultDiv != null) {
        const mult = Math.max(0, Math.floor(strength / defMultDiv))
        if (mult > 0) {
          stack = {
            ...stack,
            defenseMult: {
              mult,
              roundsLeft: rounds,
              casterSide,
            },
          }
          notes.push(
            `${stackName(catalog, target)} defense ×${mult} (${rounds} round${rounds === 1 ? '' : 's'})`,
          )
        }
      }
      if (resMultDiv != null) {
        const mult = Math.max(0, Math.floor(strength / resMultDiv))
        if (mult > 0) {
          stack = {
            ...stack,
            resistanceMult: {
              mult,
              roundsLeft: rounds,
              casterSide,
            },
          }
          notes.push(
            `${stackName(catalog, target)} resistance ×${mult} (${rounds} round${rounds === 1 ? '' : 's'})`,
          )
        }
      }
    }
  }
  // Immunity: source-less blanket zero damage for STR/hit_count_stat_div hits.
  // Distinct from Deflect (takes_dmg_source + dmg_taken_pct redirect).
  if (
    asFinite(stats.dmg_taken_pct) === 0 &&
    stats.takes_dmg_source == null &&
    statDiv(stats, 'hit_count_stat_div') != null
  ) {
    const hits = casterAbilityHitCount(catalog, caster, ability, stats)
    if (hits != null) {
      stack = {
        ...stack,
        immunityHitsLeft: hits,
        parryIgnoresRetaliation:
          stats.ignores_retaliation === true || stack.parryIgnoresRetaliation,
      }
      notes.push(
        `${stackName(catalog, target)} immune for ${hits} hit${hits === 1 ? '' : 's'}${
          stats.ignores_retaliation === true ? ' (no retaliation)' : ''
        }`,
      )
    }
  }
  return { stack, notes }
}

function applyStrengthSwing(
  stats: Record<string, unknown>,
  catalog: ReferenceCatalog,
  caster: Hero,
  target: CombatStack,
  casterSide: CombatSide,
): { stack: CombatStack; notes: string[] } {
  const dmgStat = asFinite(stats.dmg_buff_pct_stat)
  const defStat = asFinite(stats.def_debuff_pct_stat)
  const defDivisor = asFinite(stats.def_divisor)
  if (dmgStat == null && defStat == null && defDivisor == null) {
    return { stack: target, notes: [] }
  }
  const strength = heroEffectiveStatsForHero(catalog, caster).strength
  const over = Math.max(0, strength - STR_OVER_BASE)
  const durationDiv = statDiv(stats, 'duration_stat_div')
  const rounds =
    durationDiv != null
      ? Math.max(0, Math.floor(strength / durationDiv))
      : asFinite(stats.duration) != null
        ? Math.max(1, Math.floor(asFinite(stats.duration)!))
        : 0
  let stack = target
  const notes: string[] = []
  if (dmgStat != null) {
    const raw = over * dmgStat
    let pct = Math.max(0, Math.floor(raw))
    // Nonzero scaled % that floors to 0 still grants at least +1%.
    if (pct === 0 && raw > 0) {
      pct = 1
    }
    if (pct > 0) {
      if (rounds > 0) {
        stack = {
          ...stack,
          timedDamagePct: {
            pct,
            roundsLeft: rounds,
            casterSide,
          },
        }
        notes.push(
          `${stackName(catalog, target)} buff: +${pct}% damage (${rounds} round${rounds === 1 ? '' : 's'})`,
        )
      } else {
        stack = {
          ...stack,
          outputMods: addOutput(stack.outputMods, {
            physicalTotal: pct,
            magicTotal: pct,
          }),
        }
        notes.push(`${stackName(catalog, target)} buff: +${pct}% damage`)
      }
    }
  }
  // S7-10 Blood Lust: flat Def / def_divisor with floor (replaces % decay).
  if (defDivisor != null && defDivisor > 0) {
    const floor = Math.max(0, Math.floor(asFinite(stats.def_floor) ?? 1))
    const left = rounds > 0 ? rounds : 1
    stack = {
      ...stack,
      defenseDiv: {
        divisor: defDivisor,
        floor,
        roundsLeft: left,
        casterSide,
      },
    }
    notes.push(
      `${stackName(catalog, target)} defense ÷${defDivisor} (floor ${floor}, ${left} round${left === 1 ? '' : 's'})`,
    )
  } else if (defStat != null) {
    const raw = over * defStat
    let cut = Math.max(0, Math.floor(raw))
    if (cut === 0 && raw > 0) {
      cut = 1
    }
    const floor = Math.max(0, Math.floor(asFinite(stats.def_floor) ?? 0))
    if (cut > 0 || floor > 0) {
      stack = {
        ...stack,
        defensePct: (stack.defensePct ?? 0) - cut,
        defenseFloor: Math.max(stack.defenseFloor ?? 0, floor),
      }
      notes.push(
        `${stackName(catalog, target)} debuff: -${cut}% defense (floor ${floor})`,
      )
    }
  }
  return { stack, notes }
}

function hasEffectKeys(stats: Record<string, unknown>): boolean {
  if (asRecord(stats.enemy_effect) || asRecord(stats.ally_effect)) {
    return true
  }
  if (
    stats.flat_dmg != null ||
    stats.str_dmg != null ||
    stats.int_dmg != null ||
    stats.min_dmg != null ||
    stats.max_dmg != null ||
    stats.drain_heal === true ||
    stats.vampiric_strike === true ||
    stats.revive_on_dmg_dealt === true ||
    stats.inflicts_condition != null ||
    stats.grants_extra_turn === true ||
    stats.grants_kill_on_overflow === true ||
    stats.set_defense != null ||
    stats.set_resistance != null ||
    stats.max_dmg_mult != null ||
    stats.min_dmg_mult != null ||
    stats.dmg_buff_pct_stat != null ||
    stats.def_debuff_pct_stat != null ||
    stats.def_divisor != null ||
    stats.def_bonus_stat_div != null ||
    stats.res_bonus_stat_div != null ||
    stats.crit_pct_flat_stat != null ||
    stats.crit_amt_flat_stat != null ||
    stats.guaranteed_max_dmg === true ||
    stats.guaranteed_hit === true ||
    stats.movement != null ||
    stats.disable_min_range_penalty === true ||
    stats.guarantees_miss_next_physical_hit === true ||
    stats.condition_immunity === true ||
    stats.duplicates_target === true ||
    stats.grants_second_attack_pct != null ||
    stats.instant === true ||
    stats.evasion_pct != null ||
    stats.forces_max_dmg_on_target === true ||
    stats.forces_min_dmg_on_target === true ||
    stats.prevents_critical === true ||
    stats.grants_ignore_target_armor === true ||
    stats.reflect_pct != null ||
    stats.reveals_enemy_stats === true ||
    statsForcesReturnToStart(stats) ||
    stats.chain_trigger_pct_stat != null ||
    stats.retaliation_dmg_pct != null ||
    stats.speed_buff_flat_stat != null ||
    stats.def_mult != null ||
    stats.def_mult_stat_div != null ||
    stats.res_mult_stat_div != null ||
    stats.takes_dmg_source != null ||
    (stats.dmg_taken_pct != null && stats.takes_dmg_source == null) ||
    stats.second_attack_after_retaliation === true ||
    stats.retaliates_before_attack_resolves === true ||
    stats.self_teleport === true ||
    stats.ends_round_immediately === true ||
    stats.delta_all_stats_stat != null ||
    stats.direction_by_target_side === true ||
    stats.clears_conditions === true ||
    stats.clears_stat_debuffs === true ||
    stats.grants_condition_immunity === true ||
    stats.clears_terrain === true ||
    stats.clears_los_blockers === true ||
    stats.ground_effect_id != null ||
    stats.seed_count_stat != null ||
    stats.line_from_caster_to_target === true ||
    stats.fire_drop_chance_pct != null ||
    stats.fire_radius_stat_div != null ||
    stats.drops_fire_on_hit === true ||
    stats.redirect_target != null ||
    stats.redirects_dmg_type != null ||
    stats.ignores_sublethal_damage === true ||
    stats.min_qty_stat_div != null ||
    stats.line_length_stat_div != null ||
    stats.push_dist_stat_div != null ||
    stats.push_direction != null ||
    stats.targets_empty_hexes === true ||
    stats.radius_stat_div != null ||
    stats.revive_pct_stat != null ||
    stats.revive_pct_min != null ||
    stats.revive_pct_max != null ||
    stats.heals_to_full === true ||
    stats.snapshot_qty_on_cast === true ||
    stats.prevents_death_once === true ||
    stats.move_type === 'random' ||
    stats.bolts_stat != null ||
    stats.bolts_stat_div != null ||
    stats.targets_hexes === true ||
    stats.friendly_takes_dmg === false ||
    stats.recurring_trigger === 'end_of_round' ||
    stats.heal_pct_stat != null ||
    stats.clear_chance_pct_stat != null ||
    isIceShardStats(stats) ||
    isSummonStats(stats)
  ) {
    return true
  }
  return Object.keys(stats).some(
    (key) =>
      OUTPUT_KEY.test(key) ||
      MITIGATION_KEY.test(key) ||
      ROLL_MIN_KEY.test(key) ||
      SPEED_DIV_KEY.test(key) ||
      SPEED_PCT_KEY.test(key),
  )
}

function applyHealPool(
  stacks: CombatStack[],
  pool: number,
  catalog: ReferenceCatalog,
  targets: CombatStack[],
  onHeal?: (stack: CombatStack, amount: number) => void,
): {
  stacks: CombatStack[]
  healed: number
  notes: string[]
} {
  let remaining = Math.max(0, Math.floor(pool))
  let healedTotal = 0
  const notes: string[] = []
  const ordered = [...targets]
    .filter((row) => row.qty > 0)
    .sort((a, b) => {
      const ha = stackMaxHealth(a, catalog)
      const hb = stackMaxHealth(b, catalog)
      if (ha !== hb) {
        return ha - hb
      }
      return a.id.localeCompare(b.id)
    })
  let nextStacks = stacks
  for (const target of ordered) {
    if (remaining <= 0) {
      break
    }
    const live = nextStacks.find((row) => row.id === target.id)
    if (!live || live.qty <= 0) {
      continue
    }
    const full = stackMaxHealth(live, catalog)
    const applied = applyStackHeal(live, remaining, full)
    remaining -= applied.healed
    healedTotal += applied.healed
    nextStacks = writeCombatStack(nextStacks, live.id, applied.stack)
    if (applied.healed > 0) {
      notes.push(
        `${stackName(catalog, live)} healed for ${applied.healed} (${applied.stack.topHealth}/${full}).`,
      )
      onHeal?.(applied.stack, applied.healed)
    }
  }
  return { stacks: nextStacks, healed: healedTotal, notes }
}

function applyOneEffect(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  ability: AbilityRow,
  stats: Record<string, unknown>,
  caster: Hero,
  casterSide: CombatSide,
  heroes: CombatHeroes,
  targets: CombatStack[],
  healPool: number,
  random: () => number,
  tiles: CombatTile[],
  aimHex?: Axial,
  spellFxMoments?: SpellFxMoment[],
): {
  battle: CombatBattle
  dealt: number
  flashes: AbilityFlash[]
  lines: string[]
  beats?: AbilityBeat[]
  tiles?: CombatTile[]
  appears?: MidBattleAppearSlot[]
  displayBundles?: HitDisplayBundle[]
  pushSlides?: import('./pushSlidePresentation').PushSlidePresentation[]
  chainHitStackIds?: string[]
  spellAimHexes?: Array<{ q: number; r: number }>
} {
  let stacks = battle.stacks
  let tombstones = [...(battle.tombstones ?? [])]
  let dealt = 0
  const lines: string[] = []
  const flashes: AbilityFlash[] = []
  const beats: AbilityBeat[] = []
  const appears: MidBattleAppearSlot[] = []
  const displayBundles: HitDisplayBundle[] = []
  const pushSlides: import('./pushSlidePresentation').PushSlidePresentation[] =
    []
  const chainHitStackIds: string[] = []
  const spellAimHexes: Array<{ q: number; r: number }> = []
  let pacedBeatBundles: HitDisplayBundle[] | null = null
  const pushSpellBundle = (bundle: HitDisplayBundle | null | undefined) => {
    if (!bundle) {
      return
    }
    if (pacedBeatBundles) {
      pacedBeatBundles.push(bundle)
    } else {
      displayBundles.push(bundle)
    }
  }
  const spellFct = new SpellFctSink(
    catalog,
    casterSide,
    ability,
    pushSpellBundle,
    (stackId, tagged) => {
      stacks = writeCombatStack(stacks, stackId, tagged)
    },
  )
  const markSpellTarget = (live: CombatStack) => {
    spellFct.begin(live)
  }
  let workingTiles = tiles
  const spellGeHitHexes: Axial[] = []
  const liveTargets = () =>
    targets
      .map((row) => stacks.find((s) => s.id === row.id))
      .filter(
        (row): row is CombatStack =>
          row != null &&
          row.qty > 0 &&
          !isTerrainLosBlockerStack(row, catalog),
      )

  if (statsForcesReturnToStart(stats)) {
    for (const target of liveTargets()) {
      const live = stacks.find((row) => row.id === target.id)
      if (!live || live.qty <= 0 || isHeroStack(live)) {
        continue
      }
      markSpellTarget(live)
      if (hasDebuffImmunity(live)) {
        lines.push(
          `${ability.name}: ${stackName(catalog, live)} immune to forced retreat (Iron Will).`,
        )
        spellFct.resist(live.id, fctResistedAbilityLine(ability.name))
        continue
      }
      const goal = live.startHex ?? { q: live.q, r: live.r }
      const relocated = relocateNearestTo(
        { ...battle, stacks, tombstones },
        catalog,
        workingTiles,
        live.id,
        goal,
      )
      let nextBattle = relocated.battle
      stacks = nextBattle.stacks
      if (relocated.moved && relocated.to) {
        const boom = tryTriggerGroundEffectsOnEnter(
          nextBattle,
          live.id,
          catalog,
          workingTiles,
          heroes,
          random,
          { isFinalMoveStep: true },
        )
        nextBattle = boom.battle
        stacks = nextBattle.stacks
        lines.push(...boom.lines)
        for (const row of boom.displayBundles ?? []) {
          displayBundles.push(row)
        }
        lines.push(
          `${ability.name}: ${stackName(catalog, live)} forced back to (${relocated.to.q},${relocated.to.r}).`,
        )
        flashes.push({
          keys: [
            occupancyKey(live.q, live.r),
            occupancyKey(relocated.to.q, relocated.to.r),
          ],
          color: 'blue',
        })
      } else {
        lines.push(
          `${ability.name}: ${stackName(catalog, live)} is already at their battle-start position.`,
        )
      }
      battle = { ...nextBattle, stacks }
    }
  }

  const snapshotBeat = (
    beatLines: string[],
    beatFlashes: AbilityFlash[],
    beatAppearStackIds: string[],
    beatDisplay: HitDisplayBundle[],
  ) => {
    if (
      beatLines.length === 0 &&
      beatFlashes.length === 0 &&
      beatAppearStackIds.length === 0 &&
      beatDisplay.length === 0
    ) {
      return
    }
    beats.push({
      lines: beatLines,
      flashes: beatFlashes,
      ...(beatAppearStackIds.length > 0
        ? { appearStackIds: [...beatAppearStackIds] }
        : {}),
      ...(beatDisplay.length > 0
        ? { displayBundles: [...beatDisplay] }
        : {}),
    })
  }

  // Sanctify Grounds (guaranteed radius) / Gift of Gaia (whole-board chance).
  const clearsTerrain = stats.clears_terrain === true
  const clearsLos = stats.clears_los_blockers === true
  const radiusDiv = asFinite(stats.radius_stat_div)
  const clearChanceStat = asFinite(stats.clear_chance_pct_stat)
  let groundEffects = [...(battle.groundEffects ?? [])]
  if (clearsTerrain || clearsLos) {
    const intel = casterStat(catalog, caster, MANA_RESOURCE_ID)
    let candidateIds: string[] | null = null
    let clearHexKeys: Set<string> | null = null
    if (clearChanceStat != null && clearChanceStat > 0) {
      candidateIds = stacks
        .filter((stack) => stack.qty > 0 && !isHeroStack(stack))
        .map((stack) => stack.id)
      clearHexKeys = new Set(tiles.map((tile) => occupancyKey(tile.q, tile.r)))
    } else if (aimHex && radiusDiv != null && radiusDiv > 0) {
      const radius = Math.max(0, Math.floor(intel / radiusDiv))
      if (radius > 0) {
        const radiusKeys = new Set<string>()
        for (const tile of tiles) {
          if (hexDistance(aimHex, { q: tile.q, r: tile.r }) <= radius) {
            radiusKeys.add(occupancyKey(tile.q, tile.r))
          }
        }
        clearHexKeys = radiusKeys
        candidateIds = stacks
          .filter((stack) => {
            if (stack.qty <= 0 || isHeroStack(stack)) {
              return false
            }
            return stackFootprint(stack, catalog).some((hex) =>
              radiusKeys.has(occupancyKey(hex.q, hex.r)),
            )
          })
          .map((stack) => stack.id)
      }
    } else if (clearsTerrain) {
      // Fallback: clears_terrain with no radius/chance still sweeps the board
      // (ground effects + any stamped terrain).
      clearHexKeys = new Set(tiles.map((tile) => occupancyKey(tile.q, tile.r)))
      candidateIds = stacks
        .filter((stack) => stack.qty > 0 && !isHeroStack(stack))
        .map((stack) => stack.id)
    }
    if (candidateIds && candidateIds.length > 0) {
      const closedDrawbridge =
        clearsLos && battle.siegeGate != null
          ? closedDrawbridgeKeys(stacks, catalog, tiles, battle.siegeGate)
          : null
      const chancePct =
        clearChanceStat != null ? Math.max(0, intel * clearChanceStat) : 100
      const toRemove = new Set<string>()
      const toFlash: string[] = []
      let clearAttempts = 0
      let clearHits = 0
      for (const id of candidateIds) {
        const stack = stacks.find((row) => row.id === id)
        if (!stack || stack.qty <= 0) {
          continue
        }
        const unit = unitById(catalog, stack.unitId)
        if (!unit) {
          continue
        }
        // Arcane Shield / Illusions: real summon units, not terrain — never swept by
        // Sanctify Grounds / Gift of Gaia (those clear ground_effect + Ice/Earth blockers).
        const shape = unitAttackShape(unit)
        if (shape.immuneToMagicDmg === true || shape.aiTreatAsThreat === true) {
          continue
        }
        let remove = false
        if (
          clearsTerrain &&
          (isTerrainBlockerUnit(unit) ||
            (stack.indestructible === true &&
              unit.stationary === true &&
              (unit.speed ?? 0) <= 0 &&
              !isWallSegmentUnit(unit)))
        ) {
          remove = true
        }
        if (clearsLos && (unit.blocks_los === true || isWallSegmentUnit(unit))) {
          remove = true
        }
        if (
          clearsLos &&
          isDrawbridgeUnit(unit) &&
          closedDrawbridge?.has(`${stack.q},${stack.r}`) === true
        ) {
          remove = true
        }
        if (!remove) {
          continue
        }
        clearAttempts += 1
        if (clearChanceStat != null && !rollChancePct(chancePct, random)) {
          continue
        }
        clearHits += 1
        toRemove.add(stack.id)
        toFlash.push(occupancyKey(stack.q, stack.r))
      }
      if (clearChanceStat != null && clearAttempts > 0) {
        lines.push(
          chanceRollLog(ability.name, chancePct, clearHits > 0, {
            action: 'to clear terrain/blockers',
            success: `${clearHits}/${clearAttempts} cleared.`,
            fail: `0/${clearAttempts} cleared.`,
          }),
        )
      }
      if (toRemove.size > 0) {
        for (const id of toRemove) {
          stacks = writeCombatStack(stacks, id, null)
        }
        if (clearChanceStat == null) {
          lines.push(
            `${ability.name}: removed ${toRemove.size} terrain/blocker${
              toRemove.size === 1 ? '' : 's'
            }.`,
          )
        }
        flashes.push({ keys: [...new Set(toFlash)], color: 'green' })
      }
    }
    // Ground effects: always swept when clears_terrain (Sanctify radius / Gaia board).
    // clear_chance_pct_stat only gates unit-table terrain/LOS blockers above — not
    // ground_effect zones (Void/Shadow/Smoke/Barricade), which were vanishing under RNG.
    if (clearsTerrain && clearHexKeys && clearHexKeys.size > 0) {
      const swept = clearGroundEffectsOnKeys(
        { ...battle, stacks, tombstones, groundEffects },
        clearHexKeys,
        100,
        random,
        workingTiles,
      )
      groundEffects = swept.battle.groundEffects ?? []
      if (swept.tiles) {
        workingTiles = swept.tiles
      }
      if (swept.cleared > 0) {
        lines.push(
          `${ability.name}: cleared ${swept.cleared} ground effect${
            swept.cleared === 1 ? '' : 's'
          }.`,
        )
        flashes.push({ keys: [...clearHexKeys], color: 'green' })
      }
      // clear_chance_pct_stat rolls apply to unit-blocker clears above; GE clear
      // is always attempted when clears_terrain / clears_los_blockers is set.
    }
  }

  // Smoke Bomb / Explosive Trap: place a ground-effect zone (template + cast stats).
  // Cast must ONLY place — damage / stun / evasion numbers live on the zone and
  // apply later (passive while inside, or on Ground entry). Do not run
  // the rest of applyOneEffect or radius_stat_div / inflicts_condition will fire
  // as an instant board-wide ability (the S6-26 Trap regression).
  // Fireball / Meteor / Wildfire are hybrids — skip this early exit.
  if (isPlaceOnlyGroundEffect(stats) && aimHex) {
    const effect = buildGroundEffectFromAbility(
      catalog,
      ability,
      stats,
      caster,
      casterSide,
      aimHex,
      tiles,
      battle.round,
    )
    if (effect) {
      const placed = placeGroundEffectOnBattle(
        { ...battle, stacks, tombstones, groundEffects },
        effect,
        workingTiles,
      )
      groundEffects = placed.battle.groundEffects ?? []
      if (placed.tiles) {
        workingTiles = placed.tiles
      }
      lines.push(
        `${ability.name}: ${effect.name} placed (${effect.hexKeys.length} hex${
          effect.hexKeys.length === 1 ? '' : 'es'
        }).`,
      )
      flashes.push({
        keys: effect.hexKeys,
        color: effect.hidden ? 'yellow' : 'blue',
      })
      return {
        battle: syncTombstonesFromWipes(
          battle,
          { ...battle, stacks, tombstones, groundEffects, recurringHeals: [...(battle.recurringHeals ?? [])] },
          catalog,
        ),
        dealt: 0,
        flashes,
        lines,
        ...(workingTiles !== tiles ? { tiles: workingTiles } : {}),
      }
    }
  }

function scaleDamageVsTag(
  damage: number,
  catalog: ReferenceCatalog,
  target: CombatStack,
  stats: Record<string, unknown>,
): number {
  const mult = asFinite(stats.bonus_dmg_mult)
  if (mult == null || mult <= 0 || mult === 1 || damage <= 0) {
    return damage
  }
  const tags = (() => {
    const raw = stats.bonus_dmg_tag
    if (Array.isArray(raw)) {
      return raw
        .map((entry) => asFinite(entry))
        .filter((n): n is number => n != null && n > 0)
        .map((n) => Math.floor(n))
    }
    const single = asFinite(raw)
    return single != null && single > 0 ? [Math.floor(single)] : []
  })()
  if (tags.length === 0) {
    return damage
  }
  const unit = unitById(catalog, target.unitId)
  if (!tags.some((tag) => unitHasTag(unit, tag))) {
    return damage
  }
  return Math.max(0, Math.floor(damage * mult))
}

const spellElement = spellDamageElementFromStats(stats)
let flushSpellFctPerHit = false
  const hitOne = (
    target: CombatStack,
    raw: number,
    flushAfter?: boolean,
  ) => {
    const flushNow = flushAfter === true || flushSpellFctPerHit
    let victim = stacks.find((row) => row.id === target.id) ?? target
    if (
      raw > 0 &&
      spellElement != null &&
      stackImmuneToSpellElement(catalog, victim, spellElement)
    ) {
      const meta = spellFct.begin(victim)
      meta.elementImmune = true
      const victimName = stackName(catalog, victim)
      lines.push(
        `${victimName} is immune to ${spellElementImmunityLogLabel(spellElement)}.`,
      )
      spellFct.flush(victim.id, victim)
      return occupancyKey(victim.q, victim.r)
    }
    const evadePct = Math.max(
      victim.evasion?.pct ?? 0,
      zoneEvasionPctForStack(
        { ...battle, stacks, tombstones, groundEffects },
        victim,
        catalog,
      ),
    )
    if (evadePct > 0 && random() * 100 < evadePct) {
      lines.push(
        chanceRollLog(stackName(catalog, victim), evadePct, true, {
          action: `to evade ${ability.name}`,
          success: 'evaded!',
        }),
      )
      return ''
    }
    const kind = abilityKind(catalog, ability)
    // Spell Reflect: Magic abilities redirect to a random enemy before damage.
    if (
      kind === 'magic' &&
      (victim.spellReflect?.usesLeft ?? 0) > 0
    ) {
      const pool = stacks.filter(
        (row) =>
          row.qty > 0 &&
          row.side !== victim.side &&
          !isHeroStack(row) &&
          !row.indestructible &&
          isCreatureArmyUnit(unitById(catalog, row.unitId)) &&
          !isUntargetableStack(row, catalog),
      )
      if (pool.length > 0) {
        const pick =
          pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))]!
        const left = (victim.spellReflect?.usesLeft ?? 1) - 1
        const buffed: CombatStack = {
          ...victim,
          spellReflect: left > 0 ? { usesLeft: left } : undefined,
        }
        stacks = writeCombatStack(stacks, victim.id, buffed)
        lines.push(
          `Spell Reflect: ${stackName(catalog, victim)} redirects ${ability.name} to ${stackName(catalog, pick)}!`,
        )
        victim = stacks.find((row) => row.id === pick.id) ?? pick
      }
    }
    const meta = spellFct.begin(victim)
    const overflow = stats.kill_on_overflow === true
    const defender = heroForSide(victim.side, heroes)
    const scaled = scaleDamageVsTag(raw, catalog, victim, stats)
    const mit = mitigateIncoming(scaled, victim, catalog, kind, defender)
    const full = stackMaxHealth(victim, catalog)
    const applied = applyStackDamage(victim, mit.damage, full, overflow)
    const taken = applied.negated === true ? 0 : mit.damage
    dealt += taken
    let nextStack = applied.stack
    if (nextStack && taken > 0) {
      const hitTick = applyHitTickConditions(nextStack, catalog)
      nextStack = hitTick.stack
      lines.push(...hitTick.lines)
      const broken = applyBreaksOnDamage(nextStack, catalog)
      nextStack = broken.stack
      lines.push(...broken.lines)
    }
    stacks = writeCombatStack(stacks, victim.id, nextStack)
    if (applied.killed > 0) {
      battle = noteUnitDeaths(battle, victim.unitId, applied.killed)
    }
    if (applied.negated === true) {
      lines.push(
        `${ability.name} hit ${victim.qty} ${stackName(catalog, victim)} but Fortify negated the blow.`,
      )
      const after =
        stacks.find((row) => row.id === victim.id) ?? applied.stack ?? victim
      meta.damageAttempted = true
      meta.fortifyNegated = true
      if (flushNow) {
        spellFct.flush(victim.id, after)
      }
      return occupancyKey(victim.q, victim.r)
    }
    const block =
      mit.blockBy && mit.blocked > 0
        ? ` (${mit.blocked} blocked by ${mit.blockBy})`
        : ''
    const died =
      applied.killed > 0
        ? ` and ${applied.killed} ${stackName(catalog, victim)} died`
        : ''
    const saved = applied.guardianSaved === true ? ' (Guardian Angel)' : ''
    lines.push(
      `${ability.name} hit ${victim.qty} ${stackName(catalog, victim)} for ${taken} dmg${block}${died}${saved}.`,
    )
    if (applied.guardianSaved === true && spellFxMoments && applied.stack) {
      queueGuardianAngelSaveMoment(spellFxMoments, catalog, applied.stack)
    }
    const after =
      stacks.find((row) => row.id === victim.id) ?? applied.stack ?? victim
    meta.damageAttempted = true
    meta.damage += taken
    meta.kills += applied.killed
    if (flushNow) {
      spellFct.flush(victim.id, after)
    }
    return occupancyKey(victim.q, victim.r)
  }

  const applyKnockback = (targetId: string): AbilityFlash | null => {
    const live = stacks.find((row) => row.id === targetId)
    if (!live || live.qty <= 0) {
      return null
    }
    const pushDir =
      typeof stats.push_direction === 'string' ? stats.push_direction : null
    const directedPush =
      pushDir === 'away_from_caster' || pushDir === 'toward_own_edge'
    if (!directedPush && stats.move_type !== 'random') {
      return null
    }
    const chancePct = asFinite(stats.chance_pct)
    if (chancePct != null) {
      const triggered = rollChancePct(chancePct, random)
      lines.push(
        chanceRollLog(ability.name, chancePct, triggered, {
          action: 'to knock back',
        }),
      )
      if (!triggered) {
        return null
      }
    }
    const resistRaw = stats.resist_stat
    if (resistRaw === 'resistance' || resistRaw === 'defense') {
      const resistChance = Math.min(
        100,
        liveResistance(live, catalog, resistRaw),
      )
      if (Math.floor(random() * 100) < resistChance) {
        lines.push(
          `${live.qty} ${stackName(catalog, live)}: ${resistChance}% ${resistRaw} vs knockback — resisted!`,
        )
        return null
      }
    }
    let relocated: {
      battle: CombatBattle
      moved: boolean
      to: { q: number; r: number } | null
      path: Array<{ q: number; r: number }>
    }
    if (directedPush) {
      const distance =
        pushBackDistance(
          casterStat(
            catalog,
            caster,
            ability.resource_id ?? ENERGY_RESOURCE_ID,
          ),
          stats,
        ) ?? 0
      if (distance <= 0) {
        return null
      }
      const battleSnap = { ...battle, stacks }
      if (pushDir === 'toward_own_edge') {
        relocated = relocateTowardOwnEdge(
          battleSnap,
          catalog,
          workingTiles,
          targetId,
          distance,
        )
      } else {
        const from =
          heroCasterHex(battleSnap, casterSide) ??
          aimHex ??
          { q: live.q, r: live.r }
        relocated = relocateAwayFrom(
          battleSnap,
          catalog,
          workingTiles,
          targetId,
          from,
          distance,
        )
      }
    } else {
      relocated = relocateRandom(
        { ...battle, stacks },
        catalog,
        workingTiles,
        targetId,
        stats,
        random,
      )
    }
    let nextBattle = relocated.battle
    if (relocated.moved) {
      const boom = tryTriggerGroundEffectsOnEnter(
        nextBattle,
        targetId,
        catalog,
        workingTiles,
        heroes,
        random,
        { isFinalMoveStep: true },
      )
      nextBattle = boom.battle
      lines.push(...boom.lines)
      groundEffects = nextBattle.groundEffects ?? []
      for (const row of boom.displayBundles ?? []) {
        displayBundles.push(row)
      }
    }
    stacks = nextBattle.stacks
    battle = { ...nextBattle, stacks, groundEffects }
    if (relocated.moved && relocated.to) {
      const from = { q: live.q, r: live.r }
      const path =
        relocated.path.length > 0 ? relocated.path : [relocated.to]
      pushSlides.push({
        stackId: targetId,
        from,
        path,
      })
      lines.push(
        `${ability.name}: ${stackName(catalog, live)} knocked to (${relocated.to.q},${relocated.to.r}).`,
      )
      return {
        keys: [occupancyKey(relocated.to.q, relocated.to.r)],
        color: 'yellow',
      }
    }
    return null
  }

  const rollEachHit = abilityUsesDamageRoll(stats)
  const fixedRaw = rollEachHit
    ? null
    : rawAbilityDamage(stats, catalog, caster, random)
  if (fixedRaw != null || rollEachHit) {
    const keys: string[] = []
    const shape = shapeFromStats(stats)
    const skipFriendlyDmg = stats.friendly_takes_dmg === false
    const paceMultiHits = shape === 'multi' && stats.move_type === 'random'
    flushSpellFctPerHit = shape === 'multi'
    const nextRaw = () => {
      const rolled = rollEachHit
        ? rawAbilityDamage(stats, catalog, caster, random)
        : fixedRaw
      if (rolled == null) {
        return null
      }
      return applyEvokerSpellBonus(
        rolled,
        catalog,
        caster,
        casterSide,
        battle,
      )
    }
    if (shape === 'multi') {
      const bolts = multiBoltCount(
        casterStat(catalog, caster, MANA_RESOURCE_ID),
        stats,
      )
      const targetHexes = stats.targets_hexes === true
      const radius = Math.max(0, Math.floor(asFinite(stats.radius) ?? 0))
      const spikeUnitId = Math.floor(asFinite(stats.summon_unit_id) ?? 0)
      let hexPool =
        targetHexes
          ? radius > 0 && aimHex
            ? tiles.filter(
                (tile) =>
                  hexDistance(aimHex, { q: tile.q, r: tile.r }) <= radius,
              )
            : [...tiles]
          : []
      if (hexPool.length > 0 && asFlag(stats.avoids_los_blocker_hexes)) {
        const blocked = new Set(
          tiles
            .filter((tile) => tile.blocksLos)
            .map((tile) => occupancyKey(tile.q, tile.r)),
        )
        for (const key of liveWallLosKeys(stacks, catalog, tiles)) {
          blocked.add(key)
        }
        hexPool = hexPool.filter(
          (tile) => !blocked.has(occupancyKey(tile.q, tile.r)),
        )
      }
      if (hexPool.length > 0 && asFlag(stats.avoids_friendly_hexes)) {
        const friendly = new Set<string>()
        for (const row of stacks) {
          if (row.qty <= 0 || row.side !== casterSide) {
            continue
          }
          for (const hex of stackFootprint(row, catalog)) {
            friendly.add(occupancyKey(hex.q, hex.r))
          }
        }
        hexPool = hexPool.filter(
          (tile) => !friendly.has(occupancyKey(tile.q, tile.r)),
        )
      }
      const radiusTiles = hexPool
      const dropFireOnHit = asFlag(stats.drops_fire_on_hit)
      const tryPlaceSpike = (hex: { q: number; r: number }) => {
        if (spikeUnitId <= 0) {
          return null
        }
        const placed = placeBlockerAtHex(
          { ...battle, stacks, tombstones },
          catalog,
          tiles,
          ability,
          spikeUnitId,
          hex,
          casterSide,
          stats.persists_on_summon === true,
        )
        if (placed.battle.stacks.length === stacks.length) {
          return null
        }
        stacks = placed.battle.stacks
        battle = { ...battle, stacks }
        return placed
      }
      for (let i = 0; i < bolts; i += 1) {
        const beatLines: string[] = []
        const beatFlashes: AbilityFlash[] = []
        const beatAppearStackIds: string[] = []
        const beatDisplayBundles: HitDisplayBundle[] = []
        if (paceMultiHits) {
          pacedBeatBundles = beatDisplayBundles
        }
        let pick: CombatStack | null = null
        let spikeHex: { q: number; r: number } | null = null
        if (targetHexes) {
          if (radiusTiles.length === 0) {
            break
          }
          const hex =
            radiusTiles[
              Math.min(
                radiusTiles.length - 1,
                Math.floor(random() * radiusTiles.length),
              )
            ]
          if (!hex) {
            break
          }
          spikeHex = { q: hex.q, r: hex.r }
          spellAimHexes.push(spikeHex)
          const hexKey = occupancyKey(hex.q, hex.r)
          const occupant =
            stackOccupyingHex(stacks, hex.q, hex.r, catalog) ??
            stacks.find((row) => row.q === hex.q && row.r === hex.r && row.qty > 0) ??
            null
          const hittable =
            occupant &&
            occupant.qty > 0 &&
            !occupant.indestructible &&
            !isHeroStack(occupant) &&
            isCreatureArmyUnit(unitById(catalog, occupant.unitId)) &&
            !isUntargetableStack(occupant, catalog) &&
            !isTerrainLosBlockerStack(occupant, catalog)
              ? stacks.find((row) => row.id === occupant.id) ?? occupant
              : null
          if (!hittable) {
            // Empty hex — spike graphic pops in with this beat.
            const placed = tryPlaceSpike(spikeHex)
            if (placed) {
              beatFlashes.push(...placed.flashes)
              if (placed.appears) {
                appears.push(...placed.appears)
                beatAppearStackIds.push(
                  ...placed.appears.map((row) => row.stackId),
                )
              }
              if (!paceMultiHits) {
                flashes.push(...placed.flashes)
              }
            } else {
              beatFlashes.push({ keys: [hexKey], color: 'yellow' })
            }
            if (dropFireOnHit && spikeHex) {
              const fire = placeFireOnHexKeys(
                { ...battle, stacks, tombstones, groundEffects },
                catalog,
                caster,
                casterSide,
                [occupancyKey(spikeHex.q, spikeHex.r)],
                workingTiles,
                ability,
              )
              battle = fire.battle
              stacks = fire.battle.stacks
              tombstones = fire.battle.tombstones ?? tombstones
              groundEffects = fire.battle.groundEffects ?? []
              if (fire.tiles) {
                workingTiles = fire.tiles
              }
              if (fire.placedKeys.length > 0) {
                const msg = `${ability.name}: Fire ignites.`
                lines.push(msg)
                beatLines.push(msg)
                beatFlashes.push({ keys: fire.placedKeys, color: 'blue' })
                if (!paceMultiHits) {
                  flashes.push({ keys: fire.placedKeys, color: 'blue' })
                }
              }
            }
            if (paceMultiHits) {
              snapshotBeat(
                beatLines,
                beatFlashes,
                beatAppearStackIds,
                beatDisplayBundles,
              )
              pacedBeatBundles = beatDisplayBundles
            }
            continue
          }
          pick = hittable
        } else {
          const pool = liveTargets()
          if (pool.length === 0) {
            break
          }
          pick =
            pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))] ??
            null
          if (!pick) {
            break
          }
        }
        const skipDmg = skipFriendlyDmg && pick.side === casterSide
        if (skipDmg) {
          const msg = `${ability.name}: ${stackName(catalog, pick)} knocked (no friendly damage).`
          lines.push(msg)
          beatLines.push(msg)
          const knockBefore = lines.length
          const knockFlash = applyKnockback(pick.id)
          beatLines.push(...lines.slice(knockBefore))
          if (knockFlash) {
            keys.push(...knockFlash.keys)
            beatFlashes.push(knockFlash)
            if (!paceMultiHits) {
              flashes.push(knockFlash)
            }
          }
        } else {
          const raw = nextRaw()
          if (raw == null) {
            break
          }
          const lineBefore = lines.length
          const key = hitOne(pick, raw)
          if (key) {
            keys.push(key)
            beatFlashes.push({ keys: [key], color: 'red' })
          }
          beatLines.push(...lines.slice(lineBefore))
          const knockBefore = lines.length
          const knockFlash = applyKnockback(pick.id)
          beatLines.push(...lines.slice(knockBefore))
          if (knockFlash) {
            beatFlashes.push(knockFlash)
            if (!paceMultiHits) {
              flashes.push(knockFlash)
            }
          }
        }
        // After knockback, raise the spike on the erupted hex if it is open.
        if (spikeHex) {
          const placed = tryPlaceSpike(spikeHex)
          if (placed) {
            beatFlashes.push(...placed.flashes)
            if (placed.appears) {
              appears.push(...placed.appears)
              beatAppearStackIds.push(
                ...placed.appears.map((row) => row.stackId),
              )
            }
            if (!paceMultiHits) {
              flashes.push(...placed.flashes)
            }
          }
          if (dropFireOnHit) {
            const fire = placeFireOnHexKeys(
              { ...battle, stacks, tombstones, groundEffects },
              catalog,
              caster,
              casterSide,
              [occupancyKey(spikeHex.q, spikeHex.r)],
              workingTiles,
              ability,
            )
            battle = fire.battle
            stacks = fire.battle.stacks
            tombstones = fire.battle.tombstones ?? tombstones
            groundEffects = fire.battle.groundEffects ?? []
            if (fire.tiles) {
              workingTiles = fire.tiles
            }
            if (fire.placedKeys.length > 0) {
              const msg = `${ability.name}: Fire ignites.`
              lines.push(msg)
              beatLines.push(msg)
              beatFlashes.push({ keys: fire.placedKeys, color: 'blue' })
              if (!paceMultiHits) {
                flashes.push({ keys: fire.placedKeys, color: 'blue' })
              }
            }
          }
        }
        if (paceMultiHits) {
          snapshotBeat(
            beatLines,
            beatFlashes,
            beatAppearStackIds,
            beatDisplayBundles,
          )
        }
        pacedBeatBundles = null
      }
    } else if (shape === 'chain') {
      const casterHex =
        heroCasterHex({ ...battle, stacks }, casterSide) ??
        aimHex ??
        { q: 0, r: 0 }
      const origin = dummyCaster(casterSide, casterHex)
      const aimed =
        (aimHex
          ? stackOccupyingHex(stacks, aimHex.q, aimHex.r, catalog) ??
            stacks.find(
              (row) => row.q === aimHex.q && row.r === aimHex.r && row.qty > 0,
            )
          : null) ??
        targets[0] ??
        null
      const spec = shapeSpecFromStats(
        stats,
        undefined,
        caster,
        catalog,
        ability.resource_id ?? MANA_RESOURCE_ID,
      )
      const chainHits = resolveShapeHits(
        origin,
        aimHex ?? { q: aimed?.q ?? 0, r: aimed?.r ?? 0 },
        aimed,
        { ...battle, stacks },
        catalog,
        tiles,
        random,
        {
          shape: 'chain',
          jumps: spec.jumps,
          falloff: spec.falloff,
        },
        false,
        { allowRepeatTarget: asFlag(stats.allow_repeat_target) },
      )
      for (const hit of chainHits) {
        if (!hit.stack || hit.stack.qty <= 0) {
          continue
        }
        const live = stacks.find((row) => row.id === hit.stack!.id)
        if (!live || live.qty <= 0) {
          continue
        }
        const skipDmg = skipFriendlyDmg && live.side === casterSide
        if (skipDmg) {
          continue
        }
        const raw = nextRaw()
        if (raw == null) {
          break
        }
        const scaled = Math.max(
          0,
          Math.floor((raw * Math.max(0, hit.dmgPct)) / 100),
        )
        const key = hitOne(live, scaled)
        if (key) {
          keys.push(key)
          spellGeHitHexes.push(hit.hex)
          chainHitStackIds.push(live.id)
        }
      }
    } else {
      for (const target of liveTargets()) {
        const skipDmg = skipFriendlyDmg && target.side === casterSide
        if (skipDmg) {
          const knockFlash = applyKnockback(target.id)
          if (knockFlash) {
            flashes.push(knockFlash)
          }
          continue
        }
        const raw = nextRaw()
        if (raw == null) {
          break
        }
        const key = hitOne(target, raw)
        if (key) {
          keys.push(key)
          spellGeHitHexes.push({ q: target.q, r: target.r })
        }
        const knockFlash = applyKnockback(target.id)
        if (knockFlash) {
          flashes.push(knockFlash)
        }
      }
    }
    if (keys.length > 0 && !paceMultiHits) {
      flashes.push({ keys, color: 'red' })
    }
  } else if (isInstantPulse(stats)) {
    const keys: string[] = []
    for (const source of liveTargets()) {
      const liveSource = stacks.find((row) => row.id === source.id)
      if (!liveSource || liveSource.qty <= 0) {
        continue
      }
      const victims = pulseEnemyStacks(
        liveSource,
        { ...battle, stacks },
        catalog,
        tiles,
        stats,
      )
      if (victims.length === 0) {
        lines.push(
          `${ability.name}: ${stackName(catalog, liveSource)} pulses — no adjacent enemies.`,
        )
        continue
      }
      for (const victim of victims) {
        const striker = stacks.find((row) => row.id === liveSource.id)
        const target = stacks.find((row) => row.id === victim.id)
        if (!striker || striker.qty <= 0 || !target || target.qty <= 0) {
          continue
        }
        const struck = applyStrike(
          striker,
          target,
          catalog,
          random,
          'max',
          false,
          heroForSide(target.side, heroes),
          heroForSide(striker.side, heroes),
        )
        dealt += struck.damage
        let nextStack = struck.stack
        if (nextStack && struck.damage > 0) {
          const hitTick = applyHitTickConditions(nextStack, catalog)
          nextStack = hitTick.stack
          lines.push(...hitTick.lines)
          const broken = applyBreaksOnDamage(nextStack, catalog)
          nextStack = broken.stack
          lines.push(...broken.lines)
        }
        stacks = writeCombatStack(stacks, target.id, nextStack)
        if (struck.killed > 0) {
          battle = noteUnitDeaths(battle, target.unitId, struck.killed)
        }
        const notes: string[] = []
        if (struck.parried) {
          notes.push('parried')
        }
        if (struck.missed) {
          if (struck.blindMiss === true) {
            notes.push(
              `missed (Blind ${formatChancePct(struck.missChancePct ?? BLIND_MISS_PCT)}%)`,
            )
          } else if (
            struck.missChancePct != null &&
            struck.missChancePct > 0
          ) {
            notes.push(
              `missed (${formatChancePct(struck.missChancePct)}% evade)`,
            )
          } else {
            notes.push('missed')
          }
        }
        if (struck.guardianSaved) {
          notes.push('Guardian Angel')
        }
        if (struck.crits > 0) {
          notes.push(struck.crits === 1 ? 'crit' : `${struck.crits} crits`)
        }
        if (struck.rangePenalty) {
          notes.push('range penalty')
        }
        if (struck.hoverPenalty) {
          notes.push('−50% (Hover)')
        }
        const block =
          struck.blockBy && struck.blocked > 0
            ? `${struck.blocked} blocked by ${struck.blockBy}`
            : ''
        if (block) {
          notes.push(block)
        }
        const extra = notes.length > 0 ? ` (${notes.join(', ')})` : ''
        const died =
          struck.killed > 0
            ? ` and ${struck.killed} ${stackName(catalog, target)} died`
            : ''
        lines.push(
          `${ability.name}: ${striker.qty} ${stackName(catalog, striker)} hit ${target.qty} ${stackName(catalog, target)} for ${struck.damage} dmg${extra}${died}.`,
        )
        if (struck.damage > 0 || struck.parried || struck.missed) {
          keys.push(occupancyKey(target.q, target.r))
        }
        if (struck.damage > 0) {
          spellGeHitHexes.push({ q: target.q, r: target.r })
        }
        const after =
          stacks.find((row) => row.id === target.id) ?? nextStack ?? target
        const meta = spellFct.begin(after)
        meta.damageAttempted = true
        meta.missed = struck.missed
        meta.parried = struck.parried
        meta.fortifyNegated = struck.fortifyNegated === true
        if (!struck.missed && !struck.parried && !struck.fortifyNegated) {
          meta.damage += struck.damage
          meta.kills += struck.killed
        }
      }
    }
    if (keys.length > 0) {
      flashes.push({ keys, color: 'red' })
    }
  } else if (
    stats.guaranteed_max_dmg === true &&
    !isChargeStats(stats) &&
    stats.instant !== true
  ) {
    const actor = stacks.find(
      (row) => row.id === battle.order[battle.activeIndex],
    )
    if (actor && actor.qty > 0) {
      const per = stackMaxDmg(actor, catalog)
      const rawMax = Math.max(0, per * actor.qty)
      const keys: string[] = []
      for (const target of liveTargets()) {
        const key = hitOne(target, rawMax)
        if (key) {
          keys.push(key)
          spellGeHitHexes.push({ q: target.q, r: target.r })
        }
      }
      if (keys.length > 0) {
        flashes.push({ keys, color: 'red' })
      }
    }
  }

  if (
    spellGeHitHexes.length > 0 &&
    asFinite(stats.ground_effect_id) != null &&
    !isWildfireStats(stats)
  ) {
    const ge = tryPlaceGroundEffectFromAbilityHits(
      { ...battle, stacks, tombstones, groundEffects },
      catalog,
      ability,
      stats,
      caster,
      casterSide,
      spellGeHitHexes,
      workingTiles,
      random,
    )
    battle = ge.battle
    stacks = ge.battle.stacks
    tombstones = ge.battle.tombstones ?? tombstones
    groundEffects = ge.battle.groundEffects ?? groundEffects
    if (ge.tiles) {
      workingTiles = ge.tiles
    }
    lines.push(...ge.lines)
  }

  // Fireball: after the direct hit, each hex in intel/fire_radius_stat_div of the
  // aim independently rolls fire_drop_chance_pct to place Fire (incl. target hex).
  // Lives here (not ground_effect_chance_pct + per-target placement above).
  if (isFireballStats(stats) && aimHex) {
    const intel = casterStat(catalog, caster, MANA_RESOURCE_ID)
    const div = asFinite(stats.fire_radius_stat_div) ?? 9
    const chance = asFinite(stats.fire_drop_chance_pct) ?? 50
    const radius = Math.max(0, Math.floor(intel / Math.max(1, div)))
    const fireKeys: string[] = []
    let attempted = 0
    let hits = 0
    for (const tile of tiles) {
      if (hexDistance(aimHex, { q: tile.q, r: tile.r }) > radius) {
        continue
      }
      attempted += 1
      if (rollChancePct(chance, random)) {
        hits += 1
        fireKeys.push(occupancyKey(tile.q, tile.r))
      }
    }
    lines.push(
      chanceRollLog(ability.name, chance, hits > 0, {
        action: 'Fire drop per hex',
        success: `${hits}/${attempted} hexes catch.`,
        fail: `0/${attempted} hexes catch.`,
      }),
    )
    if (fireKeys.length > 0) {
      const fire = placeFireOnHexKeys(
        { ...battle, stacks, tombstones, groundEffects },
        catalog,
        caster,
        casterSide,
        fireKeys,
        workingTiles,
        ability,
      )
      battle = fire.battle
      stacks = fire.battle.stacks
      tombstones = fire.battle.tombstones ?? tombstones
      groundEffects = fire.battle.groundEffects ?? []
      if (fire.tiles) {
        workingTiles = fire.tiles
      }
      if (fire.placedKeys.length > 0) {
        flashes.push({ keys: fire.placedKeys, color: 'blue' })
      }
    }
  }

  const afterDamage = liveTargets()
  let buffKeys: string[] = []
  let debuffKeys: string[] = []
  for (const target of afterDamage) {
    const live = stacks.find((row) => row.id === target.id)
    if (!live) {
      continue
    }
    // Iron Will round immunity: block incoming stat debuffs (not friendly buffs).
    if (
      hasDebuffImmunity(live) &&
      ability.ability_type_id === ABILITY_TYPE_DEBUFF
    ) {
      lines.push(
        `${ability.name}: ${stackName(catalog, live)} immune to debuffs (Iron Will).`,
      )
      spellFct.begin(live)
      spellFct.resist(live.id, fctResistedAbilityLine(ability.name))
      continue
    }
    spellFct.begin(live)
    const next = applyOutputAndMitigationKeys(
      stats,
      ability,
      catalog,
      caster,
      live,
    )
    const rolled = applyRollAndSpeedKeys(
      stats,
      ability,
      catalog,
      caster,
      next.stack,
      random,
      casterSide,
    )
    const mutated = applyDeltaAllStats(
      stats,
      catalog,
      caster,
      casterSide,
      rolled.stack,
    )
    const swung = applyStrengthSwing(
      stats,
      catalog,
      caster,
      mutated.stack,
      casterSide,
    )
    const critted = applyCritBonuses(
      stats,
      catalog,
      caster,
      ability,
      swung.stack,
    )
    const rushed = applyChargeRush(
      stats,
      catalog,
      caster,
      ability,
      critted.stack,
      battle.order[battle.activeIndex],
    )
    const traits = applyPrecisionTraits(
      stats,
      catalog,
      caster,
      ability,
      rushed.stack,
      casterSide,
    )
    const notes = [
      ...next.notes,
      ...rolled.notes,
      ...mutated.notes,
      ...swung.notes,
      ...critted.notes,
      ...rushed.notes,
      ...traits.notes,
    ]
  if (notes.length === 0) {
      continue
    }
    stacks = writeCombatStack(stacks, live.id, traits.stack)
    lines.push(...notes.map((note) => `${ability.name}: ${note}.`))
    const key = occupancyKey(live.q, live.r)
    if (ability.ability_type_id === ABILITY_TYPE_DEBUFF) {
      debuffKeys.push(key)
    } else if (ability.ability_type_id === ABILITY_TYPE_BUFF) {
      buffKeys.push(key)
    } else if (stats.direction_by_target_side === true) {
      if (live.side === casterSide) {
        buffKeys.push(key)
      } else {
        debuffKeys.push(key)
      }
    } else if (
      Object.keys(stats).some(
        (entry) => OUTPUT_KEY.test(entry) || ROLL_MIN_KEY.test(entry),
      )
    ) {
      debuffKeys.push(key)
    } else {
      buffKeys.push(key)
    }
  }

  // Resurrection: revive a % of the targeted stack's dead units, or a
  // wiped own-side tombstone (full wipe leaves a marker to click).
  // Floor of 1 whenever deficit > 0 (S6-18-style) so small losses never
  // round the cast into a no-op; no-op only when there is truly 0 dead.
  const revivePctStat = asFinite(stats.revive_pct_stat)
  const revivePctMin = asFinite(stats.revive_pct_min)
  const revivePctMax = asFinite(stats.revive_pct_max)
  if (revivePctStat != null && revivePctMin != null && revivePctMax != null) {
    const intel = casterStat(catalog, caster, MANA_RESOURCE_ID)
    const rawPct = intel * revivePctStat
    const pct = Math.max(revivePctMin, Math.min(revivePctMax, rawPct))
    const percent = Math.floor(pct)
    if (percent > 0) {
      let revivedAny = false
      for (const target of liveTargets()) {
        const live = stacks.find((row) => row.id === target.id)
        if (!live || live.qty <= 0 || live.mirrorImageCopy) {
          continue
        }
        const dead = Math.max(0, live.startingQty - live.qty)
        if (dead <= 0) {
          continue
        }
        const revived = Math.min(
          dead,
          Math.max(1, Math.floor((dead * percent) / 100)),
        )
        const nextQty = Math.min(live.startingQty, live.qty + revived)
        if (nextQty <= live.qty) {
          continue
        }
        const revivedStack = { ...live, qty: nextQty }
        stacks = writeCombatStack(stacks, live.id, revivedStack)
        const rmeta = spellFct.begin(revivedStack)
        rmeta.reviveAttempted = true
        rmeta.revived += revived
        lines.push(
          `${ability.name}: ${stackName(catalog, live)} revived +${revived}.`,
        )
        buffKeys.push(occupancyKey(live.q, live.r))
        revivedAny = true
      }
      if (!revivedAny && aimHex) {
        const requiredTag = asFinite(stats.target_tag_required)
        const tomb = tombstoneAt(
          { ...battle, stacks, tombstones },
          aimHex.q,
          aimHex.r,
          catalog,
        )
        if (
          tomb &&
          tombstoneMatchesReviveTarget(
            tomb,
            casterSide,
            catalog,
            requiredTag ?? null,
          )
        ) {
          const dead = Math.max(0, tomb.deadQty)
          if (dead > 0) {
            const revived = Math.min(
              dead,
              Math.max(1, Math.floor((dead * percent) / 100)),
            )
            const anchor = nearestReviveAnchorForTombstone(
              { ...battle, stacks, tombstones },
              catalog,
              tomb,
              workingTiles,
            )
            if (!anchor) {
              lines.push(
                `${ability.name}: no room to revive ${unitById(catalog, tomb.unitId)?.name ?? 'unit'}.`,
              )
            } else {
              const raisedResult = applyTombToLivingStack(
                { ...battle, stacks, tombstones },
                tomb,
                catalog,
                revived,
                anchor,
              )
              stacks = raisedResult.battle.stacks
              tombstones = raisedResult.battle.tombstones ?? []
              const raised = raisedResult.stack
              const rmeta = spellFct.begin(raised)
              rmeta.reviveAttempted = true
              const tombBundle = tombReviveDisplayBundle(
                catalog,
                raised,
                raisedResult.revivedQty,
              )
              pushSpellBundle(tombBundle)
              lines.push(
                `${ability.name}: ${stackName(catalog, raised)} revived +${revived}.`,
              )
              for (const hex of tombstoneFootprintHexes(
                {
                  ...tomb,
                  q: anchor.q,
                  r: anchor.r,
                },
                catalog,
              )) {
                buffKeys.push(occupancyKey(hex.q, hex.r))
              }
            }
          }
        }
      }
    }
  }

  const conditionId = Math.floor(asFinite(stats.inflicts_condition) ?? 0)
  if (conditionId > 0) {
    const hitBudget = casterAbilityHitCount(catalog, caster, ability, stats)
    const durationDiv = statDiv(stats, 'duration_stat_div')
    const durationFromStat =
      durationDiv != null
        ? Math.floor(
            casterStat(catalog, caster, ability.resource_id) / durationDiv,
          )
        : null
    const chancePct = asFinite(stats.chance_pct)
    const resistStat =
      typeof stats.resist_stat === 'string' &&
      (stats.resist_stat === 'resistance' || stats.resist_stat === 'defense')
        ? stats.resist_stat
        : null
    for (const target of liveTargets()) {
      const live = stacks.find((row) => row.id === target.id)
      if (!live) {
        continue
      }
      if (hitBudget != null && hitBudget <= 0) {
        continue
      }
      const duration =
        hitBudget != null
          ? hitBudget
          : durationFromStat != null
            ? Math.max(1, durationFromStat)
            : Math.max(1, Math.floor(asFinite(stats.duration) ?? 1))
      if (duration <= 0) {
        continue
      }
      // BR S7-5: flat chance_pct gates condition attempt; missing resist_stat
      // means the effect cannot be resisted (tryInflictSpec skips the roll).
      if (chancePct != null) {
        const label = conditionName(catalog, conditionId)
        const triggered = rollChancePct(chancePct, random)
        lines.push(
          chanceRollLog(ability.name, chancePct, triggered, {
            action: `to inflict ${label}`,
          }),
        )
        if (!triggered) {
          continue
        }
      }
      const inflicted = tryInflictSpec(
        live,
        catalog,
        {
          conditionId,
          resistStat,
          duration,
          requiredTag: asFinite(stats.target_tag_required),
          extra: {
            roundTick: hitBudget == null,
            hitTick: hitBudget != null,
            breaksOnDamage: stats.breaks_on_damage === true,
            breakChancePctStat: asFinite(stats.break_chance_pct_stat) ?? undefined,
          },
        },
        random,
      )
      spellFct.begin(live)
      stacks = writeCombatStack(stacks, live.id, inflicted.stack)
      lines.push(...inflicted.lines)
      for (const row of inflicted.fctLines) {
        if (row.kind === 'resisted') {
          spellFct.resist(live.id, row)
        }
      }
      if (inflicted.lines.some((line) => line.includes('afflicted'))) {
        debuffKeys.push(occupancyKey(live.q, live.r))
      }
    }
  }

  if (stats.clears_conditions === true || stats.clears_stat_debuffs === true) {
    const primaryIds = new Set<string>()
    for (const target of liveTargets()) {
      const live = stacks.find((row) => row.id === target.id)
      if (!live || live.qty <= 0) {
        continue
      }
      primaryIds.add(live.id)
      let next = live
      const clearedLabels: string[] = []
      if (stats.clears_conditions === true) {
        const cleared = clearNegativeConditions(next, catalog)
        next = cleared.stack
        clearedLabels.push(...cleared.cleared)
      }
      if (stats.clears_stat_debuffs === true) {
        const cleared = clearStatDebuffs(next)
        next = cleared.stack
        clearedLabels.push(...cleared.cleared)
      }
      stacks = writeCombatStack(stacks, live.id, next)
      if (clearedLabels.length > 0) {
        markSpellTarget(live)
        lines.push(
          `${ability.name}: cleared ${clearedLabels.join(', ')} from ${stackName(catalog, live)}.`,
        )
        buffKeys.push(occupancyKey(live.q, live.r))
      }
    }
    const secondaryDiv = statDiv(stats, 'secondary_random_targets_stat_div')
    if (
      secondaryDiv != null &&
      stats.secondary_pool === 'friend_with_negative_condition'
    ) {
      const intel = heroEffectiveStatsForHero(catalog, caster).intel
      const want = Math.max(0, Math.floor(intel / secondaryDiv))
      if (want > 0) {
        const pool = stacks.filter(
          (row) =>
            row.side === casterSide &&
            row.qty > 0 &&
            !isHeroStack(row) &&
            !primaryIds.has(row.id) &&
            !isTerrainLosBlockerStack(row, catalog) &&
            hasNegativeCondition(row, catalog),
        )
        const picks = pickRandomSubset(pool, want, random)
        for (const pick of picks) {
          const live = stacks.find((row) => row.id === pick.id)
          if (!live || live.qty <= 0) {
            continue
          }
          let next = live
          const clearedLabels: string[] = []
          if (stats.clears_conditions === true) {
            const cleared = clearNegativeConditions(next, catalog)
            next = cleared.stack
            clearedLabels.push(...cleared.cleared)
          }
          if (stats.clears_stat_debuffs === true) {
            const cleared = clearStatDebuffs(next)
            next = cleared.stack
            clearedLabels.push(...cleared.cleared)
          }
          stacks = writeCombatStack(stacks, live.id, next)
          if (clearedLabels.length > 0) {
            markSpellTarget(live)
            lines.push(
              `${ability.name}: also cleared ${clearedLabels.join(', ')} from ${stackName(catalog, live)}.`,
            )
            buffKeys.push(occupancyKey(live.q, live.r))
          }
        }
      }
    }
  }

  // Iron Will: round-based immunity to conditions + stat debuffs after the cleanse.
  // Distinct from Hyper Focus (condition_immunity + uses — conditions only).
  if (asFlag(stats.grants_condition_immunity)) {
    const rounds = Math.max(1, Math.floor(asFinite(stats.duration) ?? 1))
    for (const target of liveTargets()) {
      const live = stacks.find((row) => row.id === target.id)
      if (!live || live.qty <= 0) {
        continue
      }
      markSpellTarget(live)
      stacks = writeCombatStack(stacks, live.id, {
        ...live,
        debuffImmunityRoundsLeft: Math.max(
          live.debuffImmunityRoundsLeft ?? 0,
          rounds,
        ),
      })
      lines.push(
        `${ability.name}: ${stackName(catalog, live)} immune to debuffs (${rounds} round${rounds === 1 ? '' : 's'}).`,
      )
      buffKeys.push(occupancyKey(live.q, live.r))
    }
  }

  if (
    stats.snapshot_qty_on_cast === true &&
    stats.prevents_death_once === true
  ) {
    const uses = Math.max(1, Math.floor(asFinite(stats.uses) ?? 1))
    for (const target of liveTargets()) {
      const live = stacks.find((row) => row.id === target.id)
      if (!live || live.qty <= 0) {
        continue
      }
      stacks = writeCombatStack(stacks, live.id, {
        ...live,
        guardianAngel: { snapshotQty: live.qty, usesLeft: uses },
      })
      lines.push(
        `${ability.name}: ${stackName(catalog, live)} protected (snapshot ${live.qty}).`,
      )
      buffKeys.push(occupancyKey(live.q, live.r))
    }
  }

  if (stats.ignores_sublethal_damage === true) {
    for (const target of liveTargets()) {
      const live = stacks.find((row) => row.id === target.id)
      if (!live || live.qty <= 0) {
        continue
      }
      stacks = writeCombatStack(stacks, live.id, {
        ...live,
        ignoresSublethal: true,
      })
      lines.push(
        `${ability.name}: ${stackName(catalog, live)} ignores sub-lethal hits.`,
      )
      buffKeys.push(occupancyKey(live.q, live.r))
    }
  }

  const minQtyDiv = asFinite(stats.min_qty_stat_div)
  if (minQtyDiv != null && minQtyDiv > 0) {
    const minQty = Math.max(
      0,
      Math.floor(
        casterStat(
          catalog,
          caster,
          ability.resource_id ?? ENERGY_RESOURCE_ID,
        ) / minQtyDiv,
      ),
    )
    const lastUnitHp = Math.max(
      1,
      Math.floor(asFinite(stats.min_qty_last_unit_hp) ?? 1),
    )
    if (minQty > 0) {
      for (const target of liveTargets()) {
        const live = stacks.find((row) => row.id === target.id)
        if (!live || live.qty <= 0) {
          continue
        }
        stacks = writeCombatStack(stacks, live.id, {
          ...live,
          lastStand: { minQty, lastUnitHp },
        })
        lines.push(
          `${ability.name}: ${stackName(catalog, live)} cannot drop below ${minQty} (last at ${lastUnitHp} HP).`,
        )
        buffKeys.push(occupancyKey(live.q, live.r))
      }
    }
  }

  if (stats.grants_extra_turn === true) {
    for (const target of liveTargets()) {
      const live = stacks.find((row) => row.id === target.id)
      if (!live || live.qty <= 0) {
        continue
      }
      const alreadyActed = live.hasActedThisRound
      const granted = resumeConditionRoundTicks({
        ...live,
        hasActedThisRound: alreadyActed ? false : live.hasActedThisRound,
        extraTurnThisRound: alreadyActed ? false : true,
      })
      stacks = writeCombatStack(stacks, live.id, granted)
      lines.push(
        alreadyActed
          ? `${ability.name}: ${stackName(catalog, live)} act again now.`
          : `${ability.name}: ${stackName(catalog, live)} will take an extra turn.`,
      )
      buffKeys.push(occupancyKey(live.q, live.r))
    }
  }

  if (stats.vampiric_strike === true || stats.revive_on_dmg_dealt === true) {
    for (const target of liveTargets()) {
      const live = stacks.find((row) => row.id === target.id)
      if (!live || live.qty <= 0) {
        continue
      }
      stacks = writeCombatStack(stacks, live.id, {
        ...live,
        vampiricStrike: true,
      })
      lines.push(
        `${ability.name}: ${stackName(catalog, live)} will revive from damage dealt.`,
      )
      buffKeys.push(occupancyKey(live.q, live.r))
    }
  }

  const setDefense = asFinite(stats.set_defense)
  const setResistance = asFinite(stats.set_resistance)
  const maxDmgMult = asFinite(stats.max_dmg_mult)
  const minDmgMult = asFinite(stats.min_dmg_mult)
  if (
    setDefense != null ||
    setResistance != null ||
    (maxDmgMult != null && maxDmgMult > 0) ||
    (minDmgMult != null && minDmgMult > 0)
  ) {
    const durationDiv = statDiv(stats, 'duration_stat_div')
    const rounds =
      durationDiv != null
        ? Math.max(
            0,
            Math.floor(
              casterStat(catalog, caster, ability.resource_id) / durationDiv,
            ),
          )
        : Math.max(0, Math.floor(asFinite(stats.duration) ?? 0))
    for (const target of liveTargets()) {
      const live = stacks.find((row) => row.id === target.id)
      if (!live || live.qty <= 0) {
        continue
      }
      const next: CombatStack = { ...live }
      const bits: string[] = []
      if (minDmgMult != null && minDmgMult > 0) {
        next.minDmgMult = minDmgMult
        bits.push(`min damage ×${minDmgMult}`)
      }
      if (maxDmgMult != null && maxDmgMult > 0) {
        next.maxDmgMult = maxDmgMult
        bits.push(`max damage ×${maxDmgMult}`)
      }
      if (
        rounds > 0 &&
        ((minDmgMult != null && minDmgMult > 0) ||
          (maxDmgMult != null && maxDmgMult > 0))
      ) {
        next.dmgMultRoundsLeft = rounds
      }
      if (setDefense != null) {
        next.defenseSet = Math.max(0, Math.floor(setDefense))
        if (rounds > 0) {
          next.defenseSetRoundsLeft = rounds
        }
        bits.push(`defense ${next.defenseSet}`)
      }
      if (setResistance != null) {
        next.resistanceSet = Math.max(0, Math.floor(setResistance))
        if (rounds > 0) {
          next.resistanceSetRoundsLeft = rounds
        }
        bits.push(`resistance ${next.resistanceSet}`)
      }
      if (rounds > 0) {
        bits.push(`${rounds} round${rounds === 1 ? '' : 's'}`)
      }
      stacks = writeCombatStack(stacks, live.id, next)
      lines.push(
        `${ability.name}: ${stackName(catalog, live)} ${bits.join(', ')}.`,
      )
      buffKeys.push(occupancyKey(live.q, live.r))
    }
  }

  if (stats.grants_kill_on_overflow === true) {
    for (const target of liveTargets()) {
      const live = stacks.find((row) => row.id === target.id)
      if (!live || live.qty <= 0) {
        continue
      }
      stacks = writeCombatStack(stacks, live.id, {
        ...live,
        killOnOverflow: true,
      })
      lines.push(
        `${ability.name}: ${stackName(catalog, live)} attacks kill on overflow.`,
      )
      buffKeys.push(occupancyKey(live.q, live.r))
    }
  }
  if (debuffKeys.length > 0) {
    flashes.push({ keys: debuffKeys, color: 'yellow' })
  }
  if (buffKeys.length > 0) {
    flashes.push({ keys: buffKeys, color: 'blue' })
  }

  // Mass Heal: top off every friendly stack's front-unit HP (sub-lethal only).
  if (stats.heals_to_full === true) {
    const healedKeys: string[] = []
    for (const target of liveTargets()) {
      const live = stacks.find((row) => row.id === target.id)
      if (!live || live.qty <= 0) {
        continue
      }
      const maxHp = stackMaxHealth(live, catalog)
      const hmetaFull = spellFct.begin(live)
      hmetaFull.healAttempted = true
      if (live.topHealth >= maxHp) {
        continue
      }
      const healedAmount = maxHp - live.topHealth
      const healedStack = {
        ...live,
        topHealth: maxHp,
      }
      stacks = writeCombatStack(stacks, live.id, healedStack)
      lines.push(
        `${ability.name}: ${stackName(catalog, live)} healed to full.`,
      )
      hmetaFull.healed += healedAmount
      healedKeys.push(occupancyKey(live.q, live.r))
    }
    if (healedKeys.length > 0) {
      flashes.push({ keys: healedKeys, color: 'green' })
    }
  }

  const wantHeal = stats.drain_heal === true || asFinite(stats.flat_heal) != null
  if (wantHeal) {
    const pool =
      stats.drain_heal === true
        ? healPool
        : Math.max(0, Math.floor(asFinite(stats.flat_heal) ?? 0))
    for (const target of liveTargets()) {
      const live = stacks.find((row) => row.id === target.id)
      if (live && live.qty > 0) {
        spellFct.begin(live).healAttempted = true
      }
    }
    const healed = applyHealPool(
      stacks,
      pool,
      catalog,
      liveTargets(),
      (stack, amount) => {
        const hmeta = spellFct.begin(stack)
        hmeta.healed += amount
      },
    )
    stacks = healed.stacks
    lines.push(...healed.notes)
    if (healed.healed > 0) {
      flashes.push({
        keys: liveTargets().map((row) => occupancyKey(row.q, row.r)),
        color: 'green',
      })
    }
  }

  // Brisk Renewal: battle-long end-of-round heal on the caster's side.
  let recurringHeals = [...(battle.recurringHeals ?? [])]
  if (stats.recurring_trigger === 'end_of_round') {
    const healPctStat = asFinite(stats.heal_pct_stat)
    const healMin = Math.max(1, Math.floor(asFinite(stats.heal_min) ?? 1))
    if (healPctStat != null) {
      recurringHeals.push({
        side: casterSide,
        healPctStat,
        healMin,
        intel: casterStat(catalog, caster, MANA_RESOURCE_ID),
        sourceAbilityId: ability.id,
      })
      const briskLabel = ability.name.trim()
      stacks = stacks.map((row) => {
        if (
          row.qty <= 0 ||
          row.side !== casterSide ||
          isTerrainLosBlockerStack(row, catalog)
        ) {
          return row
        }
        return {
          ...row,
          effectSourceAbilityId: {
            ...row.effectSourceAbilityId,
            [briskLabel]: ability.id,
          },
        }
      })
      lines.push(`${ability.name}: renews each round for the rest of battle.`)
      flashes.push({
        keys: liveTargets().map((row) => occupancyKey(row.q, row.r)),
        color: 'blue',
      })
    }
  }

  // Ice Shards: place blockers around the aimed target hex.
  if (isIceShardStats(stats)) {
    const around =
      aimHex ??
      (targets[0] != null ? { q: targets[0].q, r: targets[0].r } : null)
    if (around) {
      const shards = applyIceShardPlacement(
        { ...battle, stacks, tombstones },
        catalog,
        workingTiles,
        ability,
        stats,
        around,
        casterSide,
        random,
      )
      stacks = shards.battle.stacks
      lines.push(...shards.lines)
      flashes.push(...shards.flashes)
      if (shards.appears) {
        appears.push(...shards.appears)
      }
    }
  }

  // Earth Spikes with targets_hexes place one spike per bolt inside the hit
  // loop (synced to beat pacing). Batch radius drop is only for other abilities.
  if (isRadiusTerrainDropStats(stats) && aimHex) {
    const spikes = applyRadiusBlockerPlacement(
      { ...battle, stacks, tombstones },
      catalog,
      workingTiles,
      ability,
      stats,
      aimHex,
      casterSide,
      random,
    )
    stacks = spikes.battle.stacks
    lines.push(...spikes.lines)
    flashes.push(...spikes.flashes)
    if (spikes.appears) {
      appears.push(...spikes.appears)
    }
  }

  spellFct.flushRemaining((id) => stacks.find((row) => row.id === id))

  return {
    battle: syncTombstonesFromWipes(
      battle,
      { ...battle, stacks, tombstones, groundEffects, recurringHeals },
      catalog,
    ),
    dealt,
    flashes,
    lines,
    ...(beats.length > 0 ? { beats } : {}),
    ...(appears.length > 0 ? { appears } : {}),
    ...(workingTiles !== tiles ? { tiles: workingTiles } : {}),
    ...(displayBundles.length > 0 ? { displayBundles } : {}),
    ...(pushSlides.length > 0 ? { pushSlides } : {}),
    ...(chainHitStackIds.length > 0 ? { chainHitStackIds } : {}),
    ...(spellAimHexes.length > 0 ? { spellAimHexes } : {}),
  }
}

function stackPresentationFingerprint(stack: CombatStack): string {
  return `${stack.id}\t${stack.unitId}\t${stack.qty}\t${stack.q}\t${stack.r}\t${stack.topHealth}`
}

function stacksPresentationFingerprint(stacks: CombatStack[]): string {
  return [...stacks]
    .map(stackPresentationFingerprint)
    .sort()
    .join('\n')
}

function groundEffectsPresentationFingerprint(battle: CombatBattle): string {
  const zones = battle.groundEffects ?? []
  return JSON.stringify(
    zones
      .map((zone) => ({
        id: zone.id,
        templateId: zone.templateId,
        keys: [...(zone.hexKeys ?? [])].sort(),
      }))
      .sort((a, b) => String(a.id).localeCompare(String(b.id))),
  )
}

function tilesPresentationFingerprint(tiles: CombatTile[]): string {
  return JSON.stringify(
    tiles
      .map((tile) => ({
        q: tile.q,
        r: tile.r,
        blocksLos: tile.blocksLos,
        terrain: tile.terrain,
      }))
      .sort((a, b) => a.q - b.q || a.r - b.r),
  )
}

/** True when resolve did not change paint-visible stacks, ground zones, or tiles. */
export function combatBattlePresentationUnchanged(
  before: CombatBattle,
  after: CombatBattle,
  tilesBefore: CombatTile[],
  tilesAfter: CombatTile[] | undefined,
): boolean {
  if (
    stacksPresentationFingerprint(before.stacks) !==
    stacksPresentationFingerprint(after.stacks)
  ) {
    return false
  }
  if (
    groundEffectsPresentationFingerprint(before) !==
    groundEffectsPresentationFingerprint(after)
  ) {
    return false
  }
  if (tilesAfter === undefined) {
    return true
  }
  return (
    tilesPresentationFingerprint(tilesBefore) ===
    tilesPresentationFingerprint(tilesAfter)
  )
}

/**
 * Given a designed ability and a chosen aim hex/stack, apply its stats.
 * Null stats = not designed yet (skip, not an error).
 */
export function resolveAbility(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  tiles: CombatTile[],
  ability: AbilityRow,
  caster: Hero,
  casterSide: CombatSide,
  aim: { targetId: string | null; hex: Axial; lineDir?: Axial | null },
  heroes: CombatHeroes,
  random: () => number = Math.random,
): AbilityResolve | null {
  const stats = asRecord(ability.stats)
  if (!stats || !hasEffectKeys(stats)) {
    return null
  }
  // Seeds of Shadow: scatter intel×seed_count_stat Shadow tiles (no aim, no dmg).
  // Must run before the generic ground_effect_id disk placer.
  if (isSeedsOfShadowStats(stats)) {
    const factor = Math.max(0, asFinite(stats.seed_count_stat) ?? 0)
    const intel = casterStat(catalog, caster, MANA_RESOURCE_ID)
    const count = Math.max(0, Math.floor(intel * factor))
    const unitOcc = occupiedHexes(battle.stacks, catalog)
    const seeded = scatterShadowSeeds(
      battle,
      tiles,
      count,
      casterSide,
      catalog,
      unitOcc,
      random,
    )
    const placed = seeded.placedKeys.length
    return {
      battle: seeded.battle,
      log: {
        lines: [
          placed > 0
            ? `${ability.name}: ${placed} Shadow tile${placed === 1 ? '' : 's'} sprout${placed === 1 ? 's' : ''} (${seeded.attempted} seed${seeded.attempted === 1 ? '' : 's'}).`
            : `${ability.name}: no open ground for Shadow (${seeded.attempted} seed${seeded.attempted === 1 ? '' : 's'}).`,
        ],
      },
      flashes:
        placed > 0
          ? [{ keys: seeded.placedKeys, color: 'blue' }]
          : [],
    }
  }
  // Barricade (Barrier ability): line of ground_effect hexes (preview via aim keys).
  // Must run before the generic disk placer so line_length_stat_div wins.
  if (isBarrierStats(stats)) {
    const lengthDiv = asFinite(stats.line_length_stat_div)
    if (lengthDiv == null || lengthDiv <= 0) {
      return {
        battle,
        log: { lines: [] },
        flashes: [],
        noOp: true,
      }
    }
    const length = Math.max(
      1,
      Math.floor(
        casterStat(
          catalog,
          caster,
          ability.resource_id ?? ENERGY_RESOURCE_ID,
        ) / lengthDiv,
      ),
    )
    const dir = barrierLineDir(
      heroCasterHex(battle, casterSide),
      aim.hex,
      aim.lineDir,
    )
    const occupied = occupiedHexes(battle.stacks, catalog)
    const line = barrierLineHexes(
      aim.hex,
      length,
      dir,
      boardKeys(tiles),
      occupied,
      asFlag(stats.avoids_occupied_hexes),
    )
    if (line.length === 0) {
      return {
        battle,
        log: { lines: [`${ability.name}: no open hexes for a Barricade.`] },
        flashes: [],
        noOp: true,
      }
    }
    const base = buildGroundEffectFromAbility(
      catalog,
      ability,
      stats,
      caster,
      casterSide,
      aim.hex,
      tiles,
    )
    if (!base) {
      return {
        battle,
        log: { lines: [] },
        flashes: [],
        noOp: true,
      }
    }
    const effect = {
      ...base,
      hexKeys: line.map((hex) => occupancyKey(hex.q, hex.r)),
    }
    const placed = placeGroundEffectOnBattle(battle, effect, tiles)
    return {
      battle: placed.battle,
      ...(placed.tiles ? { tiles: placed.tiles } : {}),
      log: {
        lines: [
          `${ability.name}: ${effect.name} stretches across ${line.length} hex${
            line.length === 1 ? '' : 'es'
          }.`,
        ],
      },
      flashes: [
        {
          keys: effect.hexKeys,
          color: 'blue',
        },
      ],
      barrierDropPlacementIds: effect.hexKeys.map(
        (key) => `${effect.id}:${key}`,
      ),
    }
  }
  // Wildfire: Fire along the caster→target line (stops at aim; excludes origin).
  // Skip LOS-blocker hexes but continue past them toward the target.
  if (isWildfireStats(stats)) {
    const from = heroCasterHex(battle, casterSide)
    if (!from) {
      return {
        battle,
        log: { lines: [`${ability.name}: no hero hex to start from.`] },
        flashes: [],
        noOp: true,
      }
    }
    const board = boardKeys(tiles)
    const blocked = new Set(
      tiles
        .filter((tile) => tile.blocksLos)
        .map((tile) => occupancyKey(tile.q, tile.r)),
    )
    for (const key of liveWallLosKeys(battle.stacks, catalog, tiles)) {
      blocked.add(key)
    }
    const fireKeys = chargeLineHexes(from, aim.hex, board)
      .filter((hex) => !blocked.has(occupancyKey(hex.q, hex.r)))
      .map((hex) => occupancyKey(hex.q, hex.r))
    if (fireKeys.length === 0) {
      return {
        battle,
        log: { lines: [`${ability.name}: no open hexes for Fire.`] },
        flashes: [],
        noOp: true,
      }
    }
    const placed = placeFireOnHexKeys(
      battle,
      catalog,
      caster,
      casterSide,
      fireKeys,
      tiles,
      ability,
    )
    const fireLine = `${ability.name}: Fire races across ${placed.placedKeys.length} hex${
      placed.placedKeys.length === 1 ? '' : 'es'
    }.`
    const parsed = parseTarget(catalog, ability)
    const enemies = collectTargets(
      placed.battle,
      catalog,
      placed.tiles ?? tiles,
      casterSide,
      ability,
      stats,
      aim,
      parsed.group,
      parsed.spread,
      caster,
    )
    let outBattle = placed.battle
    let outTiles = placed.tiles
    const dmgLines: string[] = []
    let displayBundles: import('./combatDisplayEvent').HitDisplayBundle[] = []
    const spellFxMoments: import('./spellFxMoments').SpellFxMoment[] = []
    if (enemies.length > 0) {
      const dmg = applyOneEffect(
        outBattle,
        catalog,
        ability,
        stats,
        caster,
        casterSide,
        heroes,
        enemies,
        0,
        random,
        placed.tiles ?? tiles,
        aim.hex,
        spellFxMoments,
      )
      outBattle = dmg.battle
      dmgLines.push(...dmg.lines)
      if (dmg.tiles) {
        outTiles = dmg.tiles
      }
      if (dmg.displayBundles?.length) {
        displayBundles = dmg.displayBundles
      }
    }
    return {
      battle: outBattle,
      ...(outTiles ? { tiles: outTiles } : {}),
      log: {
        lines: [fireLine, ...dmgLines],
      },
      flashes: [{ keys: placed.placedKeys, color: 'blue' }],
      spellPlacedTrailKeys: placed.placedKeys,
      ...(displayBundles.length > 0 ? { displayBundles } : {}),
      ...(spellFxMoments.length > 0 ? { spellFxMoments } : {}),
    }
  }
  // Ground-effect abilities: place the zone only. Detonation / passive numbers
  // are snapshotted onto the zone — never resolve as an instant board effect.
  // Hybrids (Fireball / Meteor) fall through to applyOneEffect.
  if (isPlaceOnlyGroundEffect(stats)) {
    const effect = buildGroundEffectFromAbility(
      catalog,
      ability,
      stats,
      caster,
      casterSide,
      aim.hex,
      tiles,
      battle.round,
    )
    if (!effect) {
      return {
        battle,
        log: { lines: [] },
        flashes: [],
        noOp: true,
      }
    }
    const placed = placeGroundEffectOnBattle(battle, effect, tiles)
    return {
      battle: placed.battle,
      ...(placed.tiles ? { tiles: placed.tiles } : {}),
      log: {
        lines: [
          `${ability.name}: ${effect.name} placed (${effect.hexKeys.length} hex${
            effect.hexKeys.length === 1 ? '' : 'es'
          }).`,
        ],
      },
      flashes: [
        {
          keys: effect.hexKeys,
          color: effect.hidden ? 'yellow' : 'blue',
        },
      ],
    }
  }
  if (stats.ends_round_immediately === true) {
    const actorId = battle.order[battle.activeIndex]
    const actor = actorId
      ? battle.stacks.find((row) => row.id === actorId)
      : null
    const unitLabel =
      actor && actor.qty > 0 && !isHeroStack(actor)
        ? `${actor.qty} ${stackName(catalog, actor)}`
        : 'this unit'
    const rallyLabel = ability.name.trim()
    return {
      battle: {
        ...battle,
        rallyEndAfterStackId: actorId,
        rallySkipDurationTicks: stats.skips_duration_tick === true,
        stacks: battle.stacks.map((row) => {
          if (actorId == null || row.id !== actorId) {
            return row
          }
          return {
            ...row,
            effectSourceAbilityId: {
              ...row.effectSourceAbilityId,
              [rallyLabel]: ability.id,
            },
          }
        }),
      },
      log: {
        lines: [`${ability.name}: the round ends after ${unitLabel}'s turn`],
        holdTurn: true,
      },
      flashes: [],
    }
  }
  if (asFlag(stats.self_teleport)) {
    const landing = aim.hex
    const subject =
      (aim.targetId
        ? battle.stacks.find((row) => row.id === aim.targetId)
        : null) ?? null
    if (
      !subject ||
      subject.qty <= 0 ||
      subject.side !== casterSide ||
      isHeroStack(subject)
    ) {
      return {
        battle,
        log: { lines: [] },
        flashes: [],
        noOp: true,
      }
    }
    const relocated = relocateToHex(
      battle,
      catalog,
      tiles,
      subject.id,
      landing,
    )
    if (!relocated.moved) {
      return {
        battle,
        log: { lines: [] },
        flashes: [],
        noOp: true,
      }
    }
    const triggered = tryTriggerGroundEffectsOnEnter(
      relocated.battle,
      subject.id,
      catalog,
      tiles,
      heroes,
      random,
      { isFinalMoveStep: true },
    )
    const delay = Math.max(
      0,
      Math.floor(asFinite(stats.move_delay_ms) ?? 500),
    )
    return {
      battle: triggered.battle,
      log: {
        lines: [
          `${ability.name}: ${stackName(catalog, subject)} steps to (${landing.q},${landing.r}).`,
          ...triggered.lines,
        ],
      },
      flashes: [
        {
          keys: [
            occupancyKey(subject.q, subject.r),
            occupancyKey(landing.q, landing.r),
            ...triggered.hitKeys,
          ],
          color: 'blue',
        },
      ],
      moveDelayMs: delay,
      preMoveBattle: battle,
    }
  }
  if (asFlag(stats.duplicates_target)) {
    const subject =
      (aim.targetId
        ? battle.stacks.find((row) => row.id === aim.targetId)
        : null) ?? null
    if (!subject || subject.qty <= 0) {
      return {
        battle,
        log: { lines: [] },
        flashes: [],
        noOp: true,
      }
    }
    const mirrored = applyMirrorImage(
      battle,
      catalog,
      tiles,
      ability,
      stats,
      caster,
      casterSide,
      subject,
    )
    return {
      battle: mirrored.battle,
      log: {
        lines:
          mirrored.lines.length > 0
            ? mirrored.lines
            : [`${ability.name} had no effect.`],
      },
      flashes: mirrored.flashes,
      ...(mirrored.appears && mirrored.appears.length > 0
        ? { appears: mirrored.appears }
        : {}),
    }
  }
  if (isSummonStats(stats)) {
    const summoned = applySummonFromStats(
      battle,
      catalog,
      tiles,
      ability,
      stats,
      caster,
      casterSide,
      random,
      { targetId: aim.targetId, hex: aim.hex },
    )
    const lines =
      summoned.lines.length > 0
        ? summoned.lines
        : [`${ability.name} had no effect.`]
    return {
      battle: summoned.battle,
      log: { lines },
      flashes: summoned.flashes,
      ...(summoned.appears && summoned.appears.length > 0
        ? { appears: summoned.appears }
        : {}),
    }
  }
  const parsed = parseTarget(catalog, ability)
  const enemyStats = asRecord(stats.enemy_effect)
  const allyStats = asRecord(stats.ally_effect)
  const lines: string[] = []
  const flashes: AbilityFlash[] = []
  const beats: AbilityBeat[] = []
  const appears: MidBattleAppearSlot[] = []
  const spellFxMoments: SpellFxMoment[] = []
  let spellDisplayBundles: HitDisplayBundle[] = []
  let pushSlides: import('./pushSlidePresentation').PushSlidePresentation[] = []
  let chainHitStackIds: string[] = []
  let spellAimHexes: Array<{ q: number; r: number }> = []
  let next = battle
  let dealt = 0
  let nextTiles: CombatTile[] | undefined

  const mergeDisplay = (
    rows: HitDisplayBundle[] | undefined,
    beatRows?: HitDisplayBundle[],
  ) => {
    if (!rows || rows.length === 0) {
      return
    }
    const beatSet = new Set(beatRows ?? [])
    const add = beatSet.size > 0 ? rows.filter((row) => !beatSet.has(row)) : rows
    if (add.length > 0) {
      spellDisplayBundles = [...spellDisplayBundles, ...add]
    }
  }

  if (enemyStats || allyStats) {
    if (enemyStats) {
      const enemies = collectTargets(
        next,
        catalog,
        tiles,
        casterSide,
        ability,
        enemyStats,
        aim,
        'enemy',
        parsed.spread,
        caster,
      )
      const result = applyOneEffect(
        next,
        catalog,
        ability,
        enemyStats,
        caster,
        casterSide,
        heroes,
        enemies,
        0,
        random,
        nextTiles ?? tiles,
        aim.hex,
        spellFxMoments,
      )
      next = result.battle
      dealt += result.dealt
      lines.push(...result.lines)
      flashes.push(...result.flashes)
      if (result.beats) {
        beats.push(...result.beats)
      }
      if (result.appears) {
        appears.push(...result.appears)
      }
      if (result.tiles) {
        nextTiles = result.tiles
      }
      mergeDisplay(
        result.displayBundles,
        result.beats?.flatMap((beat) => beat.displayBundles ?? []),
      )
      if (result.pushSlides) {
        pushSlides = [...pushSlides, ...result.pushSlides]
      }
      if (result.chainHitStackIds) {
        chainHitStackIds = [...chainHitStackIds, ...result.chainHitStackIds]
      }
      if (result.spellAimHexes) {
        spellAimHexes = [...spellAimHexes, ...result.spellAimHexes]
      }
    }
    if (allyStats) {
      const allies = collectTargets(
        next,
        catalog,
        nextTiles ?? tiles,
        casterSide,
        ability,
        allyStats,
        aim,
        'friend',
        'all',
        caster,
      )
      const result = applyOneEffect(
        next,
        catalog,
        ability,
        allyStats,
        caster,
        casterSide,
        heroes,
        allies,
        dealt,
        random,
        nextTiles ?? tiles,
        aim.hex,
        spellFxMoments,
      )
      next = result.battle
      lines.push(...result.lines)
      flashes.push(...result.flashes)
      if (result.beats) {
        beats.push(...result.beats)
      }
      if (result.appears) {
        appears.push(...result.appears)
      }
      if (result.tiles) {
        nextTiles = result.tiles
      }
      mergeDisplay(
        result.displayBundles,
        result.beats?.flatMap((beat) => beat.displayBundles ?? []),
      )
      if (result.pushSlides) {
        pushSlides = [...pushSlides, ...result.pushSlides]
      }
      if (result.spellAimHexes) {
        spellAimHexes = [...spellAimHexes, ...result.spellAimHexes]
      }
    }
  } else {
    const targets = collectTargets(
      next,
      catalog,
      tiles,
      casterSide,
      ability,
      stats,
      aim,
      parsed.group,
      parsed.spread,
      caster,
    )
    const result = applyOneEffect(
      next,
      catalog,
      ability,
      stats,
      caster,
      casterSide,
      heroes,
      targets,
      0,
      random,
      tiles,
      aim.hex,
      spellFxMoments,
    )
    next = result.battle
    lines.push(...result.lines)
    flashes.push(...result.flashes)
    if (result.beats) {
      beats.push(...result.beats)
    }
    if (result.appears) {
      appears.push(...result.appears)
    }
    if (result.tiles) {
      nextTiles = result.tiles
    }
    mergeDisplay(
      result.displayBundles,
      result.beats?.flatMap((beat) => beat.displayBundles ?? []),
    )
    if (result.pushSlides) {
      pushSlides = [...pushSlides, ...result.pushSlides]
    }
    if (result.chainHitStackIds) {
      chainHitStackIds = [...chainHitStackIds, ...result.chainHitStackIds]
    }
    if (result.spellAimHexes) {
      spellAimHexes.push(...result.spellAimHexes)
    }
  }

  if (lines.length === 0 && appears.length > 0) {
    lines.push(
      `${ability.name}: ${appears.length} stack${appears.length === 1 ? '' : 's'} appear.`,
    )
  }
  if (lines.length === 0) {
    // Utility/Buff/Debuff-style abilities should not spend resource/cooldown
    // when they would have no eligible effect.
    if (ability.ability_type_id === 1) {
      lines.push(`${ability.name} had no effect.`)
    }
  }
  {
    const beforeOrder = next.order.join('\0')
    let handover:
      | import('./battle').InitiativeHandover
      | undefined
    if (combatSpeedChangedSides(battle, next, catalog).length > 0) {
      const resort = resortBattleAfterCombatSpeedChange(battle, next, catalog)
      next = resort.battle
      handover = resort.handover
    } else if (asFlag(stats.resorts_remaining_initiative)) {
      const resort = resortRemainingInitiative(next, catalog)
      next = resort.battle
      handover = resort.handover
    }
    if (handover) {
      const promoted = next.stacks.find(
        (row) => row.id === handover!.newActiveStackId,
      )
      if (promoted) {
        const speed = stackCombatSpeed(promoted, catalog) ?? 0
        lines.push(
          `${stackName(catalog, promoted)} acts first (Speed now ${speed})`,
        )
      }
    } else if (next.order.join('\0') !== beforeOrder) {
      lines.push(`${ability.name}: remaining initiative re-sorted.`)
    }
  }
  const holdTurn = stats.no_turn_cost === true
  return {
    battle: next,
    log: { lines, ...(holdTurn ? { holdTurn: true } : {}) },
    flashes,
    ...(beats.length > 0 ? { beats } : {}),
    ...(appears.length > 0 ? { appears } : {}),
    ...(nextTiles ? { tiles: nextTiles } : {}),
    ...(spellDisplayBundles.length > 0
      ? { displayBundles: spellDisplayBundles }
      : {}),
    ...(spellFxMoments.length > 0 ? { spellFxMoments } : {}),
    ...(chainHitStackIds.length > 0 ? { chainHitStackIds } : {}),
    ...(pushSlides.length > 0 ? { pushSlides } : {}),
    ...(spellAimHexes.length > 0 ? { spellAimHexes } : {}),
    noOp:
      ability.ability_type_id !== 1 &&
      lines.length === 0 &&
      combatBattlePresentationUnchanged(battle, next, tiles, nextTiles)
        ? true
        : undefined,
  }
}
