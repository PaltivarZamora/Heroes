/**
 * Battle-start army placement: fixed slot feet rows on the back column; per-slot
 * fallback only for stacks that cannot stand there. Never drops stacks.
 */
import type { Axial } from '../hex/hero'
import type { ReferenceCatalog } from '../town/catalog'
import { unitById } from '../town/catalog'
import {
  isHeroStack,
  type CombatBattle,
  type CombatSide,
  type CombatStack,
  type CombatTile,
} from './battle'
import {
  ATTACKER_COL,
  ATTACKER_HERO_COL,
  COMBAT_COLUMNS,
  DEFENDER_COL,
  DEFENDER_HERO_COL,
  armySlotRow,
  combatBlockingHexPart,
  combatGridRowAllowsBlocking,
  HERO_ROW,
  isCombatFrameBorder,
  isSiegeExteriorCol,
  siegeWallColForRow,
} from './battlefield'
import { footprintBlockingHexes } from './footprint'
import { appendBattleAnimCombatLog } from './battleAnimLogBridge'
import {
  combatBodyFootprint,
  footprintAlong,
  stackBlockingFootprint,
} from './occupancy'
import { tombstoneOccupancyBodies } from './tombstone'
import {
  backDeployCol,
  heroDeployCol,
  isBattleStartThreeWideStack,
  battleStartStackStandFailReason,
  battleStartStackStandsAt,
  logBattleStartFitFailure,
  type BattleStartFitContext,
} from './battleStartFit'

export type PlacementLayoutMode = 'column' | 'per-slot'

type SideColumnResult = {
  mode: PlacementLayoutMode
  anchors: Map<string, Axial>
  fallbackCount: number
}

function sidePlacementLogLabel(result: SideColumnResult): string {
  const columnPart = result.anchors.size > 0 ? 'column' : ''
  if (result.fallbackCount === 0) {
    return columnPart || 'column'
  }
  const fallbackPart = `fallback for ${result.fallbackCount} stack${result.fallbackCount === 1 ? '' : 's'}`
  if (!columnPart) {
    return fallbackPart
  }
  return `${columnPart}, ${fallbackPart}`
}

function formatPlacementLogLine(atk: SideColumnResult, def: SideColumnResult): string {
  const atkLabel = sidePlacementLogLabel(atk)
  const defLabel = sidePlacementLogLabel(def)
  if (atkLabel === defLabel) {
    return `Placement: ${atkLabel}`
  }
  return `Placement: attackers ${atkLabel}, defenders ${defLabel}`
}

function logPlacementNote(message: string): void {
  appendBattleAnimCombatLog(`[Placement] ${message}`)
}

export type BattleStartPlacementOpts = {
  siege: boolean
  attackerCol?: number
  defenderCol?: number
  sessionHeroName?: (heroId: string) => string | null
}

export type BattleSlotMarker = {
  key: string
  side: CombatSide
  slot: number
  x: number
  y: number
  q: number
  r: number
}

function stackLabel(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  sessionHeroName?: (heroId: string) => string | null,
): string {
  if (isHeroStack(stack) && stack.heroId) {
    return sessionHeroName?.(stack.heroId)?.trim() || 'Hero'
  }
  return unitById(catalog, stack.unitId)?.name ?? 'Unit'
}

function isFixedStartStack(stack: CombatStack): boolean {
  if (isHeroStack(stack)) {
    return true
  }
  if (stack.id.startsWith('combat-wall-') || stack.id === 'combat-siege-engine') {
    return true
  }
  return false
}

function tileByHex(tiles: CombatTile[]): Map<string, CombatTile> {
  const map = new Map<string, CombatTile>()
  for (const tile of tiles) {
    map.set(`${tile.q},${tile.r}`, tile)
  }
  return map
}

function tileOnOwnSide(
  tile: CombatTile,
  side: CombatSide,
  tiles: CombatTile[],
): boolean {
  if (tile.col == null) {
    return true
  }
  const naval = tiles.some((row) => row.navalKind != null)
  if (naval) {
    const waterCols = tiles
      .filter(
        (row) => row.navalKind === 'water' || row.navalKind === 'gangplank',
      )
      .map((row) => row.col)
      .filter((col): col is number => col != null)
    if (waterCols.length === 0) {
      return true
    }
    const waterMin = Math.min(...waterCols)
    const waterMax = Math.max(...waterCols)
    if (side === 'atk') {
      return tile.col < waterMin
    }
    return tile.col > waterMax
  }
  const mid = Math.floor(COMBAT_COLUMNS / 2)
  if (side === 'atk') {
    return tile.col < mid
  }
  return tile.col > mid
}

