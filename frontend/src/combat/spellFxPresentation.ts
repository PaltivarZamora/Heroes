import type { Dispatch, SetStateAction } from 'react'
import type { AbilityRow, ReferenceCatalog } from '../town/catalog'
import {
  isHeroStack,
  type CombatBattle,
  type CombatSide,
  type CombatStack,
} from './battle'
import {
  battleUnitSheetFps,
  spellFlightDisplaySizePx,
  spellFxImpactDisplayHeightPx,
} from './battleAnimConfig'
import type { BattleAnimSettings } from './battleAnimConfig'
import { unitDrawnBox } from './unitDrawnBox'
import { type BattleImpactEffectArt } from './battleProjectile'
import {
  heroCastCuePlacement,
  hexSpellFxCenter,
  hexSpellFxFootPoint,
  spellFxPinForArt,
  stackSpellFxFootPoint,
  stackSpellFxMidBody,
  type SpellFxPinContext,
} from './spellFxPlacement'
import type { BattleUnitSheetSet } from './battleUnitSheet'
import {
  loadSpellFxArt,
  spellFxArtMissingLogLine,
  warnSpellFxStepSkipped,
} from './spellFxArt'
import type { SpellFxSettings } from './spellFxConfig'
import { abilityHasSpellFx } from './spellFxParse'
import type { AbilityFx, SpellFxStep, SpellFxTargetSet } from './spellFxTypes'
import {
  buildSpellFxTargetSnapshot,
  occupancyKeysFromSnapshot,
  spellFxDamageBundleAt,
  spellFxOrderedDamageHits,
  spellFxPointsForStackIds,
} from './spellFxTargets'
import {
  beginSpellFxTravelLoop,
  endSpellFxTravelLoop,
  playSpellFxSoundOnce,
} from './spellFxSound'
import type { HitDisplayBundle } from './combatDisplayEvent'
import type {
  CombatImpactVisual,
  CombatProjectileVisual,
  CombatSpellBoltVisual,
  CombatSpellBehindVisual,
  CombatSpellGroundVisual,
  CombatSpellUnitGlowVisual,
  SpellFxBlendMode,
} from './combatUnitAnimVisual'
import {
  spellGroundDisplayHeightPx,
  spellGroundWidthHexSpan,
} from './spellFxGround'
import { abilitySpellAreaRadius } from './ability'
import { appendBattleAnimCombatLog } from './battleAnimLogBridge'
import type { Hero } from '../session/types'
import { projectileDurationMs, sleepMs } from './combatUnitAnimVisual'
import type { AbilityResolve } from './ability'
import {
  GUARDIAN_ANGEL_ABILITY_ID,
  mergeSpellFxSnapshot,
  type SpellFxMoment,
} from './spellFxMoments'
import {
  spellFxArtPlayDurationMs,
  spellFxInPlacePlayTiming,
} from './spellFxArtTiming'
import type { SpellFxTargetSnapshot } from './spellFxTypes'
import {
  scheduleSpellFxEndLog,
  spellFxLogBoltEnded,
  spellFxLogBoltShown,
  spellFxLogCue,
  spellFxLogEnded,
  spellFxLogShown,
  type SpellFxVisibilityCtx,
  spellFxLogSkipped,
  spellFxLogSound,
  spellFxLogStepResolved,
  spellFxUnitLabel,
} from './spellFxCombatLog'
import { heroCastHitBundles } from './heroCastDisplayHold'
import { occupancyKey } from './occupancy'
import {
  spellFxTintDisplayBlend,
  spellFxTintModeFromStep,
  tintSpellFxFrames,
} from './spellFxTint'
import type { BattleUnitFrame } from './battleUnitSheet'

type HexAnchor = { q: number; r: number; x: number; y: number }

let spellFxSerial = 0
function nextId(): string {
  spellFxSerial += 1
  return `spell-fx-${spellFxSerial}`
}

function resolveBuffDebuffColor(
  color: string | undefined,
  stack: CombatStack | undefined,
  casterSide: CombatSide,
): string | undefined {
  if (!color || color !== 'buff_debuff') {
    return color
  }
  if (!stack) {
    return '#FFFFFF'
  }
  return stack.side === casterSide ? '#9CFFA6' : '#FF4545'
}

async function spellFxDisplayFrames(
  frames: BattleUnitFrame[],
  colorHex: string | undefined,
  multiplyTint: boolean,
): Promise<{ frames: BattleUnitFrame[]; blend: SpellFxBlendMode }> {
  if (!colorHex?.startsWith('#')) {
    return { frames, blend: 'normal' }
  }
  const mode = spellFxTintModeFromStep(multiplyTint)
  return {
    frames: await tintSpellFxFrames(frames, colorHex, mode),
    blend: spellFxTintDisplayBlend(true, multiplyTint),
  }
}

type SpellFxLayerApi = {
  setProjectiles: Dispatch<SetStateAction<CombatProjectileVisual[]>>
  setImpacts: Dispatch<SetStateAction<CombatImpactVisual[]>>
  setBolts: Dispatch<SetStateAction<CombatSpellBoltVisual[]>>
  setGlows: Dispatch<SetStateAction<CombatSpellUnitGlowVisual[]>>
  setBehind: Dispatch<SetStateAction<CombatSpellBehindVisual[]>>
  setGround: Dispatch<SetStateAction<CombatSpellGroundVisual[]>>
  onCameraShake: (startedMs: number, sec: number, px: number) => void
}

export type RunHeroSpellPresentationOpts = {
  ability: AbilityRow
  resolved: AbilityResolve
  beforeBattle: CombatBattle
  casterSide: CombatSide
  casterStackId: string
  aim: { q: number; r: number; targetId?: string | null }
  catalog: ReferenceCatalog
  settings: SpellFxSettings
  battleSettings: BattleAnimSettings
  stacks: CombatStack[]
  hexPx: number
  fieldWidth: number
  fieldHeight: number
  /** G22-38: top of visible battle view in field px (from-sky flights/bolts). */
  visibleFieldTopY: number
  spellFxVisibility: SpellFxVisibilityCtx
  anchors: HexAnchor[]
  unitSheets: Map<number, BattleUnitSheetSet | null>
  casterHero?: Hero | null
  /** Resolve caster for radius_stat_div when casterHero is omitted (trigger/tick). */
  sessionHeroes?: Hero[]
  layers: SpellFxLayerApi
  onPresentBundles: (bundles: HitDisplayBundle[]) => Promise<void>
  /** Ordered occupancy keys for reveal_ground trail (Wildfire line). */
  spellPlacedTrailKeys?: string[]
  onRevealGroundHex?: (occupancyKey: string) => void
  /** Reveal every still-hidden placed ground-effect hex (Fireball burst). */
  onRevealAllGroundHexes?: () => void
  /** Per-hex terrain/ground clear when a ground ring lands on cleared. */
  onRevealClearedHex?: (occupancyKey: string, stackId?: string) => void
  /** Sanctify-style: one aim ring clears all pending cleared hexes. */
  onRevealAllClearedHexes?: () => void
  isCancelled?: () => boolean
  /** Each flight/bolt impact landing (G22-40: one per damage hit). */
  onStackLanding?: (
    stackId: string,
    atMs: number,
    hitBundle?: HitDisplayBundle,
  ) => void
  /** Ordered damage-hit bundles (matches damage_hits snapshot). */
  damageHitBundles?: HitDisplayBundle[]
}

