import type { CSSProperties, ReactNode } from 'react'
import type { ReferenceCatalog } from '../town/catalog'
import { formatAmount } from '../hex/resources'
import type { CombatHeroes } from './attack'
import type { CombatBattle, CombatStack } from './battle'
import { isHeroStack } from './battle'
import { battleHeroMountFootprint, type BattleAnimSettings } from './battleAnimConfig'
import { combatBattleSpriteDrawnBox } from './CombatBattleUnitArt'
import { livingStaticArtBoxAtFoot } from './CombatBattleLivingArt'
import {
  CombatHeroActedMarker,
  CombatStackIconLine,
  type IconLineLead,
} from './CombatStackIconLine'
import type { IconLineEffect } from './iconLineEffects'
import { footprintBottomRowWidth, type FootprintCode } from './footprint'
import { resolveStackIconLineFlipX } from './iconLineFlip'
import { iconLineEffectsForStack } from './iconLineRegistry'
import { combatStackFootprint } from './movement'
import { combatUnitDrawFootPosition, type StackBattleVisual } from './combatUnitAnimVisual'
import type { HeroMountBattleArt } from './heroMountBattleSheet'
import {
  heroBattleMountFoot,
  heroBattlePortraitArtBox,
} from './combatHeroMountArt'
import {
  combatBattleUnitSpriteScale,
  stackArtBoxFoot,
} from './combatStackArtBox'

export type IconLineBattleTheme = {
  slotPx: number
  badgeFontPx: number
  buffColor: string
  debuffColor: string
}

type HexAnchor = { q: number; r: number; x: number; y: number }

function anchorAt(
  anchors: HexAnchor[],
  q: number,
  r: number,
): HexAnchor | null {
  return anchors.find((row) => row.q === q && row.r === r) ?? null
}

const HERO_ACTED_MARKER_GAP_PX = 1

function heroActedMarkerHostBox(opts: {
  stack: CombatStack
  catalog: ReferenceCatalog
  anchor: HexAnchor
  hexPx: number
  settings: BattleAnimSettings
  heroShowsMount: boolean
  heroMountArt: HeroMountBattleArt | null | undefined
  slotPx: number
}): { left: number; top: number; width: number; height: number } {
  const {
    stack,
    catalog,
    anchor,
    hexPx,
    settings,
    heroShowsMount,
    heroMountArt,
    slotPx,
  } = opts
  if (heroShowsMount && heroMountArt) {
    const footprint = battleHeroMountFootprint(catalog)
    const foot = heroBattleMountFoot(
      anchor,
      hexPx,
      settings.footOffsetPct,
      stack.side,
      footprint,
    )
    const scale = combatBattleUnitSpriteScale(
      hexPx,
      footprint,
      stack.side,
      heroMountArt.restHeight,
      heroMountArt.frame.w,
      settings,
    )
    const drawn = combatBattleSpriteDrawnBox(
      foot.footX,
      foot.footY,
      heroMountArt.frame,
      scale,
    )
    const centerX = drawn.left + drawn.width / 2
    return {
      left: centerX - slotPx / 2,
      top: foot.footY + HERO_ACTED_MARKER_GAP_PX,
      width: slotPx,
      height: slotPx,
    }
  }
  const portraitBox = heroBattlePortraitArtBox(anchor, hexPx, stack.side)
  const foot = stackArtBoxFoot(portraitBox, hexPx, settings.footOffsetPct)
  return {
    left: foot.footX - slotPx / 2,
    top: foot.footY + HERO_ACTED_MARKER_GAP_PX,
    width: slotPx,
    height: slotPx,
  }
}

function iconLineFootprint(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  heroShowsMount: boolean,
): FootprintCode {
  if (isHeroStack(stack) && heroShowsMount) {
    return battleHeroMountFootprint(catalog)
  }
  return combatStackFootprint(stack, catalog)
}

export type StackIconLineSnap = {
  lead: IconLineLead
  effects: IconLineEffect[]
}

export function buildStackIconLineSnaps(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  combatHeroes: CombatHeroes,
  badgeQtyOverrides: Record<string, number>,
): Record<string, StackIconLineSnap> {
  const snaps: Record<string, StackIconLineSnap> = {}
  for (const stack of battle.stacks) {
    if (stack.qty <= 0) {
      continue
    }
    if (isHeroStack(stack)) {
      snaps[stack.id] = {
        lead: iconLineLeadForStack(stack, badgeQtyOverrides, stack.qty),
        effects: [],
      }
      continue
    }
    snaps[stack.id] = {
      lead: iconLineLeadForStack(stack, badgeQtyOverrides, stack.qty),
      effects: iconLineEffectsForStack(
        stack,
        catalog,
        battle,
        combatHeroes,
      ),
    }
  }
  return snaps
}

