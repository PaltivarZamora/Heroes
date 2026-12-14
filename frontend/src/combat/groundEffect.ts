import type { Axial } from '../hex/hero'
import { hexDistance } from '../hex/pathfinding'
import type { AbilityRow, GroundEffectRow, ReferenceCatalog, UnitCombatAbilities } from '../town/catalog'
import {
  commandingHeroStats,
  hexTerrainByName,
  unitAttackShape,
  unitById,
  unitHasTag,
} from '../town/catalog'
import type { Hero } from '../session/types'
import {
  isHeroStack,
  noteUnitDeaths,
  stackMaxHealth,
  type CombatBattle,
  type CombatGroundEffect,
  type CombatSide,
  type CombatStack,
  type CombatTile,
} from './battle'
import {
  applyStackDamage,
  heroForSide,
  mitigateIncoming,
  type CombatHeroes,
} from './attack'
import { tryInflictSpec, applyBreaksOnDamage } from './condition'
import {
  chanceRollLog,
  rollChancePct,
  rollChancePctDetailed,
  summarizeGroundEffectLine,
} from './combatLog'
import { occupancyKey, stackFootprint } from './occupancy'
import { hexKey, moveKindForUnit, type MoveKind } from './movement'
import { syncTombstonesFromWipes } from './tombstone'
import { placeShadowOnEmptyHexes, SHADOW_GROUND_EFFECT_ID } from './shadow'
import { applySelfRezThenTombstones } from './confluence'
import { isSiegeEngineUnit, isWallSegmentUnit } from './siege'
import { smokeBombEvasionPct } from './abilityStatMath'
import type { DmgKind } from './attack'

export { zoneEvasionPctForStack, visibleGroundEffects } from './groundEvasion'

export const UNIT_TRAP_BLAST_EFFECT = 'unit_trap_blast'

let groundEffectSeq = 0

function nextGroundId(): string {
  groundEffectSeq += 1
  return `ge-${groundEffectSeq}`
}

function asFinite(value: unknown): number | null {
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : null
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  return value as Record<string, unknown>
}

function stackName(catalog: ReferenceCatalog, stack: CombatStack): string {
  return unitById(catalog, stack.unitId)?.name ?? 'Unknown'
}

function casterStrength(
  catalog: ReferenceCatalog,
  caster: Hero | null | undefined,
): number {
  return commandingHeroStats(catalog, caster).strength
}

function casterIntel(
  catalog: ReferenceCatalog,
  caster: Hero | null | undefined,
): number {
  return commandingHeroStats(catalog, caster).intel
}

export const FIRE_GROUND_EFFECT_ID = 6
export const STORM_GROUND_EFFECT_ID = 7
/** Siege Moat hazard — flat entry/turn-start damage (not Fire). */
export const MOAT_GROUND_EFFECT_ID = 8
/**
 * Default Fire fizzle list — `terrain` table ids for Water / Shallow / Swamp.
 * Prefer ability.stats.fizzle_terrain_ids when present.
 */
export const DEFAULT_FIRE_FIZZLE_TERRAIN_IDS = [3, 20, 21] as const
const DEFAULT_STORM_EXPIRES_ROUNDS = 2
/** Matches former terrain_type.Moat.entry_damage. */
const DEFAULT_MOAT_FLAT_DMG = 15

/** Fire (id 6) — not Storm or Moat; those share timing but are separate templates. */
function isFireMechanic(
  mechanicType: string,
  effect: string,
  templateId: number,
): boolean {
  if (
    templateId === STORM_GROUND_EFFECT_ID ||
    templateId === MOAT_GROUND_EFFECT_ID ||
    effect === 'moat'
  ) {
    return false
  }
  return (
    templateId === FIRE_GROUND_EFFECT_ID ||
    effect === 'fire' ||
    (mechanicType === 'entry_and_turn_start_damage' &&
      templateId !== STORM_GROUND_EFFECT_ID &&
      templateId !== MOAT_GROUND_EFFECT_ID)
  )
}

function isStormMechanic(
  _effect: string,
  templateId: number,
): boolean {
  return templateId === STORM_GROUND_EFFECT_ID
}

export function isMoatMechanic(
  effect: string,
  templateId: number,
): boolean {
  return templateId === MOAT_GROUND_EFFECT_ID || effect === 'moat'
}

/** Fire or Storm: entry + turn-start flat damage zones (Moat ticks separately). */
function isEntryTurnStartDamageZone(zone: {
  templateId: number
  mechanicType: string
  effect: string
}): boolean {
  return (
    isFireMechanic(zone.mechanicType, zone.effect, zone.templateId) ||
    isStormMechanic(zone.effect, zone.templateId)
  )
}

/** Resolve fizzle terrain ids from ability.stats (or default Water/Shallow/Swamp). */
export function fireFizzleTerrainIdsFromStats(
  stats: Record<string, unknown> | null | undefined,
): number[] {
  const raw = stats?.fizzle_terrain_ids
  if (Array.isArray(raw)) {
    const ids = raw
      .map((value) => Math.floor(Number(value)))
      .filter((id) => Number.isFinite(id) && id > 0)
    if (ids.length > 0) {
      return [...new Set(ids)]
    }
  }
  return [...DEFAULT_FIRE_FIZZLE_TERRAIN_IDS]
}

/**
 * Drop hexes whose combat tile matches a fizzle `terrain.id`.
 * Attempts still "count" for bolt/roll trackers — only actual placement is skipped.
 */
export function filterFirePlaceableHexKeys(
  hexKeys: string[],
  tiles: CombatTile[] | undefined,
  catalog: ReferenceCatalog,
  fizzleTerrainIds?: readonly number[] | null,
): string[] {
  const unique = [...new Set(hexKeys.filter((key) => key.length > 0))]
  if (!tiles || tiles.length === 0) {
    return unique
  }
  const fizzleIds = new Set(
    (fizzleTerrainIds?.length
      ? fizzleTerrainIds
      : DEFAULT_FIRE_FIZZLE_TERRAIN_IDS
    ).filter((id) => id > 0),
  )
  if (fizzleIds.size === 0) {
    return unique
  }
  const byKey = new Map(
    tiles.map((tile) => [occupancyKey(tile.q, tile.r), tile]),
  )
  return unique.filter((key) => {
    const tile = byKey.get(key)
    if (!tile) {
      return true
    }
    const terrain = hexTerrainByName(catalog, tile.terrain)
    if (!terrain) {
      return true
    }
    return !fizzleIds.has(terrain.id)
  })
}

export function unitImmuneToFire(
  catalog: ReferenceCatalog,
  stack: CombatStack,
): boolean {
  if (isHeroStack(stack)) {
    return false
  }
  return unitAttackShape(unitById(catalog, stack.unitId)).immuneToFire === true
}

export function unitImmuneToLightning(
  catalog: ReferenceCatalog,
  stack: CombatStack,
): boolean {
  if (isHeroStack(stack)) {
    return false
  }
  return (
    unitAttackShape(unitById(catalog, stack.unitId)).immuneToLightning === true
  )
}

function unitImmuneToZone(
  catalog: ReferenceCatalog,
  stack: CombatStack,
  zone: { templateId: number; effect: string; mechanicType?: string },
): boolean {
  if (zone.templateId === STORM_GROUND_EFFECT_ID) {
    return unitImmuneToLightning(catalog, stack)
  }
  if (zone.templateId === FIRE_GROUND_EFFECT_ID) {
    return unitImmuneToFire(catalog, stack)
  }
  return false
}

function parseMechanicTagIds(raw: unknown): number[] {
  if (Array.isArray(raw)) {
    return raw
      .map((entry) => Math.floor(Number(entry)))
      .filter((id) => Number.isFinite(id) && id > 0)
  }
  const single = asFinite(raw)
  return single != null && single > 0 ? [Math.floor(single)] : []
}

/** `ground_effect.mechanic.auto_expires_rounds` when present. */
export function autoExpiresRoundsFromMechanic(
  mechanic: Record<string, unknown> | null | undefined,
): number | null {
  const n = asFinite(mechanic?.auto_expires_rounds)
  if (n == null || n <= 0) {
    return null
  }
  return Math.max(1, Math.floor(n))
}

export function stormExpiresRounds(catalog: ReferenceCatalog): number {
  const mechanic = asRecord(
    resolveGroundEffectTemplate(catalog, STORM_GROUND_EFFECT_ID).mechanic,
  )
  return (
    autoExpiresRoundsFromMechanic(mechanic) ?? DEFAULT_STORM_EXPIRES_ROUNDS
  )
}

