import type { ReferenceCatalog } from '../town/catalog'
import { isHeroStack, type CombatStack, type CombatSide } from './battle'
import { battleAnimSettings } from './battleAnimConfig'
import {
  combatUnitDrawFootPosition,
  type StackBattleVisual,
} from './combatUnitAnimVisual'
import { heroBattleMountFoot } from './combatHeroMountArt'
import { battleHeroMountFootprint } from './battleAnimConfig'
import { combatStackFootprint } from './movement'

type HexAnchor = { q: number; r: number; x: number; y: number }

export function stackBattleFootPaintY(
  stack: CombatStack,
  hexAnchor: HexAnchor,
  hexPx: number,
  footOffsetPct: number,
  catalog: ReferenceCatalog,
  visual: StackBattleVisual | undefined,
  paintNowMs: number,
): number {
  if (isHeroStack(stack)) {
    const footprint = battleHeroMountFootprint(catalog)
    return heroBattleMountFoot(
      hexAnchor,
      hexPx,
      footOffsetPct,
      stack.side,
      footprint,
    ).footY
  }
  const footprint = combatStackFootprint(stack, catalog)
  return combatUnitDrawFootPosition(
    hexAnchor,
    hexPx,
    footOffsetPct,
    footprint,
    stack.side,
    visual,
    paintNowMs,
  ).footY
}

function anchorAt(
  anchors: HexAnchor[],
  q: number,
  r: number,
): HexAnchor | null {
  return anchors.find((row) => row.q === q && row.r === r) ?? null
}

function comparePaintOrder(
  ya: number,
  yb: number,
  idA: string,
  idB: string,
): number {
  if (yb !== ya) {
    return ya - yb
  }
  return idA.localeCompare(idB)
}

/** Living stacks: larger footY (lower on screen) paints later (in front). Heroes included. */
export function stacksSortedForBattlePaint(
  stacks: CombatStack[],
  anchors: HexAnchor[],
  catalog: ReferenceCatalog,
  stackVisuals: Record<string, StackBattleVisual>,
  hexPx: number,
  footOffsetPct: number,
  paintNowMs: number,
): CombatStack[] {
  const withY = stacks
    .filter((stack) => stack.qty > 0)
    .map((stack) => {
      const anchor = anchorAt(anchors, stack.q, stack.r)
      const footY =
        anchor != null
          ? stackBattleFootPaintY(
              stack,
              anchor,
              hexPx,
              footOffsetPct,
              catalog,
              stackVisuals[stack.id],
              paintNowMs,
            )
          : 0
      return { stack, footY }
    })
  withY.sort((a, b) =>
    comparePaintOrder(a.footY, b.footY, a.stack.id, b.stack.id),
  )
  return withY.map((row) => row.stack)
}

/** Changes when grid position or slide foot moves — skip re-sort when unchanged. */
export function battleStackPaintOrderKey(
  stacks: CombatStack[],
  anchors: HexAnchor[],
  catalog: ReferenceCatalog,
  stackVisuals: Record<string, StackBattleVisual>,
  hexPx: number,
  footOffsetPct: number,
  paintNowMs: number,
): string {
  const parts: string[] = []
  for (const stack of stacks) {
    if (stack.qty <= 0) {
      continue
    }
    const anchor = anchorAt(anchors, stack.q, stack.r)
    const visual = stackVisuals[stack.id]
    if (!anchor) {
      parts.push(`${stack.id}:?`)
      continue
    }
    if (visual?.slide) {
      const footY = stackBattleFootPaintY(
        stack,
        anchor,
        hexPx,
        footOffsetPct,
        catalog,
        visual,
        paintNowMs,
      )
      parts.push(`${stack.id}:s:${footY.toFixed(2)}`)
    } else {
      parts.push(`${stack.id}:${stack.q},${stack.r}`)
    }
  }
  return parts.join(';')
}

const livingPaintCache: {
  key: string
  stackIds: string[]
} = { key: '', stackIds: [] }