function isPlayableTile(tile: CombatTile | undefined): tile is CombatTile {
  if (!tile) {
    return false
  }
  if (tile.displayOnly || isCombatFrameBorder(tile.col ?? 0, tile.row ?? 0)) {
    return false
  }
  return true
}

function deploymentColRange(side: CombatSide): { min: number; max: number } {
  if (side === 'atk') {
    return { min: ATTACKER_HERO_COL, max: ATTACKER_COL }
  }
  return { min: DEFENDER_COL, max: DEFENDER_HERO_COL }
}

function blockingFootprintAt(
  origin: Axial,
  stack: CombatStack,
  catalog: ReferenceCatalog,
): Axial[] {
  return footprintBlockingHexes(
    origin,
    combatBodyFootprint(stack, catalog),
    footprintAlong(stack.side),
  )
}

function everyBlockingFootprintTile(
  origin: Axial,
  stack: CombatStack,
  catalog: ReferenceCatalog,
  tiles: Map<string, CombatTile>,
  pred: (tile: CombatTile, hex: Axial) => boolean,
): boolean {
  for (const hex of blockingFootprintAt(origin, stack, catalog)) {
    const tile = tiles.get(`${hex.q},${hex.r}`)
    if (!tile || !pred(tile, hex)) {
      return false
    }
  }
  return true
}

function inDeploymentBand(
  tile: CombatTile,
  side: CombatSide,
): boolean {
  if (tile.col == null) {
    return false
  }
  const { min, max } = deploymentColRange(side)
  return tile.col >= min && tile.col <= max
}

function blockingHexDeployOk(
  origin: Axial,
  hex: Axial,
  tile: CombatTile | undefined,
): boolean {
  if (!tile) {
    return false
  }
  const row = tile.row ?? 0
  const part = combatBlockingHexPart(origin.r, hex.r)
  if (!combatGridRowAllowsBlocking(row, part)) {
    return false
  }
  if (part === 'foot' && !isPlayableTile(tile)) {
    return false
  }
  if (part === 'body' && row >= HERO_ROW && !isPlayableTile(tile)) {
    return false
  }
  return true
}

function startingAreaAnchor(
  origin: Axial,
  stack: CombatStack,
  catalog: ReferenceCatalog,
  tileMap: Map<string, CombatTile>,
  opts: BattleStartPlacementOpts,
): boolean {
  const side = stack.side
  return everyBlockingFootprintTile(origin, stack, catalog, tileMap, (tile, hex) => {
    if (!blockingHexDeployOk(origin, hex, tile)) {
      return false
    }
    if (opts.siege && side === 'def') {
      const col = tile.col ?? 0
      const row = tile.row ?? 0
      return col >= siegeWallColForRow(row)
    }
    if (!inDeploymentBand(tile, side)) {
      return false
    }
    if (opts.siege && side === 'atk') {
      return isSiegeExteriorCol(tile.col ?? 0, tile.row ?? 0)
    }
    return true
  })
}

function outsideWallAnchor(
  origin: Axial,
  stack: CombatStack,
  catalog: ReferenceCatalog,
  tileMap: Map<string, CombatTile>,
): boolean {
  return everyBlockingFootprintTile(origin, stack, catalog, tileMap, (tile, _hex) =>
    isSiegeExteriorCol(tile.col ?? 0, tile.row ?? 0),
  )
}

/** Last resort: any playable tile; siege attackers stay outside the walls. */
function fieldFallbackAnchor(
  origin: Axial,
  stack: CombatStack,
  catalog: ReferenceCatalog,
  tileMap: Map<string, CombatTile>,
  opts: BattleStartPlacementOpts,
): boolean {
  return everyBlockingFootprintTile(origin, stack, catalog, tileMap, (tile, hex) => {
    if (!blockingHexDeployOk(origin, hex, tile)) {
      return false
    }
    if (opts.siege && stack.side === 'atk') {
      return isSiegeExteriorCol(tile.col ?? 0, tile.row ?? 0)
    }
    return true
  })
}

