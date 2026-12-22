import type { ReactNode } from 'react'
import {
  battleAnimSettings,
  battleHeroMountFootprint,
  battleIdleFpsForUnit,
  battleIdleSettings,
  type BattleAnimSettings,
} from './battleAnimConfig'
import { combatBattleUnitScaleForSheetSet, combatBattleUnitSpriteScale, stackArtBox, stackArtBoxFoot } from './combatStackArtBox'
import { polymorphSheepBattleSpriteScale, unitDrawnBox } from './unitDrawnBox'
import {
  spellFxPinsAtFoot,
  stackSpellFxFootPoint,
  stackSpellFxMidBody,
  type SpellFxPinContext,
} from './spellFxPlacement'
import { spellFxStillFadeOpacity } from './spellFxArtTiming'
import type { BattleUnitFrame } from './battleUnitSheet'

function spellFxInPlacePaint(
  fx: {
    startedMs: number
    durationMs: number
    frames: BattleUnitFrame[]
    animFps: number
    spellFxStill?: boolean
  },
  now: number,
): { frame: BattleUnitFrame; opacity: number } | null {
  const progress = progressForTimedAnim(fx.startedMs, fx.durationMs, now)
  if (progress >= 1) {
    return null
  }
  if (fx.spellFxStill) {
    const frame = fx.frames[0]
    if (!frame) {
      return null
    }
    return { frame, opacity: spellFxStillFadeOpacity(progress) }
  }
  const elapsed = (now - fx.startedMs) / 1000
  const frameIdx = Math.min(
    fx.frames.length - 1,
    Math.floor(elapsed * fx.animFps),
  )
  const frame = fx.frames[frameIdx]
  if (!frame) {
    return null
  }
  return { frame, opacity: 1 }
}
import {
  battleUnitSheetForUnit,
  flipBattleUnitForSide,
  type BattleUnitSheetSet,
} from './battleUnitSheet'
import {
  combatUnitDrawFootPosition,
  pickVisualFrame,
  progressForTimedAnim,
  travelFlipXForSlide,
  type CombatImpactVisual,
  type CombatSpellGroundVisual,
  type CombatProjectileVisual,
  type CombatShapeVisual,
  type CombatSpellBehindVisual,
  type CombatSpellBoltVisual,
  type CombatSpellUnitGlowVisual,
  stackBattlePaintOpacity,
  type StackBattleVisual,
} from './combatUnitAnimVisual'
import {
  type CombatVanishPaintController,
  stackUnitArtVanishFactor,
} from './combatVanishPaint'
import {
  CombatBattleImpactEffect,
  CombatBattleProjectile,
  CombatBattleShapeVisual,
  CombatBattleSpellBolt,
  CombatBattleUnitArt,
} from './CombatBattleUnitArt'
import type { CombatBattle, CombatStack } from './battle'
import { isHeroStack } from './battle'
import type { ReferenceCatalog } from '../town/catalog'
import { unitById, unitFootprint, unitSpriteScalePct } from '../town/catalog'
import { unitHasNoCorpseOnWipe } from '../town/unitTags'
import { combatStackFootprint, moveKindForUnit } from './movement'
import { proceduralIdleMotionForStack, proceduralIdleTransformCss } from './proceduralBattleIdle'
import { proceduralHitTransformCss, proceduralHitTransformOrigin } from './proceduralBattleHit'
import {
  resolveCorpsePaintOrder,
  resolveLivingBattlePaintOrder,
  stackBattleFootPaintY,
  type AboveUnitsGroundEffectPaint,
  type BlockerGroundEffectPaint,
  type CorpsePaintEntry,
} from './battleStackPaintOrder'
import { groundEffectBarrierDropVisual } from './barrierDropPresentation'
import { CombatGroundEffectArt } from './CombatGroundEffectArt'
import { tombCorpseDrawFoot } from './combatCorpsePaint'
import {
  stackPaintsLivingFootboxedArt,
  stackShowsBattleSprites,
} from './combatUnitAnimPlayback'
import {
  clampPolymorphBattleVisual,
} from './polymorphBattleArt'
import { advFallbackGlow } from '../town/unitArtFallback'
import {
  dieFallbackCorpseBodyVisible,
  type DieFallbackEffectSheet,
} from './battleDieFallbackEffect'
import { paintCoverSwap, type CoverEffectSheet } from './battleCoverSwap'
import {
  stackPaintShowLivingUnit,
  syncCoverSwapSwappedFlag,
} from './combatStackCoverPaint'
import {
  resolveCoverPaintPicture,
  resolvePaintAppearance,
} from './coverStackPaint'
import { getCoverRuntime, tickCoverRuntime } from './coverRuntimeRegistry'
import { CombatBattleStaticCorpseBody } from './CombatBattleStaticCorpseBody'
import {
  corpseBattleSpriteScale,
  corpseUsesOwnDieSheetHold,
  pickCorpseDieFrame,
  tombCorpseArtFootprintCode,
} from './combatCorpsePaint'
import type { FootprintCode } from './footprint'
import type { CombatSide } from './battle'
import {
  flipHeroMountBattleForSide,
  heroBattleMountFoot,
} from './combatHeroMountArt'
import type { HeroMountBattleArt } from './heroMountBattleSheet'
import {
  stackHiddenBeforeAppear,
  stackInAppearMotion,
  type ScheduledMidBattleAppear,
} from './battleAppear'
import { unitRainStillForBattle } from './battleUnitRainStill'
import type { MidBattleAppearPaint } from './battleAppearPresentation'
import type { MidBattleDisappearPaint } from './battleDisappearPresentation'
import {
  stackInDisappearMotion,
  type ScheduledMidBattleDisappear,
} from './battleDisappear'
import {
  appearRiseBodyHeightPx,
  appearRiseFootClipStyle,
  resolveAppearPaintTransform,
} from './combatAppearPaint'
import {
  resolveDisappearPaintTransform,
  resolveStackWipeDisappearPaint,
  stackInWipeDisappearMotion,
} from './combatDisappearPaint'
import type { Hero } from '../session/types'
import type { UnitStackView } from '../town/unitStack'
import { unitBattleSpriteStem } from './battleUnitSheet'
import {
  unitHasRainStill,
  unitRainStaticFilename,
} from './battleUnitRainStill'
import {
  CombatBattleFootboxedLivingArt,
  CombatBattleHeroPortraitArt,
  livingStaticArtBoxAtFoot,
} from './CombatBattleLivingArt'
import { resolveStandPictureLayout } from './standPictureFoot'
import type { CombatHeroes } from './attack'
import {
  heroShowsMountArt,
  stackIconLineBattleNode,
  type IconLineBattleTheme,
  type StackIconLineSnap,
} from './iconLineBattlePaint'
type HexAnchor = { q: number; r: number; x: number; y: number }