/** Bonus mult from template mechanic vs tagged units (1 when no match). */
export function groundEffectMechanicBonusMult(
  catalog: ReferenceCatalog,
  templateId: number,
  stack: CombatStack,
): number {
  const mechanic = asRecord(
    resolveGroundEffectTemplate(catalog, templateId).mechanic,
  )
  const mult = asFinite(mechanic?.bonus_dmg_mult)
  if (mult == null || mult <= 0 || mult === 1) {
    return 1
  }
  const tags = parseMechanicTagIds(mechanic?.bonus_dmg_tag)
  if (tags.length === 0) {
    return 1
  }
  const unit = unitById(catalog, stack.unitId)
  if (!tags.some((tag) => unitHasTag(unit, tag))) {
    return 1
  }
  return mult
}

function parseMoveKinds(raw: unknown): MoveKind[] {
  if (!Array.isArray(raw)) {
    return []
  }
  const out: MoveKind[] = []
  for (const entry of raw) {
    if (typeof entry !== 'string') {
      continue
    }
    const n = entry.trim().toLowerCase()
    if (n === 'ground' || n === 'submerge' || n === 'walker') {
      // Legacy "submerge" filter strings map to Walker (ground).
      out.push('ground')
    } else if (n === 'flying' || n === 'fly') {
      out.push('flying')
    } else if (n === 'hover') {
      out.push('hover')
    }
  }
  return out
}

export function groundEffectById(
  catalog: ReferenceCatalog,
  id: number,
): GroundEffectRow | null {
  return catalog.ground_effect.find((row) => row.id === id) ?? null
}

/** Most-recent-wins: clear only the overlapping hexes from existing zones. */
export function replaceOverlappingGroundEffects(
  battle: CombatBattle,
  hexKeys: string[],
): CombatGroundEffect[] {
  const want = new Set(hexKeys)
  const kept: CombatGroundEffect[] = []
  for (const row of battle.groundEffects ?? []) {
    const remain = row.hexKeys.filter((key) => !want.has(key))
    if (remain.length === row.hexKeys.length) {
      kept.push(row)
      continue
    }
    if (remain.length === 0) {
      continue
    }
    kept.push({
      ...row,
      hexKeys: remain,
      tilePrevious: row.tilePrevious?.filter(
        (snap) => !want.has(occupancyKey(snap.q, snap.r)),
      ),
    })
  }
  return kept
}

export function clearGroundEffectsOnKeys(
  battle: CombatBattle,
  hexKeys: ReadonlySet<string> | string[],
  chancePct = 100,
  random: () => number = Math.random,
  tiles?: CombatTile[],
): { battle: CombatBattle; cleared: number; tiles?: CombatTile[] } {
  const want = hexKeys instanceof Set ? hexKeys : new Set(hexKeys)
  if (want.size === 0) {
    return { battle, cleared: 0, ...(tiles ? { tiles } : {}) }
  }
  const kept: CombatGroundEffect[] = []
  const restore: NonNullable<CombatGroundEffect['tilePrevious']> = []
  let cleared = 0
  for (const row of battle.groundEffects ?? []) {
    const hits = row.hexKeys.some((key) => want.has(key))
    if (!hits) {
      kept.push(row)
      continue
    }
    if (chancePct < 100 && random() * 100 >= chancePct) {
      kept.push(row)
      continue
    }
    cleared += 1
    if (row.tilePrevious && row.tilePrevious.length > 0) {
      restore.push(...row.tilePrevious)
    }
  }
  if (cleared === 0) {
    return { battle, cleared: 0, ...(tiles ? { tiles } : {}) }
  }
  let nextTiles = tiles
  if (nextTiles && restore.length > 0) {
    nextTiles = restoreTilesFromSnapshots(nextTiles, restore)
  }
  return {
    battle: { ...battle, groundEffects: kept },
    cleared,
    ...(nextTiles ? { tiles: nextTiles } : {}),
  }
}

function restoreTilesFromSnapshots(
  tiles: CombatTile[],
  snapshots: NonNullable<CombatGroundEffect['tilePrevious']>,
): CombatTile[] {
  const byKey = new Map(
    snapshots.map((row) => [occupancyKey(row.q, row.r), row]),
  )
  return tiles.map((tile) => {
    const prev = byKey.get(occupancyKey(tile.q, tile.r))
    if (!prev) {
      return tile
    }
    return {
      ...tile,
      terrain: prev.terrain,
      blocked: prev.blocked,
      blocksLos: prev.blocksLos,
      movementCostMultiplier: prev.movementCostMultiplier,
    }
  })
}

function stampBlockingOntoTiles(
  tiles: CombatTile[],
  hexKeys: string[],
  blocksMovement: boolean,
  blocksLos: boolean,
): {
  tiles: CombatTile[]
  previous: NonNullable<CombatGroundEffect['tilePrevious']>
} {
  if (!blocksMovement && !blocksLos) {
    return { tiles, previous: [] }
  }
  const want = new Set(hexKeys)
  const previous: NonNullable<CombatGroundEffect['tilePrevious']> = []
  const next = tiles.map((tile) => {
    const key = occupancyKey(tile.q, tile.r)
    if (!want.has(key)) {
      return tile
    }
    previous.push({
      q: tile.q,
      r: tile.r,
      terrain: tile.terrain,
      blocked: tile.blocked,
      blocksLos: tile.blocksLos,
      movementCostMultiplier: tile.movementCostMultiplier,
    })
    return {
      ...tile,
      blocked: blocksMovement ? true : tile.blocked,
      blocksLos: blocksLos ? true : tile.blocksLos,
    }
  })
  return { tiles: next, previous }
}

export function tickGroundEffectDurations(
  battle: CombatBattle,
): CombatBattle {
  const rows = battle.groundEffects ?? []
  if (rows.length === 0) {
    return battle
  }
  const next = rows
    .map((row) => {
      if (row.roundsLeft == null) {
        return row
      }
      return { ...row, roundsLeft: row.roundsLeft - 1 }
    })
    .filter((row) => row.roundsLeft == null || row.roundsLeft > 0)
  if (next.length === rows.length && next.every((row, i) => row === rows[i])) {
    return battle
  }
  return { ...battle, groundEffects: next }
}

function diskKeys(
  center: Axial,
  radius: number,
  tiles: CombatTile[],
): string[] {
  const keys: string[] = []
  for (const tile of tiles) {
    if (hexDistance(center, { q: tile.q, r: tile.r }) <= radius) {
      keys.push(occupancyKey(tile.q, tile.r))
    }
  }
  return keys
}

function trapFuseRoundsFromStats(
  stats: Record<string, unknown>,
): number | null {
  const n = Number(stats.trap_fuse_rounds)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null
}

