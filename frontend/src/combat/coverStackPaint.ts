import type { ReferenceCatalog } from '../town/catalog'
import { unitById, unitSpriteScalePct } from '../town/catalog'
import type { CombatStack } from './battle'
import { polymorphBattleArtConfig } from './battleAnimConfig'
import type { BattleUnitSheetSet } from './battleUnitSheet'
import type { CoverSwapRuntime, CoverSwapStep } from './battleCoverSwap'
import { coverSwapShouldApply } from './battleCoverSwap'
import { getCoverRuntime } from './coverRuntimeRegistry'
import { isPolymorphed } from './condition'
import type { StackBattleVisual } from './combatUnitAnimVisual'
import type { FootprintCode } from './footprint'
import { combatStackFootprint } from './movement'

/** What to draw for a stack while cover owns paint (or default battle state). */
export type CoverPaintPicture = {
  showLiving: boolean
  polymorphArt: boolean
  showCorpse: boolean
}

export type CoverPaintPair = {
  before: CoverPaintPicture
  after: CoverPaintPicture
}

export type StackPaintAppearance = {
  picture: CoverPaintPicture
  footprint: FootprintCode
  /** Polymorph battle sheet when picture requests polymorph art. */
  polymorphBattleSheet: BattleUnitSheetSet | null | undefined
  usePolymorphStaticStill: boolean
  spriteDrawScalePct: number
}

export function buildCoverPaintPair(
  step: CoverSwapStep,
  stack: CombatStack | null | undefined,
  catalog: ReferenceCatalog | null | undefined,
): CoverPaintPair {
  const poly =
    stack && catalog ? isPolymorphed(stack, catalog) : false
  switch (step) {
    case 'polymorph_in':
      return {
        before: {
          showLiving: true,
          polymorphArt: false,
          showCorpse: false,
        },
        after: {
          showLiving: true,
          polymorphArt: true,
          showCorpse: false,
        },
      }
    case 'polymorph_out':
      return {
        before: {
          showLiving: true,
          polymorphArt: true,
          showCorpse: false,
        },
        after: {
          showLiving: true,
          polymorphArt: false,
          showCorpse: false,
        },
      }
    case 'rez':
    case 'rez_phoenix':
      return {
        before: {
          showLiving: false,
          polymorphArt: false,
          showCorpse: true,
        },
        after: {
          showLiving: true,
          polymorphArt: false,
          showCorpse: false,
        },
      }
    case 'die':
      return {
        before: {
          showLiving: true,
          polymorphArt: poly,
          showCorpse: false,
        },
        after: {
          showLiving: false,
          polymorphArt: false,
          showCorpse: true,
        },
      }
  }
}

export function coverSequenceComplete(
  cover: CoverSwapRuntime,
  nowMs: number,
): boolean {
  if (cover.timing === 'die' && cover.dieSchedule) {
    return nowMs >= cover.dieSchedule.sequenceEndMs
  }
  return nowMs >= cover.startedMs + cover.durationMs
}

export function resolveCoverPaintPicture(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  visual: StackBattleVisual | undefined,
  nowMs: number,
): CoverPaintPicture {
  const cover = getCoverRuntime(stack.id)
  if (cover?.paintPair) {
    return coverSwapShouldApply(cover, nowMs)
      ? cover.paintPair.after
      : cover.paintPair.before
  }
  if (stack.qty <= 0) {
    return {
      showLiving: false,
      polymorphArt: false,
      showCorpse: Boolean(visual?.corpseBody),
    }
  }
  return {
    showLiving: true,
    polymorphArt: isPolymorphed(stack, catalog),
    showCorpse: false,
  }
}

/**
 * Picture, footprint, and scale for every paint path.
 * A sheep uses the polymorphed unit's footprint and that unit's sprite_scale_pct.
 */
export function resolvePaintAppearance(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  visual: StackBattleVisual | undefined,
  nowMs: number,
  polymorphSheet: BattleUnitSheetSet | null | undefined,
): StackPaintAppearance {
  const picture = resolveCoverPaintPicture(stack, catalog, visual, nowMs)
  const unitFootprint = combatStackFootprint(stack, catalog)
  const polyDraw =
    picture.polymorphArt && picture.showLiving && !picture.showCorpse
  const polyCfg = polymorphBattleArtConfig(catalog)
  const hasPolySheet = polymorphSheet != null
  const unit = unitById(catalog, stack.unitId)
  return {
    picture,
    footprint: unitFootprint,
    polymorphBattleSheet: polyDraw && hasPolySheet ? polymorphSheet : null,
    usePolymorphStaticStill: polyDraw && !hasPolySheet && polyCfg != null,
    spriteDrawScalePct: unitSpriteScalePct(unit),
  }
}