function iconLineLeadForStack(
  stack: CombatStack,
  badgeQtyOverrides: Record<string, number>,
  displayQty: number,
): IconLineLead {
  if (isHeroStack(stack)) {
    return { kind: 'hero-acted', acted: stack.hasActedThisRound }
  }
  return {
    kind: 'qty',
    text: formatAmount(badgeQtyOverrides[stack.id] ?? displayQty),
  }
}

/** Absolute-position host + icon line at the stack footprint chrome box (sprite layer). */
export function stackIconLineBattleNode(opts: {
  stack: CombatStack
  catalog: ReferenceCatalog
  field: { hexPx: number; anchors: HexAnchor[] }
  settings: BattleAnimSettings
  stackVisual: StackBattleVisual | undefined
  iconLinePaint: IconLineBattleTheme
  heroShowsMount: boolean
  paintOpacity?: number
  motionStyle?: CSSProperties
  paintNowMs: number
  snap: StackIconLineSnap
  heroMountArt?: HeroMountBattleArt | null
}): ReactNode | null {
  const {
    stack,
    catalog,
    field,
    settings,
    stackVisual,
    iconLinePaint,
    heroShowsMount,
    paintOpacity = 1,
    motionStyle,
    paintNowMs,
    snap,
    heroMountArt,
  } = opts
  if (stack.qty <= 0) {
    return null
  }
  const anchor = anchorAt(field.anchors, stack.q, stack.r)
  if (!anchor) {
    return null
  }
  if (isHeroStack(stack)) {
    if (snap.lead.kind !== 'hero-acted') {
      return null
    }
    const host = heroActedMarkerHostBox({
      stack,
      catalog,
      anchor,
      hexPx: field.hexPx,
      settings,
      heroShowsMount,
      heroMountArt,
      slotPx: iconLinePaint.slotPx,
    })
    return (
      <div
        key={`hero-status:${stack.id}`}
        className="combat-battle-icon-line-host combat-battle-hero-acted-host"
        style={{
          position: 'absolute',
          left: host.left,
          top: host.top,
          width: host.width,
          height: host.height,
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'center',
          pointerEvents: 'none',
          opacity: paintOpacity,
          ...motionStyle,
        }}
        aria-hidden="true"
      >
        <CombatHeroActedMarker
          acted={snap.lead.acted}
          slotPx={iconLinePaint.slotPx}
          badgeFontPx={iconLinePaint.badgeFontPx}
        />
      </div>
    )
  }
  const footprint = iconLineFootprint(stack, catalog, heroShowsMount)
  const baseFoot = combatUnitDrawFootPosition(
    anchor,
    field.hexPx,
    settings.footOffsetPct,
    footprint,
    stack.side,
    undefined,
    paintNowMs,
  )
  const foot = combatUnitDrawFootPosition(
    anchor,
    field.hexPx,
    settings.footOffsetPct,
    footprint,
    stack.side,
    stackVisual,
    paintNowMs,
  )
  const boxAt = livingStaticArtBoxAtFoot(
    anchor,
    field.hexPx,
    footprint,
    stack.side,
    foot.footX,
    foot.footY,
    baseFoot.footX,
    baseFoot.footY,
  )
  return (
    <div
      key={`icon-line:${stack.id}`}
      className="combat-battle-icon-line-host"
      style={{
        position: 'absolute',
        left: boxAt.left,
        top: boxAt.top,
        width: boxAt.width,
        height: boxAt.height,
        pointerEvents: 'none',
        opacity: paintOpacity,
        overflow: 'visible',
        ...motionStyle,
      }}
      aria-hidden="true"
    >
      <CombatStackIconLine
        feetRowWidthPx={footprintBottomRowWidth(footprint) * field.hexPx}
        slotPx={iconLinePaint.slotPx}
        badgeFontPx={iconLinePaint.badgeFontPx}
        flipX={resolveStackIconLineFlipX(stack, stackVisual)}
        buffColor={iconLinePaint.buffColor}
        debuffColor={iconLinePaint.debuffColor}
        lead={snap.lead}
        effects={snap.effects}
      />
    </div>
  )
}

export function heroShowsMountArt(
  stack: CombatStack,
  heroMountArt: Map<string, HeroMountBattleArt | null> | undefined,
): boolean {
  return Boolean(
    isHeroStack(stack) && heroMountArt?.get(stack.id),
  )
}