function backEdgeScanTiles(
  tiles: CombatTile[],
  side: CombatSide,
  scope: 'ownSide' | 'fullField' = 'ownSide',
): CombatTile[] {
  const playable = tiles.filter(
    (t) =>
      isPlayableTile(t) &&
      t.col != null &&
      (t.row ?? 0) >= HERO_ROW &&
      (scope === 'fullField' || tileOnOwnSide(t, side, tiles)),
  )
  const cols = [...new Set(playable.map((t) => t.col as number))].sort((a, b) =>
    side === 'atk' ? a - b : b - a,
  )
  const byCol = new Map<number, CombatTile[]>()
  for (const tile of playable) {
    const col = tile.col as number
    const list = byCol.get(col) ?? []
    list.push(tile)
    byCol.set(col, list)
  }
  const ordered: CombatTile[] = []
  for (const col of cols) {
    const rowTiles = byCol.get(col) ?? []
    rowTiles.sort((a, b) => (a.row ?? 0) - (b.row ?? 0))
    ordered.push(...rowTiles)
  }
  return ordered
}

function heroFixedHexKeys(battle: CombatBattle): Set<string> {
  const keys = new Set<string>()
  for (const stack of battle.stacks) {
    if (stack.qty > 0 && isHeroStack(stack)) {
      keys.add(`${stack.q},${stack.r}`)
    }
  }
  return keys
}

function coversHeroFixedHex(
  origin: Axial,
  stack: CombatStack,
  catalog: ReferenceCatalog,
  heroKeys: ReadonlySet<string>,
): boolean {
  if (heroKeys.size === 0) {
    return false
  }
  for (const hex of blockingFootprintAt(origin, stack, catalog)) {
    if (heroKeys.has(`${hex.q},${hex.r}`)) {
      return true
    }
  }
  return false
}

function pickOverflowAnchor(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  battle: CombatBattle,
  tiles: CombatTile[],
  zoneFilter: (origin: Axial) => boolean,
  placedIds: ReadonlySet<string>,
  scanScope: 'ownSide' | 'fullField' = 'ownSide',
): Axial | null {
  const heroKeys = heroFixedHexKeys(battle)
  for (const tile of backEdgeScanTiles(tiles, stack.side, scanScope)) {
    const origin = { q: tile.q, r: tile.r }
    if (!isPlayableTile(tile)) {
      continue
    }
    if (coversHeroFixedHex(origin, stack, catalog, heroKeys)) {
      continue
    }
    if (!zoneFilter(origin)) {
      continue
    }
    if (stackFitsAt(stack, catalog, battle, tiles, origin, placedIds)) {
      return origin
    }
  }
  return null
}

function armyIdsForPlacement(
  battle: CombatBattle,
  placedIds: ReadonlySet<string>,
): Set<string> {
  const ids = new Set(placedIds)
  for (const stack of battle.stacks) {
    if (stack.qty > 0 && isFixedStartStack(stack) && !isHeroStack(stack)) {
      ids.add(stack.id)
    }
  }
  return ids
}

function stackFitsAt(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  battle: CombatBattle,
  tiles: CombatTile[],
  at: Axial,
  placedIds: ReadonlySet<string>,
): boolean {
  return battleStartStackStandsAt(stack, at, battle, tiles, catalog, {
    armyIdsForOccupancy: armyIdsForPlacement(battle, placedIds),
  })
}

type BodyGridBounds = {
  topRow: number
  bottomRow: number
  minCol: number
  maxCol: number
  width: number
}

function bodyGridBounds(
  origin: Axial,
  stack: CombatStack,
  catalog: ReferenceCatalog,
  tileMap: Map<string, CombatTile>,
): BodyGridBounds | null {
  let topRow = Infinity
  let bottomRow = -Infinity
  let minCol = Infinity
  let maxCol = -Infinity
  for (const hex of blockingFootprintAt(origin, stack, catalog)) {
    const tile = tileMap.get(`${hex.q},${hex.r}`)
    if (!tile || tile.col == null || tile.row == null) {
      return null
    }
    topRow = Math.min(topRow, tile.row)
    bottomRow = Math.max(bottomRow, tile.row)
    minCol = Math.min(minCol, tile.col)
    maxCol = Math.max(maxCol, tile.col)
  }
  if (!Number.isFinite(topRow)) {
    return null
  }
  return {
    topRow,
    bottomRow,
    minCol,
    maxCol,
    width: maxCol - minCol + 1,
  }
}