export function resolveLivingStacksPaintOrder(
  stacks: CombatStack[],
  anchors: HexAnchor[],
  catalog: ReferenceCatalog,
  stackVisuals: Record<string, StackBattleVisual>,
  hexPx: number,
  footOffsetPct: number,
  paintNowMs: number,
): CombatStack[] {
  const key = battleStackPaintOrderKey(
    stacks,
    anchors,
    catalog,
    stackVisuals,
    hexPx,
    footOffsetPct,
    paintNowMs,
  )
  if (key !== livingPaintCache.key) {
    livingPaintCache.key = key
    livingPaintCache.stackIds = stacksSortedForBattlePaint(
      stacks,
      anchors,
      catalog,
      stackVisuals,
      hexPx,
      footOffsetPct,
      paintNowMs,
    ).map((row) => row.id)
  }
  const byId = new Map(stacks.map((row) => [row.id, row]))
  return livingPaintCache.stackIds
    .map((id) => byId.get(id))
    .filter(
      (row): row is CombatStack => row != null && row.qty > 0,
    )
}

export type AboveUnitsGroundEffectPaint = {
  placementId: string
  footX: number
  footY: number
  imagePath: string | null
  label: string
  templateId: number
  hidden: boolean
}

export type BlockerGroundEffectPaint = AboveUnitsGroundEffectPaint

export type LivingBattlePaintEntry =
  | { kind: 'stack'; stackId: string }
  | { kind: 'above_ge'; placementId: string }
  | { kind: 'blocker_ge'; placementId: string }

const livingMixedPaintCache: {
  key: string
  entries: LivingBattlePaintEntry[]
} = { key: '', entries: [] }

function livingMixedPaintOrderKey(
  stackOrderKey: string,
  aboveGe: AboveUnitsGroundEffectPaint[],
  blockerGe: BlockerGroundEffectPaint[],
): string {
  if (aboveGe.length === 0 && blockerGe.length === 0) {
    return stackOrderKey
  }
  const parts: string[] = [stackOrderKey]
  if (aboveGe.length > 0) {
    parts.push(
      `above:${[...aboveGe].map((row) => row.placementId).sort().join(',')}`,
    )
  }
  if (blockerGe.length > 0) {
    parts.push(
      `block:${[...blockerGe].map((row) => row.placementId).sort().join(',')}`,
    )
  }
  return parts.join('|')
}

function sortLivingBattlePaintEntries(
  stacks: CombatStack[],
  stackOrder: CombatStack[],
  aboveGe: AboveUnitsGroundEffectPaint[],
  blockerGe: BlockerGroundEffectPaint[],
  anchors: HexAnchor[],
  catalog: ReferenceCatalog,
  stackVisuals: Record<string, StackBattleVisual>,
  hexPx: number,
  footOffsetPct: number,
  paintNowMs: number,
): LivingBattlePaintEntry[] {
  const stackById = new Map(stacks.map((row) => [row.id, row]))
  const items: Array<{
    footY: number
    rank: number
    id: string
    entry: LivingBattlePaintEntry
  }> = []
  for (const stack of stackOrder) {
    const live = stackById.get(stack.id)
    if (!live || live.qty <= 0) {
      continue
    }
    const anchor = anchorAt(anchors, live.q, live.r)
    const footY =
      anchor != null
        ? stackBattleFootPaintY(
            live,
            anchor,
            hexPx,
            footOffsetPct,
            catalog,
            stackVisuals[live.id],
            paintNowMs,
          )
        : 0
    items.push({
      footY,
      rank: 0,
      id: live.id,
      entry: { kind: 'stack', stackId: live.id },
    })
  }
  for (const ge of aboveGe) {
    items.push({
      footY: ge.footY,
      rank: 1,
      id: ge.placementId,
      entry: { kind: 'above_ge', placementId: ge.placementId },
    })
  }
  for (const ge of blockerGe) {
    items.push({
      footY: ge.footY,
      rank: 0,
      id: ge.placementId,
      entry: { kind: 'blocker_ge', placementId: ge.placementId },
    })
  }
  items.sort((a, b) => {
    if (b.footY !== a.footY) {
      return a.footY - b.footY
    }
    if (a.rank !== b.rank) {
      return a.rank - b.rank
    }
    return a.id.localeCompare(b.id)
  })
  return items.map((row) => row.entry)
}