export function buildGroundEffectFromAbility(
  catalog: ReferenceCatalog,
  ability: AbilityRow,
  stats: Record<string, unknown>,
  caster: Hero | null | undefined,
  casterSide: CombatSide,
  aim: Axial,
  tiles: CombatTile[],
  placedRound?: number,
): CombatGroundEffect | null {
  const templateId = Math.floor(asFinite(stats.ground_effect_id) ?? 0)
  if (templateId <= 0) {
    return null
  }
  const template = resolveGroundEffectTemplate(catalog, templateId)
  const mechanic = asRecord(template.mechanic)
  if (!mechanic) {
    return null
  }
  const strength = casterStrength(catalog, caster)
  const intel = casterIntel(catalog, caster)
  const mechanicType =
    typeof mechanic.type === 'string' ? mechanic.type : 'passive_zone'
  const effect =
    typeof mechanic.effect === 'string' ? mechanic.effect : ''
  const triggerMoveTypes = parseMoveKinds(mechanic.trigger_move_types)

  const placementRadius = Math.max(0, Math.floor(asFinite(stats.radius) ?? 0))
  // Placement disk uses ability `radius` only — never explosion `radius_stat_div`.
  const hexKeys =
    mechanicType === 'trigger_zone' || placementRadius <= 0
      ? [occupancyKey(aim.q, aim.r)]
      : diskKeys(aim, placementRadius, tiles)

  const dmgMult = asFinite(stats.flat_dmg_flat_stat)
  const chanceMult = asFinite(stats.chance_pct_flat_stat)
  const flatChancePct = asFinite(stats.chance_pct)
  const explodeDiv = asFinite(stats.radius_stat_div)
  const duration = asFinite(stats.duration)

  const resistRaw = stats.resist_stat
  const resistStat =
    resistRaw === 'resistance' || resistRaw === 'defense' ? resistRaw : null

  // Fire / Storm: snapshot caster intel once at placement (not live later).
  let flatDmg = 0
  const mechanicExpires = autoExpiresRoundsFromMechanic(mechanic)
  let roundsLeft: number | null =
    mechanicType === 'trigger_zone'
      ? null
      : duration != null
        ? Math.max(1, Math.floor(duration))
        : mechanicExpires
  if (
    isStormMechanic(effect, templateId) ||
    isFireMechanic(mechanicType, effect, templateId)
  ) {
    flatDmg = Math.max(0, Math.floor(intel))
    if (isFireMechanic(mechanicType, effect, templateId)) {
      roundsLeft = null
    } else if (duration == null && mechanicExpires != null) {
      roundsLeft = mechanicExpires
    }
  } else if (dmgMult != null) {
    flatDmg = Math.max(0, Math.floor(strength * dmgMult))
  }

  // BR S7-5: prefer flat chance_pct; legacy chance_pct_flat_stat × STR remains
  // only when flat chance is absent.
  const stunChancePct =
    flatChancePct != null
      ? Math.max(0, Math.min(100, Math.floor(flatChancePct)))
      : chanceMult != null
        ? Math.max(0, Math.floor(strength * chanceMult))
        : 0

  const fuseRounds =
    mechanicType === 'trigger_zone' ? trapFuseRoundsFromStats(stats) : null
  return {
    id: nextGroundId(),
    templateId,
    name: template.name || ability.name,
    imagePath: template.image_path,
    layer: template.display_rules?.layer ?? 'below_units',
    hexKeys,
    casterSide,
    hidden: template.hidden === true,
    roundsLeft,
    mechanicType,
    effect,
    triggerMoveTypes,
    evasionPct: smokeBombEvasionPct(strength, stats) ?? 0,
    flatDmg,
    explodeRadius:
      explodeDiv != null && explodeDiv > 0
        ? Math.max(0, Math.floor(strength / explodeDiv))
        : 0,
    stunChancePct,
    stunConditionId: Math.max(
      0,
      Math.floor(asFinite(stats.inflicts_condition) ?? 0),
    ),
    resistStat,
    consumeOnTrigger: mechanicType === 'trigger_zone',
    // Opt-in only. Explosive Trap (id 2) never friendly-fires.
    friendlyTakesDmg:
      templateId === 2 ? false : stats.friendly_takes_dmg === true,
    blocksMovement:
      mechanic.blocks_movement === true || mechanic.is_blocked === true,
    blocksLos: mechanic.blocks_los === true,
    ...(placedRound != null && fuseRounds != null
      ? { trapPlacedRound: placedRound, trapFuseRounds: fuseRounds }
      : {}),
  }
}

/** Catalog row, or known-id fallback when ground_effect isn't loaded yet. */
function resolveGroundEffectTemplate(
  catalog: ReferenceCatalog,
  templateId: number,
): GroundEffectRow {
  const live = groundEffectById(catalog, templateId)
  const fallback = fallbackGroundEffectRow(templateId)
  if (!live && !fallback) {
    return {
      id: templateId,
      name: 'Ground Effect',
      description: null,
      mechanic: null,
      hidden: false,
      image_path: null,
      display_rules: { layer: 'below_units' },
    }
  }
  if (!live) {
    return fallback!
  }
  if (!fallback) {
    return live
  }
  // Prefer live catalog; fill gaps from known defaults (image/layer/hidden/mechanic).
  // Smoke/Fire fallbacks use above_units — keep that even if an older DB row says below.
  const fallbackLayer = fallback.display_rules?.layer
  const liveLayer = live.display_rules?.layer
  return {
    ...fallback,
    ...live,
    mechanic: {
      ...(asRecord(fallback.mechanic) ?? {}),
      ...(asRecord(live.mechanic) ?? {}),
    },
    image_path: live.image_path ?? fallback.image_path,
    display_rules: {
      ...(fallback.display_rules ?? {}),
      ...(live.display_rules ?? {}),
      layer:
        fallbackLayer === 'above_units' || liveLayer === 'above_units'
          ? 'above_units'
          : (liveLayer ?? fallbackLayer ?? 'below_units'),
    },
    hidden: live.hidden || fallback.hidden,
    name: live.name || fallback.name,
  }
}

function fallbackGroundEffectRow(templateId: number): GroundEffectRow | null {
  if (templateId === 1) {
    return {
      id: 1,
      name: 'Smoke Cloud',
      description: null,
      mechanic: { type: 'passive_zone', effect: 'evasion_pct_stat' },
      hidden: false,
      image_path: 'Smoke_Cloud.png',
      display_rules: { layer: 'above_units' },
    }
  }
  if (templateId === 2) {
    return {
      id: 2,
      name: 'Explosive Trap',
      description: null,
      mechanic: {
        type: 'trigger_zone',
        trigger_move_types: ['Ground'],
        effect: 'aoe_dmg_and_stun',
      },
      hidden: true,
      image_path: 'Explosive_Trap.png',
      display_rules: { layer: 'below_units' },
    }
  }
  if (templateId === 3) {
    return {
      id: 3,
      name: 'Shadow',
      description: null,
      mechanic: {
        type: 'passive_zone',
        effect: 'shadow',
        growth: {
          trigger: 'end_of_round',
          chance_pct_per_hero_level: 2,
          blocked_by_other_ground_effects: true,
          stacks_per_necromancer_hero: true,
        },
      },
      hidden: false,
      image_path: 'Shadow.png',
      display_rules: { layer: 'below_units' },
    }
  }
  if (templateId === 4) {
    return {
      id: 4,
      name: 'Barricade',
      description: null,
      mechanic: {
        type: 'passive_zone',
        effect: 'obstacle',
        blocks_movement: true,
        blocks_los: true,
        is_blocked: true,
      },
      hidden: false,
      image_path: 'Barricade.png',
      display_rules: { layer: 'below_units' },
    }
  }
  if (templateId === 5) {
    return {
      id: 5,
      name: 'Void',
      description: null,
      mechanic: {
        type: 'passive_zone',
        effect: 'void',
        blocks_movement: true,
        blocks_los: true,
        is_blocked: true,
      },
      hidden: false,
      image_path: 'Void.png',
      display_rules: { layer: 'below_units' },
    }
  }
  if (templateId === 6) {
    return {
      id: 6,
      name: 'Fire',
      description: null,
      mechanic: {
        type: 'entry_and_turn_start_damage',
        effect: 'fire',
        blocks_movement: false,
        blocks_los: false,
        // Fizzle terrains live on the creating ability's stats.fizzle_terrain_ids.
        fizzle_still_counts_as_drop: true,
      },
      hidden: false,
      image_path: 'Fire.png',
      display_rules: { layer: 'above_units' },
    }
  }
  if (templateId === 7) {
    return {
      id: 7,
      name: 'Storm',
      description: null,
      mechanic: {
        type: 'entry_and_turn_start_damage',
        effect: 'storm',
        bonus_dmg_tag: 8,
        bonus_dmg_mult: 1.5,
        auto_expires_rounds: DEFAULT_STORM_EXPIRES_ROUNDS,
        blocks_movement: false,
        blocks_los: false,
      },
      hidden: false,
      image_path: 'Storm.png',
      display_rules: { layer: 'above_units' },
    }
  }
  if (templateId === MOAT_GROUND_EFFECT_ID) {
    return {
      id: MOAT_GROUND_EFFECT_ID,
      name: 'Moat',
      description: null,
      mechanic: {
        type: 'entry_and_turn_start_damage',
        effect: 'moat',
        flat_dmg: DEFAULT_MOAT_FLAT_DMG,
        blocks_movement: false,
        blocks_los: false,
      },
      hidden: false,
      // Terrain paint already shows Moat / drawbridge art — no GE overlay.
      image_path: null,
      display_rules: { layer: 'below_units' },
    }
  }
  return null
}

function occupiedGroundEffectKeys(battle: CombatBattle): Set<string> {
  const keys = new Set<string>()
  for (const zone of battle.groundEffects ?? []) {
    for (const key of zone.hexKeys) {
      keys.add(key)
    }
  }
  return keys
}

