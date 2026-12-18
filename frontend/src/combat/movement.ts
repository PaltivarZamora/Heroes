import { spendMovement, type Axial } from '../hex/hero'
import { findPathOnBoard } from '../hex/pathfinding'
import type { ReferenceCatalog, UnitRow } from '../town/catalog'
import {
  DUMP_REMAINING_MOVE_COST,
  moveTypeValue,
  unitAttackShape,
  unitById,
  unitIsStationary,
} from '../town/catalog'
import type { CombatBattle, CombatStack, CombatTile } from './battle'
import { stackMoveSpeed } from './battle'
import { closedDrawbridgeKeys, openBridgeMoatKeys } from './siege'
import { hasLineOfSight } from './shapes'
import { tombstoneOccupancyBodies } from './tombstone'
import {
  combatBodyFootprint,
  footprintAlong,
  footprintFits,
  occupancyKey,
  occupiedHexes,
  stackFootprint,
  type OccupancyBody,
} from './occupancy'
import { neighborHexes } from '../hex/pathfinding'
import type { FootprintCode } from './footprint'

export {
  combatBodySize as combatStackCells,
  combatBodyFootprint as combatStackFootprint,
  combatBlockingFootprint,
  occupiedHexes,
  expandAnchorKeysForFootprint,
  reachableAtHoverHex,
  stackFootprint,
  stackBlockingFootprint,
  stackOccupyingHex,
  stacksOccupyingHex,
} from './occupancy'

export type MoveKind = 'ground' | 'flying' | 'hover'

export function hexKey(q: number, r: number): string {
  return occupancyKey(q, r)
}

export function moveKindForUnit(
  unit: UnitRow | null | undefined,
  catalog: ReferenceCatalog,
): MoveKind {
  // Null move_type_id = non-mover (stationary). Not an error; pathing is
  // gated by unitIsStationary. Treat as ground for any residual cost checks.
  if (unit?.move_type_id == null) {
    return 'ground'
  }
  // Prefer move_type.value (stable under id renumber).
  const value = moveTypeValue(catalog, unit.move_type_id).toLowerCase()
  if (value.includes('fly')) {
    return 'flying'
  }
  if (value.includes('hover')) {
    return 'hover'
  }
  return 'ground'
}

export function moveVerb(kind: MoveKind): string {
  if (kind === 'flying') {
    return 'flew'
  }
  if (kind === 'hover') {
    return 'hovered'
  }
  return 'moved'
}

function isAirborne(kind: MoveKind): boolean {
  return kind === 'flying' || kind === 'hover'
}

/**
 * Traversal cost. Null = cannot cross this hex mid-path.
 * Flying/Hover may cross `is_blocked` terrain and ground-effect blockers
 * (Void, Barricade, etc.), including ones that also block LOS — landing is
 * still forbidden via combatCanLandOn.
 * `movementBlockKeys` covers live ground-effect stamps when tile.blocked
 * is stale (hover used to close over the map-init tile array).
 */
export function combatEnterCost(
  tile: CombatTile | undefined,
  kind: MoveKind,
  passableMoatKeys?: ReadonlySet<string>,
  movementBlockKeys?: ReadonlySet<string>,
): number | null {
  if (!tile) {
    return null
  }
  // Naval water (BR S9-12): Walkers cannot enter; Fly/Hover traverse.
  if (tile.navalKind === 'water') {
    if (kind === 'flying' || kind === 'hover') {
      return 1
    }
    return null
  }
  const blocked =
    tile.blocked ||
    (movementBlockKeys?.has(hexKey(tile.q, tile.r)) ?? false)
  if (blocked) {
    if (isAirborne(kind)) {
      return 1
    }
    return null
  }
  if (passableMoatKeys?.has(hexKey(tile.q, tile.r))) {
    return 1
  }
  if (isAirborne(kind)) {
    return 1
  }
  return tile.movementCostMultiplier
}

/**
 * `is_blocked` / GE movement blockers are never a legal landing, for any
 * move type — Flying/Hover may path over them but cannot stop there.
 * Naval water: only Hover may land (Flyers pass through only).
 */