function noteStackLanding(
  landingAt: Map<string, number>,
  stackId: string | undefined,
  atMs: number,
  source: 'impact' | 'step',
  opts: RunHeroSpellPresentationOpts,
  hitBundle?: HitDisplayBundle,
): void {
  if (!stackId) {
    return
  }
  if (source === 'impact') {
    landingAt.set(stackId, atMs)
    opts.onStackLanding?.(stackId, atMs, hitBundle)
    return
  }
  const prev = landingAt.get(stackId)
  if (prev == null) {
    landingAt.set(stackId, atMs)
    opts.onStackLanding?.(stackId, atMs)
  }
}

function scalePct(step: SpellFxStep): number {
  const raw = step.scale_pct
  return raw != null && raw > 0 ? raw / 100 : 1
}

/** Step scale for anim_config helpers that expect 0–100+, not a 0–1 multiplier. */
function stepScalePercent(step: SpellFxStep): number {
  const raw = step.scale_pct
  return raw != null && raw > 0 ? raw : 100
}

function casterHeroForSpellFx(
  opts: Pick<
    RunHeroSpellPresentationOpts,
    'casterHero' | 'casterStackId' | 'stacks' | 'sessionHeroes'
  >,
): Hero | null {
  if (opts.casterHero) {
    return opts.casterHero
  }
  const stack = opts.stacks.find((row) => row.id === opts.casterStackId)
  if (!stack?.heroId || !opts.sessionHeroes?.length) {
    return null
  }
  return opts.sessionHeroes.find((row) => row.id === stack.heroId) ?? null
}

function pinCtx(opts: RunHeroSpellPresentationOpts): SpellFxPinContext {
  return {
    catalog: opts.catalog,
    anchors: opts.anchors,
    hexPx: opts.hexPx,
    settings: opts.battleSettings,
    unitSheets: opts.unitSheets,
  }
}

function unitMidBody(
  stack: CombatStack,
  opts: RunHeroSpellPresentationOpts,
): { x: number; y: number } | null {
  return stackSpellFxMidBody(stack, pinCtx(opts))
}

function unitFoot(
  stack: CombatStack,
  opts: RunHeroSpellPresentationOpts,
): { x: number; y: number } | null {
  return stackSpellFxFootPoint(stack, pinCtx(opts))
}

function footForSpellFxPoint(
  pt: { stackId?: string; q: number; r: number },
  opts: RunHeroSpellPresentationOpts,
): { x: number; y: number } | null {
  if (pt.stackId) {
    const stack = opts.stacks.find((row) => row.id === pt.stackId)
    if (stack) {
      return unitFoot(stack, opts)
    }
  }
  return hexPoint(pt.q, pt.r, opts, true)
}

function unitDrawnHeight(
  stack: CombatStack,
  opts: RunHeroSpellPresentationOpts,
): number {
  const anchor =
    opts.anchors.find((row) => row.q === stack.q && row.r === stack.r) ?? null
  if (!anchor) {
    return opts.hexPx
  }
  const box = unitDrawnBox({
    stack,
    anchor,
    catalog: opts.catalog,
    hexPx: opts.hexPx,
    footOffsetPct: opts.battleSettings.footOffsetPct,
    settings: opts.battleSettings,
    unitSheets: opts.unitSheets,
    polymorphBattleSheet: null,
    nowMs: performance.now(),
  })
  return box?.height ?? opts.hexPx
}

function hexPoint(
  q: number,
  r: number,
  opts: RunHeroSpellPresentationOpts,
  foot = false,
): { x: number; y: number } | null {
  const ctx = pinCtx(opts)
  return foot ? hexSpellFxFootPoint(q, r, ctx) : hexSpellFxCenter(q, r, ctx)
}

function spellFxHopLabel(
  opts: RunHeroSpellPresentationOpts,
  stackId: string | undefined,
): string {
  if (!stackId) {
    return 'hex'
  }
  const row = opts.stacks.find((s) => s.id === stackId)
  if (row && isHeroStack(row)) {
    const hero =
      opts.sessionHeroes?.find((h) => h.id === row.heroId) ??
      opts.casterHero ??
      null
    if (hero?.name?.trim()) {
      return hero.name.trim()
    }
    return 'Hero'
  }
  return spellFxUnitLabel(opts.catalog, stackId, opts.stacks)
}

function skyPoint(
  targetX: number,
  visibleFieldTopY: number,
): { x: number; y: number } {
  return { x: targetX, y: visibleFieldTopY }
}

function spellFxStepSec(step: SpellFxStep | undefined): number | null {
  const raw = step?.sec
  return raw != null && raw > 0 ? raw : null
}

async function pushImpact(
  opts: RunHeroSpellPresentationOpts,
  art: BattleImpactEffectArt,
  x: number,
  y: number,
  displayHeightPx: number,
  colorHex: string | undefined,
  multiplyTint: boolean,
  meta?: {
    artStem: string
    stackId?: string
    spellFx?: boolean
    stepSec?: number | null
  },
): Promise<number> {
  const { frames, blend } = await spellFxDisplayFrames(
    art.frames,
    colorHex,
    multiplyTint,
  )
  const timing = spellFxInPlacePlayTiming(
    art,
    opts.battleSettings,
    opts.settings,
    meta?.stepSec,
  )
  const startedMs = performance.now()
  const spellFx = meta?.spellFx === true
  const fx: CombatImpactVisual = {
    id: nextId(),
    x,
    y,
    startedMs,
    durationMs: timing.durationMs,
    displayHeightPx,
    frames,
    animFps: timing.fps,
    blend,
    ...(spellFx ? { spellFx: true } : {}),
    ...(timing.still ? { spellFxStill: true } : {}),
  }
  opts.layers.setImpacts((prev) => [...prev, fx])
  if (meta?.artStem && spellFx) {
    const unitLabel = spellFxUnitLabel(
      opts.catalog,
      meta.stackId,
      opts.stacks,
    )
    const fr = frames[0]
    const impactW = fr
      ? displayHeightPx * (fr.w / Math.max(1, fr.h))
      : displayHeightPx
    spellFxLogShown(
      opts.ability.name,
      meta.artStem,
      unitLabel,
      timing.durationMs,
      { x, y, widthPx: impactW, heightPx: displayHeightPx },
      opts.spellFxVisibility,
    )
    scheduleSpellFxEndLog({
      spellName: opts.ability.name,
      art: meta.artStem,
      unitLabel,
      durationMs: timing.durationMs,
      isCancelled: opts.isCancelled,
    })
  }
  return startedMs + timing.durationMs
}