type LayerProps = {
  battle: CombatBattle
  field: {
    hexPx: number
    height: number
    anchors: HexAnchor[]
  }
  catalog: ReferenceCatalog
  unitSheets: Map<number, BattleUnitSheetSet | null>
  stackVisuals: Record<string, StackBattleVisual>
  heroMountArt?: Map<string, HeroMountBattleArt | null>
  polymorphBattleSheet?: BattleUnitSheetSet | null
  settings?: BattleAnimSettings
  paintNowMs: number
  appearPaint?: MidBattleAppearPaint | null
  disappearPaint?: MidBattleDisappearPaint | null
  stackViews?: Record<string, UnitStackView>
  sessionHeroes?: Hero[]
  sheetsPreloadActive?: boolean
  vanishPaint?: CombatVanishPaintController | null
  aboveUnitsGroundEffects?: AboveUnitsGroundEffectPaint[]
  iconLinePaint?: IconLineBattleTheme | null
  stackIconLineSnaps?: Record<string, StackIconLineSnap> | null
  combatHeroes?: CombatHeroes
}

function resolveBattleUnitFlipX(
  side: 'atk' | 'def',
  visual: StackBattleVisual,
): boolean {
  return visual.flipX ?? flipBattleUnitForSide(side)
}

function anchorAt(anchors: HexAnchor[], q: number, r: number): HexAnchor | null {
  return anchors.find((row) => row.q === q && row.r === r) ?? null
}

function sheetSetForUnit(
  unitId: number,
  catalog: ReferenceCatalog,
  unitSheets: Map<number, BattleUnitSheetSet | null>,
): BattleUnitSheetSet | null {
  const cached = unitSheets.get(unitId)
  if (cached) {
    return cached
  }
  const unit = unitById(catalog, unitId)
  return unit ? battleUnitSheetForUnit(catalog, unit) : null
}

function corpseArtFootprintForTomb(
  tomb: import('./battle').CombatTombstone,
  catalog: ReferenceCatalog,
): FootprintCode {
  return tombCorpseArtFootprintCode(tomb, catalog)
}

function paintCorpseNode(
  id: string,
  unitId: number,
  q: number,
  r: number,
  side: CombatSide,
  footprint: FootprintCode,
  visual: StackBattleVisual | undefined,
  catalog: ReferenceCatalog,
  unitSheets: Map<number, BattleUnitSheetSet | null>,
  field: LayerProps['field'],
  settings: BattleAnimSettings,
  now: number,
): ReactNode | null {
  const anchor = anchorAt(field.anchors, q, r)
  if (!anchor) {
    return null
  }
  const drawFoot = combatUnitDrawFootPosition(
    { x: anchor.x, y: anchor.y },
    field.hexPx,
    settings.footOffsetPct,
    footprint,
    side,
    visual,
    now,
  )
  if (visual?.dieFallbackFx && !visual.corpseBody) {
    return null
  }
  const set = sheetSetForUnit(unitId, catalog, unitSheets)
  const tombUnit = unitById(catalog, unitId)
  const drawPct = unitSpriteScalePct(tombUnit)
  const flipX = resolveBattleUnitFlipX(
    side,
    visual ?? { kind: 'idle', startedMs: 0, frameOffset: 0 },
  )

  if (corpseUsesOwnDieSheetHold(visual, set) && set && visual) {
    const die = set.sheets.Die
    const picked = pickCorpseDieFrame(set, visual, settings, now)
    if (!picked || !die) {
      return null
    }
    const scale = corpseBattleSpriteScale(
      field.hexPx,
      footprint,
      side,
      set,
      settings,
      drawPct,
    )
    const dieAnimSheet = set.sheets[picked.sheetKind]
    const dieGlow = dieAnimSheet?.borrowedGlow
      ? advFallbackGlow(catalog)
      : null
    return (
      <CombatBattleUnitArt
        key={`die:${id}`}
        frame={picked.frame}
        scale={scale}
        footX={drawFoot.footX}
        footY={drawFoot.footY}
        flipX={flipX}
        borrowGlow={
          dieGlow
            ? { color: dieGlow.color, px: Math.max(0.5, dieGlow.px * scale) }
            : null
        }
      />
    )
  }

  const schedule = visual?.dieFallbackFx
  const dieCover = getCoverRuntime(id)
  if (schedule && dieCover?.paintPair) {
    if (now < dieCover.swapAtMs) {
      return null
    }
  } else if (schedule && !dieFallbackCorpseBodyVisible(schedule, now)) {
    return null
  }

  if (!tombUnit) {
    return null
  }
  const unitName = tombUnit.name?.trim() || `unit ${unitId}`
  return (
    <CombatBattleStaticCorpseBody
      key={`corpse:${id}`}
      unitId={unitId}
      unitDisplayName={unitName}
      catalog={catalog}
      hexPx={field.hexPx}
      footprint={footprint}
      side={side}
      settings={settings}
      footX={drawFoot.footX}
      footY={drawFoot.footY}
      flipX={flipX}
      spriteScale={
        set
          ? corpseBattleSpriteScale(
              field.hexPx,
              footprint,
              side,
              set,
              settings,
              drawPct,
            )
          : undefined
      }
      unitDrawScalePct={drawPct}
      unitSheetSet={set}
    />
  )
}