export function combatCanLandOn(
  tile: CombatTile | undefined,
  kind: MoveKind,
  passableMoatKeys?: ReadonlySet<string>,
  movementBlockKeys?: ReadonlySet<string>,
): boolean {
  if (!tile) {
    return false
  }
  if (tile.navalKind === 'water') {
    return kind === 'hover'
  }
  if (
    tile.blocked ||
    (movementBlockKeys?.has(hexKey(tile.q, tile.r)) ?? false)
  ) {
    return false
  }
  return combatEnterCost(tile, kind, passableMoatKeys, movementBlockKeys) != null
}

/** Hexes from ground effects that block walking (Void, Barricade, …). */
export function groundEffectMovementBlockKeys(
  battle: CombatBattle,
): Set<string> {
  const keys = new Set<string>()
  for (const zone of battle.groundEffects ?? []) {
    if (zone.blocksMovement !== true) {
      continue
    }
    for (const key of zone.hexKeys) {
      keys.add(key)
    }
  }
  return keys
}

export function occupiedForMover(
  stacks: CombatStack[],
  catalog: ReferenceCatalog,
  exceptId: string | undefined,
  kind: MoveKind,
  extras: OccupancyBody[] = [],
): Set<string> {
  // Flying/Hover may path through Wall/Shooter hexes, but must not land on them.
  return occupiedHexes(
    stacks,
    catalog,
    exceptId,
    extras,
    isAirborne(kind),
  )
}

/** Landing occupancy always counts Wall/Shooter bodies. */
export function landingOccupiedForMover(
  stacks: CombatStack[],
  catalog: ReferenceCatalog,
  exceptId: string | undefined,
  extras: OccupancyBody[] = [],
): Set<string> {
  return occupiedHexes(stacks, catalog, exceptId, extras, false)
}

export function stopOnlyForMover(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  tiles: CombatTile[],
  kind: MoveKind,
): Set<string> {
  if (isAirborne(kind)) {
    return new Set()
  }
  return closedDrawbridgeKeys(
    battle.stacks,
    catalog,
    tiles,
    battle.siegeGate,
  )
}

function tileMap(tiles: CombatTile[]): Map<string, CombatTile> {
  return new Map(tiles.map((tile) => [hexKey(tile.q, tile.r), tile]))
}

function stackEnterCost(
  tiles: Map<string, CombatTile>,
  kind: MoveKind,
  passableMoatKeys?: ReadonlySet<string>,
  movementBlockKeys?: ReadonlySet<string>,
): (q: number, r: number) => number | null {
  return (q, r) =>
    combatEnterCost(
      tiles.get(hexKey(q, r)),
      kind,
      passableMoatKeys,
      movementBlockKeys,
    )
}

export type FootprintSpec = {
  code: FootprintCode
  along: 1 | -1
  ignore: ReadonlySet<string>
}

export function footprintSpecFor(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): FootprintSpec {
  const code = combatBodyFootprint(stack, catalog)
  const along = footprintAlong(stack.side)
  const ignore = new Set(
    stackFootprint(stack, catalog).map((hex) => hexKey(hex.q, hex.r)),
  )
  return { code, along, ignore }
}

function standFits(
  origin: Axial,
  enterCost: (q: number, r: number) => number | null,
  occupied: ReadonlySet<string>,
  spec: FootprintSpec | undefined,
  tiles: readonly CombatTile[],
): boolean {
  return footprintFits(
    origin,
    spec?.code ?? '1x1',
    spec?.along ?? 1,
    occupied,
    enterCost,
    spec?.ignore,
    tiles,
  )
}

function landFits(
  origin: Axial,
  tilesByKey: Map<string, CombatTile>,
  kind: MoveKind,
  occupied: ReadonlySet<string>,
  spec: FootprintSpec | undefined,
  tileList: readonly CombatTile[],
  passableMoatKeys?: ReadonlySet<string>,
  movementBlockKeys?: ReadonlySet<string>,
): boolean {
  const landCost = (q: number, r: number): number | null => {
    const tile = tilesByKey.get(hexKey(q, r))
    if (!combatCanLandOn(tile, kind, passableMoatKeys, movementBlockKeys)) {
      return null
    }
    return combatEnterCost(tile, kind, passableMoatKeys, movementBlockKeys)
  }
  return footprintFits(
    origin,
    spec?.code ?? '1x1',
    spec?.along ?? 1,
    occupied,
    landCost,
    spec?.ignore,
    tileList,
  )
}

