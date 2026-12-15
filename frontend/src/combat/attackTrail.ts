import type { Axial } from '../hex/hero'
import type { Hero } from '../session/types'
import type { AbilityRow, ReferenceCatalog } from '../town/catalog'
import { hexTerrainByName, unitAttackShape, unitById } from '../town/catalog'
import type { CombatBattle, CombatSide, CombatTile } from './battle'
import { isHeroStack } from './battle'
import {
  FIRE_GROUND_EFFECT_ID,
  filterFirePlaceableHexKeys,
  fireFizzleTerrainIdsFromStats,
  placeFireOnHexKeys,
  placeGroundEffectOnEmptyHexes,
  placeStormOnHexKeys,
  resolveUnitGroundEffectChancePct,
  STORM_GROUND_EFFECT_ID,
} from './groundEffect'
import { occupancyKey } from './occupancy'
import {
  placeShadowOnEmptyHexes,
  SHADOW_GROUND_EFFECT_ID,
} from './shadow'
import {
  rollChancePctDetailed,
  summarizeGroundEffectLine,
} from './combatLog'

function effectLabel(templateId: number): string {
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

function terrainNameForKey(
  catalog: ReferenceCatalog,
  key: string,
  tiles: CombatTile[] | undefined,
): string | null {
  if (!tiles) {
    return null
  }
  const tile = tiles.find((row) => occupancyKey(row.q, row.r) === key)
  if (!tile) {
    return null
  }
  return hexTerrainByName(catalog, tile.terrain)?.name ?? tile.terrain
}

function asFinite(value: unknown): number | null {
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : null
}

function resolveAbilityGroundEffectChancePct(
  stats: Record<string, unknown>,
  abilityName: string,
): { chance: number | null; missingLine: string | null } {
  const raw = asFinite(stats.ground_effect_chance_pct)
  if (raw != null && raw > 0) {
    return { chance: Math.min(100, Math.floor(raw)), missingLine: null }
  }
  return {
    chance: null,
    missingLine: `${abilityName}: missing ground_effect_chance_pct — no ground effect placed.`,
  }
}

function placeRolledGroundEffectKeys(opts: {
  battle: CombatBattle
  stackSide: CombatSide
  caster: Hero | null
  catalog: ReferenceCatalog
  templateId: number
  rolledKeys: string[]
  tiles?: CombatTile[]
  ability?: AbilityRow | null
  fizzleTerrainIds?: readonly number[] | null
}): {
  battle: CombatBattle
  tiles?: CombatTile[]
  placedCount: number
  summaryReason?: string
} {
  const {
    battle,
    stackSide,
    caster,
    catalog,
    templateId,
    rolledKeys,
    tiles,
    ability,
    fizzleTerrainIds,
  } = opts
  const label = effectLabel(templateId)
  let summaryReason: string | undefined
  let placedCount = 0
  let nextBattle = battle
  let nextTiles = tiles

  if (templateId === SHADOW_GROUND_EFFECT_ID) {
    nextBattle = placeShadowOnEmptyHexes(
      nextBattle,
      rolledKeys,
      stackSide,
      catalog,
    )
    placedCount = rolledKeys.length
  } else if (templateId === FIRE_GROUND_EFFECT_ID) {
    const fizzleIds =
      fizzleTerrainIds ??
      fireFizzleTerrainIdsFromStats(
        ability?.stats && typeof ability.stats === 'object'
          ? (ability.stats as Record<string, unknown>)
          : null,
      )
    const placeable = filterFirePlaceableHexKeys(
      rolledKeys,
      tiles,
      catalog,
      fizzleIds,
    )
    const fizzled = rolledKeys.filter((key) => !placeable.includes(key))
    if (fizzled.length > 0 && placeable.length === 0) {
      summaryReason = `${label} fizzled (${terrainNameForKey(catalog, fizzled[0]!, tiles) ?? 'wet terrain'})`
    }
    const fire = placeFireOnHexKeys(
      nextBattle,
      catalog,
      caster,
      stackSide,
      rolledKeys,
      tiles,
      ability ?? null,
      fizzleIds,
    )
    nextBattle = fire.battle
    nextTiles = fire.tiles ?? nextTiles
    placedCount = fire.placedKeys.length
    if (placedCount === 0 && fizzled.length > 0 && !summaryReason) {
      summaryReason = `${label} fizzled (${terrainNameForKey(catalog, fizzled[0]!, tiles) ?? 'wet terrain'})`
    }
  } else if (templateId === STORM_GROUND_EFFECT_ID) {
    const storm = placeStormOnHexKeys(
      nextBattle,
      catalog,
      caster,
      stackSide,
      rolledKeys,
      tiles,
      ability ?? null,
    )
    nextBattle = storm.battle
    nextTiles = storm.tiles ?? nextTiles
    placedCount = storm.placedKeys.length
  } else {
    const placed = placeGroundEffectOnEmptyHexes(
      nextBattle,
      rolledKeys,
      stackSide,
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
    placedCount,
    summaryReason,
  }
}

/**
 * Roll ground_effect_chance_pct once per enemy hit hex; place on those hexes.
 * One Combat log line per call.
 */
export function tryLeaveGroundEffectOnAttackHits(
  battle: CombatBattle,
  stackId: string,
  catalog: ReferenceCatalog,
  hitHexes: Axial[],
  tiles?: CombatTile[],
  caster?: Hero | null,
  random: () => number = Math.random,
  source: 'attack' | 'retaliate' = 'attack',
): { battle: CombatBattle; tiles?: CombatTile[]; lines: string[] } {
  const stack = battle.stacks.find((row) => row.id === stackId)
  if (!stack || isHeroStack(stack) || stack.qty <= 0) {
    return { battle, lines: [], ...(tiles ? { tiles } : {}) }
  }
  const spec = unitAttackShape(unitById(catalog, stack.unitId))
  const templateId = spec.groundEffectId
  const leaves =
    source === 'retaliate'
      ? spec.leavesGroundEffectOnRetaliate
      : spec.leavesGroundEffectOnAttack
  if (!leaves || templateId == null || templateId <= 0) {
    return { battle, lines: [], ...(tiles ? { tiles } : {}) }
  }
  const unitName = unitById(catalog, stack.unitId)?.name ?? 'Attacker'
  const label = effectLabel(templateId)
  const resolved = resolveUnitGroundEffectChancePct(spec, unitName)
  if (resolved.missingLine) {
    return { battle, lines: [resolved.missingLine], ...(tiles ? { tiles } : {}) }
  }
  const chance = resolved.chance!
  const attempted = hitHexes.length
  if (attempted === 0) {
    return {
      battle,
      lines: [`${unitName}: ${label} — no enemy targets hit.`],
      ...(tiles ? { tiles } : {}),
    }
  }
  const rolls: number[] = []
  const rolledKeys: string[] = []
  for (const hex of hitHexes) {
    if (chance < 100) {
      const roll = rollChancePctDetailed(chance, random)
      rolls.push(roll.roll)
      if (!roll.triggered) {
        continue
      }
    }
    rolledKeys.push(occupancyKey(hex.q, hex.r))
  }

  if (rolledKeys.length === 0) {
    return {
      battle,
      lines: [
        summarizeGroundEffectLine(
          unitName,
          label,
          chance,
          attempted,
          0,
          rolls,
        ),
      ],
      ...(tiles ? { tiles } : {}),
    }
  }

  const placed = placeRolledGroundEffectKeys({
    battle,
    stackSide: stack.side,
    caster: caster ?? null,
    catalog,
    templateId,
    rolledKeys,
    tiles,
    fizzleTerrainIds: spec.fizzleTerrainIds,
  })

  const line = summarizeGroundEffectLine(
    unitName,
    label,
    chance,
    attempted,
    placed.placedCount,
    rolls,
    placed.summaryReason,
  )
  return {
    battle: placed.battle,
    lines: [line],
    ...(placed.tiles ? { tiles: placed.tiles } : tiles ? { tiles } : {}),
  }
}

/** @deprecated Use tryLeaveGroundEffectOnAttackHits with per-target hit hexes. */
export function tryLeaveGroundEffectOnAttackPath(
  battle: CombatBattle,
  stackId: string,
  catalog: ReferenceCatalog,
  hexes: Axial[],
  tiles?: CombatTile[],
  caster?: Hero | null,
  random: () => number = Math.random,
  source: 'attack' | 'retaliate' = 'attack',
): { battle: CombatBattle; tiles?: CombatTile[]; lines: string[] } {
  return tryLeaveGroundEffectOnAttackHits(
    battle,
    stackId,
    catalog,
    hexes,
    tiles,
    caster,
    random,
    source,
  )
}

/** Hero spell / ability stats: per enemy hit hex, same roll rules as unit attacks. */
export function tryPlaceGroundEffectFromAbilityHits(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  ability: AbilityRow,
  stats: Record<string, unknown>,
  caster: Hero,
  casterSide: CombatSide,
  hitHexes: Axial[],
  tiles?: CombatTile[],
  random: () => number = Math.random,
): { battle: CombatBattle; tiles?: CombatTile[]; lines: string[] } {
  const templateId = Math.floor(asFinite(stats.ground_effect_id) ?? 0)
  if (templateId <= 0 || hitHexes.length === 0) {
    return { battle, lines: [], ...(tiles ? { tiles } : {}) }
  }
  const label = effectLabel(templateId)
  const resolved = resolveAbilityGroundEffectChancePct(stats, ability.name)
  if (resolved.missingLine) {
    return { battle, lines: [resolved.missingLine], ...(tiles ? { tiles } : {}) }
  }
  const chance = resolved.chance!
  const rolls: number[] = []
  const rolledKeys: string[] = []
  for (const hex of hitHexes) {
    if (chance < 100) {
      const roll = rollChancePctDetailed(chance, random)
      rolls.push(roll.roll)
      if (!roll.triggered) {
        continue
      }
    }
    rolledKeys.push(occupancyKey(hex.q, hex.r))
  }
  if (rolledKeys.length === 0) {
    return {
      battle,
      lines: [
        summarizeGroundEffectLine(
          ability.name,
          label,
          chance,
          hitHexes.length,
          0,
          rolls,
        ),
      ],
      ...(tiles ? { tiles } : {}),
    }
  }
  const placed = placeRolledGroundEffectKeys({
    battle,
    stackSide: casterSide,
    caster,
    catalog,
    templateId,
    rolledKeys,
    tiles,
    ability,
  })
  return {
    battle: placed.battle,
    lines: [
      summarizeGroundEffectLine(
        ability.name,
        label,
        chance,
        hitHexes.length,
        placed.placedCount,
        rolls,
        placed.summaryReason,
      ),
    ],
    ...(placed.tiles ? { tiles: placed.tiles } : tiles ? { tiles } : {}),
  }
}