function fixedStackBlockKeys(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
): Set<string> {
  const keys = new Set<string>()
  for (const stack of battle.stacks) {
    if (!isFixedStartStack(stack) || stack.qty <= 0 || isHeroStack(stack)) {
      continue
    }
    for (const hex of stackBlockingFootprint(stack, catalog)) {
      keys.add(`${hex.q},${hex.r}`)
    }
  }
  for (const body of tombstoneOccupancyBodies(battle.tombstones, catalog)) {
    for (const hex of body.hexes) {
      keys.add(`${hex.q},${hex.r}`)
    }
  }
  return keys
}

function trialBlockKeysFromAnchors(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  anchors: ReadonlyMap<string, Axial>,
  exceptId?: string,
): Set<string> {
  const keys = fixedStackBlockKeys(battle, catalog)
  for (const [id, origin] of anchors) {
    if (id === exceptId) {
      continue
    }
    const stack = battle.stacks.find((row) => row.id === id)
    if (!stack) {
      continue
    }
    for (const hex of blockingFootprintAt(origin, stack, catalog)) {
      keys.add(`${hex.q},${hex.r}`)
    }
  }
  return keys
}

function stacksToPlaceOnSide(
  battle: CombatBattle,
  side: CombatSide,
): CombatStack[] {
  return battle.stacks
    .filter((stack) => !isFixedStartStack(stack) && stack.qty > 0 && stack.side === side)
    .sort((a, b) => a.slot - b.slot || a.id.localeCompare(b.id))
}

function columnLayoutZoneAnchor(
  origin: Axial,
  stack: CombatStack,
  catalog: ReferenceCatalog,
  tileMap: Map<string, CombatTile>,
  tiles: CombatTile[],
  opts: BattleStartPlacementOpts,
): boolean {
  const side = stack.side
  return everyBlockingFootprintTile(origin, stack, catalog, tileMap, (tile, hex) => {
    if (!blockingHexDeployOk(origin, hex, tile)) {
      return false
    }
    if (!tileOnOwnSide(tile, side, tiles)) {
      return false
    }
    if (opts.siege && side === 'def') {
      const col = tile.col ?? 0
      const row = tile.row ?? 0
      return col >= siegeWallColForRow(row)
    }
    if (opts.siege && side === 'atk') {
      return isSiegeExteriorCol(tile.col ?? 0, tile.row ?? 0)
    }
    return true
  })
}

function stackFitsAtColumnTrial(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  battle: CombatBattle,
  tiles: CombatTile[],
  at: Axial,
  blockedKeys: ReadonlySet<string>,
  tileMap: Map<string, CombatTile>,
  opts: BattleStartPlacementOpts,
  anchorByStackId?: ReadonlyMap<string, Axial>,
  fitCtx: BattleStartFitContext = {},
): boolean {
  if (!columnLayoutZoneAnchor(at, stack, catalog, tileMap, tiles, opts)) {
    return false
  }
  return battleStartStackStandsAt(stack, at, battle, tiles, catalog, {
    occupiedKeys: blockedKeys,
    armyIdsForOccupancy: new Set(),
    anchorByStackId,
    ...fitCtx,
    exceptStackId: stack.id,
  })
}

function footAnchorAlignedToBackCol(
  origin: Axial,
  stack: CombatStack,
  catalog: ReferenceCatalog,
  tileMap: Map<string, CombatTile>,
  colStart: number,
): boolean {
  const bounds = bodyGridBounds(origin, stack, catalog, tileMap)
  if (!bounds) {
    return false
  }
  if (stack.side === 'atk' && bounds.minCol !== colStart) {
    return false
  }
  if (stack.side === 'def' && bounds.maxCol !== colStart) {
    return false
  }
  return true
}

function columnOriginForStack(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  tiles: CombatTile[],
  tileMap: Map<string, CombatTile>,
  opts: BattleStartPlacementOpts,
  side: CombatSide,
  stack: CombatStack,
  footRow: number,
  blocked: ReadonlySet<string>,
  anchors: ReadonlyMap<string, Axial>,
): Axial | null {
  const tryColumn = (
    colStart: number,
    fitCtx: BattleStartFitContext,
  ): Axial | null => {
    const origin = anchorAtColRow(tiles, colStart, footRow)
    if (
      origin == null ||
      !footAnchorAlignedToBackCol(origin, stack, catalog, tileMap, colStart) ||
      !stackFitsAtColumnTrial(
        stack,
        catalog,
        battle,
        tiles,
        origin,
        blocked,
        tileMap,
        opts,
        anchors,
        fitCtx,
      )
    ) {
      return null
    }
    return origin
  }
  if (isBattleStartThreeWideStack(stack, catalog)) {
    const heroCol = tryColumn(heroDeployCol(side, opts), {
      heroBlocksPlacement: true,
    })
    if (heroCol) {
      return heroCol
    }
  }
  return tryColumn(backDeployCol(side, opts), {})
}