/** Build a lasting zone from a ground_effect template (unit leave-behind, etc.). */
export function buildPassiveZoneFromTemplate(
  catalog: ReferenceCatalog,
  templateId: number,
  hexKeys: string[],
  casterSide: CombatSide,
  caster?: Hero | null,
): CombatGroundEffect | null {
  if (templateId <= 0 || hexKeys.length === 0) {
    return null
  }
  const template = resolveGroundEffectTemplate(catalog, templateId)
  const mechanic = asRecord(template.mechanic)
  if (!mechanic) {
    return null
  }
  const mechanicType =
    typeof mechanic.type === 'string' ? mechanic.type : 'passive_zone'
  const effect = typeof mechanic.effect === 'string' ? mechanic.effect : ''
  const storm = isStormMechanic(effect, templateId)
  const fire = isFireMechanic(mechanicType, effect, templateId)
  const intel = casterIntel(catalog, caster)
  const expires = autoExpiresRoundsFromMechanic(mechanic)
  const flatDmg =
    storm || fire ? Math.max(0, Math.floor(intel)) : 0
  return {
    id: nextGroundId(),
    templateId,
    name: template.name || 'Ground Effect',
    imagePath: template.image_path,
    layer: template.display_rules?.layer ?? 'below_units',
    hexKeys: [...new Set(hexKeys)],
    casterSide,
    hidden: template.hidden === true,
    roundsLeft: expires,
    mechanicType,
    effect,
    triggerMoveTypes: parseMoveKinds(mechanic.trigger_move_types),
    evasionPct: 0,
    flatDmg,
    explodeRadius: 0,
    stunChancePct: 0,
    stunConditionId: 0,
    resistStat: null,
    consumeOnTrigger: false,
    friendlyTakesDmg: false,
    blocksMovement:
      mechanic.blocks_movement === true || mechanic.is_blocked === true,
    blocksLos: mechanic.blocks_los === true,
  }
}

/**
 * Place template on empty hexes only (never overwrite an existing ground effect).
 * Merges into an existing same-side, same-template zone when present.
 */
export function placeGroundEffectOnEmptyHexes(
  battle: CombatBattle,
  hexKeys: string[],
  casterSide: CombatSide,
  templateId: number,
  catalog: ReferenceCatalog,
  tiles?: CombatTile[],
): { battle: CombatBattle; tiles?: CombatTile[] } {
  const blocked = occupiedGroundEffectKeys(battle)
  const toPlace = [...new Set(hexKeys)].filter((key) => !blocked.has(key))
  if (toPlace.length === 0) {
    return { battle, ...(tiles ? { tiles } : {}) }
  }
  const existing = (battle.groundEffects ?? []).find(
    (zone) =>
      zone.templateId === templateId && zone.casterSide === casterSide,
  )
  if (existing) {
    const merged: CombatGroundEffect = {
      ...existing,
      hexKeys: [...new Set([...existing.hexKeys, ...toPlace])],
    }
    if (
      tiles &&
      (merged.blocksMovement === true || merged.blocksLos === true)
    ) {
      const stamped = stampBlockingOntoTiles(
        tiles,
        toPlace,
        merged.blocksMovement === true,
        merged.blocksLos === true,
      )
      return {
        battle: {
          ...battle,
          groundEffects: (battle.groundEffects ?? []).map((zone) =>
            zone.id === existing.id
              ? {
                  ...merged,
                  tilePrevious: [
                    ...(existing.tilePrevious ?? []),
                    ...stamped.previous,
                  ],
                }
              : zone,
          ),
        },
        tiles: stamped.tiles,
      }
    }
    return {
      battle: {
        ...battle,
        groundEffects: (battle.groundEffects ?? []).map((zone) =>
          zone.id === existing.id ? merged : zone,
        ),
      },
      ...(tiles ? { tiles } : {}),
    }
  }
  const zone = buildPassiveZoneFromTemplate(
    catalog,
    templateId,
    toPlace,
    casterSide,
  )
  if (!zone) {
    return { battle, ...(tiles ? { tiles } : {}) }
  }
  return placeGroundEffectOnBattle(battle, zone, tiles)
}

/** Unit ground-effect leave chance — only `ground_effect_chance_pct` (flat %). */
export function resolveUnitGroundEffectChancePct(
  spec: UnitCombatAbilities,
  unitName: string,
): { chance: number | null; missingLine: string | null } {
  const raw = spec.groundEffectChancePct
  if (raw != null && raw > 0) {
    return { chance: Math.min(100, Math.floor(raw)), missingLine: null }
  }
  return {
    chance: null,
    missingLine: `${unitName}: missing ground_effect_chance_pct — no ground effect placed.`,
  }
}

function groundEffectLabel(templateId: number): string {
  if (templateId === STORM_GROUND_EFFECT_ID) {
    return 'Storm'
  }
  if (templateId === FIRE_GROUND_EFFECT_ID) {
    return 'Fire'
  }
  if (templateId === SHADOW_GROUND_EFFECT_ID) {
    return 'Shadow'
  }
  return 'ground effect'
}

function rollGroundEffectHexKeys(
  battle: CombatBattle,
  stack: CombatStack,
  catalog: ReferenceCatalog,
  templateId: number,
  hexes: Axial[],
  tiles: CombatTile[] | undefined,
  random: () => number,
  caster: Hero | null = null,
): { battle: CombatBattle; tiles?: CombatTile[]; lines: string[] } {
  const unitName = unitById(catalog, stack.unitId)?.name ?? 'Unknown'
  const spec = unitAttackShape(unitById(catalog, stack.unitId))
  const resolved = resolveUnitGroundEffectChancePct(spec, unitName)
  if (resolved.missingLine) {
    return { battle, lines: [resolved.missingLine], ...(tiles ? { tiles } : {}) }
  }
  const chance = resolved.chance!
  const effectLabel = groundEffectLabel(templateId)
  const attempted = hexes.length
  if (attempted === 0) {
    return {
      battle,
      lines: [`${unitName}: ${effectLabel} — no valid hexes.`],
      ...(tiles ? { tiles } : {}),
    }
  }
  const rolls: number[] = []
  const rolledKeys: string[] = []
  for (const hex of hexes) {
    if (chance < 100) {
      const roll = rollChancePctDetailed(chance, random)
      rolls.push(roll.roll)
      if (!roll.triggered) {
        continue
      }
    }
    rolledKeys.push(occupancyKey(hex.q, hex.r))
  }
  let summaryReason: string | undefined
  let placedCount = 0
  let nextBattle = battle
  let nextTiles = tiles

  if (rolledKeys.length === 0) {
    return {
      battle,
      lines: [
        summarizeGroundEffectLine(
          unitName,
          effectLabel,
          chance,
          attempted,
          0,
          rolls,
        ),
      ],
      ...(tiles ? { tiles } : {}),
    }
  }

  if (templateId === SHADOW_GROUND_EFFECT_ID) {
    nextBattle = placeShadowOnEmptyHexes(nextBattle, rolledKeys, stack.side)
    placedCount = rolledKeys.length
  } else if (templateId === FIRE_GROUND_EFFECT_ID) {
    const fizzleIds = spec.fizzleTerrainIds
    const fizzled = rolledKeys.filter(
      (key) =>
        !filterFirePlaceableHexKeys([key], tiles, catalog, fizzleIds).includes(
          key,
        ),
    )
    if (fizzled.length > 0 && rolledKeys.every((key) => fizzled.includes(key))) {
      const tile = tiles?.find((row) => occupancyKey(row.q, row.r) === fizzled[0])
      const terrain =
        (tile && hexTerrainByName(catalog, tile.terrain)?.name) ??
        tile?.terrain ??
        'wet terrain'
      summaryReason = `${effectLabel} fizzled (${terrain})`
    }
    const fire = placeFireOnHexKeys(
      nextBattle,
      catalog,
      caster,
      stack.side,
      rolledKeys,
      tiles,
      null,
      fizzleIds,
    )
    nextBattle = fire.battle
    nextTiles = fire.tiles ?? nextTiles
    placedCount = fire.placedKeys.length
    if (placedCount === 0 && fizzled.length > 0 && !summaryReason) {
      const tile = tiles?.find((row) => occupancyKey(row.q, row.r) === fizzled[0])
      const terrain =
        (tile && hexTerrainByName(catalog, tile.terrain)?.name) ??
        tile?.terrain ??
        'wet terrain'
      summaryReason = `${effectLabel} fizzled (${terrain})`
    }
  } else if (templateId === STORM_GROUND_EFFECT_ID) {
    const storm = placeStormOnHexKeys(
      nextBattle,
      catalog,
      caster,
      stack.side,
      rolledKeys,
      tiles,
    )
    nextBattle = storm.battle
    nextTiles = storm.tiles ?? nextTiles
    placedCount = storm.placedKeys.length
  } else {
    const placed = placeGroundEffectOnEmptyHexes(
      nextBattle,
      rolledKeys,
      stack.side,
      templateId,
      catalog,
      tiles,
    )
    nextBattle = placed.battle
    nextTiles = placed.tiles ?? nextTiles
    placedCount = rolledKeys.length
  }

  return {
    battle: nextBattle,
    tiles: nextTiles,
    lines: [
      summarizeGroundEffectLine(
        unitName,
        effectLabel,
        chance,
        attempted,
        placedCount,
        rolls,
        summaryReason,
      ),
    ],
  }
}