/** Die clips and held corpses — always below living stacks. */
export function CombatBattleCorpseLayer({
  battle,
  field,
  catalog,
  unitSheets,
  stackVisuals,
  settings: settingsProp,
  paintNowMs,
}: LayerProps) {
  const settings = settingsProp ?? battleAnimSettings(catalog)
  const now = paintNowMs
  const nodes: ReactNode[] = []
  const painted = new Set<string>()
  const corpseEntries: CorpsePaintEntry[] = []

  const queueCorpse = (
    id: string,
    unitId: number,
    q: number,
    r: number,
    side: CombatSide,
    footprint: FootprintCode,
    visual: StackBattleVisual | undefined,
    footY: number,
  ) => {
    if (painted.has(id)) {
      return
    }
    corpseEntries.push({
      id,
      unitId,
      q,
      r,
      side,
      footprint,
      visual,
      footY,
    })
  }

  for (const tomb of battle.tombstones ?? []) {
    const tombUnit = unitById(catalog, tomb.unitId)
    if (unitHasNoCorpseOnWipe(catalog, tombUnit)) {
      continue
    }
    const visual = stackVisuals[tomb.id]
    const anchor = anchorAt(field.anchors, tomb.q, tomb.r)
    if (!anchor) {
      continue
    }
    const foot = tombCorpseDrawFoot(
      tomb,
      anchor,
      field.hexPx,
      settings.footOffsetPct,
      tomb.side,
      catalog,
      visual,
      now,
    )
    queueCorpse(
      tomb.id,
      tomb.unitId,
      tomb.q,
      tomb.r,
      tomb.side,
      corpseArtFootprintForTomb(tomb, catalog),
      visual,
      foot.footY,
    )
  }

  for (const stack of battle.stacks) {
    if (isHeroStack(stack)) {
      continue
    }
    let visual = stackVisuals[stack.id]
    if (visual) {
      visual = syncCoverSwapSwappedFlag(visual, now, stack.id)
    }
    const pic = resolveCoverPaintPicture(stack, catalog, visual, now)
    if (!pic.showCorpse) {
      continue
    }
    if (!visual?.corpseBody) {
      continue
    }
    if (painted.has(stack.id)) {
      continue
    }
    const anchor = anchorAt(field.anchors, stack.q, stack.r)
    const footY =
      anchor != null
        ? stackBattleFootPaintY(
            stack,
            anchor,
            field.hexPx,
            settings.footOffsetPct,
            catalog,
            visual,
            now,
          )
        : 0
    queueCorpse(
      stack.id,
      stack.unitId,
      stack.q,
      stack.r,
      stack.side,
      combatStackFootprint(stack, catalog),
      visual,
      footY,
    )
  }

  for (const entry of resolveCorpsePaintOrder(corpseEntries)) {
    const node = paintCorpseNode(
      entry.id,
      entry.unitId,
      entry.q,
      entry.r,
      entry.side,
      entry.footprint,
      entry.visual,
      catalog,
      unitSheets,
      field,
      settings,
      now,
    )
    if (node) {
      painted.add(entry.id)
      nodes.push(node)
    }
  }

  return (
    <div className="combat-battle-corpse-layer" aria-hidden="true">
      {nodes}
    </div>
  )
}

/** Spell ground rings — below living units, above terrain and below_units ground effects. */
export function CombatBattleSpellGroundLayer({
  paintNowMs,
  ground,
}: {
  paintNowMs: number
  ground: CombatSpellGroundVisual[]
}) {
  const now = paintNowMs
  const nodes: ReactNode[] = []
  for (const fx of ground) {
    const painted = spellFxInPlacePaint(fx, now)
    if (!painted) {
      continue
    }
    nodes.push(
      <CombatBattleImpactEffect
        key={fx.id}
        x={fx.x}
        y={fx.y}
        frame={painted.frame}
        displayHeightPx={fx.displayHeightPx}
        blend={fx.blend}
        tint={fx.tint}
        paintOpacity={painted.opacity}
      />,
    )
  }
  return (
    <div className="combat-battle-spell-ground-layer" aria-hidden="true">
      {nodes}
    </div>
  )
}