async function pushGroundRing(
  opts: RunHeroSpellPresentationOpts,
  art: BattleImpactEffectArt,
  x: number,
  y: number,
  displayHeightPx: number,
  colorHex: string | undefined,
  multiplyTint: boolean,
  meta: {
    artStem: string
    stackId?: string
    stepSec?: number | null
  },
): Promise<number> {
  const { frames, blend } = await spellFxDisplayFrames(
    art.frames,
    colorHex,
    multiplyTint,
  )
  const timing = spellFxInPlacePlayTiming(
    art,
    opts.battleSettings,
    opts.settings,
    meta.stepSec,
  )
  const startedMs = performance.now()
  const fx: CombatSpellGroundVisual = {
    id: nextId(),
    x,
    y,
    startedMs,
    durationMs: timing.durationMs,
    displayHeightPx,
    frames,
    animFps: timing.fps,
    blend,
    ...(timing.still ? { spellFxStill: true } : {}),
  }
  opts.layers.setGround((prev) => [...prev, fx])
  const unitLabel = spellFxUnitLabel(
    opts.catalog,
    meta.stackId,
    opts.stacks,
  )
  const fr = frames[0]
  const groundW = fr
    ? displayHeightPx * (fr.w / Math.max(1, fr.h))
    : displayHeightPx
  spellFxLogShown(
    opts.ability.name,
    meta.artStem,
    unitLabel,
    timing.durationMs,
    { x, y, widthPx: groundW, heightPx: displayHeightPx },
    opts.spellFxVisibility,
  )
  scheduleSpellFxEndLog({
    spellName: opts.ability.name,
    art: meta.artStem,
    unitLabel,
    durationMs: timing.durationMs,
    isCancelled: opts.isCancelled,
  })
  return startedMs + timing.durationMs
}

function targetPointsForStep(
  step: SpellFxStep,
  setName: SpellFxTargetSet | undefined,
  snap: ReturnType<typeof buildSpellFxTargetSnapshot>,
  opts: RunHeroSpellPresentationOpts,
): Array<{ stackId?: string; q: number; r: number }> {
  if (!setName) {
    return []
  }
  let points = occupancyKeysFromSnapshot(
    snap,
    setName,
    opts.catalog,
    opts.stacks,
    opts.beforeBattle.stacks,
  )
  if (step.only === 'condition_applied') {
    const allowed = new Set(snap.condition_applied)
    points = points.filter((row) => row.stackId && allowed.has(row.stackId))
  }
  return points
}

function lineParamForPoint(
  from: { x: number; y: number },
  to: { x: number; y: number },
  point: { x: number; y: number },
): number {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const len2 = dx * dx + dy * dy
  if (len2 < 1) {
    return 1
  }
  return Math.max(
    0,
    Math.min(1, ((point.x - from.x) * dx + (point.y - from.y) * dy) / len2),
  )
}

async function pushBehindEffect(
  opts: RunHeroSpellPresentationOpts,
  stack: CombatStack,
  art: BattleImpactEffectArt,
  artStem: string,
  colorHex: string | undefined,
  multiplyTint: boolean,
  scale: number,
  stepSec?: number | null,
): Promise<number> {
  const { frames, blend } = await spellFxDisplayFrames(
    art.frames,
    colorHex,
    multiplyTint,
  )
  const h =
    unitDrawnHeight(stack, opts) *
    (opts.settings.glowSizePct / 100) *
    scale
  const timing = spellFxInPlacePlayTiming(
    art,
    opts.battleSettings,
    opts.settings,
    stepSec,
  )
  const pin = spellFxPinForArt(
    art,
    'effect',
    stack,
    stack.q,
    stack.r,
    pinCtx(opts),
  )
  if (!pin) {
    spellFxLogSkipped(
      opts.ability.name,
      artStem,
      spellFxUnitLabel(opts.catalog, stack.id, opts.stacks),
      'no pin',
    )
    return performance.now()
  }
  const startedMs = performance.now()
  const behind: CombatSpellBehindVisual = {
    id: nextId(),
    stackId: stack.id,
    startedMs,
    durationMs: timing.durationMs,
    displayHeightPx: h,
    frames,
    animFps: timing.fps,
    blend,
    sheetLoop: !timing.still && frames.length > 1,
    pinX: pin.x,
    pinY: pin.y,
    ...(timing.still ? { spellFxStill: true } : {}),
  }
  opts.layers.setBehind((prev) => [...prev, behind])
  const unitLabel = spellFxUnitLabel(opts.catalog, stack.id, opts.stacks)
  const fr = frames[0]
  const behindW = fr ? h * (fr.w / Math.max(1, fr.h)) : h
  spellFxLogShown(
    opts.ability.name,
    artStem,
    unitLabel,
    timing.durationMs,
    { x: pin.x, y: pin.y, widthPx: behindW, heightPx: h },
    opts.spellFxVisibility,
  )
  scheduleSpellFxEndLog({
    spellName: opts.ability.name,
    art: artStem,
    unitLabel,
    durationMs: timing.durationMs,
    isCancelled: opts.isCancelled,
  })
  return startedMs + timing.durationMs
}

