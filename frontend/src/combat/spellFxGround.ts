import type { AbilityRow, ReferenceCatalog } from '../town/catalog'
import { battleHeroMountFootprint } from './battleAnimConfig'
import { abilitySpellAreaRadius } from './ability'
import { combatAoeHexSpan } from './battlefield'
import { isHeroStack, type CombatStack } from './battle'
import { combatStackFootprint } from './movement'
import { footprintExtent, type FootprintCode } from './footprint'
import type { Hero } from '../session/types'
import type { SpellFxTargetSet } from './spellFxTypes'
import type { BattleUnitFrame } from './battleUnitSheet'

const AREA_AT_AIM_SETS: ReadonlySet<SpellFxTargetSet> = new Set([
  'aim',
  'aim_points',
])

const HEX_ONLY_SETS: ReadonlySet<SpellFxTargetSet> = new Set([
  'placed',
  'cleared',
  'trap_hex',
])

function footprintWidthHexes(code: FootprintCode): number {
  return Math.max(1, footprintExtent(code).cols)
}

export function stackFootprintWidthHexes(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): number {
  if (isHeroStack(stack)) {
    return footprintWidthHexes(battleHeroMountFootprint(catalog))
  }
  return footprintWidthHexes(combatStackFootprint(stack, catalog))
}

export function spellGroundWidthHexSpan(
  targetSet: SpellFxTargetSet,
  point: { stackId?: string; q: number; r: number },
  ability: AbilityRow,
  catalog: ReferenceCatalog,
  caster: Hero | null | undefined,
  stacks: CombatStack[],
  casterStackId: string,
): number {
  if (AREA_AT_AIM_SETS.has(targetSet)) {
    const radius = abilitySpellAreaRadius(catalog, ability, caster)
    if (radius != null) {
      return combatAoeHexSpan(radius)
    }
  }
  if (HEX_ONLY_SETS.has(targetSet)) {
    return 1
  }
  if (targetSet === 'hero') {
    const heroStack =
      stacks.find((row) => row.id === casterStackId) ??
      stacks.find((row) => isHeroStack(row))
    if (heroStack) {
      return stackFootprintWidthHexes(heroStack, catalog)
    }
    return footprintWidthHexes(battleHeroMountFootprint(catalog))
  }
  const stack = point.stackId
    ? stacks.find((row) => row.id === point.stackId)
    : undefined
  const stackOnHex =
    stack ??
    stacks.find((row) => row.q === point.q && row.r === point.r && row.qty > 0)
  if (stackOnHex) {
    return stackFootprintWidthHexes(stackOnHex, catalog)
  }
  return 1
}

export function spellGroundDisplayHeightPx(
  widthHexSpan: number,
  hexPx: number,
  groundSizePct: number,
  stepScalePct: number,
  frame: Pick<BattleUnitFrame, 'w' | 'h'>,
): number {
  const scale = Math.max(0, stepScalePct) / 100
  const displayWidthPx = Math.max(
    4,
    widthHexSpan * hexPx * (groundSizePct / 100) * scale,
  )
  return displayWidthPx * (frame.h / Math.max(1, frame.w))
}