/** Unit.abilities: leave that unit's ground_effect_id on move hexes. */
export function unitLeavesGroundEffectIdOnMove(
  catalog: ReferenceCatalog,
  stack: CombatStack,
): number | null {
  if (isHeroStack(stack) || stack.qty <= 0) {
    return null
  }
  const spec = unitAttackShape(unitById(catalog, stack.unitId))
  if (spec.leavesGroundEffectOnMove !== true) {
    return null
  }
  const id = spec.groundEffectId
  if (id == null || id <= 0) {
    return null
  }
  return id
}

/** Worms / Riders: `full_path` paints every entered hex along the walk. */
export function unitLeavesGroundEffectFullPath(
  catalog: ReferenceCatalog,
  stack: CombatStack,
): boolean {
  if (unitLeavesGroundEffectIdOnMove(catalog, stack) == null) {
    return false
  }
  return unitAttackShape(unitById(catalog, stack.unitId)).fullPath === true
}

/**
 * Void-style (no full_path): leave GE on the hex vacated at move start — once
 * per move, not each intermediate step.
 */
export function tryLeaveGroundEffectOnMoveOrigin(
  battle: CombatBattle,
  stackId: string,
  catalog: ReferenceCatalog,
  from: Axial,
  tiles?: CombatTile[],
  random: () => number = Math.random,
): { battle: CombatBattle; tiles?: CombatTile[]; lines: string[] } {
  const stack = battle.stacks.find((row) => row.id === stackId)
  if (!stack) {
    return { battle, lines: [], ...(tiles ? { tiles } : {}) }
  }
  const templateId = unitLeavesGroundEffectIdOnMove(catalog, stack)
  if (templateId == null || unitLeavesGroundEffectFullPath(catalog, stack)) {
    return { battle, lines: [], ...(tiles ? { tiles } : {}) }
  }
  return rollGroundEffectHexKeys(
    battle,
    stack,
    catalog,
    templateId,
    [from],
    tiles,
    random,
  )
}

/**
 * After a walk step: full_path droppers leave their ground_effect_id on the
 * entered hex. Void (no full_path) is handled by tryLeaveGroundEffectOnMoveOrigin.
 */
export function tryLeaveGroundEffectOnMoveStep(
  battle: CombatBattle,
  stackId: string,
  catalog: ReferenceCatalog,
  hex: Axial,
  tiles?: CombatTile[],
  random: () => number = Math.random,
): { battle: CombatBattle; tiles?: CombatTile[]; lines: string[] } {
  const stack = battle.stacks.find((row) => row.id === stackId)
  if (!stack) {
    return { battle, lines: [], ...(tiles ? { tiles } : {}) }
  }
  const templateId = unitLeavesGroundEffectIdOnMove(catalog, stack)
  if (templateId == null || !unitLeavesGroundEffectFullPath(catalog, stack)) {
    return { battle, lines: [], ...(tiles ? { tiles } : {}) }
  }
  return rollGroundEffectHexKeys(
    battle,
    stack,
    catalog,
    templateId,
    [hex],
    tiles,
    random,
  )
}

export function placeGroundEffectOnBattle(
  battle: CombatBattle,
  effect: CombatGroundEffect,
  tiles?: CombatTile[],
): { battle: CombatBattle; tiles?: CombatTile[] } {
  // Restore tile stamps only on hexes this placement is overwriting.
  let nextTiles = tiles
  const want = new Set(effect.hexKeys)
  if (nextTiles) {
    const snaps: NonNullable<CombatGroundEffect['tilePrevious']> = []
    for (const row of battle.groundEffects ?? []) {
      if (!row.tilePrevious || row.tilePrevious.length === 0) {
        continue
      }
      for (const snap of row.tilePrevious) {
        if (want.has(occupancyKey(snap.q, snap.r))) {
          snaps.push(snap)
        }
      }
    }
    if (snaps.length > 0) {
      nextTiles = restoreTilesFromSnapshots(nextTiles, snaps)
    }
  }
  const kept = replaceOverlappingGroundEffects(battle, effect.hexKeys)
  let placed: CombatGroundEffect = effect
  if (
    nextTiles &&
    (effect.blocksMovement === true || effect.blocksLos === true)
  ) {
    const stamped = stampBlockingOntoTiles(
      nextTiles,
      effect.hexKeys,
      effect.blocksMovement === true,
      effect.blocksLos === true,
    )
    nextTiles = stamped.tiles
    placed = {
      ...effect,
      tilePrevious: stamped.previous,
    }
  }
  return {
    battle: {
      ...battle,
      groundEffects: [...kept, placed],
    },
    ...(nextTiles ? { tiles: nextTiles } : {}),
  }
}

/**
 * Place Fire (id 6) on exact hexes with caster intel snapshotted into flatDmg.
 * Overwrites overlapping ground effects (most-recent-wins).
 * Hexes matching ability.stats.fizzle_terrain_ids (or default Water/Shallow/Swamp)
 * fizzle (no tile) but callers may still count the attempt.
 */
export function placeFireOnHexKeys(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  caster: Hero | null | undefined,
  casterSide: CombatSide,
  hexKeys: string[],
  tiles?: CombatTile[],
  ability?: AbilityRow | null,
  fizzleTerrainIds?: readonly number[] | null,
): { battle: CombatBattle; tiles?: CombatTile[]; placedKeys: string[] } {
  const abilityStats =
    ability?.stats && typeof ability.stats === 'object' && !Array.isArray(ability.stats)
      ? (ability.stats as Record<string, unknown>)
      : null
  const fizzleIds =
    fizzleTerrainIds && fizzleTerrainIds.length > 0
      ? fizzleTerrainIds
      : fireFizzleTerrainIdsFromStats(abilityStats)
  const keys = filterFirePlaceableHexKeys(hexKeys, tiles, catalog, fizzleIds)
  if (keys.length === 0) {
    return { battle, ...(tiles ? { tiles } : {}), placedKeys: [] }
  }
  const aimParts = keys[0]!.split(',')
  const aim = {
    q: Number(aimParts[0]),
    r: Number(aimParts[1]),
  }
  const stats: Record<string, unknown> = {
    ground_effect_id: FIRE_GROUND_EFFECT_ID,
    radius: 0,
  }
  const stubAbility: AbilityRow = ability ?? {
    id: 0,
    discipline_id: 0,
    level_id: 0,
    name: 'Fire',
    description: '',
    ability_type_id: 1,
    target_id: 0,
    resource_id: 2,
    cost: 0,
    cooldown_id: 0,
    stats,
  }
  const base = buildGroundEffectFromAbility(
    catalog,
    stubAbility,
    ability?.stats && typeof ability.stats === 'object'
      ? {
          ...(ability.stats as Record<string, unknown>),
          ground_effect_id: FIRE_GROUND_EFFECT_ID,
          radius: 0,
        }
      : stats,
    caster,
    casterSide,
    aim,
    tiles ?? [],
  )
  if (!base) {
    return { battle, ...(tiles ? { tiles } : {}), placedKeys: [] }
  }
  const effect: CombatGroundEffect = {
    ...base,
    hexKeys: keys,
    flatDmg: Math.max(0, Math.floor(casterIntel(catalog, caster))),
    roundsLeft: null,
  }
  const placed = placeGroundEffectOnBattle(battle, effect, tiles)
  return {
    battle: placed.battle,
    ...(placed.tiles ? { tiles: placed.tiles } : {}),
    placedKeys: keys,
  }
}