async function runStep(
  step: SpellFxStep,
  stepIndex: number,
  fx: AbilityFx,
  snap: SpellFxTargetSnapshot,
  opts: RunHeroSpellPresentationOpts,
  landingAt: Map<string, number>,
  playCastSounds: boolean,
): Promise<void> {
  const kind = step.kind
  const artStem = step.art?.trim()
  if (opts.isCancelled?.()) {
    spellFxLogSkipped(
      opts.ability.name,
      artStem ?? kind,
      'step',
      'cancelled',
    )
    return
  }
  if (kind !== 'shake' && !artStem) {
    warnSpellFxStepSkipped(`step '${kind}' missing art`)
    return
  }
  const art =
    kind === 'shake' ? null : await loadSpellFxArt(artStem!)
  if (kind !== 'shake' && !art) {
    warnSpellFxStepSkipped(`missing art '${artStem}'`)
    spellFxLogSkipped(
      opts.ability.name,
      artStem ?? kind,
      'step',
      spellFxArtMissingLogLine(artStem ?? ''),
    )
    return
  }

  const resolvedSet = step.on ?? step.to
  if (resolvedSet) {
    const pts = targetPointsForStep(step, resolvedSet, snap, opts)
    spellFxLogStepResolved(
      opts.ability.name,
      stepIndex,
      kind,
      artStem ?? kind,
      resolvedSet,
      pts.length,
    )
  }

  const stagger =
    step.stagger_sec != null && step.stagger_sec >= 0
      ? step.stagger_sec
      : opts.settings.targetStaggerSec
  const scale = scalePct(step)

  if (kind === 'shake') {
    const rawSec = step.sec
    const rawPx = step.px
    let sec = rawSec ?? 0
    let px = rawPx ?? 0
    if (sec <= 0 || px <= 0) {
      if (sec <= 0) {
        sec = 0.5
      }
      if (px <= 0) {
        px = opts.settings.shakePx > 0 ? opts.settings.shakePx : 6
      }
      warnSpellFxStepSkipped(
        `shake step missing ${rawSec == null || rawSec <= 0 ? 'sec' : ''}${rawSec == null || rawSec <= 0 ? (rawPx == null || rawPx <= 0 ? ' and ' : '') : ''}${rawPx == null || rawPx <= 0 ? 'px' : ''}; using ${sec}s / ${px}px`,
      )
    }
    const startedMs = performance.now()
    opts.layers.onCameraShake(startedMs, sec, px)
    await sleepMs(sec * 1000, opts.isCancelled)
    return
  }

  if (kind === 'glow') {
    const onSet = step.on ?? 'targets'
    const targets = targetPointsForStep(step, onSet, snap, opts)
    const multiplyTint = step.tint === 'multiply'
    let i = 0
    let stepGlowEndMs = 0
    for (const pt of targets) {
      if (!pt.stackId) {
        continue
      }
      const stack = opts.stacks.find((row) => row.id === pt.stackId)
      if (!stack) {
        spellFxLogSkipped(
          opts.ability.name,
          artStem ?? 'glow',
          spellFxUnitLabel(opts.catalog, pt.stackId, opts.stacks),
          'no stack',
        )
        continue
      }
      await sleepMs(i * stagger * 1000)
      i += 1
      const h =
        unitDrawnHeight(stack, opts) *
        (opts.settings.glowSizePct / 100) *
        scale
      const pin = spellFxPinForArt(
        art,
        'glow',
        stack,
        stack.q,
        stack.r,
        pinCtx(opts),
      )
      if (!pin || !art) {
        spellFxLogSkipped(
          opts.ability.name,
          artStem ?? 'glow',
          spellFxUnitLabel(opts.catalog, stack.id, opts.stacks),
          'no pin',
        )
        continue
      }
      const tintColor = resolveBuffDebuffColor(
        step.color,
        stack,
        opts.casterSide,
      )
      const colorHex = tintColor?.startsWith('#') ? tintColor : undefined
      const { frames: glowFrames, blend } = await spellFxDisplayFrames(
        art.frames,
        colorHex,
        multiplyTint,
      )
      const timing = spellFxInPlacePlayTiming(
        art,
        opts.battleSettings,
        opts.settings,
        spellFxStepSec(step),
      )
      const startedMs = performance.now()
      const glow: CombatSpellUnitGlowVisual = {
        id: nextId(),
        stackId: stack.id,
        startedMs,
        durationMs: timing.durationMs,
        displayHeightPx: h,
        frames: glowFrames,
        animFps: timing.fps,
        blend,
        sheetLoop: !timing.still && glowFrames.length > 1,
        pinX: pin.x,
        pinY: pin.y,
        ...(timing.still ? { spellFxStill: true } : {}),
      }
      opts.layers.setGlows((prev) => [...prev, glow])
      const unitLabel = spellFxUnitLabel(opts.catalog, stack.id, opts.stacks)
      const gFr = glowFrames[0]
      const glowW = gFr ? h * (gFr.w / Math.max(1, gFr.h)) : h
      spellFxLogShown(
        opts.ability.name,
        artStem ?? 'glow',
        unitLabel,
        timing.durationMs,
        { x: pin.x, y: pin.y, widthPx: glowW, heightPx: h },
        opts.spellFxVisibility,
      )
      scheduleSpellFxEndLog({
        spellName: opts.ability.name,
        art: artStem ?? 'glow',
        unitLabel,
        durationMs: timing.durationMs,
        isCancelled: opts.isCancelled,
      })
      const endMs = startedMs + timing.durationMs
      stepGlowEndMs = Math.max(stepGlowEndMs, endMs)
      noteStackLanding(landingAt, stack.id, endMs, 'step', opts)
    }
    if (stepGlowEndMs > performance.now()) {
      await sleepMs(stepGlowEndMs - performance.now(), opts.isCancelled)
    }
    return
  }

  const onTargets = targetPointsForStep(step, step.on, snap, opts)
  const toTargets = targetPointsForStep(step, step.to, snap, opts)
  const flightBoltPerDamageHit =
    kind === 'flight' || kind === 'bolt'
  const useAimHexFlights =
    (kind === 'flight' || kind === 'bolt') &&
    step.to === 'aim_points' &&
    toTargets.length > 0
  const perHitPoints =
    flightBoltPerDamageHit && !useAimHexFlights
      ? spellFxPointsForStackIds(
          snap,
          snap.damage_hits,
          opts.stacks,
          opts.beforeBattle.stacks,
        )
      : []
  let points =
    kind === 'flight' || kind === 'bolt'
      ? useAimHexFlights
        ? toTargets
        : perHitPoints.length > 0
          ? perHitPoints
          : toTargets.length > 0
            ? toTargets
            : onTargets
      : onTargets.length > 0
        ? onTargets
        : toTargets

  if (
    (kind === 'flight' || kind === 'bolt') &&
    points.length === 0 &&
    step.to === 'targets'
  ) {
    const aimPt = targetPointsForStep(step, 'aim', snap, opts)[0]
    if (aimPt) {
      points = [
        {
          ...aimPt,
          stackId:
            aimPt.stackId ??
            (opts.aim.targetId && opts.aim.targetId !== ''
              ? opts.aim.targetId
              : undefined),
        },
      ]
    }
  }

  if (points.length === 0) {
    spellFxLogSkipped(
      opts.ability.name,
      artStem ?? kind,
      'step',
      'no target points',
    )
    return
  }

  if (kind === 'ground') {
    const groundSet =
      onTargets.length > 0 ? step.on : step.to
    if (!groundSet || !art) {
      return
    }
    let i = 0
    let stepEndMs = 0
    const frame0 = art.frames[0]
    for (const pt of points) {
      await sleepMs(i * stagger * 1000)
      i += 1
      const stack = pt.stackId
        ? opts.stacks.find((row) => row.id === pt.stackId)
        : null
      const stackOnHex =
        stack && stack.q === pt.q && stack.r === pt.r ? stack : null
      const at = spellFxPinForArt(
        art,
        'ground',
        stackOnHex,
        pt.q,
        pt.r,
        pinCtx(opts),
      )
      if (!at || !frame0) {
        spellFxLogSkipped(
          opts.ability.name,
          artStem ?? 'ground',
          spellFxUnitLabel(opts.catalog, pt.stackId, opts.stacks),
          'no placement',
        )
        continue
      }
      const caster = casterHeroForSpellFx(opts)
      const widthHex = spellGroundWidthHexSpan(
        groundSet,
        pt,
        opts.ability,
        opts.catalog,
        caster,
        opts.stacks,
        opts.casterStackId,
      )
      const stepScale = stepScalePercent(step)
      const displayH = spellGroundDisplayHeightPx(
        widthHex,
        opts.hexPx,
        opts.settings.groundSizePct,
        stepScale,
        frame0,
      )
      const displayW = displayH * (frame0.w / Math.max(1, frame0.h))
      const areaRadius =
        groundSet === 'aim' || groundSet === 'aim_points'
          ? abilitySpellAreaRadius(opts.catalog, opts.ability, caster)
          : null
      appendBattleAnimCombatLog(
        `[Dev] [G22-43] ground ring size: ability=${opts.ability.name} targetSet=${groundSet} radius=${areaRadius} hexSpan=${widthHex} hexPx=${opts.hexPx} spell_ground_size_pct=${opts.settings.groundSizePct} step.scale_pct=${step.scale_pct ?? '(none)'} stepScalePct=${stepScale} art=${frame0.w}×${frame0.h} displayW=${displayW.toFixed(1)} displayH=${displayH.toFixed(1)}`,
      )
      const tint = resolveBuffDebuffColor(
        step.color,
        stack ?? undefined,
        opts.casterSide,
      )
      const colorHex = tint?.startsWith('#') ? tint : undefined
      const multiplyTint = step.tint === 'multiply'
      const endMs = await pushGroundRing(
        opts,
        art,
        at.x,
        at.y,
        displayH,
        colorHex,
        multiplyTint,
        {
          artStem: artStem ?? 'ground',
          stackId: pt.stackId,
          stepSec: spellFxStepSec(step),
        },
      )
      stepEndMs = Math.max(stepEndMs, endMs)
      if (pt.stackId) {
        noteStackLanding(landingAt, pt.stackId, endMs, 'step', opts)
      }
      if (groundSet === 'cleared') {
        const key = `${pt.q},${pt.r}`
        const stackId =
          pt.stackId ?? snap.cleared_stack_at[key] ?? undefined
        opts.onRevealClearedHex?.(key, stackId)
      } else if (groundSet === 'aim') {
        opts.onRevealAllClearedHexes?.()
      }
    }
    if (stepEndMs > performance.now()) {
      await sleepMs(stepEndMs - performance.now(), opts.isCancelled)
    }
    return
  }

  if (kind === 'effect') {
    let i = 0
    let stepEndMs = 0
    for (const pt of points) {
      await sleepMs(i * stagger * 1000)
      i += 1
      const stack = pt.stackId
        ? opts.stacks.find((row) => row.id === pt.stackId)
        : null
      const stackOnHex =
        stack && stack.q === pt.q && stack.r === pt.r ? stack : null
      const at = spellFxPinForArt(
        art,
        kind,
        stackOnHex,
        pt.q,
        pt.r,
        pinCtx(opts),
      )
      if (!at || !art) {
        spellFxLogSkipped(
          opts.ability.name,
          artStem ?? kind,
          spellFxUnitLabel(opts.catalog, pt.stackId, opts.stacks),
          'no placement',
        )
        continue
      }
      const displayH = stack
        ? unitDrawnHeight(stack, opts) *
          (opts.settings.glowSizePct / 100) *
          scale
        : opts.hexPx
      const tint = resolveBuffDebuffColor(
        step.color,
        stack ?? undefined,
        opts.casterSide,
      )
      const colorHex = tint?.startsWith('#') ? tint : undefined
      const multiplyTint = step.tint === 'multiply'
      if (step.behind && stack) {
        const endMs = await pushBehindEffect(
          opts,
          stack,
          art,
          artStem ?? 'effect',
          colorHex,
          multiplyTint,
          scale,
          spellFxStepSec(step),
        )
        stepEndMs = Math.max(stepEndMs, endMs)
        if (pt.stackId) {
          noteStackLanding(landingAt, pt.stackId, endMs, 'step', opts)
        }
        continue
      }
      const endMs = await pushImpact(
        opts,
        art,
        at.x,
        at.y,
        displayH,
        colorHex,
        multiplyTint,
        {
          artStem: artStem ?? kind,
          stackId: pt.stackId,
          spellFx: true,
          stepSec: spellFxStepSec(step),
        },
      )
      stepEndMs = Math.max(stepEndMs, endMs)
      if (pt.stackId) {
        noteStackLanding(landingAt, pt.stackId, endMs, 'step', opts)
      }
    }
    if (stepEndMs > performance.now()) {
      await sleepMs(stepEndMs - performance.now(), opts.isCancelled)
    }
    return
  }

  if (kind === 'flight' || kind === 'bolt') {
    const fromSet = step.from ?? 'hero'
    const casterStack = opts.stacks.find((row) => row.id === opts.casterStackId)
    const travelMoves =
      fromSet === 'enemies_hit' &&
      step.to === 'friends_healed' &&
      snap.enemies_hit.length > 0 &&
      snap.friends_healed.length > 0
    let travelStarted = false
    const travelColorHex = step.color?.startsWith('#') ? step.color : undefined
    const travelMultiply = step.tint === 'multiply'
    let travelFrames = art?.frames ?? []
    let travelBlend: SpellFxBlendMode = 'normal'
    if (art && travelColorHex) {
      const prepped = await spellFxDisplayFrames(
        art.frames,
        travelColorHex,
        travelMultiply,
      )
      travelFrames = prepped.frames
      travelBlend = prepped.blend
    }
    let i = 0
    let damageHitIndex = 0
    const perDamageHitLandings =
      (opts.damageHitBundles?.length ?? 0) > 0 &&
      snap.damage_hits.length > 0 &&
      (opts.damageHitBundles?.length ?? 0) === snap.damage_hits.length &&
      perHitPoints.length === snap.damage_hits.length
    const runHop = async (
      fromPt: { x: number; y: number },
      toPt: { x: number; y: number },
      targetStackId?: string,
      thicknessScale = 1,
      fromLabel = 'hex',
      toLabel?: string,
      landHex?: { q: number; r: number },
      assignedHit?: { bundle?: HitDisplayBundle },
    ) => {
      const landingBundle = perDamageHitLandings
        ? assignedHit?.bundle ??
          spellFxDamageBundleAt(
            damageHitIndex,
            snap.damage_hits,
            opts.damageHitBundles,
          )
        : undefined
      const landingStackId = perDamageHitLandings
        ? assignedHit
          ? targetStackId
          : (snap.damage_hits[damageHitIndex] ?? targetStackId)
        : targetStackId
      if (perDamageHitLandings && !assignedHit) {
        damageHitIndex += 1
      }
      if (
        playCastSounds &&
        !travelStarted &&
        fx.sounds?.travel
      ) {
        travelStarted = true
        void beginSpellFxTravelLoop(fx.sounds.travel)
      }
      const dur = projectileDurationMs(
        fromPt.x,
        fromPt.y,
        toPt.x,
        toPt.y,
        opts.hexPx,
        opts.battleSettings.projectileHexPerSec,
      )
      const startedMs = performance.now()
      let flightProjId: string | null = null
      if (kind === 'flight' && art) {
        const fr = art.frames[0]
        const frameW = fr?.w ?? fr?.rect.w ?? art.restHeight
        const frameH = fr?.h ?? fr?.rect.h ?? art.restHeight
        const flightSize = spellFlightDisplaySizePx(
          opts.catalog,
          opts.hexPx,
          stepScalePercent(step),
          frameW,
          frameH,
        )
        flightProjId = nextId()
        const proj: CombatProjectileVisual = {
          id: flightProjId,
          fromX: fromPt.x,
          fromY: fromPt.y,
          toX: toPt.x,
          toY: toPt.y,
          startedMs,
          durationMs: dur,
          displayWidthPx: flightSize.displayWidthPx,
          displayHeightPx: flightSize.displayHeightPx,
          flipY: false,
          staticUrl: null,
          sheetFrames: travelFrames.length > 0 ? travelFrames : null,
          sheetLoop: false,
          animFps: battleUnitSheetFps(opts.battleSettings, 'Hit'),
          spellFx: true,
          blend: travelBlend,
        }
        opts.layers.setProjectiles((prev) => [...prev, proj])
        const flightLabel = spellFxUnitLabel(
          opts.catalog,
          targetStackId,
          opts.stacks,
        )
        spellFxLogShown(
          opts.ability.name,
          artStem ?? 'flight',
          flightLabel,
          dur,
          {
            x: fromPt.x,
            y: fromPt.y,
            widthPx: flightSize.displayWidthPx,
            heightPx: flightSize.displayHeightPx,
          },
          opts.spellFxVisibility,
        )
        if (step.reveal_ground === 'trail' && opts.spellPlacedTrailKeys?.length) {
          const trail = opts.spellPlacedTrailKeys
          const hexPts = trail
            .map((key) => {
              const parts = key.split(',')
              const q = Number(parts[0])
              const r = Number(parts[1])
              if (!Number.isFinite(q) || !Number.isFinite(r)) {
                return null
              }
              const pt = hexPoint(q, r, opts, false)
              return pt ? { key, pt } : null
            })
            .filter((row): row is { key: string; pt: { x: number; y: number } } => row != null)
          let revealed = 0
          const started = startedMs
          while (true) {
            if (opts.isCancelled?.()) {
              break
            }
            const now = performance.now()
            const t =
              dur <= 0 ? 1 : Math.min(1, (now - started) / dur)
            const x = fromPt.x + (toPt.x - fromPt.x) * t
            const y = fromPt.y + (toPt.y - fromPt.y) * t
            while (revealed < hexPts.length) {
              const row = hexPts[revealed]!
              const need = lineParamForPoint(fromPt, toPt, row.pt)
              if (t + 0.02 >= need) {
                opts.onRevealGroundHex?.(row.key)
                revealed += 1
              } else {
                break
              }
            }
            void x
            void y
            if (t >= 1) {
              break
            }
            await sleepMs(16)
          }
          while (revealed < hexPts.length) {
            opts.onRevealGroundHex?.(hexPts[revealed]!.key)
            revealed += 1
          }
        }
      } else if (kind === 'bolt' && art && art.frames[0]) {
        const holdMs = opts.settings.boltHoldSec * 1000
        const fadeMs = 220
        const thicknessPx = art.restHeight * scale * thicknessScale
        const boltLen = Math.max(
          Math.hypot(toPt.x - fromPt.x, toPt.y - fromPt.y),
          thicknessPx,
        )
        const bolt: CombatSpellBoltVisual = {
          id: nextId(),
          fromX: fromPt.x,
          fromY: fromPt.y,
          toX: toPt.x,
          toY: toPt.y,
          startedMs,
          holdMs,
          fadeMs,
          thicknessPx,
          staticUrl: travelFrames[0]!.atlasUrl,
          frame: travelFrames[0]!,
          blend: travelBlend,
        }
        opts.layers.setBolts((prev) => [...prev, bolt])
        const hopFrom = fromLabel
        const hopTo =
          toLabel ?? spellFxHopLabel(opts, targetStackId)
        const boltLifeMs = holdMs + fadeMs
        spellFxLogBoltShown(
          opts.ability.name,
          artStem ?? 'bolt',
          hopFrom,
          hopTo,
          boltLifeMs,
          {
            x: (fromPt.x + toPt.x) / 2,
            y: (fromPt.y + toPt.y) / 2,
            widthPx: boltLen,
            heightPx: thicknessPx,
          },
          opts.spellFxVisibility,
        )
        const boltArt = artStem ?? 'bolt'
        const boltSpell = opts.ability.name
        const boltEndAt = performance.now() + boltLifeMs
        void (async () => {
          const wait = Math.max(0, boltEndAt - performance.now())
          if (wait > 0) {
            await sleepMs(wait)
          }
          if (opts.isCancelled?.()) {
            spellFxLogSkipped(
              boltSpell,
              boltArt,
              `${hopFrom} → ${hopTo}`,
              'cancelled',
            )
            return
          }
          spellFxLogBoltEnded(boltSpell, boltArt, hopFrom, hopTo)
        })()
      }
      if (!(kind === 'flight' && step.reveal_ground === 'trail')) {
        await sleepMs(
          kind === 'bolt' ? opts.settings.boltHoldSec * 1000 : dur,
          opts.isCancelled,
        )
      }
      const landMs = performance.now()
      if (flightProjId) {
        opts.layers.setProjectiles((prev) =>
          prev.filter((row) => row.id !== flightProjId),
        )
        spellFxLogEnded(
          opts.ability.name,
          artStem ?? 'flight',
          spellFxUnitLabel(opts.catalog, targetStackId, opts.stacks),
        )
      }
      if (landingStackId) {
        noteStackLanding(
          landingAt,
          landingStackId,
          landMs,
          'impact',
          opts,
          landingBundle,
        )
      }
      if (step.impact?.trim()) {
        const impactArt = await loadSpellFxArt(step.impact.trim())
        const impactH = spellFxImpactDisplayHeightPx(
          opts.catalog,
          opts.hexPx,
          stepScalePercent(step),
        )
        if (impactArt && impactH != null) {
          void playSpellFxSoundOnce(fx.sounds?.impact ?? null)
          await pushImpact(
            opts,
            impactArt,
            toPt.x,
            toPt.y,
            impactH,
            undefined,
            false,
            {
              artStem: step.impact.trim(),
              stackId: targetStackId,
              spellFx: true,
            stepSec: spellFxStepSec(step),
          },
        )
        }
      }
      if (landHex && step.reveal_ground !== 'trail') {
        opts.onRevealGroundHex?.(occupancyKey(landHex.q, landHex.r))
      }
    }

    if (step.chain && kind === 'bolt' && points.length > 0) {
      let fromPt =
        fromSet === 'sky'
          ? skyPoint(hexPoint(points[0]!.q, points[0]!.r, opts, false)?.x ?? 0, opts.visibleFieldTopY)
          : casterStack
            ? unitMidBody(casterStack, opts) ??
              hexPoint(snap.hero.q, snap.hero.r, opts, false)
            : hexPoint(snap.hero.q, snap.hero.r, opts, false)
      if (!fromPt) {
        return
      }
      const shrink = (step.chain_shrink_pct ?? 0) / 100
      let hop = 0
      let hopFromLabel =
        fromSet === 'sky' ? 'sky' : spellFxHopLabel(opts, opts.casterStackId)
      for (const pt of points) {
        hop += 1
        const to =
          pt.stackId
            ? unitMidBody(
                opts.stacks.find((s) => s.id === pt.stackId)!,
                opts,
              ) ?? hexPoint(pt.q, pt.r, opts, false)
            : hexPoint(pt.q, pt.r, opts, false)
        if (!to) {
          continue
        }
        const hopToLabel = spellFxHopLabel(opts, pt.stackId)
        const thicknessScale = Math.pow(Math.max(0, 1 - shrink), hop - 1)
        const hopHitIndex = damageHitIndex
        let scheduledBundle: HitDisplayBundle | undefined
        if (perDamageHitLandings) {
          scheduledBundle = spellFxDamageBundleAt(
            hopHitIndex,
            snap.damage_hits,
            opts.damageHitBundles,
          )
          damageHitIndex += 1
        }
        const hopStackId =
          perDamageHitLandings && snap.damage_hits[hopHitIndex]
            ? snap.damage_hits[hopHitIndex]!
            : pt.stackId
        await runHop(
          fromPt,
          to,
          hopStackId,
          thicknessScale,
          hopFromLabel,
          hopToLabel,
          { q: pt.q, r: pt.r },
          perDamageHitLandings ? { bundle: scheduledBundle } : undefined,
        )
        fromPt = to
        hopFromLabel = hopToLabel
      }
      endSpellFxTravelLoop()
      return
    }

    const hopJobs: Promise<void>[] = []
    for (const pt of points) {
      const flightIndex = i
      i += 1
      let fromPt: { x: number; y: number } | null = null
      if (travelMoves) {
        const enemyId =
          snap.enemies_hit[flightIndex % snap.enemies_hit.length]
        const enemy = opts.stacks.find((row) => row.id === enemyId)
        fromPt = enemy ? unitMidBody(enemy, opts) : null
      } else if (fromSet === 'sky') {
        const toe = pt.stackId
          ? unitMidBody(
              opts.stacks.find((s) => s.id === pt.stackId)!,
              opts,
            ) ?? hexPoint(pt.q, pt.r, opts, false)
          : hexPoint(pt.q, pt.r, opts, false)
        fromPt = toe ? skyPoint(toe.x, opts.visibleFieldTopY) : null
      } else if (fromSet === 'enemies_hit') {
        const enemy = opts.stacks.find(
          (row) => row.id === snap.enemies_hit[0],
        )
        fromPt = enemy ? unitMidBody(enemy, opts) : null
      } else {
        fromPt = casterStack
          ? unitMidBody(casterStack, opts) ??
            hexPoint(snap.hero.q, snap.hero.r, opts, false)
          : hexPoint(snap.hero.q, snap.hero.r, opts, false)
      }
      let toPt = pt.stackId
        ? unitMidBody(
            opts.stacks.find((s) => s.id === pt.stackId)!,
            opts,
          ) ?? hexPoint(pt.q, pt.r, opts, false)
        : hexPoint(pt.q, pt.r, opts, false)
      if (!fromPt || !toPt) {
        spellFxLogSkipped(
          opts.ability.name,
          artStem ?? 'flight',
          spellFxHopLabel(opts, pt.stackId),
          'no flight pin',
        )
        continue
      }
      if (step.low) {
        const targetFoot = footForSpellFxPoint(pt, opts)
        if (targetFoot) {
          toPt = { x: targetFoot.x, y: targetFoot.y }
        }
        if (fromSet === 'hero') {
          const casterFoot = casterStack
            ? unitFoot(casterStack, opts)
            : hexPoint(snap.hero.q, snap.hero.r, opts, true)
          if (casterFoot) {
            fromPt = { x: casterFoot.x, y: casterFoot.y }
          }
        }
        appendBattleAnimCombatLog(
          `Spell fx low flight: ${opts.ability.name} start (${Math.round(fromPt.x)}, ${Math.round(fromPt.y)})${fromSet === 'hero' ? ' hero foot' : ` from ${fromSet}`} → end (${Math.round(toPt.x)}, ${Math.round(toPt.y)}) target foot`,
        )
      }
      const hopFrom = { x: fromPt.x, y: fromPt.y }
      const hopTo = { x: toPt.x, y: toPt.y }
      const hopFromLabel =
        fromSet === 'sky' ? 'sky' : spellFxHopLabel(opts, opts.casterStackId)
      const hopToLabel = spellFxHopLabel(opts, pt.stackId)
      const landHex = { q: pt.q, r: pt.r }
      const startDelayMs = flightIndex * stagger * 1000
      const hopHitIndex = damageHitIndex
      let scheduledBundle: HitDisplayBundle | undefined
      if (perDamageHitLandings) {
        scheduledBundle = spellFxDamageBundleAt(
          hopHitIndex,
          snap.damage_hits,
          opts.damageHitBundles,
        )
        damageHitIndex += 1
      }
      const hopStackId =
        perDamageHitLandings && snap.damage_hits[hopHitIndex]
          ? snap.damage_hits[hopHitIndex]!
          : pt.stackId
      hopJobs.push(
        (async () => {
          if (startDelayMs > 0) {
            await sleepMs(startDelayMs, opts.isCancelled)
          }
          if (opts.isCancelled?.()) {
            spellFxLogSkipped(
              opts.ability.name,
              artStem ?? 'flight',
              hopToLabel,
              'cancelled',
            )
            return
          }
          await runHop(
            hopFrom,
            hopTo,
            hopStackId,
            1,
            hopFromLabel,
            hopToLabel,
            landHex,
            perDamageHitLandings ? { bundle: scheduledBundle } : undefined,
          )
        })(),
      )
    }
    if (hopJobs.length === 0) {
      spellFxLogSkipped(
        opts.ability.name,
        artStem ?? kind,
        'step',
        'no flight hops',
      )
    }
    if (perDamageHitLandings) {
      for (const job of hopJobs) {
        await job
      }
    } else {
      await Promise.all(hopJobs)
    }
    if (
      hopJobs.length > 0 &&
      points.length === 1 &&
      step.reveal_ground !== 'trail'
    ) {
      opts.onRevealAllGroundHexes?.()
    }
    if (travelStarted) {
      endSpellFxTravelLoop()
    }
  }
}