export function CombatBattleLivingSpritesLayer({
  battle,
  field,
  catalog,
  unitSheets,
  stackVisuals,
  heroMountArt,
  polymorphBattleSheet = null,
  settings: settingsProp,
  paintNowMs,
  appearPaint = null,
  disappearPaint = null,
  stackViews = {},
  sessionHeroes = [],
  sheetsPreloadActive = false,
  vanishPaint = null,
  aboveUnitsGroundEffects = [],
  blockerUnitsGroundEffects = [],
  barrierDropPaint = null,
  iconLinePaint = null,
  stackIconLineSnaps = null,
  combatHeroes: _combatHeroes,
  spellBehindEffects = [],
}: LayerProps & {
  spellBehindEffects?: CombatSpellBehindVisual[]
  blockerUnitsGroundEffects?: BlockerGroundEffectPaint[]
  barrierDropPaint?: MidBattleAppearPaint | null
}) {
  const settings = settingsProp ?? battleAnimSettings(catalog)
  const idleSettings = battleIdleSettings(catalog)
  const now = paintNowMs
  const paintStackIconLine = (
    stack: CombatStack,
    stackVisual: StackBattleVisual | undefined,
    paintOpacity: number,
    motionStyle?: import('react').CSSProperties,
  ) => {
    if (!iconLinePaint || !stackIconLineSnaps) {
      return null
    }
    const snap = stackIconLineSnaps[stack.id]
    if (!snap) {
      return null
    }
    return stackIconLineBattleNode({
      stack,
      catalog,
      field,
      settings,
      stackVisual,
      iconLinePaint,
      heroShowsMount: heroShowsMountArt(stack, heroMountArt),
      heroMountArt: heroMountArt?.get(stack.id) ?? null,
      paintOpacity,
      motionStyle,
      paintNowMs: now,
      snap,
    })
  }
  const nodes: ReactNode[] = []
  const paintEntries = resolveLivingBattlePaintOrder(
    battle.stacks,
    aboveUnitsGroundEffects,
    blockerUnitsGroundEffects,
    field.anchors,
    catalog,
    stackVisuals,
    field.hexPx,
    settings.footOffsetPct,
    now,
  )
  const stacksById = new Map(battle.stacks.map((row) => [row.id, row]))
  const geByPlacement = new Map(
    aboveUnitsGroundEffects.map((row) => [row.placementId, row]),
  )
  const blockerGeByPlacement = new Map(
    blockerUnitsGroundEffects.map((row) => [row.placementId, row]),
  )
  const scheduled: ScheduledMidBattleAppear[] = appearPaint?.scheduled ?? []
  const disappearScheduled: ScheduledMidBattleDisappear[] =
    disappearPaint?.scheduled ?? []
  for (const paintEntry of paintEntries) {
    if (paintEntry.kind === 'above_ge') {
      const ge = geByPlacement.get(paintEntry.placementId)
      if (!ge) {
        continue
      }
      const hiddenClass = ge.hidden
        ? ' combat-ground-effect-hidden'
        : ''
      nodes.push(
        <div
          key={`ge:above:${ge.placementId}`}
          className={`combat-ground-effect combat-ground-effect-depth-sorted${hiddenClass}`}
          data-ground-effect={ge.templateId}
          title={ge.label}
          style={{
            left: ge.footX,
            top: ge.footY,
            width: 0,
            height: 0,
            overflow: 'visible',
          }}
        >
          <CombatGroundEffectArt
            imagePath={ge.imagePath}
            label={ge.label}
            hexPx={field.hexPx}
            catalog={catalog}
            paintNowMs={now}
            placementId={ge.placementId}
          />
        </div>,
      )
      continue
    }
    if (paintEntry.kind === 'blocker_ge') {
      const ge = blockerGeByPlacement.get(paintEntry.placementId)
      if (!ge) {
        continue
      }
      const drop = groundEffectBarrierDropVisual(
        ge.placementId,
        barrierDropPaint,
        now,
        field.height,
        field.hexPx,
      )
      const hiddenClass =
        ge.hidden || drop.hidden ? ' combat-ground-effect-hidden' : ''
      const motionStyle =
        drop.offsetY !== 0
          ? { transform: `translateY(${drop.offsetY}px)` }
          : undefined
      nodes.push(
        <div
          key={`ge:blocker:${ge.placementId}`}
          className={`combat-ground-effect combat-ground-effect-depth-sorted${hiddenClass}`}
          data-ground-effect={ge.templateId}
          title={ge.label}
          style={{
            left: ge.footX,
            top: ge.footY,
            width: 0,
            height: 0,
            overflow: 'visible',
            ...motionStyle,
          }}
        >
          <CombatGroundEffectArt
            imagePath={ge.imagePath}
            label={ge.label}
            hexPx={field.hexPx}
            catalog={catalog}
            paintNowMs={now}
            placementId={ge.placementId}
          />
        </div>,
      )
      continue
    }
    const stack = stacksById.get(paintEntry.stackId)
    if (!stack) {
      continue
    }
    let stackVisualEarly = stackVisuals[stack.id]
    if (stackVisualEarly) {
      stackVisualEarly = syncCoverSwapSwappedFlag(
        stackVisualEarly,
        now,
        stack.id,
      )
    }
    if (!stackPaintShowLivingUnit(stack, stackVisualEarly, catalog, now)) {
      continue
    }
    const vanishFactor = stackUnitArtVanishFactor(
      stack,
      stackVisualEarly?.kind,
      stackVisualEarly?.corpseBody,
      catalog,
      vanishPaint,
      now,
    )
    let paintOpacity = stackBattlePaintOpacity(
      stackVisualEarly,
      now,
      vanishFactor,
    )
    const disappearRow = disappearScheduled.find(
      (row) => row.stackId === stack.id,
    )
    const scheduledDisappearMotion =
      disappearRow && stackInDisappearMotion(stack.id, now, disappearScheduled)
        ? resolveDisappearPaintTransform(
            disappearRow,
            disappearScheduled,
            now,
            unitSheets.get(stack.unitId) ?? null,
            settings,
          )
        : null
    const wipeDisappearMotion = stackInWipeDisappearMotion(
      stackVisualEarly,
      now,
    )
      ? resolveStackWipeDisappearPaint(
          stack.id,
          stackVisualEarly,
          now,
          unitSheets.get(stack.unitId) ?? null,
          settings,
        )
      : null
    const disappearMotion =
      scheduledDisappearMotion ?? wipeDisappearMotion
    if (disappearMotion?.fadeOpacity != null) {
      paintOpacity *= disappearMotion.fadeOpacity
    }
    if (
      scheduled.length > 0 &&
      stackHiddenBeforeAppear(stack.id, now, scheduled)
    ) {
      continue
    }
    if (isHeroStack(stack)) {
      if (stack.qty <= 0) {
        continue
      }
      const mountArt = heroMountArt?.get(stack.id)
      if (!mountArt) {
        const hero = sessionHeroes.find((row) => row.id === stack.heroId)
        const anchor = anchorAt(field.anchors, stack.q, stack.r)
        if (!anchor) {
          continue
        }
        const appearRow = scheduled.find((row) => row.stackId === stack.id)
        const appearMotion =
          appearRow && stackInAppearMotion(stack.id, now, scheduled)
            ? resolveAppearPaintTransform(
                appearRow,
                scheduled,
                now,
                field.hexPx,
                field.height,
                appearRiseBodyHeightPx(
                  field.hexPx,
                  '1x1',
                  stack.side,
                  null,
                  settings,
                  undefined,
                ),
                null,
                settings,
              )
            : null
        const motionStyle = appearMotion
          ? { transform: `translateY(${appearMotion.offsetY}px)` }
          : undefined
        const heroPortraitIcon = paintStackIconLine(
          stack,
          stackVisualEarly,
          paintOpacity,
          motionStyle,
        )
        nodes.push(
          <CombatBattleHeroPortraitArt
            key={`hero-portrait:${stack.id}`}
            hero={hero}
            anchor={anchor}
            hexPx={field.hexPx}
            side={stack.side}
            motionStyle={motionStyle}
          />,
        )
        if (heroPortraitIcon) {
          nodes.push(heroPortraitIcon)
        }
        continue
      }
      const anchor = anchorAt(field.anchors, stack.q, stack.r)
      if (!anchor) {
        continue
      }
      const heroFootprint = battleHeroMountFootprint(catalog)
      const foot = heroBattleMountFoot(
        anchor,
        field.hexPx,
        settings.footOffsetPct,
        stack.side,
        heroFootprint,
      )
      const scale = combatBattleUnitSpriteScale(
        field.hexPx,
        heroFootprint,
        stack.side,
        mountArt.restHeight,
        mountArt.frame.w,
        settings,
      )
      const idleMotion = proceduralIdleMotionForStack(
        stack.id,
        idleSettings.periodSec,
      )
      const motionTransform = idleSettings.enabled
        ? proceduralIdleTransformCss(
            now,
            idleMotion,
            'ground',
            field.hexPx,
            idleSettings,
          )
        : undefined
      const heroMountNode = (
        <CombatBattleUnitArt
          key={`hero-mount:${stack.id}`}
          frame={mountArt.frame}
          scale={scale}
          footX={foot.footX}
          footY={foot.footY}
          flipX={flipHeroMountBattleForSide(stack.side)}
          motionTransform={motionTransform}
          paintOpacity={paintOpacity}
        />
      )
      const heroMountIcon = paintStackIconLine(
        stack,
        stackVisualEarly,
        paintOpacity,
      )
      nodes.push(heroMountNode)
      if (heroMountIcon) {
        nodes.push(heroMountIcon)
      }
      continue
    }
    const useBattleSprites = stackShowsBattleSprites(
      stack,
      catalog,
      unitSheets,
      stackVisualEarly,
      now,
      polymorphBattleSheet,
    )
    if (!useBattleSprites) {
      const view = stackViews[stack.id]
      if (
        stackPaintsLivingFootboxedArt(
          stack,
          catalog,
          unitSheets,
          sheetsPreloadActive,
          stackVisualEarly,
          polymorphBattleSheet,
          view,
          now,
        )
      ) {
        const appearanceStatic = resolvePaintAppearance(
          stack,
          catalog,
          stackVisualEarly,
          now,
          polymorphBattleSheet,
        )
        const paintFootprint = appearanceStatic.footprint
        const anchor = anchorAt(field.anchors, stack.q, stack.r)
        if (anchor && view) {
          const visual = stackVisuals[stack.id]
          const baseFoot = combatUnitDrawFootPosition(
            anchor,
            field.hexPx,
            settings.footOffsetPct,
            paintFootprint,
            stack.side,
            undefined,
            now,
          )
          const foot = combatUnitDrawFootPosition(
            anchor,
            field.hexPx,
            settings.footOffsetPct,
            paintFootprint,
            stack.side,
            visual,
            now,
          )
          const boxAt = livingStaticArtBoxAtFoot(
            anchor,
            field.hexPx,
            paintFootprint,
            stack.side,
            foot.footX,
            foot.footY,
            baseFoot.footX,
            baseFoot.footY,
          )
          const appearRow = scheduled.find((row) => row.stackId === stack.id)
          const unitRow = unitById(catalog, stack.unitId)
          const set = unitSheets.get(stack.unitId)
          const appearMotion =
            appearRow && stackInAppearMotion(stack.id, now, scheduled)
              ? resolveAppearPaintTransform(
                  appearRow,
                  scheduled,
                  now,
                  field.hexPx,
                  field.height,
                  appearRiseBodyHeightPx(
                    field.hexPx,
                    paintFootprint,
                    stack.side,
                    appearanceStatic.picture.polymorphArt
                      ? appearanceStatic.polymorphBattleSheet
                      : set,
                    settings,
                    unitRow,
                  ),
                  set,
                  settings,
                )
              : null
          const rainName = unitRainStaticFilename(
            unitRow ? unitBattleSpriteStem(unitRow) : null,
          )
          const paintView =
            appearRow?.kind === 'rain' &&
            appearMotion &&
            rainName &&
            unitHasRainStill(stack.unitId)
              ? { ...view, filename: rainName }
              : view
          const motionStyle = appearMotion
            ? { transform: `translateY(${appearMotion.offsetY}px)` }
            : undefined
          const riseRestFootY =
            appearRow?.kind === 'rise' && appearMotion != null
              ? foot.footY
              : null
          const drawnStatic = unitDrawnBox({
            stack,
            anchor,
            catalog,
            hexPx: field.hexPx,
            footOffsetPct: settings.footOffsetPct,
            settings,
            unitSheets,
            polymorphBattleSheet,
            visual: stackVisualEarly,
            nowMs: now,
          })
          const standLayout = resolveStandPictureLayout(stack.unitId, set ?? null)
          const staticArt = (
            <CombatBattleFootboxedLivingArt
              key={`static:${stack.id}`}
              left={boxAt.left}
              top={boxAt.top}
              width={boxAt.width}
              height={boxAt.height}
              view={paintView}
              catalog={catalog}
              drawnWidth={drawnStatic.width}
              drawnHeight={drawnStatic.height}
              standLayout={standLayout}
              motionStyle={motionStyle}
              paintOpacity={paintOpacity}
            />
          )
          const staticIcon = paintStackIconLine(
            stack,
            visual,
            paintOpacity,
            motionStyle,
          )
          nodes.push(
            riseRestFootY != null ? (
              <div
                key={`static-wrap:${stack.id}`}
                className="combat-appear-rise-foot-clip"
                style={appearRiseFootClipStyle(riseRestFootY)}
              >
                {staticArt}
                {staticIcon}
              </div>
            ) : (
              <>
                {staticArt}
                {staticIcon}
              </>
            ),
          )
        }
      }
      continue
    }
    const appearance = resolvePaintAppearance(
      stack,
      catalog,
      stackVisualEarly,
      now,
      polymorphBattleSheet,
    )
    const footprint = appearance.footprint
    const polymorphActive = appearance.polymorphBattleSheet != null
    const set =
      appearance.polymorphBattleSheet ??
      sheetSetForUnit(stack.unitId, catalog, unitSheets)
    if (!set?.animated) {
      continue
    }
    let visual = stackVisuals[stack.id] ?? {
      kind: 'idle' as const,
      startedMs: now,
      frameOffset: 0,
    }
    if (polymorphActive) {
      visual = clampPolymorphBattleVisual(visual)
    }
    const anchor = anchorAt(field.anchors, stack.q, stack.r)
    if (!anchor) {
      continue
    }
    const drawFoot = combatUnitDrawFootPosition(
      anchor,
      field.hexPx,
      settings.footOffsetPct,
      footprint,
      stack.side,
      visual,
      now,
    )
    const appearRow = scheduled.find((row) => row.stackId === stack.id)
    const unit = unitById(catalog, stack.unitId)
    const drawPct = appearance.spriteDrawScalePct
    const riseBody = appearRiseBodyHeightPx(
      field.hexPx,
      footprint,
      stack.side,
      set,
      settings,
      unit,
    )
    const appearMotion =
      appearRow && stackInAppearMotion(stack.id, now, scheduled)
        ? resolveAppearPaintTransform(
            appearRow,
            scheduled,
            now,
            field.hexPx,
            field.height,
            riseBody,
            set,
            settings,
          )
        : null
    const animatedDisappearRow = disappearScheduled.find(
      (row) => row.stackId === stack.id,
    )
    const scheduledAnimatedDisappear =
      animatedDisappearRow &&
      stackInDisappearMotion(stack.id, now, disappearScheduled)
        ? resolveDisappearPaintTransform(
            animatedDisappearRow,
            disappearScheduled,
            now,
            set,
            settings,
          )
        : null
    const wipeAnimatedDisappear = stackInWipeDisappearMotion(visual, now)
      ? resolveStackWipeDisappearPaint(stack.id, visual, now, set, settings)
      : null
    const animatedDisappearMotion =
      scheduledAnimatedDisappear ?? wipeAnimatedDisappear
    const rainStill =
      appearRow?.kind === 'rain' && appearMotion
        ? unitRainStillForBattle(stack.unitId)
        : null
    const picked = animatedDisappearMotion?.disappearSheetFrame
      ? {
          frame: animatedDisappearMotion.disappearSheetFrame,
          sheetKind: 'Idle' as const,
        }
      : appearMotion?.appearSheetFrame
      ? {
          frame: appearMotion.appearSheetFrame,
          sheetKind: 'Idle' as const,
        }
      : rainStill
        ? { frame: rainStill, sheetKind: 'Idle' as const }
        : pickVisualFrame(
            set,
            visual,
            settings,
            now,
            battleIdleFpsForUnit(unit, settings),
            {
              stackId: stack.id,
              unit,
              catalog,
              allowPause: true,
            },
          )
    if (!picked?.frame) {
      continue
    }
    const sheet =
      set.sheets[picked.sheetKind] ?? set.sheets.Idle ?? set.sheets.Move
    if (!sheet) {
      continue
    }
    const scale = polymorphActive
      ? polymorphSheepBattleSpriteScale(
          {
            stack,
            anchor,
            catalog,
            hexPx: field.hexPx,
            footOffsetPct: settings.footOffsetPct,
            settings,
            unitSheets,
            polymorphBattleSheet,
            visual,
            nowMs: now,
          },
          set,
        )
      : combatBattleUnitScaleForSheetSet(
          field.hexPx,
          footprint,
          stack.side,
          set,
          settings,
          drawPct,
        )
    let motionTransform: string | undefined
    let motionTransformOrigin: string | undefined
    let footX = drawFoot.footX
    let footY = drawFoot.footY
    const riseRestFootY =
      appearRow?.kind === 'rise' && appearMotion != null
        ? drawFoot.footY
        : null
    if (appearMotion) {
      footY += appearMotion.offsetY
    }
    if (visual.kind === 'Hit' && visual.proceduralHit) {
      motionTransform = proceduralHitTransformCss(
        visual.startedMs,
        settings.hitSec,
        now,
        visual.proceduralHit,
        field.hexPx,
      )
      motionTransformOrigin = proceduralHitTransformOrigin(
        visual.proceduralHit,
        picked.frame.anchorX,
        picked.frame.anchorY,
      )
    } else if (
      visual.kind === 'idle' &&
      !visual.slide &&
      visual.proceduralIdle &&
      unit &&
      !rainStill
    ) {
      motionTransform = proceduralIdleTransformCss(
        now,
        visual.proceduralIdle,
        moveKindForUnit(unit, catalog),
        field.hexPx,
        idleSettings,
      )
    }
    const proceduralHitScreen =
      visual.kind === 'Hit' && visual.proceduralHit != null
    const liveAnimSheet = set.sheets[picked.sheetKind]
    const spriteGlow = liveAnimSheet?.borrowedGlow
      ? advFallbackGlow(catalog)
      : null
    const behindForStack = spellBehindEffects.filter(
      (row) => row.stackId === stack.id,
    )
    const behindNodes = behindForStack.map((behind) => {
      const painted = spellFxInPlacePaint(behind, now)
      if (!painted) {
        return null
      }
      const frame = painted.frame
      const anchor = anchorAt(field.anchors, stack.q, stack.r)
      if (!anchor) {
        return null
      }
      const pinCtx: SpellFxPinContext = {
        catalog,
        anchors: field.anchors,
        hexPx: field.hexPx,
        settings,
        unitSheets,
        stackVisuals,
        nowMs: now,
      }
      let pinX = behind.pinX
      let pinY = behind.pinY
      if (pinX == null || pinY == null) {
        const pin = spellFxPinsAtFoot(frame)
          ? stackSpellFxFootPoint(stack, pinCtx)
          : stackSpellFxMidBody(stack, pinCtx)
        if (!pin) {
          return null
        }
        pinX = pin.x
        pinY = pin.y
      }
      return (
        <CombatBattleImpactEffect
          key={behind.id}
          x={pinX}
          y={pinY}
          frame={frame}
          displayHeightPx={behind.displayHeightPx}
          blend={behind.blend}
          tint={behind.tint}
          paintOpacity={painted.opacity}
        />
      )
    })
    const art = (
      <CombatBattleUnitArt
        frame={picked.frame}
        scale={scale}
        footX={footX}
        footY={footY}
        flipX={
          visual.slide &&
          !visual.blinkFade &&
          visual.kind !== 'idle'
            ? travelFlipXForSlide(visual.slide, now)
            : resolveBattleUnitFlipX(stack.side, visual)
        }
        motionTransform={motionTransform}
        transformOrigin={motionTransformOrigin}
        screenSpaceMotion={proceduralHitScreen}
        paintOpacity={paintOpacity}
        borrowGlow={
          spriteGlow
            ? {
                color: spriteGlow.color,
                px: Math.max(0.5, spriteGlow.px * scale),
              }
            : null
        }
      />
    )
    const animIcon = paintStackIconLine(stack, visual, paintOpacity)
    nodes.push(
      riseRestFootY != null ? (
        <div
          key={`anim:${stack.id}`}
          className="combat-appear-rise-foot-clip"
          style={appearRiseFootClipStyle(riseRestFootY)}
        >
          {art}
          {animIcon}
        </div>
      ) : (
        <>
          {behindNodes}
          {art}
          {animIcon}
        </>
      ),
    )
  }
  return (
    <div className="combat-battle-living-sprites-layer" aria-hidden="true">
      {nodes}
    </div>
  )
}