/** Living sprites + above_units (rank 1) + blocker ground effects interleaved by foot-y. */
export function resolveLivingBattlePaintOrder(
  stacks: CombatStack[],
  aboveGe: AboveUnitsGroundEffectPaint[],
  blockerGe: BlockerGroundEffectPaint[],
  anchors: HexAnchor[],
  catalog: ReferenceCatalog,
  stackVisuals: Record<string, StackBattleVisual>,
  hexPx: number,
  footOffsetPct: number,
  paintNowMs: number,
): LivingBattlePaintEntry[] {
  const stackOrderKey = battleStackPaintOrderKey(
    stacks,
    anchors,
    catalog,
    stackVisuals,
    hexPx,
    footOffsetPct,
    paintNowMs,
  )
  const key = livingMixedPaintOrderKey(stackOrderKey, aboveGe, blockerGe)
  if (key !== livingMixedPaintCache.key) {
    livingMixedPaintCache.key = key
    const stackOrder = resolveLivingStacksPaintOrder(
      stacks,
      anchors,
      catalog,
      stackVisuals,
      hexPx,
      footOffsetPct,
      paintNowMs,
    )
    livingMixedPaintCache.entries =
      aboveGe.length === 0 && blockerGe.length === 0
        ? stackOrder.map((stack) => ({
            kind: 'stack' as const,
            stackId: stack.id,
          }))
        : sortLivingBattlePaintEntries(
            stacks,
            stackOrder,
            aboveGe,
            blockerGe,
            anchors,
            catalog,
            stackVisuals,
            hexPx,
            footOffsetPct,
            paintNowMs,
          )
  }
  return livingMixedPaintCache.entries
}

export function resetLivingMixedBattlePaintCache(): void {
  livingMixedPaintCache.key = ''
  livingMixedPaintCache.entries = []
}

/** BR S13-93 temporary. */
export function battlePaintOrderCacheSizes(): {
  living: number
  mixed: number
  corpse: number
} {
  return {
    living: livingPaintCache.stackIds.length,
    mixed: livingMixedPaintCache.entries.length,
    corpse: corpsePaintCache.entries.length,
  }
}

export function resetBattleStackPaintOrderCache(): void {
  livingPaintCache.key = ''
  livingPaintCache.stackIds = []
  resetLivingMixedBattlePaintCache()
  corpsePaintCache.key = ''
  corpsePaintCache.entries = []
}

const corpsePaintCache: {
  key: string
  entries: CorpsePaintEntry[]
} = { key: '', entries: [] }

export function resolveCorpsePaintOrder(
  entries: CorpsePaintEntry[],
): CorpsePaintEntry[] {
  const key = battleCorpsePaintOrderKey(entries)
  if (key !== corpsePaintCache.key) {
    corpsePaintCache.key = key
    corpsePaintCache.entries = corpsesSortedForBattlePaint(entries)
  }
  return corpsePaintCache.entries
}

export type CorpsePaintEntry = {
  id: string
  unitId: number
  q: number
  r: number
  side: CombatSide
  footprint: import('./footprint').FootprintCode
  visual: StackBattleVisual | undefined
  footY: number
}

export function corpsesSortedForBattlePaint(
  entries: CorpsePaintEntry[],
): CorpsePaintEntry[] {
  return [...entries].sort((a, b) =>
    comparePaintOrder(a.footY, b.footY, a.id, b.id),
  )
}

export function battleCorpsePaintOrderKey(entries: CorpsePaintEntry[]): string {
  return entries
    .map((row) => `${row.id}:${row.q},${row.r}:${row.footY.toFixed(2)}`)
    .join(';')
}

export function defaultBattleFootOffsetPct(
  catalog: ReferenceCatalog | null | undefined,
): number {
  return battleAnimSettings(catalog).footOffsetPct
}
