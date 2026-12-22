import type { Axial } from '../hex/hero'
import { axialNeighborDirs } from '../hex/pathfinding'
import type { CombatStack, CombatTombstone } from './battle'
import { stackFromTombstone } from './tombstone'
import { footprintAlong } from './occupancy'
import { combatStackFootprint } from './movement'
import type { ReferenceCatalog } from '../town/catalog'
import { footprintBottomRow } from './footprint'
import {
  battleAnimSettings,
  combatFootY,
} from './battleAnimConfig'

export type FctAnchor = {
  anchorX: number
  anchorY: number
  /** Text grows away from the unit on this side. */
  justify: 'left' | 'right'
}

function hexKey(h: Axial): string {
  return `${h.q},${h.r}`
}

function neighborBeyond(from: Axial, towardEast: boolean): Axial {
  const neighbors = axialNeighborDirs().map((d) => ({
    q: from.q + d.q,
    r: from.r + d.r,
  }))
  if (towardEast) {
    return neighbors.find((n) => n.q > from.q) ?? from
  }
  return neighbors.find((n) => n.q < from.q) ?? from
}

/**
 * Popup start hex: just beyond the back of the feet row, or beyond the front if
 * the back hex is off the board. Uses footprint bottom row for every shape.
 */
export function fctPopupStartHex(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  playableKeys: Set<string>,
): { hex: Axial; justify: 'left' | 'right' } {
  const origin = { q: stack.q, r: stack.r }
  const code = combatStackFootprint(stack, catalog)
  const along = footprintAlong(stack.side)
  const feet = footprintBottomRow(origin, code, along)
  const facingEast = stack.side === 'atk'
  let backHex = feet[0]!
  let frontHex = feet[0]!
  for (const hex of feet) {
    if (facingEast) {
      if (hex.q < backHex.q) {
        backHex = hex
      }
      if (hex.q > frontHex.q) {
        frontHex = hex
      }
    } else {
      if (hex.q > backHex.q) {
        backHex = hex
      }
      if (hex.q < frontHex.q) {
        frontHex = hex
      }
    }
  }
  const beyondBack = facingEast
    ? neighborBeyond(backHex, false)
    : neighborBeyond(backHex, true)
  const beyondFront = facingEast
    ? neighborBeyond(frontHex, true)
    : neighborBeyond(frontHex, false)
  const onBoard = (h: Axial) => playableKeys.has(hexKey(h))
  const offUnit = (h: Axial) => hexKey(h) !== hexKey(backHex) && hexKey(h) !== hexKey(frontHex)
  if (onBoard(beyondBack) && offUnit(beyondBack)) {
    return {
      hex: beyondBack,
      justify: facingEast ? 'left' : 'right',
    }
  }
  return {
    hex: beyondFront,
    justify: facingEast ? 'right' : 'left',
  }
}

/** Living row, display row, or tomb hex for FCT anchoring (includes post-wipe targets). */
export function resolveCombatStackForFctPlacement(
  stackId: string,
  placementStacks: CombatStack[],
  liveStacks: CombatStack[],
  tombstones: CombatTombstone[],
  catalog: ReferenceCatalog,
  beforeStacks?: Map<string, CombatStack>,
): CombatStack | null {
  const direct =
    placementStacks.find((row) => row.id === stackId) ??
    liveStacks.find((row) => row.id === stackId)
  if (direct) {
    return direct
  }
  const before = beforeStacks?.get(stackId)
  if (before && before.qty > 0) {
    return before
  }
  const tomb = tombstones.find((row) => row.id === stackId)
  if (!tomb) {
    return null
  }
  return stackFromTombstone(tomb, catalog, 1)
}

export function fctAnchorForStack(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  anchors: { q: number; r: number; x: number; y: number }[],
  hexPx: number,
  playableKeys: Set<string>,
): FctAnchor | null {
  const { hex, justify } = fctPopupStartHex(stack, catalog, playableKeys)
  const anchor = anchors.find((row) => row.q === hex.q && row.r === hex.r)
  if (!anchor) {
    return null
  }
  const footOffsetPct = battleAnimSettings(catalog).footOffsetPct
  return {
    anchorX: anchor.x,
    anchorY: combatFootY(anchor.y, hexPx, footOffsetPct),
    justify,
  }
}