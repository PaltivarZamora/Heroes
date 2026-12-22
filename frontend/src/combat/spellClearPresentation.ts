import {
  unitAttackShape,
  unitById,
  type ReferenceCatalog,
} from '../town/catalog'
import type { CombatBattle, CombatStack } from './battle'
import { stackFootprint } from './movement'
import { occupancyKey } from './occupancy'
import { isTerrainBlockerUnit, isWallSegmentUnit } from './siege'

export function clearedGroundEffectKeys(
  before: CombatBattle,
  after: CombatBattle,
): string[] {
  const afterKeys = new Set(
    (after.groundEffects ?? []).flatMap((ge) => ge.hexKeys ?? []),
  )
  const keys: string[] = []
  for (const ge of before.groundEffects ?? []) {
    for (const key of ge.hexKeys ?? []) {
      if (!afterKeys.has(key)) {
        keys.push(key)
      }
    }
  }
  return keys
}

function wasClearableTerrainBlocker(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): boolean {
  const unit = unitById(catalog, stack.unitId)
  if (!unit) {
    return false
  }
  const shape = unitAttackShape(unit)
  if (shape.immuneToMagicDmg === true || shape.aiTreatAsThreat === true) {
    return false
  }
  if (isTerrainBlockerUnit(unit)) {
    return true
  }
  return (
    stack.indestructible === true &&
    unit.stationary === true &&
    (unit.speed ?? 0) <= 0 &&
    !isWallSegmentUnit(unit)
  )
}

export function clearedTerrainBlockerStackIds(
  before: CombatBattle,
  after: CombatBattle,
  catalog: ReferenceCatalog,
): string[] {
  const afterById = new Map(after.stacks.map((row) => [row.id, row]))
  const ids: string[] = []
  for (const row of before.stacks) {
    if (row.qty <= 0) {
      continue
    }
    const next = afterById.get(row.id)
    if (next && next.qty > 0) {
      continue
    }
    if (!wasClearableTerrainBlocker(row, catalog)) {
      continue
    }
    ids.push(row.id)
  }
  return ids
}

export function mergeClearedBlockerHexesIntoSnapshot(
  cleared: Array<{ q: number; r: number }>,
  clearedStackAt: Record<string, string>,
  before: CombatBattle,
  after: CombatBattle,
  catalog: ReferenceCatalog,
): void {
  const seen = new Set(cleared.map((hex) => occupancyKey(hex.q, hex.r)))
  const afterById = new Map(after.stacks.map((row) => [row.id, row]))
  for (const row of before.stacks) {
    if (row.qty <= 0) {
      continue
    }
    const next = afterById.get(row.id)
    if (next && next.qty > 0) {
      continue
    }
    if (!wasClearableTerrainBlocker(row, catalog)) {
      continue
    }
    for (const hex of stackFootprint(row, catalog)) {
      const key = occupancyKey(hex.q, hex.r)
      clearedStackAt[key] = row.id
      if (!seen.has(key)) {
        seen.add(key)
        cleared.push({ q: hex.q, r: hex.r })
      }
    }
  }
}