/**
 * Gold-preview steps toward `to`, truncated at remaining Speed — same rule as
 * World `movementSteps`. Occupied hexes are not landed on. A multi-hex
 * mover also cannot stand where any of its extra hexes would overlap.
 * `landOccupied` may be stricter than path `occupied` (e.g. tombstones:
 * path through OK, cannot end the turn on them).
 */
export type EnterCostAdjust = (
  q: number,
  r: number,
  cost: number,
) => number

function withCostAdjust(
  base: (q: number, r: number) => number | null,
  adjust?: EnterCostAdjust,
): (q: number, r: number) => number | null {
  if (!adjust) {
    return base
  }
  return (q, r) => {
    const cost = base(q, r)
    if (cost == null || cost === DUMP_REMAINING_MOVE_COST) {
      return cost
    }
    return adjust(q, r, cost)
  }
}

export function combatPathSteps(
  from: Axial,
  to: Axial,
  budget: number,
  tiles: CombatTile[],
  kind: MoveKind,
  occupied: ReadonlySet<string>,
  spec?: FootprintSpec,
  passableMoatKeys?: ReadonlySet<string>,
  stopOnlyKeys?: ReadonlySet<string>,
  landOccupied?: ReadonlySet<string>,
  costAdjust?: EnterCostAdjust,
  movementBlockKeys?: ReadonlySet<string>,
): Axial[] {
  if (budget <= 1e-9 || (from.q === to.q && from.r === to.r)) {
    return []
  }
  const tilesByKey = tileMap(tiles)
  const enterCost = withCostAdjust(
    stackEnterCost(tilesByKey, kind, passableMoatKeys, movementBlockKeys),
    costAdjust,
  )
  const destKey = hexKey(to.q, to.r)
  const destOccupied = occupied.has(destKey)
  const blocked = new Set(occupied)
  if (destOccupied) {
    blocked.delete(destKey)
  }
  if (stopOnlyKeys) {
    for (const key of stopOnlyKeys) {
      if (key !== destKey) {
        blocked.add(key)
      }
    }
  }
  const path = findPathOnBoard(from, to, enterCost, blocked, (q, r) => {
    if (q === from.q && r === from.r) {
      return true
    }
    if (blocked?.has(hexKey(q, r))) {
      return false
    }
    if (enterCost(q, r) == null) {
      return false
    }
    return standFits({ q, r }, enterCost, occupied, spec, tiles)
  })
  if (!path || path.length <= 1) {
    return []
  }
  let body = path.slice(1)
  if (destOccupied) {
    const last = body[body.length - 1]
    if (last && hexKey(last.q, last.r) === destKey) {
      body = body.slice(0, -1)
    }
  }
  // Transit uses path occupancy; landing may forbid extra no-stop hexes.
  const landingOccupied = landOccupied ?? occupied
  const steps: Axial[] = []
  let mp = budget
  for (const hex of body) {
    const cost = enterCost(hex.q, hex.r)
    if (cost == null) {
      break
    }
    if (cost === DUMP_REMAINING_MOVE_COST) {
      if (mp <= 1e-9) {
        break
      }
      if (!standFits(hex, enterCost, occupied, spec, tiles)) {
        break
      }
      if (
        !landFits(
          hex,
          tilesByKey,
          kind,
          landingOccupied,
          spec,
          tiles,
          passableMoatKeys,
          movementBlockKeys,
        )
      ) {
        break
      }
      steps.push(hex)
      break
    }
    if (mp + 1e-9 < cost) {
      break
    }
    if (!standFits(hex, enterCost, occupied, spec, tiles)) {
      break
    }
    steps.push(hex)
    mp = spendMovement(mp, cost)
  }
  while (steps.length > 0) {
    const last = steps[steps.length - 1]
    if (
      last &&
      landFits(
        last,
        tilesByKey,
        kind,
        landingOccupied,
        spec,
        tiles,
        passableMoatKeys,
        movementBlockKeys,
      )
    ) {
      break
    }
    steps.pop()
  }
  return steps
}