/**
 * Place Storm (id 7) on exact hexes. Damage = floor(intel × 1.5); expires in
 * auto_expires_rounds (default 2). No Water fizzle (unlike Fire).
 */
export function placeStormOnHexKeys(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  caster: Hero | null | undefined,
  casterSide: CombatSide,
  hexKeys: string[],
  tiles?: CombatTile[],
  ability?: AbilityRow | null,
): { battle: CombatBattle; tiles?: CombatTile[]; placedKeys: string[] } {
  const keys = [...new Set(hexKeys.filter((key) => key.length > 0))]
  if (keys.length === 0) {
    return { battle, ...(tiles ? { tiles } : {}), placedKeys: [] }
  }
  const aimParts = keys[0]!.split(',')
  const aim = {
    q: Number(aimParts[0]),
    r: Number(aimParts[1]),
  }
  const stats: Record<string, unknown> = {
    ground_effect_id: STORM_GROUND_EFFECT_ID,
    radius: 0,
  }
  const stubAbility: AbilityRow = ability ?? {
    id: 0,
    discipline_id: 0,
    level_id: 0,
    name: 'Storm',
    description: '',
    ability_type_id: 1,
    target_id: 0,
    resource_id: 2,
    cost: 0,
    cooldown_id: 0,
    stats,
  }
  const base = buildGroundEffectFromAbility(
    catalog,
    stubAbility,
    ability?.stats && typeof ability.stats === 'object'
      ? {
          ...(ability.stats as Record<string, unknown>),
          ground_effect_id: STORM_GROUND_EFFECT_ID,
          radius: 0,
        }
      : stats,
    caster,
    casterSide,
    aim,
    tiles ?? [],
  )
  if (!base) {
    return { battle, ...(tiles ? { tiles } : {}), placedKeys: [] }
  }
  const intel = casterIntel(catalog, caster)
  const effect: CombatGroundEffect = {
    ...base,
    hexKeys: keys,
    flatDmg: Math.max(0, Math.floor(intel)),
    roundsLeft: stormExpiresRounds(catalog),
  }
  const placed = placeGroundEffectOnBattle(battle, effect, tiles)
  return {
    battle: placed.battle,
    ...(placed.tiles ? { tiles: placed.tiles } : {}),
    placedKeys: keys,
  }
}

/** Flat Moat damage from ground_effect.mechanic.flat_dmg (default 15). */
export function moatFlatDmgFromTemplate(catalog: ReferenceCatalog): number {
  const mechanic = asRecord(
    resolveGroundEffectTemplate(catalog, MOAT_GROUND_EFFECT_ID).mechanic,
  )
  const raw = asFinite(mechanic?.flat_dmg)
  if (raw != null && raw > 0) {
    return Math.max(0, Math.floor(raw))
  }
  return DEFAULT_MOAT_FLAT_DMG
}

function isMoatTerrainName(name: string | null | undefined): boolean {
  return (name ?? '').replaceAll(' ', '_').toLowerCase() === 'moat'
}

/**
 * Stamp one Moat ground_effect across all siege Moat terrain hexes.
 * Damage is fixed flat_dmg (not caster intel). Visuals stay on terrain paint.
 */
export function placeSiegeMoatGroundEffect(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  tiles: CombatTile[],
  flatDmgMult = 1,
): CombatBattle {
  const keys = [
    ...new Set(
      tiles
        .filter((tile) => isMoatTerrainName(tile.terrain))
        .map((tile) => occupancyKey(tile.q, tile.r)),
    ),
  ]
  if (keys.length === 0) {
    return battle
  }
  const template = resolveGroundEffectTemplate(catalog, MOAT_GROUND_EFFECT_ID)
  const mechanic = asRecord(template.mechanic)
  const baseFlat = moatFlatDmgFromTemplate(catalog)
  const effect: CombatGroundEffect = {
    id: nextGroundId(),
    templateId: MOAT_GROUND_EFFECT_ID,
    name: template.name || 'Moat',
    imagePath: template.image_path,
    layer: template.display_rules?.layer ?? 'below_units',
    hexKeys: keys,
    casterSide: 'def',
    hidden: template.hidden === true,
    roundsLeft: null,
    mechanicType:
      typeof mechanic?.type === 'string'
        ? mechanic.type
        : 'entry_and_turn_start_damage',
    effect: typeof mechanic?.effect === 'string' ? mechanic.effect : 'moat',
    triggerMoveTypes: [],
    evasionPct: 0,
    flatDmg: Math.max(0, Math.floor(baseFlat * flatDmgMult)),
    explodeRadius: 0,
    stunChancePct: 0,
    stunConditionId: 0,
    resistStat: null,
    consumeOnTrigger: false,
    friendlyTakesDmg: false,
    blocksMovement: false,
    blocksLos: false,
  }
  return placeGroundEffectOnBattle(battle, effect, tiles).battle
}

/**
 * Remove specific hexes of a ground_effect template (e.g. Tidal Caller
 * extinguishing Fire along a line). Zones with no hexes left are dropped.
 */
export function clearGroundEffectTemplateHexes(
  battle: CombatBattle,
  hexKeys: ReadonlySet<string> | string[],
  templateId: number,
  tiles?: CombatTile[],
): { battle: CombatBattle; cleared: number; tiles?: CombatTile[] } {
  const want = hexKeys instanceof Set ? hexKeys : new Set(hexKeys)
  if (want.size === 0 || templateId <= 0) {
    return { battle, cleared: 0, ...(tiles ? { tiles } : {}) }
  }
  const kept: CombatGroundEffect[] = []
  const restore: NonNullable<CombatGroundEffect['tilePrevious']> = []
  let cleared = 0
  for (const row of battle.groundEffects ?? []) {
    if (row.templateId !== templateId) {
      kept.push(row)
      continue
    }
    const remain = row.hexKeys.filter((key) => !want.has(key))
    const removed = row.hexKeys.length - remain.length
    if (removed <= 0) {
      kept.push(row)
      continue
    }
    cleared += removed
    if (row.tilePrevious && row.tilePrevious.length > 0) {
      for (const snap of row.tilePrevious) {
        if (want.has(occupancyKey(snap.q, snap.r))) {
          restore.push(snap)
        }
      }
    }
    if (remain.length === 0) {
      continue
    }
    kept.push({
      ...row,
      hexKeys: remain,
      tilePrevious: row.tilePrevious?.filter(
        (snap) => !want.has(occupancyKey(snap.q, snap.r)),
      ),
    })
  }
  if (cleared === 0) {
    return { battle, cleared: 0, ...(tiles ? { tiles } : {}) }
  }
  let nextTiles = tiles
  if (nextTiles && restore.length > 0) {
    nextTiles = restoreTilesFromSnapshots(nextTiles, restore)
  }
  return {
    battle: { ...battle, groundEffects: kept },
    cleared,
    ...(nextTiles ? { tiles: nextTiles } : {}),
  }
}

export type GroundTriggerResult = {
  battle: CombatBattle
  lines: string[]
  hitKeys: string[]
}

export type FireHazardResult = GroundTriggerResult & {
  /** Flat Fire damage applied this tick (0 if none). */
  damage: number
  /** Creatures killed by this Fire tick. */
  killed: number
  /** Zone label used in log lines. */
  label: string
}

/**
 * Fire (id 6) / Storm (id 7): flat damage from snapshotted `flatDmg`.
 * Same timing as Moat — call at turn-start and when a stack enters / ends its
 * turn standing in the zone. Flying/Hover/walls/siege immune.
 * Fire → immune_to_fire; Storm → immune_to_lightning.
 */