function tryColumnLayout(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  tiles: CombatTile[],
  tileMap: Map<string, CombatTile>,
  opts: BattleStartPlacementOpts,
  side: CombatSide,
): Map<string, Axial> {
  const stacks = stacksToPlaceOnSide(battle, side)
  const anchors = new Map<string, Axial>()
  for (const stack of stacks) {
    const footRow = armySlotRow(stack.slot)
    const blocked = trialBlockKeysFromAnchors(battle, catalog, anchors, stack.id)
    const origin = columnOriginForStack(
      battle,
      catalog,
      tiles,
      tileMap,
      opts,
      side,
      stack,
      footRow,
      blocked,
      anchors,
    )
    if (origin) {
      anchors.set(stack.id, origin)
    } else {
      const backCol = backDeployCol(side, opts)
      const trialOrigin = anchorAtColRow(tiles, backCol, footRow)
      const reason =
        trialOrigin == null
          ? `no playable tile at col ${backCol} row ${footRow}`
          : (battleStartStackStandFailReason(
              stack,
              trialOrigin,
              battle,
              tiles,
              catalog,
              {
                occupiedKeys: blocked,
                armyIdsForOccupancy: new Set(),
                anchorByStackId: anchors,
                exceptStackId: stack.id,
              },
            ) ?? 'unknown')
      logBattleStartFitFailure(
        'Placement',
        stack,
        catalog,
        trialOrigin ?? { q: 0, r: 0 },
        reason,
        opts.sessionHeroName,
      )
    }
  }
  return anchors
}

function resolveSideColumnLayout(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  tiles: CombatTile[],
  tileMap: Map<string, CombatTile>,
  opts: BattleStartPlacementOpts,
  side: CombatSide,
): SideColumnResult {
  const stacks = stacksToPlaceOnSide(battle, side)
  if (stacks.length === 0) {
    return { mode: 'column', anchors: new Map(), fallbackCount: 0 }
  }
  const anchors = tryColumnLayout(battle, catalog, tiles, tileMap, opts, side)
  const fallbackCount = stacks.length - anchors.size
  return {
    mode: anchors.size === 0 ? 'per-slot' : 'column',
    anchors,
    fallbackCount,
  }
}

function applySideAnchors(
  battle: CombatBattle,
  anchors: ReadonlyMap<string, Axial>,
): CombatBattle {
  let next = battle
  for (const [id, at] of anchors) {
    next = placeStackAt(next, id, at)
  }
  return next
}

function applyPerSlotFallback(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  tiles: CombatTile[],
  tileMap: Map<string, CombatTile>,
  opts: BattleStartPlacementOpts,
  side: CombatSide,
  lines: string[],
  keepColumnIds: ReadonlySet<string> = new Set(),
): CombatBattle {
  let next = battle
  const placedIds = new Set<string>()
  for (const row of next.stacks) {
    if (row.qty <= 0) {
      continue
    }
    if (isFixedStartStack(row)) {
      placedIds.add(row.id)
    } else if (row.side !== side) {
      placedIds.add(row.id)
    }
  }
  for (const id of keepColumnIds) {
    placedIds.add(id)
  }
  for (const stack of stacksToPlaceOnSide(next, side)) {
    if (keepColumnIds.has(stack.id)) {
      continue
    }
    const live = next.stacks.find((row) => row.id === stack.id)
    if (!live || live.qty <= 0) {
      continue
    }
    const anchor = pickAnchor(live, catalog, next, tiles, tileMap, opts, placedIds)
    if (!anchor) {
      const label = stackLabel(live, catalog, opts.sessionHeroName)
      logPlacementNote(
        `"${label}" — no legal fallback hex (placed bodies, hero hex, and non-playable excluded)`,
      )
      lines.push(`${label} could not be placed — no room on the battlefield`)
      continue
    }
    next = placeStackAt(next, live.id, anchor)
    placedIds.add(live.id)
  }
  return next
}