/** Exact-reach leg for waypoint staging (null if the dest cannot be afforded). */
export function resolveCombatWaypointLeg(
  from: Axial,
  to: Axial,
  budget: number,
  tiles: CombatTile[],
  kind: MoveKind,
  occupied: ReadonlySet<string>,
  spec?: FootprintSpec,
  passableMoatKeys?: ReadonlySet<string>,
  stopOnlyKeys?: ReadonlySet<string>,
  landOccupied?: ReadonlySet<string>,
  costAdjust?: EnterCostAdjust,
  movementBlockKeys?: ReadonlySet<string>,
): { steps: Axial[]; remaining: number } | null {
  if (from.q === to.q && from.r === to.r) {
    return null
  }
  const steps = combatPathSteps(
    from,
    to,
    budget,
    tiles,
    kind,
    occupied,
    spec,
    passableMoatKeys,
    stopOnlyKeys,
    landOccupied,
    costAdjust,
    movementBlockKeys,
  )
  if (steps.length === 0) {
    return null
  }
  const last = steps[steps.length - 1]
  if (!last || last.q !== to.q || last.r !== to.r) {
    return null
  }
  const tilesByKey = tileMap(tiles)
  const enterCost = withCostAdjust(
    stackEnterCost(tilesByKey, kind, passableMoatKeys, movementBlockKeys),
    costAdjust,
  )
  let mp = budget
  for (const hex of steps) {
    const cost = enterCost(hex.q, hex.r)
    if (cost == null) {
      return null
    }
    if (cost === DUMP_REMAINING_MOVE_COST) {
      mp = 0
      break
    }
    mp = spendMovement(mp, cost)
  }
  return { steps, remaining: mp }
}

/**
 * Hexes this stack can stand on this turn, including its current hex
 * (empty step list). Values are the walk steps from the origin.
 */
export function combatReachable(
  from: Axial,
  budget: number,
  tiles: CombatTile[],
  kind: MoveKind,
  occupied: ReadonlySet<string>,
  spec?: FootprintSpec,
  passableMoatKeys?: ReadonlySet<string>,
  stopOnlyKeys?: ReadonlySet<string>,
  landOccupied?: ReadonlySet<string>,
  costAdjust?: EnterCostAdjust,
  movementBlockKeys?: ReadonlySet<string>,
): Map<string, Axial[]> {
  const tilesByKey = tileMap(tiles)
  const enterCost = withCostAdjust(
    stackEnterCost(tilesByKey, kind, passableMoatKeys, movementBlockKeys),
    costAdjust,
  )
  const paths = footprintReachableWithin(
    from,
    budget,
    enterCost,
    occupied,
    spec,
    tiles,
    stopOnlyKeys,
  )
  const landingOccupied = landOccupied ?? occupied
  const out = new Map<string, Axial[]>()
  out.set(hexKey(from.q, from.r), [])
  for (const [key, path] of paths) {
    const steps = path.slice(1)
    // Transit: path occupancy only (tombstones are passable mid-path).
    if (steps.some((hex) => !standFits(hex, enterCost, occupied, spec, tiles))) {
      continue
    }
    const dest = steps[steps.length - 1]
    if (
      dest &&
      !landFits(
        dest,
        tilesByKey,
        kind,
        landingOccupied,
        spec,
        tiles,
        passableMoatKeys,
        movementBlockKeys,
      )
    ) {
      continue
    }
    out.set(key, steps)
  }
  return out
}

/**
 * Blink movement: any landable hex with LOS (no Speed distance budget).
 * Steps are a single teleport hop to the destination.
 */
export function combatBlinkReachable(
  from: Axial,
  tiles: CombatTile[],
  kind: MoveKind,
  occupied: ReadonlySet<string>,
  stacks: CombatStack[],
  catalog: ReferenceCatalog,
  spec?: FootprintSpec,
  passableMoatKeys?: ReadonlySet<string>,
  landOccupied?: ReadonlySet<string>,
  requireLos = true,
  movementBlockKeys?: ReadonlySet<string>,
): Map<string, Axial[]> {
  const tilesByKey = tileMap(tiles)
  const enterCost = stackEnterCost(
    tilesByKey,
    kind,
    passableMoatKeys,
    movementBlockKeys,
  )
  const landingOccupied = landOccupied ?? occupied
  const out = new Map<string, Axial[]>()
  out.set(hexKey(from.q, from.r), [])
  for (const tile of tiles) {
    const dest = { q: tile.q, r: tile.r }
    const key = hexKey(dest.q, dest.r)
    if (dest.q === from.q && dest.r === from.r) {
      continue
    }
    if (
      requireLos &&
      !hasLineOfSight(from, dest, tiles, stacks, catalog)
    ) {
      continue
    }
    if (
      !landFits(
        dest,
        tilesByKey,
        kind,
        landingOccupied,
        spec,
        tiles,
        passableMoatKeys,
        movementBlockKeys,
      )
    ) {
      continue
    }
    if (!standFits(dest, enterCost, landingOccupied, spec, tiles)) {
      continue
    }
    out.set(key, [dest])
  }
  return out
}