export async function runSpellFxWhenSteps(
  ability: AbilityRow,
  when: 'trigger' | 'tick',
  snap: SpellFxTargetSnapshot,
  opts: RunHeroSpellPresentationOpts,
  landingAt: Map<string, number>,
): Promise<void> {
  const fx = ability.fx
  if (!fx) {
    return
  }
  const steps = (fx.steps ?? []).filter((row) => (row.when ?? 'cast') === when)
  for (let i = 0; i < steps.length; i += 1) {
    await runStep(
      steps[i]!,
      i + 1,
      fx,
      snap,
      { ...opts, ability },
      landingAt,
      false,
    )
  }
}

export async function runSpellFxMoment(
  moment: SpellFxMoment,
  catalog: ReferenceCatalog,
  opts: RunHeroSpellPresentationOpts,
  landingAt: Map<string, number>,
): Promise<void> {
  try {
    const ability = catalog.ability.find((row) => row.id === moment.abilityId)
    if (!ability?.fx) {
      return
    }
    const snap = mergeSpellFxSnapshot(moment.snapshot, opts.aim)
    await runSpellFxWhenSteps(
      ability,
      moment.when,
      snap,
      { ...opts, ability },
      landingAt,
    )
  if (moment.abilityId === GUARDIAN_ANGEL_ABILITY_ID) {
    const stackId =
      moment.syncStackId ?? moment.snapshot.saved?.[0] ?? null
    const label = spellFxUnitLabel(
      opts.catalog,
      stackId ?? undefined,
      opts.stacks,
    )
    appendBattleAnimCombatLog(`Guardian Angel saves ${label}`)
  }
  } catch (err) {
    const detail =
      err instanceof Error ? err.message : String(err ?? 'unknown')
    warnSpellFxStepSkipped(`moment ability ${moment.abilityId} (${detail})`)
  }
}

