import type { ReferenceCatalog } from '../town/catalog'
import type { CombatHeroes } from './attack'
import type { CombatBattle, CombatStack } from './battle'
import {
  iconLineInspectableEffects,
  type IconLineEffect,
} from './iconLineEffects'

const orderByStack = new Map<string, string[]>()

/** BR S13-93 temporary. */
export function iconLineRegistrySize(): { stacks: number; keys: number } {
  let keys = 0
  for (const row of orderByStack.values()) {
    keys += row.length
  }
  return { stacks: orderByStack.size, keys }
}

export function clearIconLineRegistry(): void {
  orderByStack.clear()
}

/** FCFS order synced from display battle stacks (not FCT). */
export function syncIconLineFromDisplayStacks(
  stacks: CombatStack[],
  catalog: ReferenceCatalog,
  battle: CombatBattle | undefined,
  heroes: CombatHeroes | undefined,
): void {
  const livingIds = new Set<string>()
  for (const stack of stacks) {
    if (stack.qty <= 0) {
      continue
    }
    livingIds.add(stack.id)
    const current = iconLineInspectableEffects(
      stack,
      catalog,
      null,
      battle,
      heroes,
    )
    const activeKeys = new Set(current.map((row) => row.iconKey))
    let order = (orderByStack.get(stack.id) ?? []).filter((key) =>
      activeKeys.has(key),
    )
    const seen = new Set(order)
    for (const row of current) {
      if (!seen.has(row.iconKey)) {
        order.push(row.iconKey)
        seen.add(row.iconKey)
      }
    }
    if (order.length === 0) {
      orderByStack.delete(stack.id)
    } else {
      orderByStack.set(stack.id, order)
    }
  }
  for (const stackId of orderByStack.keys()) {
    if (!livingIds.has(stackId)) {
      orderByStack.delete(stackId)
    }
  }
}

export function iconLineEffectsForStack(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  battle: CombatBattle | undefined,
  heroes: CombatHeroes | undefined,
): IconLineEffect[] {
  const defs = iconLineInspectableEffects(
    stack,
    catalog,
    null,
    battle,
    heroes,
  )
  const byKey = new Map(defs.map((row) => [row.iconKey, row]))
  const order = orderByStack.get(stack.id) ?? []
  const rows: IconLineEffect[] = []
  for (const key of order) {
    const row = byKey.get(key)
    if (row) {
      rows.push(row)
    }
  }
  return rows
}