/** Projectiles, impacts, reach/shape clips — above living units and above_units ground effects. */
export function CombatBattleBattlefieldFxLayer({
  paintNowMs,
  projectiles,
  impacts,
  shapes,
  glows,
  battle,
  catalog,
  field,
  unitSheets,
  settings: settingsProp,
  stackVisuals,
}: {
  paintNowMs: number
  projectiles: CombatProjectileVisual[]
  impacts?: CombatImpactVisual[]
  shapes?: CombatShapeVisual[]
  glows?: CombatSpellUnitGlowVisual[]
  battle?: CombatBattle
  catalog?: ReferenceCatalog
  field?: { anchors: Array<{ q: number; r: number; x: number; y: number }>; hexPx: number }
  unitSheets?: Map<number, BattleUnitSheetSet | null>
  settings?: BattleAnimSettings
  stackVisuals?: Record<string, StackBattleVisual>
}) {
  const settings = settingsProp ?? battleAnimSettings(catalog)
  const now = paintNowMs
  const nodes: ReactNode[] = []
  for (const proj of projectiles) {
    const t = progressForTimedAnim(proj.startedMs, proj.durationMs, now)
    const x = proj.fromX + (proj.toX - proj.fromX) * t
    const y = proj.fromY + (proj.toY - proj.fromY) * t
    const dx = proj.toX - proj.fromX
    const dy = proj.toY - proj.fromY
    const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI
    const flipY = dx < 0
    let sheetFrame = null
    if (proj.sheetFrames && proj.sheetFrames.length > 0) {
      const elapsed = (now - proj.startedMs) / 1000
      const idx =
        Math.floor(elapsed * proj.animFps) %
        (proj.sheetLoop
          ? proj.sheetFrames.length
          : Math.max(1, proj.sheetFrames.length))
      sheetFrame = proj.sheetFrames[
        Math.min(idx, proj.sheetFrames.length - 1)
      ]!
    }
    nodes.push(
      <CombatBattleProjectile
        key={proj.id}
        x={x}
        y={y}
        angleDeg={angleDeg}
        displayHeightPx={proj.displayHeightPx}
        displayWidthPx={proj.displayWidthPx}
        staticUrl={proj.staticUrl}
        sheetFrame={sheetFrame}
        flipY={flipY}
        blend={proj.blend}
        tint={proj.tint}
        spellFx={proj.spellFx}
      />,
    )
  }
  for (const glow of glows ?? []) {
    const painted = spellFxInPlacePaint(glow, now)
    if (!painted) {
      continue
    }
    const frame = painted.frame
    let pinX = glow.pinX
    let pinY = glow.pinY
    if (
      (pinX == null || pinY == null) &&
      battle &&
      catalog &&
      field
    ) {
      const stack =
        battle.stacks.find((row) => row.id === glow.stackId) ?? null
      if (stack && stack.qty > 0) {
        const pinCtx: SpellFxPinContext = {
          catalog,
          anchors: field.anchors,
          hexPx: field.hexPx,
          settings,
          unitSheets: unitSheets ?? new Map(),
          stackVisuals,
          nowMs: now,
        }
        const pin = spellFxPinsAtFoot(frame)
          ? stackSpellFxFootPoint(stack, pinCtx)
          : stackSpellFxMidBody(stack, pinCtx)
        if (pin) {
          pinX = pin.x
          pinY = pin.y
        }
      }
    }
    if (pinX == null || pinY == null) {
      continue
    }
    nodes.push(
      <CombatBattleImpactEffect
        key={glow.id}
        x={pinX}
        y={pinY}
        frame={frame}
        displayHeightPx={glow.displayHeightPx}
        blend={glow.blend}
        tint={glow.tint}
        paintOpacity={painted.opacity}
      />,
    )
  }
  for (const sh of shapes ?? []) {
    const progress = progressForTimedAnim(sh.startedMs, sh.durationMs, now)
    if (progress >= 1) {
      continue
    }
    const elapsed = (now - sh.startedMs) / 1000
    const frameIdx = Math.min(
      sh.frames.length - 1,
      Math.floor(elapsed * sh.animFps),
    )
    const frame = sh.frames[frameIdx]
    if (!frame) {
      continue
    }
    nodes.push(
      <CombatBattleShapeVisual
        key={sh.id}
        x={sh.x}
        y={sh.y}
        frame={frame}
        displayWidthPx={sh.displayWidthPx}
        displayHeightPx={sh.displayHeightPx}
        angleDeg={sh.angleDeg}
        flipY={sh.flipY}
        rotate={sh.rotate}
        scaleUniform={sh.scaleUniform !== false}
        pinAnchorX={sh.pinAnchorX}
        pinAnchorY={sh.pinAnchorY}
      />,
    )
  }
  for (const fx of impacts ?? []) {
    const painted = spellFxInPlacePaint(fx, now)
    if (!painted) {
      continue
    }
    let ix = fx.x
    let iy = fx.y
    if (
      !fx.spellFx &&
      fx.attachStackId &&
      battle &&
      catalog &&
      field
    ) {
      const stack = battle.stacks.find((row) => row.id === fx.attachStackId)
      if (stack && stack.qty > 0) {
        const anchor = field.anchors.find(
          (row) => row.q === stack.q && row.r === stack.r,
        )
        if (anchor) {
          const drawn = unitDrawnBox({
            stack,
            anchor,
            catalog,
            hexPx: field.hexPx,
            footOffsetPct: settings.footOffsetPct,
            settings,
            unitSheets: unitSheets ?? new Map(),
            polymorphBattleSheet: null,
            visual: stackVisuals?.[stack.id],
            nowMs: now,
          })
          ix = anchor.x
          iy = drawn ? drawn.top + drawn.height * 0.45 : anchor.y
        }
      }
    }
    nodes.push(
      <CombatBattleImpactEffect
        key={fx.id}
        x={ix}
        y={iy}
        frame={painted.frame}
        displayHeightPx={fx.displayHeightPx}
        blend={fx.blend}
        tint={fx.tint}
        paintOpacity={painted.opacity}
      />,
    )
  }
  return (
    <div className="combat-battle-battlefield-fx-layer" aria-hidden="true">
      {nodes}
    </div>
  )
}