export async function runHeroSpellFxTimeline(
  opts: RunHeroSpellPresentationOpts,
): Promise<Map<string, number>> {
  const landingAt = new Map<string, number>()
  try {
    return await runHeroSpellFxTimelineInner(opts, landingAt)
  } catch (err) {
    const detail =
      err instanceof Error ? err.message : String(err ?? 'unknown')
    warnSpellFxStepSkipped(
      `cast timeline "${opts.ability.name}" (${detail})`,
    )
    return landingAt
  }
}

async function runHeroSpellFxTimelineInner(
  opts: RunHeroSpellPresentationOpts,
  landingAt: Map<string, number>,
): Promise<Map<string, number>> {
  const fx = opts.ability.fx
  if (!fx) {
    return landingAt
  }
  const bundles = heroCastHitBundles(opts.resolved)
  const snap = buildSpellFxTargetSnapshot({
    before: opts.beforeBattle,
    after: opts.resolved.battle,
    casterSide: opts.casterSide,
    casterStackId: opts.casterStackId,
    aim: opts.aim,
    aimTargetStackId: opts.aim.targetId ?? null,
    bundles,
    appearSlots: opts.resolved.appears,
    catalog: opts.catalog,
    spellAimHexes: opts.resolved.spellAimHexes,
  })
  const orderedDamage = spellFxOrderedDamageHits(
    bundles,
    opts.casterSide,
    opts.beforeBattle.stacks,
    opts.resolved.battle.stacks,
  )
  const fxOpts: RunHeroSpellPresentationOpts = {
    ...opts,
    damageHitBundles: orderedDamage.eventBundles,
  }
  const castFile = fx.sounds?.cast ?? null
  const castPlayed = await playSpellFxSoundOnce(castFile)
  spellFxLogSound(
    opts.ability.name,
    'cast',
    castFile?.trim() || '(none)',
    castPlayed != null,
  )

  let cueLeadMs = 0
  if (fx.cue?.trim()) {
    const cueStem = fx.cue.trim()
    spellFxLogCue(opts.ability.name, cueStem)
    const cueArt = await loadSpellFxArt(cueStem)
    if (cueArt) {
      const cueMs = spellFxArtPlayDurationMs(
        cueArt,
        opts.battleSettings,
        opts.settings,
      )
      cueLeadMs = (opts.settings.cueLeadPct / 100) * cueMs
      const casterStack = opts.stacks.find(
        (row) => row.id === opts.casterStackId,
      )
      if (casterStack) {
        const cuePlace = heroCastCuePlacement(
          casterStack,
          opts.casterSide,
          pinCtx(opts),
        )
        if (cuePlace) {
          await pushImpact(
            opts,
            cueArt,
            cuePlace.x,
            cuePlace.y,
            cuePlace.footprintWidthPx,
            fx.cue_color?.startsWith('#') ? fx.cue_color : undefined,
            false,
          )
        }
      }
    }
  }

  if (cueLeadMs > 0) {
    await sleepMs(cueLeadMs)
  }

  const castSteps = (fx.steps ?? []).filter(
    (row) => (row.when ?? 'cast') === 'cast',
  )
  for (let i = 0; i < castSteps.length; i += 1) {
    try {
      await runStep(castSteps[i]!, i + 1, fx, snap, fxOpts, landingAt, true)
    } catch (err) {
      const detail =
        err instanceof Error ? err.message : String(err ?? 'unknown')
      spellFxLogSkipped(
        opts.ability.name,
        castSteps[i]?.art?.trim() ?? castSteps[i]?.kind ?? 'step',
        `step ${i + 1}`,
        detail,
      )
    }
  }

  return landingAt
}