/**
 * Like {@link reachableWithin}, but only expands to anchor hexes where the
 * mover's full footprint fits (transit + stand).
 */
function footprintReachableWithin(
  from: Axial,
  budget: number,
  enterCost: (q: number, r: number) => number | null,
  occupied: ReadonlySet<string>,
  spec: FootprintSpec | undefined,
  tiles: readonly CombatTile[],
  stopOnly?: ReadonlySet<string>,
): Map<string, Axial[]> {
  const startKey = hexKey(from.q, from.r)
  const cameFrom = new Map<string, Axial>()
  const gScore = new Map<string, number>([[startKey, 0]])
  const posByKey = new Map<string, Axial>([[startKey, from]])
  const open = new Map<string, Axial>([[startKey, from]])

  while (open.size > 0) {
    let bestKey = ''
    let bestG = Infinity
    let current: Axial | undefined
    for (const [openKey, node] of open) {
      const g = gScore.get(openKey) ?? Infinity
      if (g < bestG) {
        bestG = g
        bestKey = openKey
        current = node
      }
    }
    if (!current) {
      break
    }
    open.delete(bestKey)
    if (stopOnly?.has(bestKey) && bestKey !== startKey) {
      continue
    }

    for (const next of neighborHexes(current)) {
      const nextKey = hexKey(next.q, next.r)
      if (occupied.has(nextKey) && nextKey !== startKey) {
        continue
      }
      if (!standFits(next, enterCost, occupied, spec, tiles)) {
        continue
      }
      const cost = enterCost(next.q, next.r)
      if (cost == null) {
        continue
      }
      const remaining = budget - bestG
      const stepCost =
        cost === DUMP_REMAINING_MOVE_COST
          ? remaining > 1e-9
            ? remaining
            : null
          : cost
      if (stepCost == null) {
        continue
      }
      const tentative = bestG + stepCost
      if (tentative - 1e-9 > budget) {
        continue
      }
      if (tentative + 1e-9 >= (gScore.get(nextKey) ?? Infinity)) {
        continue
      }
      cameFrom.set(nextKey, current)
      gScore.set(nextKey, tentative)
      posByKey.set(nextKey, next)
      open.set(nextKey, next)
    }
  }

  const paths = new Map<string, Axial[]>()
  for (const [hexKeyStr, pos] of posByKey) {
    if (hexKeyStr === startKey) {
      continue
    }
    const steps = reconstructFootprintPath(cameFrom, pos)
    paths.set(hexKeyStr, steps)
  }
  return paths
}

function reconstructFootprintPath(
  cameFrom: Map<string, Axial>,
  end: Axial,
): Axial[] {
  const path: Axial[] = [end]
  let cursor = end
  let cursorKey = hexKey(cursor.q, cursor.r)
  while (cameFrom.has(cursorKey)) {
    cursor = cameFrom.get(cursorKey)!
    path.push(cursor)
    cursorKey = hexKey(cursor.q, cursor.r)
  }
  path.reverse()
  return path
}