export function applyFireGroundDamage(
  battle: CombatBattle,
  stackId: string,
  catalog: ReferenceCatalog,
  _tiles: CombatTile[],
  heroes?: { atk?: Hero; def?: Hero },
  random: () => number = Math.random,
): FireHazardResult {
  const empty: FireHazardResult = {
    battle,
    lines: [],
    hitKeys: [],
    damage: 0,
    killed: 0,
    label: '',
  }
  const stack = battle.stacks.find((row) => row.id === stackId)
  if (!stack || stack.qty <= 0 || stack.indestructible || isHeroStack(stack)) {
    return empty
  }
  const unit = unitById(catalog, stack.unitId)
  if (isWallSegmentUnit(unit) || isSiegeEngineUnit(unit)) {
    return empty
  }
  const kind = moveKindForUnit(unit, catalog)
  if (kind === 'flying' || kind === 'hover') {
    return empty
  }
  const keys = new Set(
    stackFootprint(stack, catalog).map((hex) => occupancyKey(hex.q, hex.r)),
  )
  let damage = 0
  let label = ''
  for (const zone of battle.groundEffects ?? []) {
    if (
      !isEntryTurnStartDamageZone(zone) ||
      zone.flatDmg <= 0 ||
      unitImmuneToZone(catalog, stack, zone)
    ) {
      continue
    }
    if (!zone.hexKeys.some((key) => keys.has(key))) {
      continue
    }
    const mult = groundEffectMechanicBonusMult(catalog, zone.templateId, stack)
    damage += Math.max(0, Math.floor(zone.flatDmg * mult))
    label = hazardZoneLabel(zone)
  }
  if (damage <= 0) {
    return empty
  }
  const full = stackMaxHealth(stack, catalog)
  const applied = applyStackDamage(stack, damage, full)
  const name = unit?.name ?? 'Unknown'
  let line = `${stack.qty} ${name} took ${damage} dmg from ${label}`
  if (applied.killed > 0) {
    line += ` and ${applied.killed} ${name} died`
  }
  const broken =
    applied.stack && damage > 0
      ? applyBreaksOnDamage(applied.stack, catalog)
      : { stack: applied.stack, lines: [] as string[] }
  const stacks = broken.stack
    ? battle.stacks.map((row) => (row.id === stackId ? broken.stack! : row))
    : battle.stacks.filter((row) => row.id !== stackId)
  let nextBattle: CombatBattle = { ...battle, stacks }
  if (applied.killed > 0) {
    nextBattle = noteUnitDeaths(nextBattle, stack.unitId, applied.killed)
  }
  const rez = applySelfRezThenTombstones(
    battle,
    nextBattle,
    catalog,
    heroes,
    random,
  )
  nextBattle = rez.battle
  return {
    battle: nextBattle,
    lines: [`${line}.`, ...broken.lines, ...rez.lines],
    hitKeys: [hexKey(stack.q, stack.r)],
    damage,
    killed: applied.killed,
    label,
  }
}

/** Log label for Fire/Storm/Moat (and other entry damage) zones. */
function hazardZoneLabel(zone: {
  templateId: number
  mechanicType: string
  effect: string
  name: string
}): string {
  if (isStormMechanic(zone.effect, zone.templateId)) {
    return 'Storm'
  }
  if (isMoatMechanic(zone.effect, zone.templateId)) {
    return 'Moat'
  }
  if (isFireMechanic(zone.mechanicType, zone.effect, zone.templateId)) {
    return 'Fire'
  }
  const named = zone.name?.trim()
  return named || 'ground effect'
}

/** Aggregate walk-through Fire/Storm ticks into one battle-log line. */
export function fireHazardSummaryLine(
  hits: number,
  totalDamage: number,
  killed: number,
  unitName: string,
  label = 'Fire',
): string | null {
  if (hits <= 0 || totalDamage <= 0) {
    return null
  }
  const times = hits === 1 ? '1 time' : `${hits} times`
  const who = label.trim() || 'Fire'
  let line = `${who} hits ${times} for ${totalDamage} dmg`
  if (killed > 0) {
    line += ` and ${killed} ${unitName} died`
  }
  return `${line}.`
}

/**
 * Fire trigger zones when a unit enters/crosses their hex.
 * Call after each walk step / relocate landing. Does not consult AI vision —
 * traps always arm regardless of who is watching.
 * Friendly (caster-side) units never trigger — no damage, stun, or consume.
 */
export type GroundEnterTriggerOpts = {
  /** Flying: only trip traps on the last step of this move when landing. */
  isFinalMoveStep?: boolean
}

function shouldStackTripTriggerZone(
  kind: import('./movement').MoveKind,
  isFinalMoveStep: boolean,
): boolean {
  if (kind === 'hover') {
    return false
  }
  if (kind === 'flying') {
    return isFinalMoveStep
  }
  return true
}

export function tryTriggerGroundEffectsOnEnter(
  battle: CombatBattle,
  stackId: string,
  catalog: ReferenceCatalog,
  tiles: CombatTile[],
  heroes: CombatHeroes | undefined,
  random: () => number = Math.random,
  enterOpts?: GroundEnterTriggerOpts,
): GroundTriggerResult {
  const stack = battle.stacks.find((row) => row.id === stackId)
  if (!stack || stack.qty <= 0 || isHeroStack(stack)) {
    return { battle, lines: [], hitKeys: [] }
  }
  const unit = unitById(catalog, stack.unitId)
  const kind = moveKindForUnit(unit, catalog)
  const isFinalMoveStep = enterOpts?.isFinalMoveStep === true
  if (!shouldStackTripTriggerZone(kind, isFinalMoveStep)) {
    return { battle, lines: [], hitKeys: [] }
  }
  const enterKeys = new Set(
    stackFootprint(stack, catalog).map((hex) => occupancyKey(hex.q, hex.r)),
  )
  const zones = [...(battle.groundEffects ?? [])]
  const toRemove = new Set<string>()
  let nextBattle = battle
  const lines: string[] = []
  const hitKeys: string[] = []

  for (const zone of zones) {
    if (zone.mechanicType !== 'trigger_zone') {
      continue
    }
    if (toRemove.has(zone.id)) {
      continue
    }
    // Caster's side never arms the trap — walk/stop/stand are fully inert.
    if (stack.side === zone.casterSide) {
      continue
    }
    const stepped = zone.hexKeys.some((key) => enterKeys.has(key))
    if (!stepped) {
      continue
    }
    if (zone.effect === 'aoe_dmg_and_stun') {
      const boom = detonateTrap(
        nextBattle,
        zone,
        catalog,
        tiles,
        heroes,
        random,
      )
      nextBattle = boom.battle
      lines.push(...boom.lines)
      hitKeys.push(...boom.hitKeys)
    } else if (zone.effect === UNIT_TRAP_BLAST_EFFECT) {
      const boom = detonateUnitTrap(
        nextBattle,
        zone,
        catalog,
        tiles,
        heroes,
      )
      nextBattle = boom.battle
      lines.push(...boom.lines)
      hitKeys.push(...boom.hitKeys)
    }
    if (zone.consumeOnTrigger) {
      toRemove.add(zone.id)
    }
  }

  if (toRemove.size > 0) {
    nextBattle = {
      ...nextBattle,
      groundEffects: (nextBattle.groundEffects ?? []).filter(
        (row) => !toRemove.has(row.id),
      ),
    }
  }
  return { battle: nextBattle, lines, hitKeys: [...new Set(hitKeys)] }
}

export function placeUnitTrapOnHex(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  templateId: number,
  hex: Axial,
  casterSide: CombatSide,
  snapshotDamage: number,
  damageKind: DmgKind,
  blastRadius: number,
  placedRound: number,
  fuseRounds: number | null,
): CombatBattle | null {
  const template = resolveGroundEffectTemplate(catalog, templateId)
  const mechanic = asRecord(template.mechanic)
  if (!mechanic) {
    return null
  }
  const mechanicType =
    typeof mechanic.type === 'string' ? mechanic.type : 'trigger_zone'
  const zone: CombatGroundEffect = {
    id: nextGroundId(),
    templateId,
    name: template.name || 'Trap',
    imagePath: template.image_path,
    layer: template.display_rules?.layer ?? 'below_units',
    hexKeys: [occupancyKey(hex.q, hex.r)],
    casterSide,
    hidden: template.hidden === true,
    roundsLeft: null,
    mechanicType,
    effect: UNIT_TRAP_BLAST_EFFECT,
    triggerMoveTypes: parseMoveKinds(mechanic.trigger_move_types),
    evasionPct: 0,
    flatDmg: snapshotDamage,
    explodeRadius: Math.max(0, Math.floor(blastRadius)),
    stunChancePct: 0,
    stunConditionId: 0,
    resistStat: null,
    consumeOnTrigger: true,
    friendlyTakesDmg: false,
    trapDamageKind: damageKind,
    trapPlacedRound: placedRound,
    trapFuseRounds: fuseRounds,
  }
  return {
    ...battle,
    groundEffects: [...(battle.groundEffects ?? []), zone],
  }
}