function anchorAtColRow(
  tiles: CombatTile[],
  col: number,
  row: number,
): Axial | null {
  const tile = tiles.find((t) => t.col === col && t.row === row)
  if (!tile || !isPlayableTile(tile)) {
    return null
  }
  return { q: tile.q, r: tile.r }
}

function pickAnchor(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  battle: CombatBattle,
  tiles: CombatTile[],
  tileMap: Map<string, CombatTile>,
  opts: BattleStartPlacementOpts,
  placedIds: ReadonlySet<string>,
): Axial | null {
  const inZone = (origin: Axial) =>
    startingAreaAnchor(origin, stack, catalog, tileMap, opts)

  const anchor = pickOverflowAnchor(
    stack,
    catalog,
    battle,
    tiles,
    inZone,
    placedIds,
  )
  if (anchor) {
    return anchor
  }
  if (opts.siege && stack.side === 'def') {
    const outside = pickOverflowAnchor(
      stack,
      catalog,
      battle,
      tiles,
      (origin) => outsideWallAnchor(origin, stack, catalog, tileMap),
      placedIds,
    )
    if (outside) {
      return outside
    }
  }
  return pickOverflowAnchor(
    stack,
    catalog,
    battle,
    tiles,
    (origin) => fieldFallbackAnchor(origin, stack, catalog, tileMap, opts),
    placedIds,
    'fullField',
  )
}

function placeStackAt(
  battle: CombatBattle,
  stackId: string,
  at: Axial,
): CombatBattle {
  return {
    ...battle,
    stacks: battle.stacks.map((row) =>
      row.id === stackId
        ? {
            ...row,
            q: at.q,
            r: at.r,
            startHex: { q: at.q, r: at.r },
          }
        : row,
    ),
  }
}

/**
 * Assign opening hexes for army stacks. Heroes and siege structures stay put.
 */
export function applyBattleStartPlacement(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  tiles: CombatTile[],
  opts: BattleStartPlacementOpts,
): { battle: CombatBattle; lines: string[] } {
  const lines: string[] = []
  const tileMap = tileByHex(tiles)
  let next = battle

  const atk = resolveSideColumnLayout(next, catalog, tiles, tileMap, opts, 'atk')
  const def = resolveSideColumnLayout(next, catalog, tiles, tileMap, opts, 'def')

  const hadArmy =
    stacksToPlaceOnSide(next, 'atk').length > 0 ||
    stacksToPlaceOnSide(next, 'def').length > 0
  if (hadArmy) {
    lines.push(formatPlacementLogLine(atk, def))
  }

  if (atk.anchors.size > 0) {
    next = applySideAnchors(next, atk.anchors)
  }
  if (atk.fallbackCount > 0) {
    next = applyPerSlotFallback(
      next,
      catalog,
      tiles,
      tileMap,
      opts,
      'atk',
      lines,
      new Set(atk.anchors.keys()),
    )
  }

  if (def.anchors.size > 0) {
    next = applySideAnchors(next, def.anchors)
  }
  if (def.fallbackCount > 0) {
    next = applyPerSlotFallback(
      next,
      catalog,
      tiles,
      tileMap,
      opts,
      'def',
      lines,
      new Set(def.anchors.keys()),
    )
  }

  return { battle: next, lines }
}

/** Slot markers follow actual stack anchors after start placement (empty slots unchanged). */
export function battleStartDisplayMarkers(
  classicMarkers: readonly BattleSlotMarker[],
  stacks: CombatStack[],
  anchors: ReadonlyArray<{ q: number; r: number; x: number; y: number }>,
): BattleSlotMarker[] {
  return classicMarkers.map((marker) => {
    const stack = stacks.find(
      (row) =>
        row.side === marker.side &&
        row.slot === marker.slot &&
        row.qty > 0 &&
        !isFixedStartStack(row),
    )
    if (!stack) {
      return marker
    }
    const pos =
      anchors.find((row) => row.q === stack.q && row.r === stack.r) ?? null
    if (!pos) {
      return { ...marker, q: stack.q, r: stack.r }
    }
    return {
      ...marker,
      q: stack.q,
      r: stack.r,
      x: pos.x,
      y: pos.y,
    }
  })
}