/** Walk budget reach, or blink LOS destinations when the unit has blink_movement. */
export function combatMovementReachable(
  stack: CombatStack,
  battle: CombatBattle,
  tiles: CombatTile[],
  catalog: ReferenceCatalog,
  costAdjust?: EnterCostAdjust,
): Map<string, Axial[]> {
  const unit = unitById(catalog, stack.unitId)
  if (unitIsStationary(unit) || unit?.speed == null) {
    const here = hexKey(stack.q, stack.r)
    return new Map([[here, []]])
  }
  const kind = moveKindForUnit(unit, catalog)
  const tombs = tombstoneOccupancyBodies(battle.tombstones, catalog)
  const occupied = occupiedForMover(battle.stacks, catalog, stack.id, kind)
  const landOccupied = landingOccupiedForMover(
    battle.stacks,
    catalog,
    stack.id,
    tombs,
  )
  const from = { q: stack.q, r: stack.r }
  const spec = footprintSpecFor(stack, catalog)
  const passable = openBridgeMoatKeys(battle, catalog, tiles)
  const stopOnly = stopOnlyForMover(battle, catalog, tiles, kind)
  const geBlocks = groundEffectMovementBlockKeys(battle)
  const abilities = unitAttackShape(unit)
  if (abilities.blinkMovement) {
    return combatBlinkReachable(
      from,
      tiles,
      kind,
      occupied,
      battle.stacks,
      catalog,
      spec,
      passable,
      landOccupied,
      // Blink is LOS-constrained (requires_los); never unrestricted like Shadow Step.
      true,
      geBlocks,
    )
  }
  return combatReachable(
    from,
    stackMoveSpeed(stack, catalog) ?? 0,
    tiles,
    kind,
    occupied,
    spec,
    passable,
    stopOnly,
    landOccupied,
    costAdjust,
    geBlocks,
  )
}

/** Unbounded walk/hover/fly budget for deploy / prop escape checks. */
const UNBOUNDED_PATH_BUDGET = 1_000_000

function axialFromKey(key: string): Axial | null {
  const [qs, rs] = key.split(',')
  const q = Number(qs)
  const r = Number(rs)
  if (!Number.isFinite(q) || !Number.isFinite(r)) {
    return null
  }
  return { q, r }
}

/**
 * True when the mover can path (full footprint, real combat rules) from `from`
 * or an optional blink hop to any hex in `targetKeys`. Targets may be occupied
 * (enemy body hexes): same dest-occupied trimming as {@link combatPathSteps}.
 */
export function combatCanReachAnyTargetHex(
  from: Axial,
  targetKeys: ReadonlySet<string>,
  tiles: CombatTile[],
  kind: MoveKind,
  fixtureOccupied: ReadonlySet<string>,
  spec?: FootprintSpec,
  passableMoatKeys?: ReadonlySet<string>,
  stopOnlyKeys?: ReadonlySet<string>,
  movementBlockKeys?: ReadonlySet<string>,
  blinkMovement?: boolean,
  losStacks?: CombatStack[],
  catalog?: ReferenceCatalog,
): boolean {
  if (targetKeys.size === 0) {
    return true
  }
  const landOccupied = fixtureOccupied
  const origins: Axial[] = [from]
  if (blinkMovement && catalog && losStacks) {
    const blink = combatBlinkReachable(
      from,
      tiles,
      kind,
      fixtureOccupied,
      losStacks,
      catalog,
      spec,
      passableMoatKeys,
      landOccupied,
      true,
      movementBlockKeys,
    )
    for (const key of blink.keys()) {
      const pos = axialFromKey(key)
      if (pos && (pos.q !== from.q || pos.r !== from.r)) {
        origins.push(pos)
      }
    }
  }
  for (const origin of origins) {
    for (const targetKey of targetKeys) {
      const to = axialFromKey(targetKey)
      if (!to) {
        continue
      }
      const steps = combatPathSteps(
        origin,
        to,
        UNBOUNDED_PATH_BUDGET,
        tiles,
        kind,
        fixtureOccupied,
        spec,
        passableMoatKeys,
        stopOnlyKeys,
        landOccupied,
        undefined,
        movementBlockKeys,
      )
      if (steps.length > 0) {
        return true
      }
    }
  }
  return false
}

export function canCombatStep(
  stack: CombatStack,
  battle: CombatBattle,
  tiles: CombatTile[],
  catalog: ReferenceCatalog,
  costAdjust?: EnterCostAdjust,
): boolean {
  const unit = unitById(catalog, stack.unitId)
  if (unitIsStationary(unit) || unit?.speed == null) {
    return false
  }
  if ((stackMoveSpeed(stack, catalog) ?? 0) <= 0) {
    return false
  }
  const reach = combatMovementReachable(
    stack,
    battle,
    tiles,
    catalog,
    costAdjust,
  )
  return reach.size > 1
}

export function movementLogLine(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  spaces: number,
): string {
  const unit = unitById(catalog, stack.unitId)
  const name = unit?.name ?? 'Unknown'
  const verb = moveVerb(moveKindForUnit(unit, catalog))
  return `${stack.qty} ${name} ${verb} ${spaces} spaces.`
}