export function spellFxBundlesForTarget(
  bundles: HitDisplayBundle[],
  stackId: string,
): HitDisplayBundle[] {
  return bundles.filter((row) => row.targetId === stackId)
}

export function abilityUsesSpellFxVisuals(ability: AbilityRow): boolean {
  return abilityHasSpellFx(ability)
}

/** Deferred trigger/tick moments (Guardian Angel save, etc.). */
export async function presentCombatSpellFxMoments(
  moments: SpellFxMoment[] | undefined,
  opts: Omit<RunHeroSpellPresentationOpts, 'ability' | 'resolved' | 'onPresentBundles'> & {
    beforeBattle: CombatBattle
    afterBattle: CombatBattle
    isCancelled?: () => boolean
  },
): Promise<void> {
  if (!moments?.length) {
    return
  }
  const landingAt = new Map<string, number>()
  for (const moment of moments) {
    if (opts.isCancelled?.()) {
      return
    }
    const stackId = moment.syncStackId ?? moment.snapshot.saved?.[0]
    const stack =
      opts.stacks.find((row) => row.id === stackId) ??
      opts.afterBattle.stacks.find((row) => row.id === stackId)
    const aim = stack
      ? { q: stack.q, r: stack.r, targetId: stack.id }
      : { ...opts.aim, targetId: stackId ?? null }
    const ability = opts.catalog.ability.find((row) => row.id === moment.abilityId)
    if (!ability?.fx) {
      continue
    }
    const resolvedStub = {
      battle: opts.afterBattle,
      log: { lines: [] as string[] },
      flashes: [],
    } as AbilityResolve
    await runSpellFxMoment(
      moment,
      opts.catalog,
      {
        ...opts,
        ability,
        resolved: resolvedStub,
        beforeBattle: opts.beforeBattle,
        aim,
        onPresentBundles: async () => {},
        isCancelled: opts.isCancelled,
      },
      landingAt,
    )
  }
}

