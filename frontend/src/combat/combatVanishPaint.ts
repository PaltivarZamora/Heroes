import { activeStack, type CombatBattle, type CombatStack } from './battle'
import { isVanished } from './condition'
import { vanishPaintConfig, type VanishPaintConfig } from './battleAnimConfig'
import type { ReferenceCatalog } from '../town/catalog'

type VanishTransition = {
  from: number
  to: number
  startedMs: number
  fadeSec: number
}

export class CombatVanishPaintController {
  private readonly factor = new Map<string, number>()
  private readonly transition = new Map<string, VanishTransition>()
  private readonly lastTarget = new Map<string, number>()

  clear(): void {
    this.factor.clear()
    this.transition.clear()
    this.lastTarget.clear()
  }

  /** BR S13-93 temporary. */
  leakMapSizes(): { factor: number; transition: number; lastTarget: number } {
    return {
      factor: this.factor.size,
      transition: this.transition.size,
      lastTarget: this.lastTarget.size,
    }
  }

  /** Snap every stack to its resolved vanish opacity (battle view rebuild). */
  snapAllStacks(
    stacks: CombatStack[],
    catalog: ReferenceCatalog | null | undefined,
  ): void {
    const config = vanishPaintConfig(catalog)
    const live = new Set<string>()
    for (const stack of stacks) {
      if (stack.qty <= 0) {
        continue
      }
      live.add(stack.id)
      const target = vanishTargetFactor(stack, catalog ?? undefined, config)
      this.factor.set(stack.id, target)
      this.lastTarget.set(stack.id, target)
      this.transition.delete(stack.id)
    }
    for (const id of [...this.factor.keys()]) {
      if (!live.has(id)) {
        this.factor.delete(id)
        this.transition.delete(id)
        this.lastTarget.delete(id)
      }
    }
  }

  /** Follow resolved Vanish on stacks; animate when the target factor changes. */
  syncStacks(
    stacks: CombatStack[],
    catalog: ReferenceCatalog | null | undefined,
    nowMs: number,
  ): void {
    const config = vanishPaintConfig(catalog)
    const live = new Set<string>()
    for (const stack of stacks) {
      if (stack.qty <= 0) {
        continue
      }
      live.add(stack.id)
      const target = vanishTargetFactor(stack, catalog ?? undefined, config)
      const prevTarget = this.lastTarget.get(stack.id)
      if (prevTarget === target) {
        continue
      }
      const from = this.currentFactor(stack.id, nowMs)
      this.lastTarget.set(stack.id, target)
      if (config == null || Math.abs(from - target) < 0.0005) {
        this.factor.set(stack.id, target)
        this.transition.delete(stack.id)
        continue
      }
      this.transition.set(stack.id, {
        from,
        to: target,
        startedMs: nowMs,
        fadeSec: config.fadeSec,
      })
    }
    for (const id of [...this.factor.keys()]) {
      if (!live.has(id)) {
        this.factor.delete(id)
        this.transition.delete(id)
        this.lastTarget.delete(id)
      }
    }
  }

  factorForStack(stackId: string, nowMs: number): number {
    return this.currentFactor(stackId, nowMs)
  }

  isStackTransitioning(stackId: string, nowMs: number): boolean {
    const row = this.transition.get(stackId)
    if (!row) {
      return false
    }
    return Math.abs(this.currentFactor(stackId, nowMs) - row.to) > 0.0005
  }

  anyTransitioning(stackIds: Iterable<string>, nowMs: number): boolean {
    for (const id of stackIds) {
      if (this.isStackTransitioning(id, nowMs)) {
        return true
      }
    }
    return false
  }

  private currentFactor(stackId: string, nowMs: number): number {
    const row = this.transition.get(stackId)
    if (!row) {
      return this.factor.get(stackId) ?? 1
    }
    const durMs = row.fadeSec * 1000
    if (durMs <= 0) {
      this.factor.set(stackId, row.to)
      this.transition.delete(stackId)
      return row.to
    }
    const t = Math.min(1, Math.max(0, (nowMs - row.startedMs) / durMs))
    const value = row.from + (row.to - row.from) * t
    if (t >= 1) {
      this.factor.set(stackId, row.to)
      this.transition.delete(stackId)
      return row.to
    }
    return value
  }
}

function vanishTargetFactor(
  stack: CombatStack,
  catalog: ReferenceCatalog | null | undefined,
  config: VanishPaintConfig | null,
): number {
  if (config == null || !isVanished(stack, catalog ?? undefined)) {
    return 1
  }
  return config.alphaPct / 100
}

export function stackUnitArtVanishFactor(
  stack: CombatStack,
  visualKind: string | undefined,
  corpseBody: boolean | undefined,
  catalog: ReferenceCatalog | null | undefined,
  controller: CombatVanishPaintController | null | undefined,
  nowMs: number,
): number {
  if (visualKind === 'Die' || corpseBody) {
    return 1
  }
  const config = vanishPaintConfig(catalog)
  const target = vanishTargetFactor(stack, catalog ?? undefined, config)
  if (!controller) {
    return target
  }
  if (controller.isStackTransitioning(stack.id, nowMs)) {
    return controller.factorForStack(stack.id, nowMs)
  }
  return target
}

/** Keep controller aligned with the stack list used for rendering (call before paint). */
export function syncVanishPaintForBattle(
  controller: CombatVanishPaintController,
  stacks: CombatStack[],
  catalog: ReferenceCatalog | null | undefined,
  nowMs: number,
): void {
  if (!catalog || stacks.length === 0) {
    return
  }
  controller.syncStacks(stacks, catalog, nowMs)
}

export async function awaitVanishPaintPresentation(
  controller: CombatVanishPaintController,
  stackIds: string[],
  catalog: ReferenceCatalog | null | undefined,
  isCancelled?: () => boolean,
): Promise<void> {
  if (vanishPaintConfig(catalog) == null || stackIds.length === 0) {
    return
  }
  while (controller.anyTransitioning(stackIds, performance.now())) {
    if (isCancelled?.()) {
      return
    }
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => resolve())
    })
  }
}

export function vanishVisibilityChanged(
  before: CombatStack | null | undefined,
  after: CombatStack | null | undefined,
  catalog: ReferenceCatalog | null | undefined,
): boolean {
  if (!before || !after || !catalog) {
    return false
  }
  return isVanished(before, catalog) !== isVanished(after, catalog)
}

/** Vanish cleared on the newly active stack at turn start (for unfade presentation). */
export function activeStackVanishUnfadeId(
  before: CombatBattle | null | undefined,
  after: CombatBattle,
  catalog: ReferenceCatalog | null | undefined,
): string | null {
  if (!before || !catalog) {
    return null
  }
  const afterActive = activeStack(after)
  if (!afterActive) {
    return null
  }
  const beforeStack = before.stacks.find((row) => row.id === afterActive.id)
  if (!beforeStack) {
    return null
  }
  return vanishVisibilityChanged(beforeStack, afterActive, catalog)
    ? afterActive.id
    : null
}