/** Spell bolts — above units, impacts, die FX, FCT, and stack chrome. */
export function CombatBattleSpellBoltLayer({
  paintNowMs,
  bolts,
}: {
  paintNowMs: number
  bolts?: CombatSpellBoltVisual[]
}) {
  const now = paintNowMs
  return (
    <div className="combat-battle-spell-bolt-layer" aria-hidden="true">
      {(bolts ?? []).map((bolt) => (
        <CombatBattleSpellBolt
          key={bolt.id}
          fromX={bolt.fromX}
          fromY={bolt.fromY}
          toX={bolt.toX}
          toY={bolt.toY}
          frame={bolt.frame}
          thicknessPx={bolt.thicknessPx}
          startedMs={bolt.startedMs}
          holdMs={bolt.holdMs}
          fadeMs={bolt.fadeMs}
          nowMs={now}
          blend={bolt.blend}
          tint={bolt.tint}
        />
      ))}
    </div>
  )
}

type DieFxLayerProps = LayerProps & {
  dieFallbackEffects: Map<string, DieFallbackEffectSheet | null>
  coverEffects: Map<string, CoverEffectSheet | null>
}

/** Cover FX (die skull + G22-3 swaps) — above living battle sprites; never flipped. */
export function CombatBattleDieFxLayer({
  battle,
  field,
  catalog,
  unitSheets,
  stackVisuals,
  dieFallbackEffects,
  coverEffects,
  polymorphBattleSheet = null,
  settings: settingsProp,
  paintNowMs,
}: DieFxLayerProps) {
  const settings = settingsProp ?? battleAnimSettings(catalog)
  const now = paintNowMs
  const nodes: ReactNode[] = []
  const seen = new Set<string>()

  const pushFx = (
    id: string,
    q: number,
    r: number,
    side: 'atk' | 'def',
    footprint: FootprintCode,
  ) => {
    if (seen.has(id)) {
      return
    }
    const visual = stackVisuals[id]
    tickCoverRuntime(id, now)
    const coverRuntime = getCoverRuntime(id)
    const schedule = visual?.dieFallbackFx
    if (!coverRuntime && !schedule) {
      return
    }
    seen.add(id)
    const effectName = coverRuntime?.effectName ?? schedule?.effectName
    if (!effectName) {
      return
    }
    const sheet =
      coverEffects.get(effectName) ??
      dieFallbackEffects.get(effectName) ??
      null
    if (!sheet) {
      return
    }
    const anchor = anchorAt(field.anchors, q, r)
    if (!anchor) {
      return
    }
    const living = battle.stacks.find((row) => row.id === id)
    const tomb = battle.tombstones?.find((row) => row.id === id)
    const unitId =
      living?.unitId ??
      tomb?.unitId ??
      visual?.dieFxAnchor?.unitId
    const synthStack =
      unitId != null
        ? ({
            id,
            unitId,
            q,
            r,
            side,
            qty: Math.max(1, living?.qty ?? 1),
            slot: living?.slot ?? 0,
            topHealth: living?.topHealth ?? 1,
            startingQty: living?.startingQty ?? 1,
            hasActedThisRound: false,
            retaliationsLeft: 0,
          } as CombatStack)
        : null
    const paintStack: CombatStack | null = living ?? synthStack
    const paintFootprint = paintStack
      ? combatStackFootprint(paintStack, catalog)
      : footprint
    const drawn = paintStack
      ? unitDrawnBox({
          stack: paintStack,
          anchor,
          catalog,
          hexPx: field.hexPx,
          footOffsetPct: settings.footOffsetPct,
          settings,
          unitSheets,
          polymorphBattleSheet,
          visual,
          nowMs: now,
        })
      : null
    const foot = drawn
      ? { footX: drawn.footX, footY: drawn.footY }
      : stackArtBoxFoot(
          stackArtBox(anchor, field.hexPx, paintFootprint, side),
          field.hexPx,
          settings.footOffsetPct,
        )
    const drawnHeight =
      unitId != null
        ? (drawn?.height ?? 0)
        : (drawn?.height ??
          stackArtBox(anchor, field.hexPx, paintFootprint, side).height)
    const runtime =
      coverRuntime ??
      (schedule
        ? {
            effectName: schedule.effectName,
            step: 'die' as const,
            startedMs: schedule.fadeInStartMs,
            durationMs: schedule.sequenceEndMs - schedule.fadeInStartMs,
            swapPct: 100,
            swapAtMs: schedule.diePhaseStartMs,
            swapped: now >= schedule.diePhaseStartMs,
            growPct: 0,
            fadePct: 0,
            sizePct: 100,
            timing: 'die' as const,
            dieSchedule: schedule,
          }
        : null)
    if (!runtime) {
      return
    }
    const painted = paintCoverSwap(
      runtime,
      sheet as CoverEffectSheet,
      catalog,
      settings,
      now,
      drawnHeight,
    )
    if (!painted.active || !painted.frame || painted.opacity <= 0) {
      return
    }
    nodes.push(
      <div
        key={`die-fx:${id}`}
        className="combat-battle-die-fx-sprite"
        style={{ opacity: painted.opacity }}
      >
        <CombatBattleUnitArt
          frame={painted.frame}
          scale={painted.scale}
          footX={foot.footX}
          footY={foot.footY}
          flipX={false}
        />
      </div>,
    )
  }

  for (const stack of battle.stacks) {
    if (isHeroStack(stack)) {
      continue
    }
    pushFx(
      stack.id,
      stack.q,
      stack.r,
      stack.side,
      combatStackFootprint(stack, catalog),
    )
  }
  for (const tomb of battle.tombstones ?? []) {
    pushFx(
      tomb.id,
      tomb.q,
      tomb.r,
      tomb.side,
      tombCorpseArtFootprintCode(tomb, catalog),
    )
  }
  for (const [id, visual] of Object.entries(stackVisuals)) {
    if (!visual?.dieFallbackFx || seen.has(id)) {
      continue
    }
    const anchor = visual.dieFxAnchor
    if (!anchor) {
      continue
    }
    pushFx(
      id,
      anchor.q,
      anchor.r,
      anchor.side,
      unitFootprint(unitById(catalog, anchor.unitId)),
    )
  }

  return (
    <div className="combat-battle-die-fx-layer" aria-hidden="true">
      {nodes}
    </div>
  )
}