export async function presentSpellBundlesStaggered(
  bundles: HitDisplayBundle[],
  landingAt: Map<string, number>,
  originMs: number,
  onPresent: (bundles: HitDisplayBundle[]) => Promise<void>,
  moments?: SpellFxMoment[],
  onMoment?: (moment: SpellFxMoment) => Promise<void>,
): Promise<void> {
  const byTarget = new Map<string, HitDisplayBundle[]>()
  for (const bundle of bundles) {
    const list = byTarget.get(bundle.targetId) ?? []
    list.push(bundle)
    byTarget.set(bundle.targetId, list)
  }
  const momentsByStack = new Map<string, SpellFxMoment[]>()
  const looseMoments: SpellFxMoment[] = []
  for (const moment of moments ?? []) {
    if (moment.syncStackId) {
      const list = momentsByStack.get(moment.syncStackId) ?? []
      list.push(moment)
      momentsByStack.set(moment.syncStackId, list)
    } else {
      looseMoments.push(moment)
    }
  }
  const waits: Promise<void>[] = []
  for (const [stackId, group] of byTarget) {
    const at = landingAt.get(stackId) ?? originMs
    const delay = Math.max(0, at - performance.now())
    waits.push(
      (async () => {
        if (delay > 0) {
          await sleepMs(delay)
        }
        await onPresent(group)
        for (const moment of momentsByStack.get(stackId) ?? []) {
          await onMoment?.(moment)
        }
      })(),
    )
  }
  if (byTarget.size === 0 && bundles.length > 0) {
    await onPresent(bundles)
  } else {
    await Promise.all(waits)
  }
  for (const moment of looseMoments) {
    await onMoment?.(moment)
  }
}