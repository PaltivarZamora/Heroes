import type { CombatBattle, CombatSide, CombatStack } from '../combat/battle'
import { activeStack } from '../combat/battle'
import { placeFireOnHexKeys, placeStormOnHexKeys } from '../combat/groundEffect'
import { occupancyKey } from '../combat/occupancy'
import type { CombatTile } from '../combat/battle'
import type { ReferenceCatalog } from '../town/catalog'
import type { Hero } from '../session/types'
import { unitById, unitIdByName } from '../town/catalog'
import { confuseConditionId } from '../combat/condition'

export type DevTurnStartHazardVariant =
  | 'ai_fire_wipe'
  | 'player_fire_wipe'
  | 'confused_fire_wipe'
  | 'guardian_fire_survives'
  | 'totem_storm_wipe'

export type DevTurnStartHazardSeed = {
  battle: CombatBattle
  lines: string[]
}

function pickStack(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  opts: {
    side?: CombatSide
    unitName?: string
    preferAi?: boolean
  },
): CombatStack | null {
  const living = battle.stacks.filter((row) => row.qty > 0 && row.heroId == null)
  if (opts.unitName) {
    const id = unitIdByName(catalog, opts.unitName)
    if (id != null) {
      const hit = living.find((row) => row.unitId === id)
      if (hit) {
        return hit
      }
    }
  }
  if (opts.side) {
    const onSide = living.filter((row) => row.side === opts.side)
    if (onSide.length > 0) {
      return onSide[0]!
    }
  }
  const active = activeStack(battle)
  if (active && active.qty > 0 && !active.heroId) {
    return active
  }
  return living[0] ?? null
}

function setActiveStack(
  battle: CombatBattle,
  stackId: string,
): CombatBattle {
  const idx = battle.order.indexOf(stackId)
  if (idx < 0) {
    return battle
  }
  return {
    ...battle,
    activeIndex: idx,
    moatStartKey: undefined,
    stacks: battle.stacks.map((row) =>
      row.id === stackId
        ? { ...row, hasActedThisRound: false }
        : row,
    ),
  }
}

function weakenStack(stack: CombatStack, topHealth = 1, qty = 1): CombatStack {
  return {
    ...stack,
    qty,
    topHealth,
    hasActedThisRound: false,
  }
}

export function seedDevTurnStartHazardTest(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  tiles: CombatTile[],
  heroes: { atk?: Hero; def?: Hero },
  variant: DevTurnStartHazardVariant,
): DevTurnStartHazardSeed | { error: string } {
  const lines: string[] = []
  let target: CombatStack | null = null
  let caster: Hero | undefined
  let useStorm = false

  switch (variant) {
    case 'ai_fire_wipe':
      target = pickStack(battle, catalog, { side: 'def', preferAi: true })
      caster = heroes.def
      break
    case 'player_fire_wipe':
      target = pickStack(battle, catalog, { side: 'atk' })
      caster = heroes.atk
      break
    case 'confused_fire_wipe': {
      target = pickStack(battle, catalog, { side: 'def' })
      caster = heroes.def
      if (!target) {
        return { error: 'no target stack for confused_fire_wipe' }
      }
      const confuseId = confuseConditionId(catalog)
      const weakened = weakenStack(target)
      weakened.conditions = { ...weakened.conditions, [confuseId]: 1 }
      target = weakened
      break
    }
    case 'guardian_fire_survives': {
      target = pickStack(battle, catalog, { side: 'def' })
      caster = heroes.def
      if (!target) {
        return { error: 'no target for guardian_fire_survives' }
      }
      target = {
        ...weakenStack(target),
        guardianAngel: { snapshotQty: 1, usesLeft: 1 },
      }
      break
    }
    case 'totem_storm_wipe':
      target = pickStack(battle, catalog, { unitName: 'Fire Totem' })
      caster = heroes.atk ?? heroes.def
      useStorm = true
      break
    default:
      return { error: `unknown variant ${String(variant)}` }
  }

  if (!target) {
    return { error: `no living stack for ${variant}` }
  }

  let stacks = battle.stacks.map((row) =>
    row.id === target!.id ? target! : row,
  )
  let next: CombatBattle = setActiveStack(
    { ...battle, stacks, moatStartKey: undefined },
    target.id,
  )
  const key = occupancyKey(target.q, target.r)
  const hero = caster ?? heroes.atk ?? heroes.def
  if (useStorm) {
    const storm = placeStormOnHexKeys(
      next,
      catalog,
      hero ?? null,
      target.side,
      [key],
      tiles,
    )
    next = storm.battle
    lines.push(`[DEV] Storm placed on ${key}.`)
  } else {
    const fire = placeFireOnHexKeys(
      next,
      catalog,
      hero ?? null,
      target.side,
      [key],
      tiles,
    )
    next = fire.battle
    lines.push(`[DEV] Fire placed on ${key}.`)
  }

  const name = unitById(catalog, target.unitId)?.name ?? target.id
  lines.push(
    `[DEV] ${name} set to ${target.qty}/${target.topHealth} HP, active for turn-start hazard (${variant}).`,
  )
  return { battle: next, lines }
}