/** Start of combat round R: fused traps (unit + ability) with trap_fuse_rounds. */
export function detonateFusedUnitTrapsAtRound(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  tiles: CombatTile[],
  heroes: CombatHeroes | undefined,
  round: number,
  random: () => number = Math.random,
): GroundTriggerResult {
  const zones = [...(battle.groundEffects ?? [])]
  const toRemove = new Set<string>()
  let nextBattle = battle
  const lines: string[] = []
  const hitKeys: string[] = []

  for (const zone of zones) {
    if (
      zone.effect !== UNIT_TRAP_BLAST_EFFECT &&
      zone.effect !== 'aoe_dmg_and_stun'
    ) {
      continue
    }
    const fuse = zone.trapFuseRounds
    const placed = zone.trapPlacedRound
    if (fuse == null || fuse <= 0 || placed == null) {
      continue
    }
    if (placed + fuse !== round) {
      continue
    }
    if (toRemove.has(zone.id)) {
      continue
    }
    const boom =
      zone.effect === UNIT_TRAP_BLAST_EFFECT
        ? detonateUnitTrap(
            nextBattle,
            zone,
            catalog,
            tiles,
            heroes,
            'fuse',
          )
        : detonateTrap(
            nextBattle,
            zone,
            catalog,
            tiles,
            heroes,
            random,
            'fuse',
          )
    nextBattle = boom.battle
    lines.push(...boom.lines)
    hitKeys.push(...boom.hitKeys)
    if (zone.consumeOnTrigger) {
      toRemove.add(zone.id)
    }
  }

  if (toRemove.size > 0) {
    nextBattle = {
      ...nextBattle,
      groundEffects: (nextBattle.groundEffects ?? []).filter(
        (row) => !toRemove.has(row.id),
      ),
    }
  }
  return { battle: nextBattle, lines, hitKeys: [...new Set(hitKeys)] }
}

function detonateUnitTrap(
  battle: CombatBattle,
  zone: CombatGroundEffect,
  catalog: ReferenceCatalog,
  tiles: CombatTile[],
  heroes: CombatHeroes | undefined,
  logKind: 'trip' | 'fuse' = 'trip',
): GroundTriggerResult {
  const centers = zone.hexKeys.map((key) => {
    const [qs, rs] = key.split(',')
    return { q: Number(qs), r: Number(rs) }
  })
  const radius = Math.max(0, zone.explodeRadius)
  const blastKeys = new Set<string>()
  for (const center of centers) {
    for (const key of diskKeys(center, radius, tiles)) {
      blastKeys.add(key)
    }
  }
  const kind = zone.trapDamageKind ?? 'physical'
  const baseDmg = Math.max(0, zone.flatDmg)
  let stacks = battle.stacks
  let nextBattle = battle
  const lines: string[] = []
  const hitKeys: string[] = []
  const parts: string[] = []

  for (const target of [...stacks]) {
    if (target.qty <= 0 || isHeroStack(target) || target.indestructible) {
      continue
    }
    if (target.side === zone.casterSide) {
      continue
    }
    const inBlast = stackFootprint(target, catalog).some((hex) =>
      blastKeys.has(occupancyKey(hex.q, hex.r)),
    )
    if (!inBlast) {
      continue
    }
    const live = stacks.find((row) => row.id === target.id)
    if (!live || live.qty <= 0) {
      continue
    }
    const defender = heroes ? heroForSide(live.side, heroes) : undefined
    const mit = mitigateIncoming(baseDmg, live, catalog, kind, defender)
    const full = stackMaxHealth(live, catalog)
    const applied = applyStackDamage(live, mit.damage, full)
    stacks = stacks.map((row) =>
      row.id === live.id ? (applied.stack ?? { ...live, qty: 0 }) : row,
    )
    if (applied.killed > 0) {
      nextBattle = noteUnitDeaths(
        { ...nextBattle, stacks },
        live.unitId,
        applied.killed,
      )
      stacks = nextBattle.stacks
    }
    hitKeys.push(occupancyKey(live.q, live.r))
    const name = stackName(catalog, live)
    parts.push(`${mit.damage} to ${live.qty} ${name}`)
  }

  const verb = logKind === 'fuse' ? 'Trap goes off' : 'Trap exploded'
  if (parts.length > 0) {
    lines.push(`${verb}: ${parts.join('; ')}.`)
  } else {
    lines.push(`${verb}.`)
  }

  nextBattle = syncTombstonesFromWipes(
    battle,
    { ...nextBattle, stacks },
    catalog,
  )
  return { battle: nextBattle, lines, hitKeys }
}

function detonateTrap(
  battle: CombatBattle,
  zone: CombatGroundEffect,
  catalog: ReferenceCatalog,
  tiles: CombatTile[],
  heroes: CombatHeroes | undefined,
  random: () => number,
  logKind: 'trip' | 'fuse' = 'trip',
): GroundTriggerResult {
  const centers = zone.hexKeys.map((key) => {
    const [qs, rs] = key.split(',')
    return { q: Number(qs), r: Number(rs) }
  })
  const radius = Math.max(0, zone.explodeRadius)
  const blastKeys = new Set<string>()
  for (const center of centers) {
    for (const key of diskKeys(center, radius, tiles)) {
      blastKeys.add(key)
    }
  }
  let stacks = battle.stacks
  let nextBattle = battle
  const lines: string[] = []
  const hitKeys: string[] = []
  const fuseParts: string[] = []
  if (logKind !== 'fuse') {
    lines.push(`${zone.name} detonates!`)
  }

  for (const target of [...stacks]) {
    if (target.qty <= 0 || isHeroStack(target) || target.indestructible) {
      continue
    }
    // Explosive Trap is inert to the caster's army: never dmg / stun friendlies,
    // regardless of a missing or stale friendlyTakesDmg snapshot.
    if (target.side === zone.casterSide && zone.friendlyTakesDmg !== true) {
      continue
    }
    const inBlast = stackFootprint(target, catalog).some((hex) =>
      blastKeys.has(occupancyKey(hex.q, hex.r)),
    )
    if (!inBlast) {
      continue
    }
    const live = stacks.find((row) => row.id === target.id)
    if (!live || live.qty <= 0) {
      continue
    }
    const defender = heroes ? heroForSide(live.side, heroes) : undefined
    const mit = mitigateIncoming(
      zone.flatDmg,
      live,
      catalog,
      'physical',
      defender,
    )
    const full = stackMaxHealth(live, catalog)
    const applied = applyStackDamage(live, mit.damage, full)
    stacks = stacks.map((row) =>
      row.id === live.id ? (applied.stack ?? { ...live, qty: 0 }) : row,
    )
    if (applied.killed > 0) {
      nextBattle = noteUnitDeaths(
        { ...nextBattle, stacks },
        live.unitId,
        applied.killed,
      )
      stacks = nextBattle.stacks
    }
    hitKeys.push(occupancyKey(live.q, live.r))
    const name = stackName(catalog, live)
    const died =
      applied.killed > 0
        ? ` and ${applied.killed} ${name} died`
        : ''
    if (logKind === 'fuse') {
      fuseParts.push(`${mit.damage} to ${live.qty} ${name}`)
    } else {
      lines.push(
        `${zone.name} hit ${live.qty} ${name} for ${mit.damage} dmg${died}.`,
      )
    }

    const afterDmg = stacks.find((row) => row.id === live.id)
    if (
      afterDmg &&
      afterDmg.qty > 0 &&
      zone.stunConditionId > 0 &&
      zone.stunChancePct > 0
    ) {
      const stunChance = zone.stunChancePct
      const triggered = rollChancePct(stunChance, random)
      lines.push(
        chanceRollLog(zone.name, stunChance, triggered, {
          action: 'to Stun',
        }),
      )
      if (triggered) {
        const stunned = tryInflictSpec(
          afterDmg,
          catalog,
          {
            conditionId: zone.stunConditionId,
            resistStat: zone.resistStat,
            duration: 1,
          },
          random,
        )
        stacks = stacks.map((row) =>
          row.id === afterDmg.id ? stunned.stack : row,
        )
        lines.push(...stunned.lines)
      }
    }
  }

  if (logKind === 'fuse') {
    if (fuseParts.length > 0) {
      lines.push(`Trap goes off: ${fuseParts.join('; ')}.`)
    } else {
      lines.push('Trap goes off.')
    }
  }

  nextBattle = syncTombstonesFromWipes(
    battle,
    { ...nextBattle, stacks },
    catalog,
  )
  return { battle: nextBattle, lines, hitKeys }
}
