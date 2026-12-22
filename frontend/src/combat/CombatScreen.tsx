import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { flushSync } from 'react-dom'
import { Application, Container, Graphics, Sprite } from 'pixi.js'
import type { Hex } from 'honeycomb-grid'
import { clientPointInElement } from '../layout/clientPointer'
import {
  clampBoxInRect,
  gameWindowTipInnerRect,
} from '../layout/gameWindowTips'
import {
  ATTACKER_COL,
  ATTACKER_HERO_COL,
  COMBAT_COLUMNS,
  COMBAT_HEX_SIZE,
  COMBAT_ROWS,
  DEFENDER_COL,
  DEFENDER_HERO_COL,
  HERO_ROW,
  armySlotRow,
  combatGridRow,
  combatEncounterSeed,
  combatTileAt,
  combatTileIsDisplayFrame,
  combatTilesFromHexField,
  createCombatHexGrid,
  generateCombatHexTerrainField,
  hexFloorAnchor,
  siegeMoatColForRow,
} from './battlefield'
import {
  generateNavalCombatTiles,
  isNavalBoatWaterWedge,
  navalCellsFromGrid,
  navalDeploymentColumns,
  navalFallbackFill,
  navalLandSides,
  navalShipSides,
  navalWaterColumns,
  type NavalLayoutKind,
} from './naval'
import { ensureValidDeployments } from './deploySafety'
import {
  applyBattleStartPlacement,
  battleStartDisplayMarkers,
} from './battleStartPlacement'
import { seedBattlePropsFromWorld } from './battleProps'
import {
  paintCombatBattlefieldProps,
  resetCombatBattlefieldPropPaintLog,
  type CombatBattlefieldPropPaintCtx,
} from './battlefieldPropsPaint'
import {
  addChunkMaskedTerrain,
  addMaskedTerrainHex,
  addMaskedTerrainWedge,
  buildTerrainChunkDecors,
  loadHexTerrainTextures,
  loadTextureUrl,
} from '../hex/terrainTextures'
import { parseCssHexColor, wedgesForHex } from '../hex/terrainTransition'
import { terrainFillColor } from '../hex/world'
import { setNavalMaskDebugState } from './navalMaskDebugBridge'
import { formatMp } from '../hex/hero'
import {
  battleAnimSettings,
  battleHeroMountFootprint,
  battleIdleSettings,
  battleMoveSecPerHexForUnit,
  ensureBattleAnimConfigWarnings,
  ensureBattleIdleConfigWarnings,
  ensureBattleHitConfigWarnings,
} from './battleAnimConfig'
import {
  preloadBattleUnitSheetsForBattleOpening,
  BATTLE_OPENING_SHEET_PRELOAD_MS,
  flushBattleSheetLoadFailuresToLog,
  reportBattleUnitTypeStatic,
  resetBattleUnitSheetSessionWarnings,
  unitBattleSpriteStem,
  type BattleUnitSheetSet,
} from './battleUnitSheet'
import { preloadStandPictureLayouts } from './standPictureFoot'
import { resetBattleUnitSoundWarnings } from './battleUnitSound'
import {
  ensureAdvFallbackGlowWarning,
  resetAdvancedBorrowSessionLog,
} from '../town/unitArtFallback'
import {
  battleOpenPhase,
  logBattleOpenPhase,
} from './battleOpenTiming'
import {
  preloadSpellFxArt,
  spellFxStemsForCombatHeroes,
} from './spellFxArt'
import {
  ensureSpellFxAnimConfigWarnings,
  spellFxSettings,
} from './spellFxConfig'
import {
  abilityUsesSpellFxVisuals,
  presentCombatSpellFxMoments,
  presentSpellBundlesStaggered,
  runHeroSpellFxTimeline,
} from './spellFxPresentation'
import {
  combatVisibleFieldTopY,
} from './combatFieldViewport'
import { spellFxVisibilityCtxFromField } from './spellFxCombatLog'
import { GUARDIAN_ANGEL_ABILITY_ID, type SpellFxMoment } from './spellFxMoments'
import { spellFxUnitLabel } from './spellFxCombatLog'
import { groundEffectDepthSortsWithUnits } from './groundEffectCatalogResolve'
import { resetUnitCorpsePictureSessionCache } from '../town/unitCorpsePicture'
import { cutMountMoveSound } from '../audio/heroMountMoveSound'
import {
  CombatBattleBattlefieldFxLayer,
  CombatBattleCorpseLayer,
  CombatBattleDieFxLayer,
  CombatBattleLivingSpritesLayer,
  CombatBattleSpellBoltLayer,
  CombatBattleSpellGroundLayer,
} from './CombatBattleAnimLayer'
import {
  appendBattleAnimCombatLog,
  setBattleAnimLogSink,
} from './battleAnimLogBridge'
import {
  CombatFctLayer,
  createCombatFctSink,
  loadCombatFctConfig,
  type CombatFctSink,
} from './CombatFctLayer'
import { collectResolvedHitBundles } from './combatDisplayEvent'
import { emitCombatDisplay } from './combatDisplayEmit'
import { buildStackIconLineSnaps } from './iconLineBattlePaint'
import { iconLineLayout } from './iconLineConfig'
import { clearBattleFieldOverlayChrome } from './battleEndPresentation'
import {
  buildHeroCastDisplayHold,
  collectHeroCastAffectedStackIds,
  collectSpellBuffIconHoldStackIds,
  heroCastBeatLinkedAppears,
  heroCastDisplayForCoverHandoff,
  heroCastHitBundles,
  releaseHeroCastStacksOnDisplay,
  stackIdsFromHitBundles,
} from './heroCastDisplayHold'
import { runPushSlidePresentations } from './pushSlidePresentation'
import {
  logPushSlideFinishHeroCastMeta,
  logPushSlideQueued,
  logPushSlideSkipped,
} from './pushSlideDevLog'
import { syncIconLineFromDisplayStacks } from './iconLineRegistry'
import { devToolsEnabled, loadPlayerSettings } from '../settings/playerSettings'
import {
  armBattleStallWatch,
  disarmBattleTurnWatch,
  noteBattleMoving,
} from './battleHangWatchdog'
import {
  stackHiddenBeforeAppear,
  stackInAppearMotion,
} from './battleAppear'
import {
  appearRiseBodyHeightPx,
  appearRiseFootClipStyle,
  resolveAppearPaintTransform,
} from './combatAppearPaint'
import {
  preloadUnitRainStills,
  resetUnitRainStillSessionCache,
} from './battleUnitRainStill'
import {
  beatAppearStackIds,
  buildBeatStartTimes,
  filterFlashesForHiddenAppears,
  runMidBattleAppearPresentation,
  setAppearPaintPlaceholders,
  stacksHiddenForAppearPaint,
  type MidBattleAppearPaint,
} from './battleAppearPresentation'
import { CombatBattlefieldShakeWrap } from './CombatBattlefieldShakeWrap'
import type { CameraShakeSpec } from './spellFxCameraShake'
import {
  clearedGroundEffectKeys,
  clearedTerrainBlockerStackIds,
  mergeClearedBlockerHexesIntoSnapshot,
} from './spellClearPresentation'
import { runMidBattleDisappearPresentation } from './battleDisappearPresentation'
import type { MidBattleDisappearPaint } from './battleDisappearPresentation'
import { removeStackLeavesField } from './battleLeaveField'
import { stackInDisappearMotion } from './battleDisappear'
import { resolveDisappearPaintTransform } from './combatDisappearPaint'
import {
  dieFallbackEffectNames,
  preloadDieFallbackEffects,
  resetDieFallbackSessionWarnings,
  warnDieFallbackUnavailable,
  type DieFallbackEffectSheet,
} from './battleDieFallbackEffect'
import {
  buildAttackExchanges,
  cloneBattleForAttackDisplay,
  preAttackDisplayStacks,
  runAttackBeatPresentation,
} from './attackPresentation'
import { preloadProjectileArtForUnits } from './battleProjectile'
import {
  anyTargetReactionAnimNeeded,
  awaitBattleMovePathPresentationWaypoint,
  beginBattleMovePathPresentation,
  buildBattleMovePathFeet,
  endBattleMovePathPresentation,
  runWipeDieAnimsForTombs,
  stackHidesFootprintBoxChrome,
  stackUsesBattleAnim,
} from './combatUnitAnimPlayback'
import {
  idleVisualsForLivingStacks,
  mergeIdleSeedVisuals,
  combatUnitDrawFootPosition,
  type CombatImpactVisual,
  type CombatProjectileVisual,
  type CombatShapeVisual,
  type CombatSpellBehindVisual,
  type CombatSpellGroundVisual,
  type CombatSpellBoltVisual,
  type CombatSpellUnitGlowVisual,
  type StackBattleVisual,
} from './combatUnitAnimVisual'
import {
  awaitVanishPaintPresentation,
  CombatVanishPaintController,
  activeStackVanishUnfadeId,
  vanishVisibilityChanged,
} from './combatVanishPaint'
import { axialNeighborDirs } from '../hex/pathfinding'
import { ARMY_STACK_SLOTS, type Hero } from '../session/types'
import { getSession, subscribe, updateSession } from '../session/store'
import {
  combatAimCenterFrac,
  fetchCatalog,
  getCachedCatalog,
  subscribeCatalog,
  shapePulsesOnMove,
  unitAttackShape,
  unitArtTownFolder,
  unitById,
  unitIsStationary,
  unitTakesTurns,
  unitAutoTarget,
  mapShowHexesBattle,
  mapUseTerrainImages,
  hexTerrainByName,
  type AbilityRow,
  type ReferenceCatalog,
} from '../town/catalog'
import {
  effectiveCombatEndTimerSec,
  effectiveCombatLogTimerSec,
} from '../settings/playerSettings'
import { setCombatKeyBridge } from '../input/combatKeyBridge'
import { unitPortraitUrl } from '../town/slotArt'
import {
  tombFootprintCode,
  tombstoneAt,
  tombstoneName,
  tombstoneOccupancyBodies,
} from './tombstone'
import { formatAmount } from '../hex/resources'
import type { UnitStackView } from '../town/unitStack'
import {
  activeStack,
  stackMayTakeTurn,
  advanceTurn,
  clearFervorStreak,
  createBattle,
  type SlotStart,
  endStackTurn,
  grantFervorExtraTurn,
  moveStack,
  tryFervorChain,
  type BattleLog,
  type CombatBattle,
  type CombatSide,
  type CombatStack,
  type CombatTile,
  type SiegeSetup,
  isHeroStack,
  stackCombatSpeed,
  stackMoveSpeed,
} from './battle'
import { stackArtBox } from './combatStackArtBox'
import {
  heroBattleMountArtBox,
  heroBattlePortraitArtBox,
} from './combatHeroMountArt'
import {
  preloadHeroMountBattleArt,
  resetHeroMountBattleSheetCache,
  type HeroMountBattleArt,
} from './heroMountBattleSheet'
import {
  defaultBattleFootOffsetPct,
  resolveLivingStacksPaintOrder,
} from './battleStackPaintOrder'
import { CombatGroundEffectArt } from './CombatGroundEffectArt'
import {
  BattlePaintFrame,
  type BattlePaintRenderRef,
} from './BattlePaintFrame'
import {
  battlePaintNowMsRef,
  registerBattlePaintFrameHook,
  advanceBattlePaintClock,
  setBattlePaintLoopEnabled,
} from './battlePaintClock'
import {
  battleLeakCountersEnabled,
  battleLeakFrameFrozen,
  bindBattleLeakFct,
  formatBattleLeakSample,
  installBattleLeakRafCounter,
  setBattleLeakPixiApp,
  subscribeBattleLeakCounters,
} from './battleLeakProbe'
import {
  groundEffectFootPoint,
  resetGroundEffectArtWarnings,
} from './groundEffectArt'
import {
  canCombatStep,
  combatMovementReachable,
  combatStackFootprint,
  footprintSpecFor,
  groundEffectMovementBlockKeys,
  hexKey,
  landingOccupiedForMover,
  moveKindForUnit,
  movementLogLine,
  occupiedForMover,
  resolveCombatWaypointLeg,
  stackOccupyingHex,
  stopOnlyForMover,
} from './movement'
import {
  expandAnchorKeysForFootprint,
  expandHitFlashHexKeys,
  stackFootprint,
} from './occupancy'
import { deathKnightShadowMoveAdjust } from './shadow'
import { auraRadiusHexKeys } from './templePassive'
import { chanceRollLog, combatRoundMarkerLines } from './combatLog'
import {
  tryLeaveGroundEffectOnMoveOrigin,
  tryLeaveGroundEffectOnMoveStep,
  tryTriggerGroundEffectsOnEnter,
  fireHazardSummaryLine,
  placeSiegeMoatGroundEffect,
} from './groundEffect'
import { warRoomSiegeMult } from '../town/townUniques'
import { errorMessage, logConfigOnce } from '../session/configLog'
import {
  resolveAttack,
  describeAttackResolveFailure,
  type AttackAnimPhase,
  attackAimForTargetAtStand,
  autoActSkipLogLine,
  heroForSide,
  type HitFlashColor,
} from './attack'
import { retreatAfterAttackPresentation } from './retreatAfterAttack'
import { combatOwnerPlayer, decideCombatAction } from '../ai/combat'
import { decideHeroAbility } from '../ai/heroAbility'
import {
  formatFailSafeError,
  armAiStackTurnFailSafe,
  logAiTurnFailSafe,
} from '../ai/aiTurnFailSafe'
import { allyHealMissingConfigLogLine } from '../ai/allyHealCombat'
import {
  applyConsumedCondition,
  confuseConditionId,
  fearConditionId,
  isConfused,
  isFeared,
  unitAttackBlockLogLine,
  isPolymorphed,
  isStunned,
  isVanished,
  isUnitAttackBlocked,
  pickFleeSteps,
  polymorphConditionName,
  stunConditionId,
} from './condition'
import {
  battleAnimSheetForStack,
  loadPolymorphBattleArt,
  polymorphStandImagePath,
  resetPolymorphBattleArtWarnings,
} from './polymorphBattleArt'
import { resolvePaintAppearance } from './coverStackPaint'
import {
  cueCoversOnPresentedEvents,
  routeCoverDisplayBundles,
} from './coverSwapDisplay'
import {
  awaitPresentedDisplayReactions,
  spellDisplayReactionTargetIds,
  type EmitFctPresentationOpts,
} from './spellDisplayPresentation'
import {
  clearCoverSwapDeferredFct,
  setCoverSwapFctEmitter,
} from './coverSwapFctBridge'
import { healStackBundle } from './combatDisplayBuilders'
import { preloadCoverEffects, type CoverEffectSheet } from './battleCoverSwap'
import { coverEffectNamesForPreload } from './battleCoverSwapConfig'
import {
  clearCoverRuntimes,
  setCoverRuntimeHandoffHooks,
} from './coverRuntimeRegistry'
import {
  resolveAbility,
  abilityAimImpactKeys,
  filterAbilityAimImpactKeys,
  abilityIsBarrierPlacement,
  abilityNeedsHexTarget,
  abilityUsesLinePlacementPreview,
  abilityUsesLocalizedEmptyHexAim,
  abilityValidHexKeys,
  parseTarget,
} from './ability'
import { barrierAxisFromPointer } from './factory'
import { applyStandingHazards, type HazardTick } from './hazards'
import {
  seedDevTurnStartHazardTest,
  type DevTurnStartHazardVariant,
} from '../dev/devTurnStartHazardTest'
import { applyTerrainGrowth, tryTempestStormScatter } from './confluence'
import { applyUnitRegenAtTurnStart } from './unitRegen'
import { visibleGroundEffects } from './groundEvasion'
import {
  combatAttackAimFromIntent,
  canStrikeThisTurn,
  combatHover,
  confusedAttackIntent,
  planAutoTargetTurn,
  pointerHexZone,
  type CombatHover,
  type HexZone,
} from './target'
import {
  createWaypointPlan,
  tryAppendWaypoint,
  waypointStepKeys,
  type WaypointPlan,
} from '../hex/waypoints'
import { CombatTargetIcon } from './CombatIcons'
import { HeroAbilityPopup } from './HeroAbilityPopup'
import { StackInspectPopup } from './StackInspectPopup'
import { battleTipFontPx } from './battleTipConfig'
import { preloadIconLineUiIcons } from './iconLineUiIcons'
import {
  countHeroBattleHoverTipLines,
  countUnitBattleHoverTipLines,
  estimateBattleHoverTipHeightPx,
  estimateHeroBattleHoverPassiveWrapLines,
  HeroBattleHoverTipBody,
  UnitBattleHoverTipBody,
} from './battleHoverTip'
import {
  abilityCastCost,
  abilityCooldownReady,
  canAffordAbility,
  deductAbilityCost,
  markHeroActed,
  heroStackAtHex,
  ownHeroAtHex,
  recordAbilityCast,
  type HeroCast,
} from './heroCast'
import { ensureBattleUnitArtLoaded } from './ensureBattleUnitArt'
import { abilityMeetsCastGate, applyShamanBattleStartTotems } from './summon'
import {
  commitCombatEscape,
  commitCombatOutcome,
  defeatedSide,
  snapshotOpening,
  type CombatSummary,
  type OpeningStack,
} from './resolve'
import { syncRuntimeGroundItems } from '../hex/HexMap'
import {
  applyMobKillItemReward,
  captureMobKillSnapshotIfLive,
} from '../session/mobKillRewards'
import {
  aiAcceptsSurrenderOffer,
  aiPrefersSurrenderOverFlee,
  aiShouldTryCombatEscape,
  applyFleeLossesToBattle,
  baseSurrenderOfferGold,
  canAffordCost,
  cappedSurrenderGold,
  escalateSurrenderOffer,
  isSiegeDefenceSide,
  playerOwnsFriendlyTown,
  surrenderCostMap,
} from './escape'
import type { LevelUpNotice } from '../session/xp'
import type { CombatLogExitPayload } from '../session/gameLog'
import { GameWindowModal } from '../layout/GameWindowModal'
import {
  DRAWBRIDGE_ROW_INDEX,
  isDrawbridgeOpen,
  isSiegeEngineUnit,
  isWallSegmentUnit,
  openBridgeMoatKeys,
  siegeCatapultHex,
  siegeDrawbridgeDownArt,
  siegeEngineArt,
  siegeSegmentArt,
  siegeWallHexes,
  townTypeName,
} from './siege'

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms)
  })
}

type WalkHazardAcc = {
  lines: string[]
  fireHits: number
  fireDmg: number
  fireKilled: number
  fireLabel: string
  hitKeys: string[]
  displayBundles: import('./combatDisplayEvent').HitDisplayBundle[]
}

function emptyWalkHazardAcc(): WalkHazardAcc {
  return {
    lines: [],
    fireHits: 0,
    fireDmg: 0,
    fireKilled: 0,
    fireLabel: '',
    hitKeys: [],
    displayBundles: [],
  }
}

function absorbWalkHazard(acc: WalkHazardAcc, tick: HazardTick): void {
  acc.lines.push(...tick.moatLines)
  acc.fireHits += tick.fireHits
  acc.fireDmg += tick.fireDamage
  acc.fireKilled += tick.fireKilled
  // Only keep a label from ticks that actually dealt Fire/Storm damage —
  // empty later steps must not overwrite Storm → "Fire".
  if (tick.fireHits > 0 && tick.fireLabel.trim()) {
    acc.fireLabel = tick.fireLabel
  }
  acc.hitKeys.push(...tick.hitKeys)
  if (tick.displayBundles?.length) {
    acc.displayBundles.push(...tick.displayBundles)
  }
}

function walkHazardLogLines(
  acc: WalkHazardAcc,
  unitName: string,
): string[] {
  const fire = fireHazardSummaryLine(
    acc.fireHits,
    acc.fireDmg,
    acc.fireKilled,
    unitName,
    acc.fireLabel || 'Fire',
  )
  return fire ? [...acc.lines, fire] : [...acc.lines]
}

const AUTO_ACT_MS = 1500
const HIT_FLASH_MS = 450
/** Earth Spikes / paced multi-hit knockback spacing. */
const ABILITY_BEAT_MS = 500
/** app_config sentinel: no auto-dismiss (Space/Esc only). */
const POPUP_NO_AUTO_SECS = 99

/** Do not destroy the shared WebGL context used by the world map (see MapView). */
function releaseCombatPixiApp(application: Application): void {
  application.canvas.remove()
  application.destroy(false, { children: true })
}

type CombatScreenProps = {
  attackerHeroId: string
  defenderHeroId: string | null
  siegeTownId?: string | null
  defenderMobId?: string | null
  /** Naval battlefield variant (world boat fight or Fixed Fight). */
  navalLayout?: NavalLayoutKind | null
  onLiveLogLines?: (lines: string[]) => void
  onExit: (
    levelUp?: LevelUpNotice | null,
    archive?: CombatLogExitPayload,
  ) => void
}

type StackMarker = {
  key: string
  side: CombatSide
  slot: number
  x: number
  y: number
  q: number
  r: number
}

type HexAnchor = {
  q: number
  r: number
  x: number
  y: number
}

type FieldView = {
  width: number
  height: number
  hexPx: number
  markers: StackMarker[]
  battleStarts: SlotStart[]
  deployCols: { attackerCol: number; defenderCol: number }
  anchors: HexAnchor[]
  tiles: CombatTile[]
  siege: SiegeSetup | null
  heroStarts: {
    atk?: { q: number; r: number }
    def?: { q: number; r: number }
  }
  /** World positions for battle-prop sampling (unchanged for the fight). */
  propSampleAttacker: { q: number; r: number }
  propSampleDefender: { q: number; r: number }
  propSeed: number
}

function CombatHoverTip({
  left,
  top,
  placeBelow,
  children,
  battleTipFontPx: tipFontPx,
}: {
  left: number
  top: number
  placeBelow: boolean
  children: ReactNode
  battleTipFontPx?: number
}) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    const parent = el?.offsetParent
    if (!el || !(parent instanceof HTMLElement)) {
      return
    }
    el.style.setProperty('--tip-shift-x', '0px')
    el.style.setProperty('--tip-shift-y', '0px')
    const tip = el.getBoundingClientRect()
    const inner = gameWindowTipInnerRect(parent) ?? {
      left: parent.getBoundingClientRect().left + 8,
      top: parent.getBoundingClientRect().top + 8,
      right: parent.getBoundingClientRect().right - 8,
      bottom: parent.getBoundingClientRect().bottom - 8,
    }
    const clamped = clampBoxInRect(
      tip.left,
      tip.top,
      tip.width,
      tip.height,
      inner,
    )
    el.style.setProperty(
      '--tip-shift-x',
      `${clamped.left - tip.left}px`,
    )
    el.style.setProperty(
      '--tip-shift-y',
      `${clamped.top - tip.top}px`,
    )
  }, [left, top, placeBelow, children])
  const tipClass = [
    'combat-stack-hover-tip',
    tipFontPx != null ? 'combat-battle-hover-tip' : '',
    placeBelow ? 'is-below' : '',
  ]
    .filter(Boolean)
    .join(' ')
  return (
    <div
      ref={ref}
      className={tipClass}
      style={
        tipFontPx != null
          ? { left, top, fontSize: tipFontPx }
          : { left, top }
      }
      aria-hidden="true"
    >
      {children}
    </div>
  )
}

function HeroStackStatus({ acted }: { acted: boolean }) {
  return (
    <span
      className={
        acted
          ? 'combat-hero-status combat-hero-status-acted'
          : 'combat-hero-status combat-hero-status-ready'
      }
      aria-label={acted ? 'Has acted' : 'Has not acted'}
    >
      {acted ? '✕' : '✓'}
    </span>
  )
}

function targetStackIdsFromResolved(
  before: CombatStack[],
  after: CombatStack[],
  hitKeys: string[],
): string[] {
  const ids = new Set<string>()
  for (const stack of before) {
    const next = after.find((row) => row.id === stack.id)
    if (!next) {
      ids.add(stack.id)
    } else if (next.qty < stack.qty) {
      ids.add(stack.id)
    }
  }
  for (const key of hitKeys) {
    const [qs, rs] = key.split(',')
    const q = Number(qs)
    const r = Number(rs)
    if (!Number.isFinite(q) || !Number.isFinite(r)) {
      continue
    }
    for (const stack of before) {
      if (stack.q === q && stack.r === r) {
        ids.add(stack.id)
      }
    }
    for (const stack of after) {
      if (stack.q === q && stack.r === r) {
        ids.add(stack.id)
      }
    }
  }
  for (const stack of after) {
    const prev = before.find((row) => row.id === stack.id)
    if (prev && prev.qty > stack.qty) {
      ids.add(stack.id)
    }
  }
  return [...ids]
}

function hexByOffset(
  grid: { forEach: (fn: (hex: Hex) => void) => void },
): Map<string, Hex> {
  const byOffset = new Map<string, Hex>()
  grid.forEach((hex) => {
    byOffset.set(`${hex.col},${hex.row}`, hex)
  })
  return byOffset
}

function markersForColumn(
  byOffset: Map<string, Hex>,
  col: number,
  offsetX: number,
  offsetY: number,
  side: CombatSide,
): StackMarker[] {
  const markers: StackMarker[] = []
  for (let slot = 0; slot < ARMY_STACK_SLOTS; slot += 1) {
    // Army slot N → fixed offset row (every other row). Do not pack toward
    // the top when earlier army slots are empty.
    const row = armySlotRow(slot)
    const hex = byOffset.get(`${col},${row}`)
    if (!hex) {
      continue
    }
    const anchor = hexFloorAnchor(hex, offsetX, offsetY)
    markers.push({
      key: `${side}-${slot}`,
      side,
      slot,
      x: anchor.x,
      y: anchor.y,
      q: hex.q,
      r: hex.r,
    })
  }
  return markers
}

function anchorAt(anchors: HexAnchor[], q: number, r: number): HexAnchor | null {
  return anchors.find((row) => row.q === q && row.r === r) ?? null
}

function stackViewFromCombat(
  stack: CombatStack,
  catalog: ReturnType<typeof getCachedCatalog>,
  townName?: string,
  visual?: import('./combatUnitAnimVisual').StackBattleVisual,
  polymorphSheet?: BattleUnitSheetSet | null,
  paintNowMs?: number,
): UnitStackView {
  const unit = unitById(catalog, stack.unitId)
  const siegeArt =
    townName && isWallSegmentUnit(unit)
      ? siegeSegmentArt(townName, unit?.name ?? 'Wall', stack.qty)
      : townName && isSiegeEngineUnit(unit)
        ? siegeEngineArt(townName)
        : null
  let filename = siegeArt || unit?.image_path?.trim() || null
  let preferFilename = false
  let stackTownName: string | null = unitArtTownFolder(catalog, unit)
  if (siegeArt && townName?.trim()) {
    stackTownName = townName.trim()
  }
  if (!siegeArt && catalog) {
    const appearance = resolvePaintAppearance(
      stack,
      catalog,
      visual,
      paintNowMs ?? performance.now(),
      polymorphSheet,
    )
    if (
      appearance.usePolymorphStaticStill ||
      (appearance.picture.polymorphArt && !appearance.polymorphBattleSheet)
    ) {
      const still = polymorphStandImagePath(catalog)
      if (still) {
        filename = still.filename
        stackTownName = still.townFolder
        preferFilename = true
      }
    }
  }
  return {
    empty: false,
    filename,
    qty: stack.qty,
    townName: stackTownName,
    unitId: stack.unitId,
    preferFilename: preferFilename || undefined,
  }
}

function isSiegeFixtureArt(unit: ReturnType<typeof unitById>): boolean {
  return isWallSegmentUnit(unit) || isSiegeEngineUnit(unit)
}

const battlePaintRenderRef: BattlePaintRenderRef = {
  current: () => null,
}

export function CombatScreen({
  attackerHeroId,
  defenderHeroId,
  siegeTownId,
  defenderMobId,
  navalLayout = null,
  onLiveLogLines,
  onExit,
}: CombatScreenProps) {
  const session = useSyncExternalStore(subscribe, getSession)
  const catalog = useSyncExternalStore(subscribeCatalog, getCachedCatalog)
  const attacker = session.heroes.find((hero) => hero.id === attackerHeroId)
  const defender = defenderHeroId
    ? session.heroes.find((hero) => hero.id === defenderHeroId)
    : undefined
  const combatHeroes = { atk: attacker, def: defender }
  const iconLinePaint = useMemo(() => {
    if (!catalog) {
      return null
    }
    const layout = iconLineLayout(catalog)
    if (!layout) {
      return null
    }
    const fct = loadCombatFctConfig(catalog)
    return {
      slotPx: layout.slotPx,
      badgeFontPx: layout.badgeFontPx,
      buffColor: fct?.types.buff.color ?? '#8fd4ff',
      debuffColor: fct?.types.debuff.color ?? '#c49bff',
    }
  }, [catalog])
  const siegeTown = siegeTownId
    ? session.towns.find((row) => row.id === siegeTownId)
    : undefined
  const siegeTownArtName =
    catalog && siegeTown
      ? townTypeName(catalog, siegeTown.town_type_id)
      : undefined
  const canvasHostRef = useRef<HTMLDivElement>(null)
  const battlePropPaintCtxRef = useRef<CombatBattlefieldPropPaintCtx | null>(null)
  const reachApiRef = useRef<{
    draw: (gold: string[], red?: string[]) => void
  } | null>(null)
  const auraApiRef = useRef<{ setKeys: (keys: string[]) => void } | null>(null)
  const bridgeArtApiRef = useRef<{ setOpen: (open: boolean) => void } | null>(
    null,
  )
  const navalMaskApiRef = useRef<{ setVisible: (on: boolean) => void } | null>(
    null,
  )
  const [navalMaskDebug, setNavalMaskDebug] = useState(false)
  const activeApiRef = useRef<{ setKeys: (keys: string[]) => void } | null>(
    null,
  )
  const targetApiRef = useRef<{
    set: (outline: { keys: string[]; color: 'red' | 'green' } | null) => void
  } | null>(null)
  const onHexClickRef = useRef<
    (q: number, r: number, zone: HexZone, shiftKey?: boolean) => void
  >(() => {})
  const onHoverRef = useRef<(hover: CombatHover | null) => void>(() => {})
  const battleRef = useRef<CombatBattle | null>(null)
  const catalogRef = useRef(catalog)
  const logRef = useRef<BattleLog | null>(null)
  const summaryRef = useRef<CombatSummary | null>(null)
  const movingRef = useRef(false)
  const flushPopupsAfterMovingRef = useRef<() => void>(() => {})
  const unlockBattleInput = (reason: string) => {
    noteBattleMoving(false, reason)
    movingRef.current = false
    setMoving(false)
    flushPopupsAfterMovingRef.current()
  }
  const disarmAiTurnFailSafe = () => {
    aiTurnFailSafeDisarmRef.current?.()
    aiTurnFailSafeDisarmRef.current = null
  }
  const armAiTurnFailSafeForStack = (stackId: string) => {
    disarmAiTurnFailSafe()
    aiTurnFailSafeDisarmRef.current = armAiStackTurnFailSafe(stackId, () => {
      unlockBattleInput('ai-turn-fail-safe')
      setLog(null)
      const live = battleRef.current
      const stack = live?.stacks.find((row) => row.id === stackId)
      if (live && stack && stack.qty > 0 && !stack.hasActedThisRound) {
        presentTurnEndRef.current(live, stackId, [], false, true)
      }
    })
  }
  const runAiAutoActSafe = (stackId: string, run: () => void) => {
    try {
      run()
    } catch (err) {
      logAiTurnFailSafe('auto-act', formatFailSafeError(err))
      unlockBattleInput('ai-auto-act-error')
      const live = battleRef.current
      const stack = live?.stacks.find((row) => row.id === stackId)
      if (live && stack && stack.qty > 0 && !stack.hasActedThisRound) {
        presentTurnEndRef.current(live, stackId, [], false, true)
      }
    } finally {
      const live = battleRef.current
      const stack = live?.stacks.find((row) => row.id === stackId)
      if (stack?.hasActedThisRound) {
        disarmAiTurnFailSafe()
      }
    }
  }
  const walkGenRef = useRef(0)
  /** Cancels in-flight push-slide presentation (not walkGen — avoids Strict Mode / walk abort). */
  const pushSlideGenRef = useRef(0)
  const fieldRef = useRef<FieldView | null>(null)
  /** Bumped when committed battle or field tiles change (hover stand-search cache). */
  const hoverBattleCommitVersionRef = useRef(0)
  const hoverBattleCommitMarkerRef = useRef<{
    battle: CombatBattle | null
    tiles: CombatTile[] | undefined
  }>({ battle: null, tiles: undefined })
  /** Same field object must not write the opening log twice (effect re-run). */
  const battleSetupFieldRef = useRef<FieldView | null>(null)
  const aiTurnLockedRef = useRef(false)
  const aiTurnFailSafeDisarmRef = useRef<(() => void) | null>(null)
  const waypointPlanRef = useRef<WaypointPlan | null>(null)
  const presentAttackRef = useRef<
    (
      resolved: NonNullable<ReturnType<typeof resolveAttack>>,
      extraLines: string[],
      skipStandingHazards?: boolean,
      /** Battle after any same-turn move, before strike damage (avoids stale battleRef). */
      preAttackBattle?: CombatBattle,
    ) => void
  >(() => {})
  const presentTurnEndRef = useRef<
    (
      current: CombatBattle,
      stackId: string,
      extraLines: string[],
      alreadyActed?: boolean,
      advanceIfSilent?: boolean,
      wasteExtraTurn?: boolean,
      skipStandingHazards?: boolean,
    ) => void
  >(() => {})
  const finishHeroCastRef = useRef<
    (
      ability: AbilityRow,
      caster: Hero,
      casterSide: CombatSide,
      heroStackId: string,
      aim: {
        targetId: string | null
        hex: { q: number; r: number }
        lineDir?: { q: number; r: number } | null
      },
      holdUnitTurn?: boolean,
      castSource?: string,
    ) => boolean
  >(() => false)
  const performCombatIntentRef = useRef<
    (intent: CombatHover, stack: CombatStack, current: CombatBattle) => boolean
  >(() => false)
  const tryAiHeroAbilityRef = useRef<() => boolean>(() => false)
  const dismissLogRef = useRef<() => void>(() => {})
  const queueBattleLogRef = useRef<(payload: BattleLog) => void>(() => {})
  const pendingBattleLogPopupRef = useRef<BattleLog | null>(null)
  const pendingSummaryAfterAnimsRef = useRef(false)
  const combatTranscriptRef = useRef<string[]>([])
  const escapeMetaRef = useRef<{
    kind: 'flee' | 'surrender'
    heroId: string
    gold?: number
  } | null>(null)
  const moatStartKeyRef = useRef<string | null>(null)
  const [field, setField] = useState<FieldView | null>(null)
  const combatBodyRef = useRef<HTMLDivElement>(null)
  const [combatFieldScale, setCombatFieldScale] = useState(1)
  useLayoutEffect(() => {
    const body = combatBodyRef.current
    if (!body || !field) {
      return
    }
    const measure = () => {
      const w = body.clientWidth
      const h = body.clientHeight
      if (w <= 0 || h <= 0 || field.width <= 0 || field.height <= 0) {
        return
      }
      setCombatFieldScale(Math.min(w / field.width, h / field.height))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(body)
    return () => ro.disconnect()
  }, [field])
  const spellFxVisibleFieldTopY = (fieldHeight: number) =>
    combatVisibleFieldTopY(
      combatBodyRef.current?.clientHeight ?? 0,
      fieldHeight,
      combatFieldScale,
    )
  const spellFxVisibilityCtx = (fieldWidth: number, fieldHeight: number) =>
    spellFxVisibilityCtxFromField(
      !battleFieldOverlaysHiddenRef.current && !summaryRef.current,
      fieldWidth,
      fieldHeight,
      combatBodyRef.current?.clientWidth ?? 0,
      combatBodyRef.current?.clientHeight ?? 0,
      combatFieldScale,
    )
  const [battle, setBattle] = useState<CombatBattle | null>(null)
  /** G12-30: display-only battle during attack beat list (before state unchanged until end). */
  const [attackDisplayBattle, setAttackDisplayBattle] =
    useState<CombatBattle | null>(null)
  const [heldSpellGroundKeys, setHeldSpellGroundKeys] = useState<
    ReadonlySet<string>
  >(() => new Set())
  const heldSpellGroundKeysRef = useRef<ReadonlySet<string>>(new Set())
  const [spellClearedGroundPending, setSpellClearedGroundPending] = useState<
    ReadonlySet<string>
  >(new Set())
  const spellClearedGroundPendingRef = useRef<ReadonlySet<string>>(new Set())
  const spellClearedGroundBeforeRef = useRef<
    import('./battle').CombatBattle['groundEffects']
  >([])
  const spellClearedStackAtRef = useRef<Record<string, string>>({})
  const spellClearedStacksReleasedRef = useRef<Set<string>>(new Set())
  const [log, setLog] = useState<BattleLog | null>(null)
  const battleLogScrollRef = useRef<HTMLDivElement | null>(null)
  const battleLogStickBottomRef = useRef(true)
  const [catalogReady, setCatalogReady] = useState(false)
  const [moving, setMoving] = useState(false)
  const [unitBattleSheets, setUnitBattleSheets] = useState<
    Map<number, BattleUnitSheetSet | null>
  >(new Map())
  const [polymorphBattleSheet, setPolymorphBattleSheet] =
    useState<BattleUnitSheetSet | null>(null)
  const [heroMountBattleArt, setHeroMountBattleArt] = useState<
    Map<string, HeroMountBattleArt | null>
  >(new Map())
  const [coverEffects, setCoverEffects] = useState<
    Map<string, CoverEffectSheet | null>
  >(new Map())
  const [dieFallbackEffects, setDieFallbackEffects] = useState<
    Map<string, DieFallbackEffectSheet | null>
  >(new Map())
  const [stackBattleVisuals, setStackBattleVisuals] = useState<
    Record<string, StackBattleVisual>
  >({})
  /** Shadow Step: hide stack sprite at landing hex until pop-in delay ends. */
  const [teleportVanishStackId, setTeleportVanishStackId] = useState<
    string | null
  >(null)
  const [battleProjectiles, setBattleProjectiles] = useState<
    CombatProjectileVisual[]
  >([])
  const [battleImpacts, setBattleImpacts] = useState<CombatImpactVisual[]>([])
  const [midBattleAppearPaint, setMidBattleAppearPaint] =
    useState<MidBattleAppearPaint | null>(null)
  const [midBattleDisappearPaint, setMidBattleDisappearPaint] =
    useState<MidBattleDisappearPaint | null>(null)
  const [battleShapes, setBattleShapes] = useState<CombatShapeVisual[]>([])
  const [battleSpellBolts, setBattleSpellBolts] = useState<
    CombatSpellBoltVisual[]
  >([])
  const [battleSpellGlows, setBattleSpellGlows] = useState<
    CombatSpellUnitGlowVisual[]
  >([])
  const [battleSpellBehind, setBattleSpellBehind] = useState<
    CombatSpellBehindVisual[]
  >([])
  const [battleSpellGround, setBattleSpellGround] = useState<
    CombatSpellGroundVisual[]
  >([])
  const cameraShakeRef = useRef<CameraShakeSpec | null>(null)
  const projectileArtByRowIdRef = useRef<
    Map<number, import('./battleProjectile').BattleProjectileArt | null>
  >(new Map())
  const knownTombsRef = useRef<Set<string>>(new Set())
  const stackBattleVisualsRef = useRef<Record<string, StackBattleVisual>>({})
  const strikeReactionTargetsRef = useRef<Set<string>>(new Set())
  const spellPresentationHoldRef = useRef<Set<string>>(new Set())
  const spellCoverHandoffRef = useRef<Set<string>>(new Set())
  const heroCastResolvedBattleRef = useRef<CombatBattle | null>(null)
  const wipeAnimGenRef = useRef(0)
  const unitBattleSheetsRef = useRef(unitBattleSheets)
  unitBattleSheetsRef.current = unitBattleSheets
  const polymorphBattleSheetRef = useRef(polymorphBattleSheet)
  polymorphBattleSheetRef.current = polymorphBattleSheet
  const battleUnitArtInflightRef = useRef<Set<number>>(new Set())
  const dieFallbackEffectsRef = useRef(dieFallbackEffects)
  dieFallbackEffectsRef.current = dieFallbackEffects
  const coverEffectsRef = useRef(coverEffects)
  coverEffectsRef.current = coverEffects
  const [battleSheetPreloadKey, setBattleSheetPreloadKey] = useState(0)
  const [battleFieldPaintReady, setBattleFieldPaintReady] = useState(false)
  const vanishPaintRef = useRef(new CombatVanishPaintController())
  const vanishPaintSnapPreloadKeyRef = useRef(0)
  const battleSheetPreloadKeyRef = useRef(battleSheetPreloadKey)
  battleSheetPreloadKeyRef.current = battleSheetPreloadKey
  const [hoverTarget, setHoverTarget] = useState<CombatHover | null>(null)
  const [hitFlash, setHitFlash] = useState<{
    n: number
    groups: Array<{ keys: string[]; color: HitFlashColor }>
  } | null>(null)
  const [badgeQtyOverrides, setBadgeQtyOverrides] = useState<
    Record<string, number>
  >({})
  const [battleFieldOverlaysHidden, setBattleFieldOverlaysHidden] =
    useState(false)
  const battleFieldOverlaysHiddenRef = useRef(false)
  const [combatFctSink, setCombatFctSink] = useState<CombatFctSink | null>(null)
  const combatFctSinkRef = useRef<CombatFctSink | null>(null)
  const coverShownRef = useRef<Map<string, CombatStack>>(new Map())
  const fctPlacementTombstones = (): import('./battle').CombatTombstone[] => {
    const byId = new Map<string, import('./battle').CombatTombstone>()
    for (const row of battleRef.current?.tombstones ?? []) {
      byId.set(row.id, row)
    }
    for (const row of heroCastResolvedBattleRef.current?.tombstones ?? []) {
      byId.set(row.id, row)
    }
    for (const row of attackDisplayBattleRef.current?.tombstones ?? []) {
      byId.set(row.id, row)
    }
    return [...byId.values()]
  }
  const emitFctWithCover = async (
    stacks: CombatStack[],
    bundles:
      | import('./combatDisplayEvent').HitDisplayBundle
      | import('./combatDisplayEvent').HitDisplayBundle[]
      | null
      | undefined,
    presentation?: EmitFctPresentationOpts,
  ): Promise<void> => {
    if (bundles == null) {
      return
    }
    const list = Array.isArray(bundles) ? bundles : [bundles]
    if (catalog) {
      const beforePresent = new Map(coverShownRef.current)
      const tombstones = battleRef.current?.tombstones ?? []
      const cued = cueCoversOnPresentedEvents({
        catalog,
        beforeById: coverShownRef.current,
        afterStacks: stacks,
        bundles: list,
        setStackVisuals: setStackBattleVisuals,
        loadedEffects: coverEffectsRef.current,
      })
      for (const bundle of cued) {
        for (const ev of bundle.events) {
          const after = stacks.find((row) => row.id === ev.stackId)
          const before = coverShownRef.current.get(ev.stackId)
          if (after) {
            coverShownRef.current.set(ev.stackId, after)
          } else if (before && before.qty > 0) {
            coverShownRef.current.set(ev.stackId, { ...before, qty: 0 })
          }
        }
      }
      const immediate = routeCoverDisplayBundles({
        catalog,
        stacks,
        bundles: cued,
        loadedEffects: coverEffectsRef.current,
        stackVisuals: stackBattleVisualsRef.current,
        setStackVisuals: setStackBattleVisuals,
      })
      if (cued.some((bundle) => bundle.events.some((ev) => ev.cover))) {
        presentation?.onCoverStarted?.()
      }
      const fieldView = fieldRef.current
      const reactionOpts = {
        beforeById: beforePresent,
        afterStacks: stacks,
        tombstones,
        cuedBundles: cued,
        immediateBundles: immediate,
        catalog,
        settings: battleAnimSettings(catalog),
        sheets: unitBattleSheetsRef.current,
        dieFallbackEffects: dieFallbackEffectsRef.current,
        setStackVisuals: setStackBattleVisuals,
        hexPx: fieldView?.hexPx ?? 0,
        anchors: fieldView?.anchors ?? [],
        playTargetReactions: presentation?.playTargetReactions,
        isCancelled: presentation?.isCancelled,
        shouldSkipReaction: (stackId: string) => {
          const v = stackBattleVisualsRef.current[stackId]
          return Boolean(v?.corpseBody || v?.dieFallbackFx)
        },
        onWipedTargets: (stackIds: string[]) => {
          for (const stackId of stackIds) {
            knownTombsRef.current.add(stackId)
          }
        },
        inPlaceHitStackIds: presentation?.inPlaceHitStackIds,
        peekStackVisual: (stackId: string) =>
          stackBattleVisualsRef.current[stackId],
      }
      if (presentation?.reactionsAlongsideFct) {
        const reactions = awaitPresentedDisplayReactions(reactionOpts)
        if (immediate.length > 0) {
          emitCombatDisplay(
            combatFctSinkRef.current,
            stacks,
            immediate,
            fctPlacementTombstones(),
            beforePresent,
          )
          presentation.onFctEmitted?.()
        }
        await reactions
        if (immediate.length === 0) {
          presentation.onFctEmitted?.()
        }
      } else {
        if (immediate.length > 0) {
          emitCombatDisplay(
            combatFctSinkRef.current,
            stacks,
            immediate,
            fctPlacementTombstones(),
            beforePresent,
          )
        }
        presentation?.onFctEmitted?.()
        await awaitPresentedDisplayReactions(reactionOpts)
      }
      return
    }
    emitCombatDisplay(
      combatFctSinkRef.current,
      stacks,
      bundles,
      fctPlacementTombstones(),
    )
  }
  const clearHeroCastDisplayHold = () => {
    attackDisplayBattleRef.current = null
    setAttackDisplayBattle(null)
    setBadgeQtyOverrides((prev) => (Object.keys(prev).length > 0 ? {} : prev))
    spellPresentationHoldRef.current = new Set()
    spellCoverHandoffRef.current = new Set()
    heroCastResolvedBattleRef.current = null
    heldSpellGroundKeysRef.current = new Set()
    setHeldSpellGroundKeys(new Set())
    spellClearedGroundPendingRef.current = new Set()
    setSpellClearedGroundPending(new Set())
    spellClearedGroundBeforeRef.current = []
    spellClearedStackAtRef.current = {}
    spellClearedStacksReleasedRef.current = new Set()
  }

  const beginSpellClearedPresentationHold = (
    before: CombatBattle,
    after: CombatBattle,
    catalog: ReferenceCatalog,
  ) => {
    const keys = clearedGroundEffectKeys(before, after)
    const cleared: Array<{ q: number; r: number }> = []
    const stackAt: Record<string, string> = {}
    mergeClearedBlockerHexesIntoSnapshot(
      cleared,
      stackAt,
      before,
      after,
      catalog,
    )
    const pending = new Set(keys)
    for (const hex of cleared) {
      pending.add(`${hex.q},${hex.r}`)
    }
    spellClearedStackAtRef.current = stackAt
    spellClearedStacksReleasedRef.current = new Set()
    if (pending.size === 0) {
      spellClearedGroundBeforeRef.current = []
      spellClearedGroundPendingRef.current = new Set()
      setSpellClearedGroundPending(new Set())
      return
    }
    spellClearedGroundBeforeRef.current = before.groundEffects ?? []
    spellClearedGroundPendingRef.current = pending
    setSpellClearedGroundPending(pending)
  }

  const revealSpellClearedHex = (key: string, stackId?: string) => {
    if (spellClearedGroundPendingRef.current.has(key)) {
      const next = new Set(spellClearedGroundPendingRef.current)
      next.delete(key)
      spellClearedGroundPendingRef.current = next
      setSpellClearedGroundPending(next)
    }
    const resolved = heroCastResolvedBattleRef.current
    const sid = stackId ?? spellClearedStackAtRef.current[key]
    if (
      sid &&
      resolved &&
      !spellClearedStacksReleasedRef.current.has(sid)
    ) {
      const stackStillHeld = Object.entries(spellClearedStackAtRef.current).some(
        ([hexKey, id]) =>
          id === sid && spellClearedGroundPendingRef.current.has(hexKey),
      )
      if (!stackStillHeld) {
        spellClearedStacksReleasedRef.current.add(sid)
        releaseHeroCastDisplayStacks(resolved, [sid])
      }
    }
  }

  const revealAllSpellClearedHexes = () => {
    const pending = [...spellClearedGroundPendingRef.current]
    for (const key of pending) {
      revealSpellClearedHex(key)
    }
  }

  const beginSpellPlacedGroundHold = (
    before: CombatBattle,
    after: CombatBattle,
  ) => {
    const prev = new Set<string>()
    for (const zone of before.groundEffects ?? []) {
      for (const key of zone.hexKeys) {
        prev.add(key)
      }
    }
    const held = new Set<string>()
    for (const zone of after.groundEffects ?? []) {
      for (const key of zone.hexKeys) {
        if (!prev.has(key)) {
          held.add(key)
        }
      }
    }
    heldSpellGroundKeysRef.current = held
    setHeldSpellGroundKeys(held)
  }

  const revealSpellGroundHex = (key: string) => {
    if (!heldSpellGroundKeysRef.current.has(key)) {
      return
    }
    const next = new Set(heldSpellGroundKeysRef.current)
    next.delete(key)
    heldSpellGroundKeysRef.current = next
    setHeldSpellGroundKeys(next)
  }

  const revealAllSpellGroundHexes = () => {
    if (heldSpellGroundKeysRef.current.size === 0) {
      return
    }
    heldSpellGroundKeysRef.current = new Set()
    setHeldSpellGroundKeys(new Set())
  }

  const beginHeroCastDisplayHold = (
    before: CombatBattle,
    resolved: import('./ability').AbilityResolve,
    resolvedBattle: CombatBattle,
    opts?: {
      aimTargetId?: string | null
      spellFxVisual?: boolean
    },
  ) => {
    const extraIds =
      opts?.aimTargetId != null && opts.aimTargetId !== ''
        ? [opts.aimTargetId]
        : []
    let affected = collectHeroCastAffectedStackIds(resolved, extraIds)
    for (const id of collectSpellBuffIconHoldStackIds(before, resolvedBattle)) {
      affected.add(id)
    }
    const catalogLive = catalog ?? getCachedCatalog()
    if (catalogLive) {
      for (const id of clearedTerrainBlockerStackIds(
        before,
        resolvedBattle,
        catalogLive,
      )) {
        affected.add(id)
      }
    }
    const hold = buildHeroCastDisplayHold(
      before,
      resolvedBattle,
      affected,
      resolved.pushSlides,
    )
    const needsHold =
      affected.size > 0 ||
      (resolved.pushSlides?.length ?? 0) > 0 ||
      Boolean(opts?.spellFxVisual && opts.aimTargetId)
    if (!needsHold) {
      spellPresentationHoldRef.current = affected
      heroCastResolvedBattleRef.current = resolvedBattle
      return
    }
    attackDisplayBattleRef.current = hold
    setAttackDisplayBattle(hold)
    spellPresentationHoldRef.current = affected
    heroCastResolvedBattleRef.current = resolvedBattle
    const beforeById = new Map(before.stacks.map((row) => [row.id, row]))
    const frozenBadge: Record<string, number> = {}
    for (const id of affected) {
      const row = beforeById.get(id)
      if (row && !isHeroStack(row)) {
        frozenBadge[id] = row.qty
      }
    }
    if (Object.keys(frozenBadge).length > 0) {
      setBadgeQtyOverrides(frozenBadge)
    }
  }

  const releaseHeroCastDisplayStacks = (
    resolvedBattle: CombatBattle,
    stackIds: string[],
  ) => {
    if (stackIds.length === 0) {
      return
    }
    for (const id of stackIds) {
      spellPresentationHoldRef.current.delete(id)
    }
    setAttackDisplayBattle((prev) => {
      const base = prev ?? resolvedBattle
      const next = releaseHeroCastStacksOnDisplay(
        base,
        resolvedBattle,
        stackIds,
      )
      attackDisplayBattleRef.current = next
      return next
    })
    const badgePatch: Record<string, number> = {}
    for (const id of stackIds) {
      const row = resolvedBattle.stacks.find((s) => s.id === id)
      if (row && !isHeroStack(row)) {
        badgePatch[id] = row.qty
      }
    }
    if (Object.keys(badgePatch).length > 0) {
      setBadgeQtyOverrides((prev) => ({ ...prev, ...badgePatch }))
    }
  }

  const handHeroCastStackToCover = (
    stackId: string,
    step: import('./battleCoverSwap').CoverSwapStep,
  ) => {
    if (!spellPresentationHoldRef.current.has(stackId)) {
      return
    }
    const before = coverShownRef.current.get(stackId)
    const resolved = heroCastResolvedBattleRef.current
    const after = resolved?.stacks.find((row) => row.id === stackId)
    const tombs = battleRef.current?.tombstones ?? []
    spellPresentationHoldRef.current.delete(stackId)
    spellCoverHandoffRef.current.add(stackId)
    setAttackDisplayBattle((prev) => {
      const base = prev ?? attackDisplayBattleRef.current ?? battleRef.current
      if (!base) {
        return prev
      }
      const next = heroCastDisplayForCoverHandoff(
        base,
        stackId,
        step,
        before,
        after,
        tombs,
      )
      attackDisplayBattleRef.current = next
      return next
    })
  }
  const handHeroCastStackToCoverRef = useRef(handHeroCastStackToCover)
  handHeroCastStackToCoverRef.current = handHeroCastStackToCover
  const releaseHeroCastDisplayStacksRef = useRef(releaseHeroCastDisplayStacks)
  releaseHeroCastDisplayStacksRef.current = releaseHeroCastDisplayStacks

  const pushSlidePresentationCancelled = (gen: number): boolean => {
    if (gen === 0) {
      return false
    }
    const cur = pushSlideGenRef.current
    // After a remount the ref resets; do not treat that as cancelling slides.
    if (cur === 0) {
      return false
    }
    return cur !== gen
  }

  const awaitResolvedPushSlides = async (
    resolved: { pushSlides?: import('./pushSlidePresentation').PushSlidePresentation[] },
    stacks: CombatStack[],
    opts?: { pushSlideGen?: number },
  ) => {
    const slides = resolved.pushSlides
    if (!slides?.length || !catalog) {
      return
    }
    const logSlideBatchSkipped = (reason: string) => {
      for (const slide of slides) {
        logPushSlideSkipped(catalog, stacks, slide.stackId, reason)
      }
    }
    const fieldView = fieldRef.current
    if (!fieldView) {
      logSlideBatchSkipped('no field')
      return
    }
    const base = battleRef.current
    if (!base) {
      logSlideBatchSkipped('no battle ref')
      return
    }
    const slideBattle = { ...base, stacks }
    if (!attackDisplayBattleRef.current) {
      logSlideBatchSkipped('display hold missing')
    }
    const pushSlideGen = opts?.pushSlideGen ?? 0
    await runPushSlidePresentations({
      slides,
      battle: slideBattle,
      catalog,
      anchors: fieldView.anchors,
      hexPx: fieldView.hexPx,
      sheets: unitBattleSheetsRef.current,
      setStackVisuals: setStackBattleVisuals,
      setAttackDisplayBattle,
      isCancelled:
        opts?.pushSlideGen != null
          ? () => pushSlidePresentationCancelled(opts.pushSlideGen!)
          : undefined,
      cancelReason: () =>
        `cancelled (pushGen ${pushSlideGen} vs ${pushSlideGenRef.current})`,
    })
  }
  const attackDisplayBattleRef = useRef<CombatBattle | null>(null)

  const paintBattleView = (): CombatBattle | null => {
    const committed = battleRef.current ?? battle
    if (!committed) {
      return null
    }
    return attackDisplayBattleRef.current ?? attackDisplayBattle ?? committed
  }
  const heroCastRef = useRef<HeroCast | null>(null)
  const combatHeroesRef = useRef(combatHeroes)
  const [heroCast, setHeroCast] = useState<HeroCast | null>(null)
  const [inspectStackId, setInspectStackId] = useState<string | null>(null)
  /** Living non-hero stack under the pointer (Expose / scout mouseover). */
  const [hoverInspectId, setHoverInspectId] = useState<string | null>(null)
  const onHoverInspectRef = useRef<(id: string | null) => void>(() => {})
  const [waypointPlan, setWaypointPlan] = useState<WaypointPlan | null>(null)
  const [opening, setOpening] = useState<OpeningStack[]>([])
  const [summary, setSummary] = useState<CombatSummary | null>(null)
  const stackIconLineSnaps = useMemo(() => {
    if (
      battleFieldOverlaysHidden ||
      summary ||
      !iconLinePaint ||
      !catalog
    ) {
      return null
    }
    const view = paintBattleView()
    if (!view) {
      return null
    }
    return buildStackIconLineSnaps(
      view,
      catalog,
      combatHeroes,
      badgeQtyOverrides,
    )
  }, [
    battleFieldOverlaysHidden,
    summary,
    iconLinePaint,
    catalog,
    attackDisplayBattle,
    battle,
    combatHeroes,
    badgeQtyOverrides,
  ])
  const battleOverlaySuppressKey = `${Boolean(summary)}:${battleFieldOverlaysHidden}`
  const pendingSummaryRef = useRef<CombatSummary | null>(null)
  const [surrenderConfirm, setSurrenderConfirm] = useState<{
    side: CombatSide
    gold: number
  } | null>(null)
  const [fleeConfirmSide, setFleeConfirmSide] = useState<CombatSide | null>(null)
  const [incomingSurrender, setIncomingSurrender] = useState<{
    escapingSide: CombatSide
    heroName: string
    gold: number
  } | null>(null)
  const [surrenderOfferedRound, setSurrenderOfferedRound] = useState<
    number | null
  >(null)
  const lastSurrenderOfferRef = useRef<number | null>(null)
  const aiEscapeCheckedKeyRef = useRef<string | null>(null)
  const openingRef = useRef<OpeningStack[]>([])
  battleRef.current = battle
  catalogRef.current = catalog ?? getCachedCatalog()
  logRef.current = log
  summaryRef.current = summary
  battleFieldOverlaysHiddenRef.current = battleFieldOverlaysHidden
  openingRef.current = opening
  movingRef.current = moving
  stackBattleVisualsRef.current = stackBattleVisuals
  heroCastRef.current = heroCast
  combatHeroesRef.current = combatHeroes
  waypointPlanRef.current = waypointPlan
  // Keep live tiles (Void/Barricade stamps) available to the Pixi hover path —
  // that handler closes over the map-init array and must not use a stale copy.
  // Only sync when markers match: assigning on every render made createBattle
  // see prev===field and skip the initial army spawn.
  if (field && fieldRef.current?.battleStarts === field.battleStarts) {
    fieldRef.current = field
  }
  const hoverFieldTiles = field?.tiles
  if (
    battle !== hoverBattleCommitMarkerRef.current.battle ||
    hoverFieldTiles !== hoverBattleCommitMarkerRef.current.tiles
  ) {
    if (
      hoverBattleCommitMarkerRef.current.battle != null ||
      hoverBattleCommitMarkerRef.current.tiles != null
    ) {
      hoverBattleCommitVersionRef.current += 1
    }
    hoverBattleCommitMarkerRef.current = {
      battle,
      tiles: hoverFieldTiles,
    }
  }
  {
    const acting = battle && !log && !moving && !summary ? activeStack(battle) : null
    const actingOwner = acting
      ? combatOwnerPlayer(
          acting,
          session,
          attacker,
          defender,
          siegeTown,
          defenderMobId,
        )
      : null
    aiTurnLockedRef.current = Boolean(actingOwner?.is_ai)
  }

  performCombatIntentRef.current = (intent, stack, current) => {
    if (!catalog || !field) {
      return false
    }
    const live = current.stacks.find((row) => row.id === stack.id) ?? stack
    const attackBlocked = isUnitAttackBlocked(live, catalog)
    const atkUnit = unitById(catalog, live.unitId)
    const atkShape = unitAttackShape(atkUnit)
    let fire = intent.fire && !attackBlocked
    const allowFriendly = intent.allowFriendly === true
    const prefix = intent.logPrefix ?? []
    const originStack = { ...live, q: live.q, r: live.r }
    const aimAtIntent = combatAttackAimFromIntent(
      originStack,
      intent,
      catalog,
      field.tiles,
      current,
    )
    const attackStand = aimAtIntent.stand ?? {
      q: originStack.q,
      r: originStack.r,
    }
    const needsMoveFirst =
      intent.steps.length > 0 ||
      attackStand.q !== originStack.q ||
      attackStand.r !== originStack.r
    let walkSteps = intent.steps
    if (needsMoveFirst && walkSteps.length === 0) {
      const reachable = combatMovementReachable(
        originStack,
        current,
        field.tiles,
        catalog,
      )
      walkSteps = reachable.get(hexKey(attackStand.q, attackStand.r)) ?? []
    }
    if (needsMoveFirst && walkSteps.length === 0) {
      const unitName = unitById(catalog, live.unitId)?.name ?? 'Unit'
      setHoverTarget(null)
      queueBattleLogRef.current({
        lines: [
          `${unitName} cannot reach the hex needed to attack.`,
        ],
        holdTurn: true,
      })
      return false
    }
    if (!needsMoveFirst && fire) {
      const resolved = resolveAttack(
        current,
        stack.id,
        catalog,
        aimAtIntent,
        field.tiles,
        combatHeroes,
        Math.random,
        undefined,
        allowFriendly,
      )
      if (!resolved) {
        return false
      }
      setHoverTarget(null)
      presentAttackRef.current(resolved, prefix, false, current)
      return true
    }
    if (walkSteps.length === 0) {
      setHoverTarget(null)
      presentTurnEndRef.current(current, stack.id, [
        ...prefix,
        movementLogLine(stack, catalog, 0),
      ])
      return true
    }
    const gen = (walkGenRef.current += 1)
    noteBattleMoving(true, 'walk')
    setMoving(true)
    setHoverTarget(null)
    reachApiRef.current?.draw([])
    void (async () => {
      let latest = current
      const trapLines: string[] = []
      const hazardAcc = emptyWalkHazardAcc()
      const unitName = unitById(catalog, stack.unitId)?.name ?? 'Unknown'
      let stepsDone = 0
      {
        const walker = latest.stacks.find((row) => row.id === stack.id)
        if (walker) {
          // Void (no full_path): leave GE on vacated origin once per move.
          const left = tryLeaveGroundEffectOnMoveOrigin(
            latest,
            stack.id,
            catalog,
            { q: walker.q, r: walker.r },
            field.tiles,
          )
          latest = left.battle
          trapLines.push(...left.lines)
          if (left.tiles && left.tiles !== field.tiles) {
            setField((prev) =>
              prev ? { ...prev, tiles: left.tiles! } : prev,
            )
            field.tiles.splice(0, field.tiles.length, ...left.tiles)
          }
        }
      }
      const moveSettings = battleAnimSettings(catalog)
      const pathMoveUnit = unitById(catalog, stack.unitId)
      const pathMoveSecPerHex = battleMoveSecPerHexForUnit(pathMoveUnit, catalog)
      const pathStartStack = latest.stacks.find((row) => row.id === stack.id)
      const pathStartQ = pathStartStack?.q ?? stack.q
      const pathStartR = pathStartStack?.r ?? stack.r
      const pathFeet = buildBattleMovePathFeet(
        field.anchors,
        field.hexPx,
        moveSettings.footOffsetPct,
        combatStackFootprint(stack, catalog),
        stack.side,
        pathStartQ,
        pathStartR,
        walkSteps,
      )
      const pathAnimSet = unitBattleSheetsRef.current.get(stack.unitId)
      const pathUseMoveSheet =
        stackUsesBattleAnim(
          stack,
          catalog,
          unitBattleSheetsRef.current,
          polymorphBattleSheetRef.current,
        ) &&
        Boolean(pathAnimSet?.sheets.Move)
      const pathSession = await beginBattleMovePathPresentation({
        stack,
        catalog,
        pathFeet,
        settings: moveSettings,
        moveSecPerHex: pathMoveSecPerHex,
        moveStem: pathUseMoveSheet ? pathAnimSet!.stem : null,
        movePartnerStem: pathAnimSet?.partnerSoundStem ?? null,
        useMoveSheet: pathUseMoveSheet,
        moveFrameCount: pathAnimSet?.sheets.Move?.frames.length ?? 1,
        idleFrameCount: pathAnimSet?.sheets.Idle?.frames.length ?? 1,
        setStackVisuals: setStackBattleVisuals,
        isCancelled: () => walkGenRef.current !== gen,
      })
      const endPathVisual = () =>
        endBattleMovePathPresentation(
          pathSession,
          pathFeet,
          catalog,
          () => walkGenRef.current !== gen,
        )
      let waypointIndex = 0
      for (const step of walkSteps) {
        if (walkGenRef.current !== gen) {
          await endPathVisual()
          return
        }
        waypointIndex += 1
        await awaitBattleMovePathPresentationWaypoint(
          pathSession,
          waypointIndex,
          () => walkGenRef.current !== gen,
        )
        if (walkGenRef.current !== gen) {
          await endPathVisual()
          return
        }
        // Vacated-hex leave-behind is ground_effect only (Void GE id 5).
        latest = moveStack(latest, stack.id, step.q, step.r)
        {
          // Worms/Riders (full_path): leave GE on each entered hex.
          const left = tryLeaveGroundEffectOnMoveStep(
            latest,
            stack.id,
            catalog,
            step,
            field.tiles,
          )
          latest = left.battle
          trapLines.push(...left.lines)
          if (left.tiles && left.tiles !== field.tiles) {
            setField((prev) =>
              prev ? { ...prev, tiles: left.tiles! } : prev,
            )
            field.tiles.splice(0, field.tiles.length, ...left.tiles)
          }
        }
        stepsDone += 1
        const beforeTrigger = latest
        const boom = tryTriggerGroundEffectsOnEnter(
          latest,
          stack.id,
          catalog,
          field.tiles,
          combatHeroesRef.current,
          Math.random,
          { isFinalMoveStep: waypointIndex >= walkSteps.length },
        )
        latest = boom.battle
        trapLines.push(...boom.lines)
        const hazard = applyStandingHazards(
          latest,
          stack.id,
          catalog,
          field.tiles,
          combatHeroesRef.current,
        )
        latest = hazard.battle
        absorbWalkHazard(hazardAcc, hazard)
        const flashKeys = [...boom.hitKeys, ...hazard.hitKeys]
        const triggerMoments = [
          ...(boom.spellFxMoments ?? []),
          ...(hazard.spellFxMoments ?? []),
        ]
        const triggerHasFx = triggerMoments.length > 0
        if (!triggerHasFx && flashKeys.length > 0) {
          setHitFlash({
            n: Date.now(),
            groups: [{ keys: flashKeys, color: 'red' }],
          })
        }
        if (triggerHasFx) {
          await presentResolvedSpellFxMoments(
            triggerMoments,
            beforeTrigger,
            latest,
            latest.stacks,
            () => walkGenRef.current !== gen,
          )
        }
        await emitFctWithCover(latest.stacks, [
          ...(boom.displayBundles ?? []),
          ...(hazard.displayBundles ?? []),
        ], {
          isCancelled: () => walkGenRef.current !== gen,
          reactionsAlongsideFct: triggerHasFx,
          inPlaceHitStackIds: new Set([stack.id]),
        })
        setBattle(latest)
        const walker = latest.stacks.find((row) => row.id === stack.id)
        if (!walker || walker.qty <= 0) {
          if (walkGenRef.current !== gen) {
            await endPathVisual()
            return
          }
          await endPathVisual()
          noteBattleMoving(false, 'walk-wipe')
          setMoving(false)
          presentTurnEndRef.current(
            latest,
            stack.id,
            [
              ...prefix,
              ...trapLines,
              ...walkHazardLogLines(hazardAcc, unitName),
              movementLogLine(stack, catalog, stepsDone),
            ],
            false,
            false,
            false,
            true,
          )
          return
        }
        if (isStunned(walker, catalog)) {
          if (walkGenRef.current !== gen) {
            await endPathVisual()
            return
          }
          await endPathVisual()
          noteBattleMoving(false, 'walk-stun')
          setMoving(false)
          const stunId = stunConditionId(catalog)
          const name = unitById(catalog, walker.unitId)?.name ?? 'Unknown'
          presentTurnEndRef.current(
            applyConsumedCondition(latest, stack.id, stunId),
            stack.id,
            [
              ...prefix,
              ...trapLines,
              ...walkHazardLogLines(hazardAcc, unitName),
              movementLogLine(stack, catalog, stepsDone),
              `${walker.qty} ${name} are stunned and can act no further.`,
            ],
            false,
            false,
            false,
            true,
          )
          return
        }
      }
      await endPathVisual()
      if (walkGenRef.current !== gen) {
        return
      }
      noteBattleMoving(false, 'walk-end')
      setMoving(false)
      const hazardLines = walkHazardLogLines(hazardAcc, unitName)
      // Tempest: Storm scatter only after an actual move (not in-place attacks).
      if (stepsDone > 0) {
        const scatter = tryTempestStormScatter(
          latest,
          stack.id,
          catalog,
          field.tiles,
          combatHeroes,
          Math.random,
        )
        latest = scatter.battle
        if (scatter.tiles && scatter.tiles !== field.tiles) {
          setField((prev) =>
            prev ? { ...prev, tiles: scatter.tiles! } : prev,
          )
          field.tiles.splice(0, field.tiles.length, ...scatter.tiles)
        }
        trapLines.push(...scatter.lines)
      }
      if (fire) {
        const walker = latest.stacks.find((row) => row.id === stack.id)
        const aimForResolve =
          walker != null
            ? combatAttackAimFromIntent(
                walker,
                {
                  attackTargetId: intent.attackTargetId,
                  aimHex: intent.aimHex,
                  q: intent.q,
                  r: intent.r,
                  arrowDeg: intent.arrowDeg,
                  steps: [],
                  fire: true,
                },
                catalog,
                field.tiles,
                latest,
              )
            : aimAtIntent
        const walkStrikeMods =
          atkShape.shape === 'charge_line'
            ? undefined
            : {
                chargeHexes: stepsDone,
                chargePathOrigin: { q: stack.q, r: stack.r },
              }
        const resolved = resolveAttack(
          latest,
          stack.id,
          catalog,
          aimForResolve,
          field.tiles,
          combatHeroes,
          Math.random,
          walkStrikeMods,
          allowFriendly,
        )
        if (resolved) {
          battleRef.current = latest
          presentAttackRef.current(
            resolved,
            [
              ...prefix,
              ...trapLines,
              ...hazardLines,
              movementLogLine(stack, catalog, stepsDone),
            ],
            true,
            latest,
          )
        } else {
          presentTurnEndRef.current(
            latest,
            stack.id,
            [
              ...prefix,
              ...trapLines,
              ...hazardLines,
              movementLogLine(stack, catalog, stepsDone),
              describeAttackResolveFailure(
                latest,
                stack.id,
                catalog,
                aimForResolve,
                field.tiles,
                allowFriendly,
              ),
            ],
            false,
            false,
            false,
            true,
          )
        }
      } else {
        presentTurnEndRef.current(
          latest,
          stack.id,
          [
            ...prefix,
            ...trapLines,
            ...hazardLines,
            movementLogLine(stack, catalog, stepsDone),
          ],
          false,
          false,
          false,
          true,
        )
      }
    })()
    return true
  }

  onHexClickRef.current = (q, r, zone, shiftKey = false) => {
    if (
      log ||
      moving ||
      movingRef.current ||
      summary ||
      !battle ||
      !catalog ||
      !field
    ) {
      return
    }
    const acting = activeStack(battle)
    const cast = heroCastRef.current
    if (cast?.abilityId != null) {
      const ability = catalog.ability.find((row) => row.id === cast.abilityId)
      const heroStack = battle.stacks.find((row) => row.id === cast.stackId)
      const caster =
        heroStack?.side === 'def' ? defender : attacker
      if (!ability || !heroStack || !caster) {
        setHeroCast(null)
        return
      }
      const stats = ability.stats
      const selfTeleport = stats?.self_teleport === true
      const valid = new Set(
        abilityValidHexKeys(
          catalog,
          ability,
          heroStack.side,
          battle,
          field.tiles,
          cast.teleportUnitId,
        ),
      )
      if (!valid.has(hexKey(q, r))) {
        return
      }
      if (abilityIsBarrierPlacement(ability)) {
        if (!cast.lineAnchorHex) {
          setHoverTarget(null)
          setHeroCast({
            ...cast,
            lineAnchorHex: { q, r },
          })
          return
        }
        finishHeroCastRef.current(
          ability,
          caster,
          heroStack.side,
          heroStack.id,
          {
            targetId: null,
            hex: cast.lineAnchorHex,
            lineDir: barrierAxisFromPointer(cast.lineAnchorHex, { q, r }),
          },
          false,
          'hex-click',
        )
        return
      }
      const occupant =
        stackOccupyingHex(battle.stacks, q, r, catalog) ??
        battle.stacks.find((row) => row.q === q && row.r === r) ??
        null
      // Shadow Step phase 1: pick friendly unit to teleport.
      if (selfTeleport && !cast.teleportUnitId) {
        if (
          !occupant ||
          isHeroStack(occupant) ||
          occupant.side !== heroStack.side ||
          occupant.qty <= 0
        ) {
          return
        }
        setHoverTarget(null)
        setHeroCast({
          ...cast,
          teleportUnitId: occupant.id,
        })
        return
      }
      finishHeroCastRef.current(
        ability,
        caster,
        heroStack.side,
        heroStack.id,
        {
          targetId: selfTeleport
            ? (cast.teleportUnitId ?? null)
            : occupant &&
                occupant.side !== heroStack.side &&
                occupant.qty > 0
              ? occupant.id
              : null,
          hex: { q, r },
          lineDir:
            cast.lineDirIndex != null
              ? axialNeighborDirs()[cast.lineDirIndex % 6] ?? null
              : null,
        },
        false,
        'hex-click',
      )
      return
    }
    if (cast) {
      return
    }
    if (inspectStackId) {
      return
    }
    const actingOwner = acting
      ? combatOwnerPlayer(acting, session, attacker, defender, siegeTown, defenderMobId)
      : null
    if (acting && actingOwner?.is_ai) {
      return
    }
    const heroOnHex = acting
      ? heroStackAtHex(battle, catalog, q, r, acting.side)
      : null
    if (heroOnHex && acting) {
      setHoverTarget(null)
      reachApiRef.current?.draw([])
      setWaypointPlan(null)
      setHeroCast({ stackId: heroOnHex.id, abilityId: null })
      return
    }
    if (combatTileIsDisplayFrame(combatTileAt(field.tiles, q, r))) {
      return
    }
    const occupant =
      stackOccupyingHex(battle.stacks, q, r, catalog) ??
      battle.stacks.find((row) => row.q === q && row.r === r) ??
      null
    const stack = acting
    if (
      stack &&
      !stack.hasActedThisRound &&
      !isFeared(stack, catalog) &&
      !isStunned(stack, catalog) &&
      !isConfused(stack, catalog) &&
      !isPolymorphed(stack, catalog)
    ) {
      const resolveLeg = (from: { q: number; r: number }, to: { q: number; r: number }, budget: number) => {
        const unit = unitById(catalog, stack.unitId)
        const kind = moveKindForUnit(unit, catalog)
        const tombs = tombstoneOccupancyBodies(battle.tombstones, catalog)
        // Blink: single teleport hop — only from the unit's current hex.
        if (unitAttackShape(unit).blinkMovement === true) {
          if (from.q !== stack.q || from.r !== stack.r) {
            return null
          }
          const reach = combatMovementReachable(
            stack,
            battle,
            field.tiles,
            catalog,
            deathKnightShadowMoveAdjust(
              battle,
              catalog,
              combatHeroes,
              stack.side,
              kind,
            ),
          )
          const steps = reach.get(hexKey(to.q, to.r))
          if (!steps || steps.length === 0) {
            return null
          }
          return { steps, remaining: 0 }
        }
        return resolveCombatWaypointLeg(
          from,
          to,
          budget,
          field.tiles,
          kind,
          occupiedForMover(battle.stacks, catalog, stack.id, kind),
          footprintSpecFor(stack, catalog),
          openBridgeMoatKeys(battle, catalog, field.tiles),
          stopOnlyForMover(battle, catalog, field.tiles, kind),
          landingOccupiedForMover(battle.stacks, catalog, stack.id, tombs),
          deathKnightShadowMoveAdjust(
            battle,
            catalog,
            combatHeroes,
            stack.side,
            kind,
          ),
          groundEffectMovementBlockKeys(battle),
        )
      }
      // Shift-click: stage a waypoint (no commit yet).
      if (shiftKey) {
        if (occupant && !isHeroStack(occupant)) {
          return
        }
        const fullBudget = unitIsStationary(unitById(catalog, stack.unitId))
          ? 0
          : (stackMoveSpeed(stack, catalog) ?? 0)
        const base =
          waypointPlan &&
          waypointPlan.origin.q === stack.q &&
          waypointPlan.origin.r === stack.r
            ? waypointPlan
            : createWaypointPlan({ q: stack.q, r: stack.r }, fullBudget)
        const next = tryAppendWaypoint(base, { q, r }, resolveLeg)
        if (!next) {
          return
        }
        setWaypointPlan(next)
        setHoverTarget({
          icon: 'move',
          q,
          r,
          steps: next.steps,
          attackTargetId: null,
          fire: false,
          impactKeys: [],
          label: `WP ${next.waypoints.length} · ${formatMp(next.remaining)} left`,
        })
        reachApiRef.current?.draw(waypointStepKeys(next))
        return
      }
      // Normal click with staged waypoints: path through them, then to aim.
      if (waypointPlan && waypointPlan.waypoints.length > 0) {
        const virtual: CombatStack = {
          ...stack,
          q: waypointPlan.end.q,
          r: waypointPlan.end.r,
        }
        const intent = combatHover(
          virtual,
          { q, r },
          battle,
          field.tiles,
          catalog,
          zone,
          combatHeroes,
        )
        const act =
          intent != null &&
          (intent.fire ||
            intent.steps.length > 0 ||
            waypointPlan.steps.length > 0)
        if (act && intent) {
          setWaypointPlan(null)
          performCombatIntentRef.current(
            {
              ...intent,
              steps: [...waypointPlan.steps, ...intent.steps],
            },
            stack,
            battle,
          )
          return
        }
        setWaypointPlan(null)
      }
      const intent = combatHover(
        stack,
        { q, r },
        battle,
        field.tiles,
        catalog,
        zone,
        combatHeroes,
      )
      const act =
        intent != null && (intent.fire || intent.steps.length > 0)
      if (act && intent) {
        setWaypointPlan(null)
        performCombatIntentRef.current(intent, stack, battle)
        return
      }
    }
    if (occupant && !isHeroStack(occupant) && occupant.qty > 0) {
      setHoverTarget(null)
      reachApiRef.current?.draw([])
      setInspectStackId(occupant.id)
    }
  }

  const buildCombatArchive = (): CombatLogExitPayload | undefined => {
    const pending = pendingSummaryRef.current ?? summary
    if (!pending) {
      return undefined
    }
    const meta = escapeMetaRef.current
    return {
      summary: pending,
      lines: [...combatTranscriptRef.current],
      escapeKind: meta?.kind,
      surrenderGold: meta?.gold,
      escapingHeroId: meta?.heroId,
    }
  }

  const exitCombat = (levelUp?: LevelUpNotice | null) => {
    onExit(levelUp ?? null, buildCombatArchive())
  }

  const prepareBattleEndPresentation = () => {
    clearBattleFieldOverlayChrome()
    battleFieldOverlaysHiddenRef.current = true
    setBattleFieldOverlaysHidden(true)
    attackDisplayBattleRef.current = null
    setAttackDisplayBattle(null)
    setBadgeQtyOverrides({})
    setBattleProjectiles([])
    setBattleImpacts([])
    setBattleShapes([])
    setBattleSpellBolts([])
    setBattleSpellGlows([])
    setBattleSpellBehind([])
    setBattleSpellGround([])
    setHitFlash(null)
    cameraShakeRef.current = null
    setTeleportVanishStackId(null)
    setInspectStackId(null)
    setHoverInspectId(null)
    setHoverTarget(null)
    setMidBattleAppearPaint(null)
    setMidBattleDisappearPaint(null)
    reachApiRef.current?.draw([])
  }

  const presentPendingCombatSummary = () => {
    const pending = pendingSummaryRef.current
    if (!pending) {
      return
    }
    setHoverTarget(null)
    setLog(null)
    prepareBattleEndPresentation()
    const endSecs = effectiveCombatEndTimerSec()
    if (endSecs === 0) {
      exitCombat(pending.levelUpNotice ?? null)
      return
    }
    setSummary(pending)
  }
  const presentPendingCombatSummaryRef = useRef(presentPendingCombatSummary)
  presentPendingCombatSummaryRef.current = presentPendingCombatSummary

  useEffect(() => {
    if (!import.meta.env.DEV) {
      return
    }
    const handler = () => {
      if (summaryRef.current) {
        return
      }
      pendingSummaryRef.current = {
        loserPlayer: 1,
        loserHeroName: 'Dev Loser',
        winnerPlayer: 1,
        winnerHeroName: 'Dev Winner',
        loserLosses: [{ qty: 1, unitName: 'Test Unit' }],
        winnerLosses: [],
        winnerGains: [],
        xpLines: [],
      }
      presentPendingCombatSummaryRef.current()
    }
    window.addEventListener('heroes-dev-force-battle-summary', handler)
    const castHandler = (ev: Event) => {
      const detail = (ev as CustomEvent<{
        abilityId: number
        targetStackId: string
      }>).detail
      if (!detail?.abilityId || !detail?.targetStackId) {
        return
      }
      const current = battleRef.current
      const cat = getCachedCatalog()
      if (!current || !cat) {
        console.warn('[heroesBattleRepro] castHeroAbility: no battle/catalog')
        return
      }
      const ability = cat.ability.find((row) => row.id === detail.abilityId)
      const target = current.stacks.find(
        (row) => row.id === detail.targetStackId,
      )
      const heroStack =
        current.stacks.find(
          (row) =>
            isHeroStack(row) &&
            row.qty > 0 &&
            row.side === 'atk' &&
            !row.hasActedThisRound,
        ) ??
        current.stacks.find(
          (row) => isHeroStack(row) && row.qty > 0 && row.side === 'atk',
        )
      if (!ability || !target || !heroStack) {
        console.warn('[heroesBattleRepro] castHeroAbility: missing', {
          ability: Boolean(ability),
          target: Boolean(target),
          heroStack: Boolean(heroStack),
        })
        return
      }
      const caster =
        getSession().heroes.find((row) => row.id === heroStack.heroId) ??
        (heroStack.side === 'atk' ? attacker : defender)
      if (!caster) {
        console.warn('[heroesBattleRepro] castHeroAbility: no caster hero')
        return
      }
      const castCost = abilityCastCost(ability)
      updateSession((session) => ({
        ...session,
        heroes: session.heroes.map((row) => {
          if (row.id !== caster.id) {
            return row
          }
          const learned = row.learned_abilities ?? []
          return {
            ...row,
            current_energy: Math.max(row.current_energy, castCost + 10, 100),
            learned_abilities: learned.includes(detail.abilityId)
              ? learned
              : [...learned, detail.abilityId],
          }
        }),
      }))
      flushSync(() => {
        setHeroCast({
          stackId: heroStack.id,
          abilityId: detail.abilityId,
        })
      })
      onHexClickRef.current(target.q, target.r, 'center', false)
    }
    window.addEventListener('heroes-dev-cast-hero-ability', castHandler)
    const hexClickHandler = (ev: Event) => {
      const detail = (ev as CustomEvent<{ q: number; r: number }>).detail
      if (detail?.q == null || detail?.r == null) {
        return
      }
      onHexClickRef.current(detail.q, detail.r, 'center', false)
    }
    window.addEventListener('heroes-dev-hex-click', hexClickHandler)
    const hazardHandler = (ev: Event) => {
      const variant = (ev as CustomEvent<{ variant: DevTurnStartHazardVariant }>)
        .detail?.variant
      if (!variant) {
        return
      }
      const current = battleRef.current
      const cat = catalogRef.current
      const tiles = fieldRef.current?.tiles
      if (!current || !cat || !tiles) {
        console.warn('[heroesBattleRepro] turn-start hazard: need battle/field')
        return
      }
      const seeded = seedDevTurnStartHazardTest(
        current,
        cat,
        tiles,
        combatHeroesRef.current,
        variant,
      )
      if ('error' in seeded) {
        console.warn(`[heroesBattleRepro] ${seeded.error}`)
        return
      }
      moatStartKeyRef.current = null
      setBattle(seeded.battle)
      for (const line of seeded.lines) {
        appendBattleAnimCombatLog(line)
      }
    }
    window.addEventListener('heroes-dev-turn-start-hazard', hazardHandler)
    const w = window as unknown as {
      __heroesPeekStacks?: () => CombatStack[]
      __heroesCombatTranscript?: () => string[]
      __heroesPeekBattleUi?: () => {
        activeId: string | null
        activeIndex: number
        round: number
        moving: boolean
        logOpen: boolean
        aiLocked: boolean
      } | null
    }
    w.__heroesPeekStacks = () => battleRef.current?.stacks ?? []
    w.__heroesCombatTranscript = () => [...combatTranscriptRef.current]
    w.__heroesPeekBattleUi = () => {
      const b = battleRef.current
      if (!b) {
        return null
      }
      const acting = activeStack(b)
      return {
        activeId: acting?.id ?? null,
        activeIndex: b.activeIndex,
        round: b.round,
        moving: movingRef.current,
        logOpen: logRef.current != null,
        aiLocked: aiTurnLockedRef.current,
      }
    }
    return () => {
      window.removeEventListener('heroes-dev-force-battle-summary', handler)
      window.removeEventListener('heroes-dev-cast-hero-ability', castHandler)
      window.removeEventListener('heroes-dev-hex-click', hexClickHandler)
      window.removeEventListener('heroes-dev-turn-start-hazard', hazardHandler)
      delete w.__heroesPeekStacks
      delete w.__heroesCombatTranscript
      delete w.__heroesPeekBattleUi
    }
  }, [attacker, defender])

  const mobKillWinnerHeroId = (battle: CombatBattle): string | null => {
    if (!catalog) {
      return null
    }
    const loserSide = defeatedSide(battle, catalog)
    if (!loserSide) {
      return null
    }
    const winnerSide: CombatSide = loserSide === 'atk' ? 'def' : 'atk'
    return winnerSide === 'atk' ? attackerHeroId : defenderHeroId ?? null
  }

  const queueMobKillItemDrop = (
    killSnap: import('../session/mobKillRewards').MobKillRewardSnapshot,
    winnerHeroId: string,
  ) => {
    if (!catalog) {
      presentPendingCombatSummary()
      return
    }
    void applyMobKillItemReward(
      getSession(),
      catalog,
      winnerHeroId,
      killSnap,
    ).then(({ session, lines }) => {
      if (lines.length > 0) {
        updateSession(() => session)
        syncRuntimeGroundItems()
        const base = pendingSummaryRef.current
        if (base) {
          pendingSummaryRef.current = {
            ...base,
            rewardLines: [...(base.rewardLines ?? []), ...lines],
          }
        }
      }
      presentPendingCombatSummary()
    }).catch((error) => {
      logConfigOnce(
        'combat:mob_kill_item',
        `[combat] mob kill item reward failed: ${errorMessage(error, 'unknown error')}`,
      )
      const base = pendingSummaryRef.current
      if (base) {
        pendingSummaryRef.current = {
          ...base,
          rewardLines: [
            ...(base.rewardLines ?? []),
            `[rewards] Item drop failed: ${errorMessage(error, 'unknown error')}`,
          ],
        }
      }
      presentPendingCombatSummary()
    })
  }

  const finishCombat = (current: CombatBattle) => {
    if (!catalog || !defeatedSide(current, catalog)) {
      return false
    }
    if (!pendingSummaryRef.current && catalog) {
      const killSnap = captureMobKillSnapshotIfLive(
        getSession(),
        catalog,
        defenderMobId,
        openingRef.current,
      )
      const result = commitCombatOutcome(
        catalog,
        attackerHeroId,
        defenderHeroId,
        current,
        openingRef.current,
        siegeTownId,
        defenderMobId,
      )
      if (result) {
        pendingSummaryRef.current = result
        if (killSnap && defenderMobId) {
          const winnerId = mobKillWinnerHeroId(current)
          if (winnerId) {
            queueMobKillItemDrop(killSnap, winnerId)
            return true
          }
        }
      }
    }
    const pending = pendingSummaryRef.current
    if (!pending) {
      return false
    }
    if (movingRef.current) {
      pendingSummaryAfterAnimsRef.current = true
      return true
    }
    presentPendingCombatSummary()
    return true
  }

  const presentEscapeOutcome = (result: CombatSummary) => {
    pendingSummaryRef.current = result
    setHoverTarget(null)
    setHeroCast(null)
    setInspectStackId(null)
    setLog(null)
    setSurrenderConfirm(null)
    setFleeConfirmSide(null)
    setIncomingSurrender(null)
    prepareBattleEndPresentation()
    const newLines = result.xpLines.filter((line) => line.trim().length > 0)
    if (newLines.length > 0) {
      combatTranscriptRef.current.push(...newLines)
      onLiveLogLines?.([...combatTranscriptRef.current])
    }
    const endSecs = effectiveCombatEndTimerSec()
    if (endSecs === 0) {
      exitCombat(result.levelUpNotice ?? null)
      return
    }
    setSummary(result)
  }

  const nextSurrenderGold = (side: CombatSide): number => {
    if (!catalog || !battle) {
      return 0
    }
    const playerId =
      side === 'atk' ? attacker?.player_id : defender?.player_id
    if (!playerId) {
      return 0
    }
    const base =
      lastSurrenderOfferRef.current ??
      baseSurrenderOfferGold(battle, catalog, side)
    const offer =
      lastSurrenderOfferRef.current == null
        ? base
        : escalateSurrenderOffer(catalog, lastSurrenderOfferRef.current, Math.random)
    return cappedSurrenderGold(session, playerId, offer)
  }

  const completeSurrender = (
    escapingSide: CombatSide,
    gold: number,
  ) => {
    if (!catalog || !battle) {
      return
    }
    const cost = surrenderCostMap(gold)
    const escapingHeroId =
      escapingSide === 'atk' ? attackerHeroId : defenderHeroId ?? attackerHeroId
    escapeMetaRef.current = { kind: 'surrender', heroId: escapingHeroId, gold }
    const battleAfter = battle
    const result = commitCombatEscape(
      catalog,
      attackerHeroId,
      defenderHeroId,
      battleAfter,
      openingRef.current,
      escapingSide,
      'surrender',
      siegeTownId,
      defenderMobId,
      cost,
    )
    if (result) {
      lastSurrenderOfferRef.current = gold
      presentEscapeOutcome(result)
    } else {
      escapeMetaRef.current = null
    }
  }

  const sendSurrenderOffer = (escapingSide: CombatSide, gold: number) => {
    if (!catalog || !battle) {
      return
    }
    setSurrenderConfirm(null)
    setFleeConfirmSide(null)
    setSurrenderOfferedRound(battle.round)
    lastSurrenderOfferRef.current = gold
    const winnerSide: CombatSide = escapingSide === 'atk' ? 'def' : 'atk'
    const offeringHero =
      escapingSide === 'atk' ? attacker : defender
    if (!offeringHero) {
      return
    }
    if (defenderMobId) {
      completeSurrender(escapingSide, gold)
      return
    }
    const winnerStack =
      battle.stacks.find((row) => row.side === winnerSide) ?? null
    const winnerOwner = winnerStack
      ? combatOwnerPlayer(
          winnerStack,
          session,
          attacker,
          defender,
          siegeTown,
          defenderMobId,
        )
      : null
    const winnerHero = winnerSide === 'atk' ? attacker : defender
    if (winnerOwner?.is_ai) {
      const accept = aiAcceptsSurrenderOffer(
        catalog,
        battle,
        winnerSide,
        gold,
      )
      if (accept) {
        completeSurrender(escapingSide, gold)
      } else {
        queueBattleLogRef.current({
          lines: [`${winnerHero?.name ?? 'Enemy'} declines the surrender offer.`],
          holdTurn: true,
        })
      }
      return
    }
    setIncomingSurrender({
      escapingSide,
      heroName: offeringHero.name,
      gold,
    })
  }

  const runFlee = (escapingSide: CombatSide) => {
    if (!catalog || !battle) {
      return
    }
    setHeroCast(null)
    const escapingHeroId =
      escapingSide === 'atk' ? attackerHeroId : defenderHeroId ?? attackerHeroId
    escapeMetaRef.current = { kind: 'flee', heroId: escapingHeroId }
    const battleAfter = applyFleeLossesToBattle(
      battle,
      catalog,
      escapingSide,
      Math.random,
    )
    const result = commitCombatEscape(
      catalog,
      attackerHeroId,
      defenderHeroId,
      battleAfter,
      openingRef.current,
      escapingSide,
      'flee',
      siegeTownId,
      defenderMobId,
    )
    if (result) {
      presentEscapeOutcome(result)
    } else {
      escapeMetaRef.current = null
      queueBattleLogRef.current({
        lines: ['Flee failed — could not leave the battle.'],
        holdTurn: true,
      })
    }
  }

  const appendRoundMarkerIfNew = (advanced: CombatBattle) => {
    const prevRound = battleRef.current?.round ?? 0
    if (advanced.round > prevRound) {
      combatTranscriptRef.current.push(...combatRoundMarkerLines(advanced.round))
      onLiveLogLines?.([...combatTranscriptRef.current])
    }
  }

  const presentRoundAdvance = (advanced: CombatBattle) => {
    const before = battleRef.current
    attackDisplayBattleRef.current = null
    setAttackDisplayBattle(null)
    appendRoundMarkerIfNew(advanced)
    const groups = [
      {
        keys: advanced.roundHitKeys ?? [],
        color: 'red' as HitFlashColor,
      },
      {
        keys: advanced.roundHealKeys ?? [],
        color: 'green' as HitFlashColor,
      },
    ].filter((group) => group.keys.length > 0)
    if (groups.length > 0) {
      setHitFlash({ n: Date.now(), groups })
    }
    void (async () => {
      const cat = catalogRef.current
      const unfadeId =
        cat != null ? activeStackVanishUnfadeId(before, advanced, cat) : null
      if (unfadeId) {
        noteBattleMoving(true, 'vanish-unfade')
        movingRef.current = true
        setMoving(true)
      }
      setBattle(advanced)
      battleRef.current = advanced
      if (cat) {
        vanishPaintRef.current.syncStacks(
          advanced.stacks,
          cat,
          performance.now(),
        )
      }
      if (unfadeId && cat) {
        await awaitVanishPaintPresentation(
          vanishPaintRef.current,
          [unfadeId],
          cat,
        )
        movingRef.current = false
        setMoving(false)
        noteBattleMoving(false, 'vanish-unfade-end')
      }
      if (advanced.roundDisplayBundles?.length || advanced.order[advanced.activeIndex]) {
        const activeId = advanced.order[advanced.activeIndex]
        const active = advanced.stacks.find((row) => row.id === activeId)
        const marker = active
          ? [
              {
                targetId: active.id,
                events: [
                  {
                    stackId: active.id,
                    lines: [] as import('./combatDisplayEvent').FctLine[],
                    badgeQty: active.qty,
                  },
                ],
              },
            ]
          : []
        await emitFctWithCover(advanced.stacks, [
          ...(advanced.roundDisplayBundles ?? []),
          ...marker,
        ])
      }
      if (advanced.roundLog && advanced.roundLog.length > 0) {
        queueBattleLogRef.current({ lines: advanced.roundLog, holdTurn: true })
        setBattle({
          ...advanced,
          roundLog: [],
          roundHitKeys: undefined,
          roundHealKeys: undefined,
          roundDisplayBundles: undefined,
        })
        battleRef.current = {
          ...advanced,
          roundLog: [],
          roundHitKeys: undefined,
          roundHealKeys: undefined,
          roundDisplayBundles: undefined,
        }
      } else if (advanced.roundDisplayBundles?.length) {
        setBattle({
          ...advanced,
          roundDisplayBundles: undefined,
        })
        battleRef.current = {
          ...advanced,
          roundDisplayBundles: undefined,
        }
      }
    })()
  }

  const dismissLog = () => {
    const current = battleRef.current
    const currentLog = logRef.current
    if (!currentLog) {
      return
    }
    const cat = catalogRef.current
    if (!current || !cat) {
      setLog(null)
      return
    }
    if (finishCombat(current)) {
      return
    }
    const active = activeStack(current)
    const hold =
      currentLog.holdTurn === true && active?.hasActedThisRound !== true
    setLog(null)
    if (
      pendingSummaryAfterAnimsRef.current &&
      pendingSummaryRef.current
    ) {
      pendingSummaryAfterAnimsRef.current = false
      presentPendingCombatSummary()
      return
    }
    if (!hold) {
      const advanced = advanceTurn(current, cat, Math.random, {
        tiles: fieldRef.current?.tiles,
        heroes: combatHeroesRef.current,
      })
      presentRoundAdvance(advanced)
    }
  }
  const flushCombatPopupsAfterAnims = () => {
    if (movingRef.current) {
      return
    }
    const pendingLog = pendingBattleLogPopupRef.current
    if (pendingLog) {
      pendingBattleLogPopupRef.current = null
      const skipPopup =
        pendingLog.lines.length === 0 ||
        effectiveCombatLogTimerSec() === 0
      const pendingActive = battleRef.current
        ? activeStack(battleRef.current)
        : null
      const pendingHolds =
        pendingLog.holdTurn === true &&
        pendingActive?.hasActedThisRound !== true
      if (!skipPopup) {
        setLog(pendingLog)
      } else if (!pendingHolds) {
        const current = battleRef.current
        const cat = catalogRef.current
        if (current && cat && !finishCombat(current)) {
          const advanced = advanceTurn(current, cat, Math.random, {
            tiles: fieldRef.current?.tiles,
            heroes: combatHeroesRef.current,
          })
          presentRoundAdvance(advanced)
        }
      }
    }
    if (
      pendingSummaryAfterAnimsRef.current &&
      pendingSummaryRef.current &&
      !logRef.current
    ) {
      pendingSummaryAfterAnimsRef.current = false
      presentPendingCombatSummary()
    }
  }

  /** Show battle log, or skip entirely when combat_log_timer is 0. */
  const queueBattleLog = (payload: BattleLog) => {
    if (payload.lines.length > 0) {
      combatTranscriptRef.current.push(...payload.lines)
      onLiveLogLines?.([...combatTranscriptRef.current])
    }
    const skipPopup =
      payload.lines.length === 0 ||
      effectiveCombatLogTimerSec() === 0
    if (skipPopup) {
      if (payload.lines.length === 0 && payload.holdTurn === true) {
        appendBattleAnimCombatLog(
          '[Dev] AI turn fail-safe (log): empty holdTurn popup skipped',
        )
        return
      }
      // Apply dismiss side-effects without painting the popup.
      const current = battleRef.current
      const cat = catalogRef.current
      if (!current || !cat) {
        return
      }
      if (finishCombat(current)) {
        return
      }
      const activeNow = activeStack(current)
      const holds =
        payload.holdTurn === true && activeNow?.hasActedThisRound !== true
      if (!holds) {
        const advanced = advanceTurn(current, cat, Math.random, {
          tiles: fieldRef.current?.tiles,
          heroes: combatHeroesRef.current,
        })
        presentRoundAdvance(advanced)
      }
      return
    }
    if (movingRef.current) {
      pendingBattleLogPopupRef.current = payload
      return
    }
    setLog(payload)
  }
  flushPopupsAfterMovingRef.current = flushCombatPopupsAfterAnims
  queueBattleLogRef.current = queueBattleLog
  dismissLogRef.current = dismissLog

  const applyOutcomeIfOver = (current: CombatBattle) => {
    if (movingRef.current) {
      return
    }
    if (pendingSummaryRef.current || !catalog || !defeatedSide(current, catalog)) {
      return
    }
    const killSnap = captureMobKillSnapshotIfLive(
      getSession(),
      catalog,
      defenderMobId,
      openingRef.current,
    )
    const result = commitCombatOutcome(
      catalog,
      attackerHeroId,
      defenderHeroId,
      current,
      openingRef.current,
      siegeTownId,
      defenderMobId,
    )
    if (!result) {
      return
    }
    pendingSummaryRef.current = result
    if (killSnap && defenderMobId) {
      const winnerId = mobKillWinnerHeroId(current)
      if (winnerId) {
        queueMobKillItemDrop(killSnap, winnerId)
        return
      }
    }
    finishCombat(current)
  }

  const presentHeroSpellOutcome = async (
    ability: AbilityRow,
    beforeBattle: CombatBattle,
    resolved: import('./ability').AbilityResolve,
    stacks: CombatStack[],
    casterSide: CombatSide,
    heroStackId: string,
    aim: { q: number; r: number; targetId?: string | null },
    bundles:
      | import('./combatDisplayEvent').HitDisplayBundle
      | import('./combatDisplayEvent').HitDisplayBundle[]
      | null
      | undefined,
    opts?: EmitFctPresentationOpts & {
      resolvedBattle?: CombatBattle
      onReleaseStacks?: (stackIds: string[]) => void
      beatReadyAt?: Map<string, number>
      onStackSlide?: (stackId: string) => Promise<void>
    },
  ): Promise<void> => {
    const catalogLive = getCachedCatalog()
    const spellSettings = catalogLive ? spellFxSettings(catalogLive) : null
    const useSpellFx =
      catalogLive &&
      field &&
      spellSettings &&
      abilityUsesSpellFxVisuals(ability)
    const bundleList = bundles == null ? [] : Array.isArray(bundles) ? bundles : [bundles]
    const guardianSaveStackIds = new Set(
      (resolved.spellFxMoments ?? [])
        .filter((row) => row.abilityId === GUARDIAN_ANGEL_ABILITY_ID)
        .map((row) => row.syncStackId)
        .filter((id): id is string => Boolean(id)),
    )
    const presentBundleGroup = async (
      group: import('./combatDisplayEvent').HitDisplayBundle[],
      orderLabel?: string,
      releaseStacks = true,
    ) => {
      const ids = stackIdsFromHitBundles(group)
      const afterStacks = opts?.resolvedBattle?.stacks ?? stacks
      await emitFctWithCover(afterStacks, group, {
        ...opts,
        reactionsAlongsideFct: Boolean(useSpellFx),
        onCoverStarted: orderLabel
          ? () => {
              appendBattleAnimCombatLog(
                `Spell order: ${orderLabel} cover`,
              )
            }
          : undefined,
        onFctEmitted: orderLabel
          ? () => {
              appendBattleAnimCombatLog(
                `Spell order: ${orderLabel} FCT`,
              )
              appendBattleAnimCombatLog(
                `Spell order: ${orderLabel} Icon Line`,
              )
            }
          : undefined,
      })
      if (releaseStacks) {
        const releaseNow = ids.filter((id) => !guardianSaveStackIds.has(id))
        opts?.onReleaseStacks?.(releaseNow)
      }
    }
    const casterHeroForFx = (() => {
      const stack =
        stacks.find((row) => row.id === heroStackId) ??
        beforeBattle.stacks.find((row) => row.id === heroStackId)
      if (!stack?.heroId) {
        return null
      }
      return getSession().heroes.find((row) => row.id === stack.heroId) ?? null
    })()
    const spellFxMomentOpts = (cancelled?: () => boolean) => {
      const catalogLive = getCachedCatalog()
      const spellSettings = catalogLive ? spellFxSettings(catalogLive) : null
      if (!catalogLive || !field || !spellSettings) {
        return null
      }
      return {
        beforeBattle,
        afterBattle: resolved.battle,
        catalog: catalogLive,
        settings: spellSettings,
        battleSettings: battleAnimSettings(catalogLive),
        casterSide,
        casterStackId: heroStackId,
        casterHero: casterHeroForFx,
        sessionHeroes: getSession().heroes,
        aim: { q: aim.q, r: aim.r, targetId: aim.targetId ?? null },
        stacks:
          attackDisplayBattleRef.current?.stacks ??
          opts?.resolvedBattle?.stacks ??
          stacks,
        hexPx: field.hexPx,
        fieldWidth: field.width,
        fieldHeight: field.height,
        visibleFieldTopY: spellFxVisibleFieldTopY(field.height),
        spellFxVisibility: spellFxVisibilityCtx(field.width, field.height),
        anchors: field.anchors,
        unitSheets: unitBattleSheetsRef.current,
        layers: {
          setProjectiles: setBattleProjectiles,
          setImpacts: setBattleImpacts,
          setBolts: setBattleSpellBolts,
          setGlows: setBattleSpellGlows,
          setBehind: setBattleSpellBehind,
          setGround: setBattleSpellGround,
          onCameraShake: (
            startedMs: number,
            sec: number,
            px: number,
          ) => {
            cameraShakeRef.current = { startedMs, sec, px }
          },
        },
        isCancelled: cancelled ?? opts?.isCancelled,
      }
    }
    const onSpellFxMoment = async (moment: SpellFxMoment) => {
      const fxOpts = spellFxMomentOpts()
      if (!fxOpts) {
        return
      }
      await presentCombatSpellFxMoments([moment], fxOpts)
      const stackId = moment.syncStackId
      if (
        moment.abilityId === GUARDIAN_ANGEL_ABILITY_ID &&
        stackId &&
        opts?.onReleaseStacks
      ) {
        opts.onReleaseStacks([stackId])
        const row = resolved.battle.stacks.find((s) => s.id === stackId)
        if (row && !isHeroStack(row)) {
          setBadgeQtyOverrides((prev) => ({ ...prev, [stackId]: row.qty }))
        }
      }
    }
    if (!useSpellFx) {
      if (bundleList.length > 0) {
        await presentSpellBundlesStaggered(
          bundleList,
          new Map(),
          performance.now(),
          presentBundleGroup,
        )
      }
      return
    }
    const originMs = performance.now()
    setBattleSpellBolts([])
    setBattleSpellGlows([])
    setBattleSpellBehind([])
    setBattleSpellGround([])
    cameraShakeRef.current = null
    const bundlesByTarget = new Map<
      string,
      import('./combatDisplayEvent').HitDisplayBundle[]
    >()
    for (const bundle of bundleList) {
      const list = bundlesByTarget.get(bundle.targetId) ?? []
      list.push(bundle)
      bundlesByTarget.set(bundle.targetId, list)
    }
    const momentsByStack = new Map<string, SpellFxMoment[]>()
    const looseMoments: SpellFxMoment[] = []
    for (const moment of resolved.spellFxMoments ?? []) {
      if (moment.syncStackId) {
        const list = momentsByStack.get(moment.syncStackId) ?? []
        list.push(moment)
        momentsByStack.set(moment.syncStackId, list)
      } else {
        looseMoments.push(moment)
      }
    }
    const landingAt = new Map<string, number>()
    const started = new Set<string>()
    const flightLanded = new Set<string>()
    const remainingHits = new Map<string, number>()
    for (const bundle of bundleList) {
      const hits = bundle.events.filter((ev) =>
        ev.lines.some((line) => line.kind === 'damage'),
      ).length
      if (hits > 0) {
        remainingHits.set(
          bundle.targetId,
          (remainingHits.get(bundle.targetId) ?? 0) + hits,
        )
      }
    }
    let sequenceChain: Promise<void> = Promise.resolve()
    const unitLabel = (stackId: string) =>
      spellFxUnitLabel(catalogLive, stackId, [
        ...beforeBattle.stacks,
        ...stacks,
      ])
    const runStackSequence = async (
      stackId: string,
      landAt: number,
      hitBundle?: import('./combatDisplayEvent').HitDisplayBundle,
      lastHitOnStack = true,
    ) => {
      const beatAt = opts?.beatReadyAt?.get(stackId) ?? 0
      const readyAt = Math.max(landAt, beatAt)
      const delay = Math.max(0, readyAt - performance.now())
      if (delay > 0) {
        await sleep(delay)
      }
      if (opts?.isCancelled?.()) {
        return
      }
      appendBattleAnimCombatLog(
        `Spell order: ${ability.name} landing ${unitLabel(stackId)} [${stackId}]`,
      )
      const group = hitBundle
        ? [hitBundle]
        : (bundlesByTarget.get(stackId) ?? [])
      if (group.length > 0) {
        const tombstones = battleRef.current?.tombstones ?? []
        const beforeById = new Map(
          beforeBattle.stacks.map((row) => [row.id, row]),
        )
        const afterStacks = opts?.resolvedBattle?.stacks ?? stacks
        const reactionIds = spellDisplayReactionTargetIds(
          beforeById,
          afterStacks,
          tombstones,
          group,
        )
        appendBattleAnimCombatLog(
          `Spell order: ${ability.name} hit reaction lookup ${reactionIds.map((id) => `${unitLabel(id)} [${id}]`).join(', ') || '(none)'}`,
        )
      }
      const orderLabel = `${ability.name} ${unitLabel(stackId)}`
      if (group.length > 0) {
        await presentBundleGroup(group, orderLabel, lastHitOnStack)
      } else if (lastHitOnStack) {
        const releaseNow = guardianSaveStackIds.has(stackId) ? [] : [stackId]
        opts?.onReleaseStacks?.(releaseNow)
        appendBattleAnimCombatLog(
          `Spell order: ${orderLabel} Icon Line`,
        )
      }
      if (lastHitOnStack && opts?.onStackSlide) {
        await opts.onStackSlide(stackId)
      }
      if (lastHitOnStack) {
        for (const moment of momentsByStack.get(stackId) ?? []) {
          await onSpellFxMoment(moment)
        }
      }
    }
    const scheduleStack = (
      stackId: string,
      hitBundle?: import('./combatDisplayEvent').HitDisplayBundle,
      landAt = landingAt.get(stackId) ?? originMs,
    ) => {
      if (hitBundle) {
        const left = (remainingHits.get(stackId) ?? 1) - 1
        remainingHits.set(stackId, left)
        sequenceChain = sequenceChain.then(() =>
          runStackSequence(stackId, landAt, hitBundle, left <= 0),
        )
        return
      }
      if (started.has(stackId) || flightLanded.has(stackId)) {
        return
      }
      started.add(stackId)
      sequenceChain = sequenceChain.then(() =>
        runStackSequence(stackId, landAt),
      )
    }
    await runHeroSpellFxTimeline({
      ability,
      resolved,
      beforeBattle,
      casterSide,
      casterStackId: heroStackId,
      casterHero: casterHeroForFx,
      sessionHeroes: getSession().heroes,
      aim,
      catalog: catalogLive,
      settings: spellSettings,
      battleSettings: battleAnimSettings(catalogLive),
      stacks:
        attackDisplayBattleRef.current?.stacks ??
        opts?.resolvedBattle?.stacks ??
        stacks,
      hexPx: field.hexPx,
      fieldWidth: field.width,
      fieldHeight: field.height,
      visibleFieldTopY: spellFxVisibleFieldTopY(field.height),
      spellFxVisibility: spellFxVisibilityCtx(field.width, field.height),
      anchors: field.anchors,
      unitSheets: unitBattleSheetsRef.current,
      layers: {
        setProjectiles: setBattleProjectiles,
        setImpacts: setBattleImpacts,
        setBolts: setBattleSpellBolts,
        setGlows: setBattleSpellGlows,
        setBehind: setBattleSpellBehind,
        setGround: setBattleSpellGround,
        onCameraShake: (startedMs, sec, px) => {
          cameraShakeRef.current = { startedMs, sec, px }
        },
      },
      onPresentBundles: async () => {},
      isCancelled: opts?.isCancelled,
      onStackLanding: (stackId, atMs, hitBundle) => {
        landingAt.set(stackId, atMs)
        if (hitBundle) {
          flightLanded.add(stackId)
        }
        scheduleStack(stackId, hitBundle, atMs)
      },
      spellPlacedTrailKeys: resolved.spellPlacedTrailKeys,
      onRevealGroundHex: revealSpellGroundHex,
      onRevealAllGroundHexes: revealAllSpellGroundHexes,
      onRevealClearedHex: revealSpellClearedHex,
      onRevealAllClearedHexes: revealAllSpellClearedHexes,
    }).then((map) => {
      for (const [id, at] of map) {
        landingAt.set(id, at)
      }
    })
    for (const stackId of bundlesByTarget.keys()) {
      if (flightLanded.has(stackId) || started.has(stackId)) {
        continue
      }
      if (!landingAt.has(stackId)) {
        landingAt.set(stackId, performance.now())
      }
      scheduleStack(stackId)
    }
    await sequenceChain
    for (const moment of looseMoments) {
      await onSpellFxMoment(moment)
    }
    setBattleSpellBolts([])
    setBattleSpellGlows([])
    setBattleSpellBehind([])
    setBattleSpellGround([])
    revealAllSpellGroundHexes()
  }

  const presentResolvedSpellFxMoments = async (
    moments: SpellFxMoment[] | undefined,
    beforeBattle: CombatBattle,
    afterBattle: CombatBattle,
    paintStacks: CombatStack[],
    isCancelled?: () => boolean,
  ) => {
    const catalogLive = catalogRef.current
    const fieldView = fieldRef.current
    const spellSettings = catalogLive ? spellFxSettings(catalogLive) : null
    if (!moments?.length || !catalogLive || !fieldView || !spellSettings) {
      return
    }
    await presentCombatSpellFxMoments(moments, {
      beforeBattle,
      afterBattle,
      catalog: catalogLive,
      settings: spellSettings,
      battleSettings: battleAnimSettings(catalogLive),
      casterSide: 'atk',
      casterStackId: '',
      sessionHeroes: getSession().heroes,
      aim: { q: 0, r: 0 },
      stacks: paintStacks,
      hexPx: fieldView.hexPx,
      fieldWidth: fieldView.width,
      fieldHeight: fieldView.height,
      visibleFieldTopY: spellFxVisibleFieldTopY(fieldView.height),
      spellFxVisibility: spellFxVisibilityCtx(
        fieldView.width,
        fieldView.height,
      ),
      anchors: fieldView.anchors,
      unitSheets: unitBattleSheetsRef.current,
      layers: {
        setProjectiles: setBattleProjectiles,
        setImpacts: setBattleImpacts,
        setBolts: setBattleSpellBolts,
        setGlows: setBattleSpellGlows,
        setBehind: setBattleSpellBehind,
        setGround: setBattleSpellGround,
        onCameraShake: (startedMs, sec, px) => {
          cameraShakeRef.current = { startedMs, sec, px }
        },
      },
      isCancelled,
    })
    setBattleSpellBolts([])
    setBattleSpellGlows([])
    setBattleSpellBehind([])
    setBattleSpellGround([])
    const patch: Record<string, number> = {}
    for (const moment of moments) {
      if (moment.abilityId !== GUARDIAN_ANGEL_ABILITY_ID) {
        continue
      }
      const stackId = moment.syncStackId
      if (!stackId) {
        continue
      }
      const row = afterBattle.stacks.find((s) => s.id === stackId)
      if (row && !isHeroStack(row)) {
        patch[stackId] = row.qty
      }
    }
    if (Object.keys(patch).length > 0) {
      setBadgeQtyOverrides((prev) => ({ ...prev, ...patch }))
    }
  }

  const finishHeroCast = (
    ability: AbilityRow,
    caster: Hero,
    casterSide: CombatSide,
    heroStackId: string,
    aim: {
      targetId: string | null
      hex: { q: number; r: number }
      lineDir?: { q: number; r: number } | null
    },
    holdUnitTurn = false,
    castSource = 'unspecified',
  ): boolean => {
    if (!battle || !catalog || !field) {
      return false
    }
    const heroRow = battle.stacks.find((row) => row.id === heroStackId)
    if (heroRow?.hasActedThisRound) {
      setHeroCast(null)
      return false
    }
    if (!abilityMeetsCastGate(catalog, ability, battle, casterSide)) {
      setHeroCast(null)
      return false
    }
    const liveCaster =
      getSession().heroes.find((row) => row.id === caster.id) ?? caster
    if (
      !canAffordAbility(liveCaster, ability) ||
      !abilityCooldownReady(liveCaster, ability)
    ) {
      setHeroCast(null)
      return false
    }
    const beforeCastBattle = battleRef.current ?? battle
    let resolved: ReturnType<typeof resolveAbility>
    try {
      resolved = resolveAbility(
        beforeCastBattle,
        catalog,
        field.tiles,
        ability,
        caster,
        casterSide,
        aim,
        combatHeroes,
      )
    } catch (err) {
      logAiTurnFailSafe(
        'cast-resolve',
        `${ability.name}: ${formatFailSafeError(err)}`,
      )
      setHeroCast(null)
      unlockBattleInput('cast-resolve-error')
      return false
    }
    setHoverTarget(null)
    setHeroCast(null)
    reachApiRef.current?.draw([])
    if (!resolved) {
      queueBattleLog({
        lines: [`${ability.name} is not designed yet.`],
        holdTurn: true,
      })
      return false
    }
    const spellFxVisual = abilityUsesSpellFxVisuals(ability)
    const heroCastHoldOpts = {
      aimTargetId: aim.targetId,
      spellFxVisual,
    }
    if (resolved.noOp === true) {
      // Utility no-ops should not spend resources/cooldowns nor count as a
      // successful cast — return false so AI can proceed to the unit action
      // instead of retrying the same empty clear forever.
      setLog(null)
      setBattle(resolved.battle)
      applyOutcomeIfOver(resolved.battle)
      if (castSource === 'hex-click') {
        queueBattleLog({
          lines: [`${ability.name} has no effect on that target.`],
          holdTurn: true,
        })
      }
      unlockBattleInput('cast-no-op')
      return false
    }
    if (spellFxVisual) {
      beginSpellPlacedGroundHold(beforeCastBattle, resolved.battle)
      beginSpellClearedPresentationHold(
        beforeCastBattle,
        resolved.battle,
        catalog,
      )
    }
    updateSession((current) => {
      const withArmy = resolved.applySession
        ? resolved.applySession(current)
        : current
      return {
        ...withArmy,
        heroes: withArmy.heroes.map((row) =>
          row.id === caster.id
            ? recordAbilityCast(deductAbilityCost(row, ability), ability.id)
            : row,
        ),
      }
    })
    if (
      resolved.moveDelayMs != null &&
      resolved.moveDelayMs > 0 &&
      resolved.preMoveBattle
    ) {
      const gen = (walkGenRef.current += 1)
      noteBattleMoving(true, 'hero-teleport')
      movingRef.current = true
      setMoving(true)
      const moverId = aim.targetId
      const next = resolved.endsRound
        ? resolved.battle
        : markHeroActed(resolved.battle, heroStackId)
      if (spellFxVisual) {
        beginHeroCastDisplayHold(
          resolved.preMoveBattle,
          resolved,
          next,
          heroCastHoldOpts,
        )
      }
      setBattle(next)
      if (resolved.tiles) {
        setField((prev) =>
          prev ? { ...prev, tiles: resolved.tiles! } : prev,
        )
        field.tiles.splice(0, field.tiles.length, ...resolved.tiles)
      }
      if (!spellFxVisual && resolved.flashes.length > 0) {
        setHitFlash({ n: Date.now(), groups: resolved.flashes })
      }
      void (async () => {
        try {
          if (spellFxVisual) {
            await presentHeroSpellOutcome(
              ability,
              resolved.preMoveBattle!,
              resolved,
              next.stacks,
              casterSide,
              heroStackId,
              { ...aim.hex, targetId: aim.targetId },
              heroCastHitBundles(resolved),
              {
                isCancelled: () => walkGenRef.current !== gen,
                resolvedBattle: next,
                onReleaseStacks: (stackIds) =>
                  releaseHeroCastDisplayStacks(next, stackIds),
              },
            )
          }
          setTeleportVanishStackId(moverId)
          await sleep(resolved.moveDelayMs ?? 500)
          if (walkGenRef.current !== gen) {
            noteBattleMoving(false, 'hero-teleport-cancel')
            movingRef.current = false
            setMoving(false)
            setTeleportVanishStackId(null)
            setBattle(next)
            applyOutcomeIfOver(next)
            return
          }
          noteBattleMoving(false, 'hero-teleport-end')
          movingRef.current = false
          setMoving(false)
          setTeleportVanishStackId(null)
          applyOutcomeIfOver(next)
          queueBattleLog(holdUnitTurn ? { ...resolved.log, holdTurn: true } : resolved.log)
        } catch (err) {
          logAiTurnFailSafe(
            'hero-teleport',
            `${ability.name}: ${formatFailSafeError(err)}`,
          )
          applyOutcomeIfOver(battleRef.current ?? next)
        } finally {
          unlockBattleInput('hero-teleport-end-finally')
          if (spellFxVisual) {
            clearHeroCastDisplayHold()
          }
        }
      })()
      return true
    }
    const pushSlideStackIds = new Set(
      (resolved.pushSlides ?? []).map((row) => row.stackId),
    )
    const pushSlideGen = resolved.pushSlides?.length
      ? (pushSlideGenRef.current += 1)
      : 0
    const beats = resolved.beats
    const appearSlots = resolved.appears ?? []
    const logCastPath = (path: string, walkGen: number) => {
      if (!resolved.pushSlides?.length) {
        return
      }
      logPushSlideFinishHeroCastMeta({
        via: castSource,
        path,
        pushGen: pushSlideGen,
        walkGen,
        slideCount: resolved.pushSlides.length,
      })
    }
    const spellPresentOpts = (
      isCancelled: () => boolean,
      resolvedBattle: CombatBattle,
      extra?: {
        beatReadyAt?: Map<string, number>
        onStackSlide?: (stackId: string) => Promise<void>
      },
    ) => ({
      isCancelled,
      resolvedBattle,
      onReleaseStacks: (stackIds: string[]) => {
        const ids = stackIds.filter((id) => !pushSlideStackIds.has(id))
        if (ids.length > 0) {
          releaseHeroCastDisplayStacks(resolvedBattle, ids)
        }
      },
      ...(extra?.beatReadyAt ? { beatReadyAt: extra.beatReadyAt } : {}),
      ...(extra?.onStackSlide ? { onStackSlide: extra.onStackSlide } : {}),
    })
    const slideOneStack = async (stackId: string) => {
      const slides = (resolved.pushSlides ?? []).filter(
        (row) => row.stackId === stackId,
      )
      if (slides.length === 0) {
        return
      }
      await awaitResolvedPushSlides(
        { pushSlides: slides },
        resolved.battle.stacks,
        { pushSlideGen },
      )
      releaseHeroCastDisplayStacks(resolved.battle, [stackId])
    }
    if (beats && beats.length > 0) {
      const gen = (walkGenRef.current += 1)
      logCastPath('beats', gen)
      const next = resolved.endsRound
        ? resolved.battle
        : markHeroActed(resolved.battle, heroStackId)
      beginHeroCastDisplayHold(
        beforeCastBattle,
        resolved,
        next,
        heroCastHoldOpts,
      )
      if (resolved.pushSlides?.length) {
        logPushSlideQueued(catalog, resolved.battle.stacks, resolved.pushSlides)
      }
      noteBattleMoving(true, 'hero-cast-beats')
      movingRef.current = true
      setMoving(true)
      setBattle(next)
      if (resolved.tiles) {
        setField((prev) =>
          prev ? { ...prev, tiles: resolved.tiles! } : prev,
        )
        field.tiles.splice(0, field.tiles.length, ...resolved.tiles)
      }
      void (async () => {
        try {
        const originMs = performance.now()
        const beatStarts = buildBeatStartTimes(
          originMs,
          beats.length,
          ABILITY_BEAT_MS,
        )
        const beatLinkedAppears = heroCastBeatLinkedAppears(beats, appearSlots)
        const runHeroCastAppears = async (beatTiming: boolean) => {
          if (appearSlots.length === 0 || !catalog || !field) {
            return
          }
          const appearIds = appearSlots.map((row) => row.stackId)
          const appearOriginMs = beatTiming ? originMs : performance.now()
          await runMidBattleAppearPresentation({
            catalog,
            battle: next,
            slots: appearSlots,
            originMs: appearOriginMs,
            beatStartMs: beatTiming ? beatStarts : [],
            beatStackIds: beatTiming ? beatAppearStackIds(beats) : [],
            sheets: unitBattleSheetsRef.current,
            hexPx: field.hexPx,
            fieldHeight: field.height,
            setPaint: setMidBattleAppearPaint,
            onRevealFlash: (groups) => {
              if (!spellFxVisual) {
                setHitFlash({ n: Date.now(), groups })
              }
            },
            anchors: field.anchors,
            setImpacts: setBattleImpacts,
            isCancelled: () => walkGenRef.current !== gen,
            onPaintArmed: () => {
              if (appearIds.length > 0) {
                releaseHeroCastDisplayStacks(next, appearIds)
              }
            },
          })
        }
        if (spellFxVisual) {
          const beatReadyAt = new Map<string, number>()
          for (let i = 0; i < beats.length; i += 1) {
            const ready = beatStarts[i] ?? originMs + i * ABILITY_BEAT_MS
            for (const bundle of beats[i]!.displayBundles ?? []) {
              beatReadyAt.set(bundle.targetId, ready)
            }
          }
          const appearSync =
            beatLinkedAppears && appearSlots.length > 0
              ? 'beat-sync-during-spell-fx'
              : appearSlots.length > 0
                ? 'after-spell-fx'
                : 'none'
          appendBattleAnimCombatLog(
            `Hero cast appear (${ability.name}): ${appearSync}, ${appearSlots.length} stack(s)`,
          )
          const appearDuringSpell = beatLinkedAppears
            ? runHeroCastAppears(true)
            : null
          await presentHeroSpellOutcome(
            ability,
            beforeCastBattle,
            resolved,
            next.stacks,
            casterSide,
            heroStackId,
            { ...aim.hex, targetId: aim.targetId },
            heroCastHitBundles(resolved),
            spellPresentOpts(() => walkGenRef.current !== gen, next, {
              beatReadyAt,
              onStackSlide: slideOneStack,
            }),
          )
          if (appearDuringSpell) {
            await appearDuringSpell
          } else if (appearSlots.length > 0) {
            await runHeroCastAppears(false)
          }
        } else {
        const appearPromise = runHeroCastAppears(true)
        for (let i = 0; i < beats.length; i += 1) {
          if (walkGenRef.current !== gen) {
            break
          }
          if (i > 0) {
            await sleep(ABILITY_BEAT_MS)
          }
          const beat = beats[i]!
          if (beat.flashes.length > 0) {
            const hidden = stacksHiddenForAppearPaint(
              midBattleAppearPaint,
              performance.now(),
            )
            const groups = filterFlashesForHiddenAppears(
              beat.flashes,
              next,
              hidden,
            )
            if (groups.length > 0) {
              setHitFlash({ n: Date.now(), groups })
            }
          }
          await presentHeroSpellOutcome(
            ability,
            beforeCastBattle,
            resolved,
            next.stacks,
            casterSide,
            heroStackId,
            { ...aim.hex, targetId: aim.targetId },
            beat.displayBundles,
            spellPresentOpts(() => walkGenRef.current !== gen, next),
          )
        }
        const beatBundles = beats.flatMap((row) => row.displayBundles ?? [])
        const tailBundles =
          resolved.displayBundles?.filter(
            (bundle) => !beatBundles.includes(bundle),
          ) ?? []
        if (tailBundles.length > 0) {
          await presentHeroSpellOutcome(
            ability,
            beforeCastBattle,
            resolved,
            next.stacks,
            casterSide,
            heroStackId,
            { ...aim.hex, targetId: aim.targetId },
            tailBundles,
            spellPresentOpts(() => walkGenRef.current !== gen, next),
          )
        }
        await appearPromise
        }
        if (!spellFxVisual) {
          await awaitResolvedPushSlides(resolved, next.stacks, { pushSlideGen })
        }
        applyOutcomeIfOver(next)
        queueBattleLog(holdUnitTurn ? { ...resolved.log, holdTurn: true } : resolved.log)
        } catch (err) {
          logAiTurnFailSafe(
            'hero-cast-beats',
            `${ability.name}: ${formatFailSafeError(err)}`,
          )
          applyOutcomeIfOver(battleRef.current ?? next)
        } finally {
          unlockBattleInput('hero-cast-beats-end')
          clearHeroCastDisplayHold()
        }
      })()
      return true
    }
    const next = resolved.endsRound
      ? resolved.battle
      : markHeroActed(resolved.battle, heroStackId)
    beginHeroCastDisplayHold(
      beforeCastBattle,
      resolved,
      next,
      heroCastHoldOpts,
    )
    if (resolved.pushSlides?.length) {
      logPushSlideQueued(catalog, resolved.battle.stacks, resolved.pushSlides)
    }
    noteBattleMoving(true, 'hero-cast-fct')
    movingRef.current = true
    setMoving(true)
    setBattle(next)
    if (resolved.tiles) {
      setField((prev) =>
        prev ? { ...prev, tiles: resolved.tiles! } : prev,
      )
      field.tiles.splice(0, field.tiles.length, ...resolved.tiles)
    }
    if (appearSlots.length > 0 && catalog && field) {
      const gen = (walkGenRef.current += 1)
      logCastPath('appear', gen)
      noteBattleMoving(true, 'mid-battle-appear')
      movingRef.current = true
      setMoving(true)
      void (async () => {
        try {
        const playAppears = async (originMs: number) => {
          const appearIds = appearSlots.map((row) => row.stackId)
          await runMidBattleAppearPresentation({
            catalog: catalog!,
            battle: next,
            slots: appearSlots,
            originMs,
            beatStartMs: [],
            beatStackIds: [],
            sheets: unitBattleSheetsRef.current,
            hexPx: field!.hexPx,
            fieldHeight: field!.height,
            setPaint: setMidBattleAppearPaint,
            onRevealFlash: (groups) => {
              if (!spellFxVisual) {
                setHitFlash({ n: Date.now(), groups })
              }
            },
            anchors: field!.anchors,
            setImpacts: setBattleImpacts,
            isCancelled: () => walkGenRef.current !== gen,
            onPaintArmed: () => {
              if (appearIds.length > 0) {
                releaseHeroCastDisplayStacks(next, appearIds)
              }
            },
          })
        }
        if (spellFxVisual) {
          await presentHeroSpellOutcome(
            ability,
            beforeCastBattle,
            resolved,
            next.stacks,
            casterSide,
            heroStackId,
            { ...aim.hex, targetId: aim.targetId },
            heroCastHitBundles(resolved),
            spellPresentOpts(() => walkGenRef.current !== gen, next, {
              onStackSlide: slideOneStack,
            }),
          )
          await playAppears(performance.now())
        } else {
        const originMs = performance.now()
        await playAppears(originMs)
        if (resolved.flashes.length > 0 && !resolved.pushSlides?.length) {
          const hidden = stacksHiddenForAppearPaint(
            midBattleAppearPaint,
            performance.now(),
          )
          const groups = filterFlashesForHiddenAppears(
            resolved.flashes,
            next,
            hidden,
          )
          if (groups.length > 0) {
            setHitFlash({ n: Date.now(), groups })
          }
        }
        await presentHeroSpellOutcome(
          ability,
          beforeCastBattle,
          resolved,
          next.stacks,
          casterSide,
          heroStackId,
          { ...aim.hex, targetId: aim.targetId },
          heroCastHitBundles(resolved),
          spellPresentOpts(() => walkGenRef.current !== gen, next),
        )
        await awaitResolvedPushSlides(resolved, next.stacks, { pushSlideGen })
        }
        applyOutcomeIfOver(next)
        queueBattleLog(holdUnitTurn ? { ...resolved.log, holdTurn: true } : resolved.log)
        } catch (err) {
          logAiTurnFailSafe(
            'hero-cast-appear',
            `${ability.name}: ${formatFailSafeError(err)}`,
          )
          applyOutcomeIfOver(battleRef.current ?? next)
        } finally {
          unlockBattleInput('hero-cast-appear-end')
          clearHeroCastDisplayHold()
        }
      })()
      return true
    }
    const castGen = (walkGenRef.current += 1)
    logCastPath('fct', castGen)
    void (async () => {
      try {
      if (!spellFxVisual && resolved.flashes.length > 0) {
        setHitFlash({ n: Date.now(), groups: resolved.flashes })
      }
      await presentHeroSpellOutcome(
        ability,
        beforeCastBattle,
        resolved,
        next.stacks,
        casterSide,
        heroStackId,
        { ...aim.hex, targetId: aim.targetId },
        heroCastHitBundles(resolved),
        spellPresentOpts(() => walkGenRef.current !== castGen, next, {
          onStackSlide: spellFxVisual ? slideOneStack : undefined,
        }),
      )
      if (!spellFxVisual) {
        await awaitResolvedPushSlides(resolved, next.stacks, { pushSlideGen })
      }
      applyOutcomeIfOver(next)
      queueBattleLog(holdUnitTurn ? { ...resolved.log, holdTurn: true } : resolved.log)
      } catch (err) {
        logAiTurnFailSafe(
          'hero-cast-fct',
          `${ability.name}: ${formatFailSafeError(err)}`,
        )
        applyOutcomeIfOver(battleRef.current ?? next)
      } finally {
        unlockBattleInput('hero-cast-fct-end')
        clearHeroCastDisplayHold()
      }
    })()
    return true
  }
  finishHeroCastRef.current = finishHeroCast

  tryAiHeroAbilityRef.current = () => {
    try {
      if (!battle || !catalog || !field) {
        return false
      }
      const acting = activeStack(battle)
      if (!acting) {
        return false
      }
      const owner = combatOwnerPlayer(
        acting,
        session,
        attacker,
        defender,
        siegeTown,
        defenderMobId,
      )
      if (!owner?.is_ai) {
        return false
      }
      const heroStack = battle.stacks.find(
        (row) =>
          isHeroStack(row) &&
          row.side === acting.side &&
          !row.hasActedThisRound,
      )
      if (!heroStack?.heroId) {
        return false
      }
      const caster =
        getSession().heroes.find((row) => row.id === heroStack.heroId) ??
        (heroStack.side === 'atk' ? attacker : defender)
      if (!caster) {
        return false
      }
      const pick = decideHeroAbility(
        caster,
        heroStack,
        battle,
        field.tiles,
        catalog,
        owner,
        combatHeroes,
      )
      if (!pick) {
        return false
      }
      return finishHeroCastRef.current(
        pick.ability,
        caster,
        heroStack.side,
        heroStack.id,
        pick.aim,
        acting.id !== heroStack.id,
        'ai',
      )
    } catch (err) {
      logAiTurnFailSafe('hero-ability', formatFailSafeError(err))
      unlockBattleInput('ai-hero-ability-error')
      return false
    }
  }

  const runPresentTurnEnd = async (
    current: CombatBattle,
    stackId: string,
    extraLines: string[],
    alreadyActed = false,
    advanceIfSilent = false,
    wasteExtraTurn = false,
    skipStandingHazards = false,
  ) => {
    const cat = catalogRef.current
    const tiles = field?.tiles ?? []
    if (!cat) {
      return
    }
    const beforeStack =
      current.stacks.find((row) => row.id === stackId) ?? null
    const tick = skipStandingHazards
      ? {
          battle: current,
          lines: [] as string[],
          hitKeys: [] as string[],
          displayBundles: [] as import('./combatDisplayEvent').HitDisplayBundle[],
          spellFxMoments: [] as SpellFxMoment[],
        }
      : applyStandingHazards(current, stackId, cat, tiles, combatHeroesRef.current)
    const endedTurn = alreadyActed
      ? { battle: tick.battle, lines: [] as string[] }
      : endStackTurn(tick.battle, stackId, wasteExtraTurn, cat ?? undefined)
    const ended = endedTurn.battle
    let next = ended
    const actor = next.stacks.find((row) => row.id === stackId) ?? null
    const fervorLines: string[] = []
    let grantedAnotherAction = false
    if (!wasteExtraTurn && actor && actor.qty > 0) {
      const fervor = tryFervorChain(actor)
      if (fervor.chancePct > 0) {
        fervorLines.push(
          chanceRollLog('Fervor', fervor.chancePct, fervor.triggered, {
            action: 'to act again',
          }),
        )
        if (fervor.triggered) {
          next = grantFervorExtraTurn(next, stackId)
          grantedAnotherAction = true
        } else if (actor.fervor) {
          next = clearFervorStreak(next, stackId)
        }
      } else if (actor.fervor) {
        next = clearFervorStreak(next, stackId)
      }
    } else if (actor?.fervor) {
      next = clearFervorStreak(next, stackId)
    }
    const tickHasFx = Boolean(
      !skipStandingHazards && tick.spellFxMoments?.length,
    )
    if (!tickHasFx && tick.hitKeys.length > 0) {
      setHitFlash({
        n: Date.now(),
        groups: [{ keys: tick.hitKeys, color: 'red' }],
      })
    }
    if (tickHasFx) {
      await presentResolvedSpellFxMoments(
        tick.spellFxMoments,
        current,
        tick.battle,
        tick.battle.stacks,
      )
    }
    if (!skipStandingHazards && tick.displayBundles?.length) {
      await emitFctWithCover(tick.battle.stacks, tick.displayBundles, {
        reactionsAlongsideFct: tickHasFx,
      })
    }
    if (cat && ended.stacks.length > 0) {
      const actorRow = ended.stacks.find((row) => row.id === stackId)
      const marker = actorRow
        ? [
            {
              targetId: actorRow.id,
              events: [
                {
                  stackId: actorRow.id,
                  lines: [] as import('./combatDisplayEvent').FctLine[],
                  badgeQty: actorRow.qty,
                },
              ],
            },
          ]
        : []
      await emitFctWithCover(ended.stacks, [
        ...(endedTurn.displayBundles ?? []),
        ...marker,
      ])
    }
    const lines = [
      ...extraLines,
      ...tick.lines,
      ...endedTurn.lines,
      ...fervorLines,
    ]
    const afterStack = next.stacks.find((row) => row.id === stackId) ?? null
    setBattle(next)
    battleRef.current = next
    const nowMs = performance.now()
    vanishPaintRef.current.syncStacks(next.stacks, cat, nowMs)
    if (vanishVisibilityChanged(beforeStack, afterStack, cat)) {
      noteBattleMoving(true, 'vanish-fade')
      movingRef.current = true
      setMoving(true)
      await awaitVanishPaintPresentation(
        vanishPaintRef.current,
        [stackId],
        cat,
      )
      movingRef.current = false
      setMoving(false)
      noteBattleMoving(false, 'vanish-fade-end')
    }
    applyOutcomeIfOver(next)
    if (lines.length > 0) {
      queueBattleLog({
        lines,
        holdTurn: grantedAnotherAction,
      })
      return
    }
    if (advanceIfSilent) {
      const advanced = advanceTurn(next, cat, Math.random, {
        tiles: fieldRef.current?.tiles,
        heroes: combatHeroesRef.current,
      })
      applyOutcomeIfOver(advanced)
      presentRoundAdvance(advanced)
    }
  }

  presentTurnEndRef.current = (
    current,
    stackId,
    extraLines,
    alreadyActed = false,
    advanceIfSilent = false,
    wasteExtraTurn = false,
    skipStandingHazards = false,
  ) => {
    void runPresentTurnEnd(
      current,
      stackId,
      extraLines,
      alreadyActed,
      advanceIfSilent,
      wasteExtraTurn,
      skipStandingHazards,
    )
  }

  const syncPresentAttackStrike = (
    resolved: NonNullable<ReturnType<typeof resolveAttack>>,
    opts?: { skipHitFlash?: boolean },
  ) => {
    if (resolved.heroes) {
      const nextAtk = resolved.heroes.atk
      const nextDef = resolved.heroes.def
      updateSession((current) => ({
        ...current,
        heroes: current.heroes.map((hero) => {
          if (nextAtk && hero.id === nextAtk.id) {
            return nextAtk
          }
          if (nextDef && hero.id === nextDef.id) {
            return nextDef
          }
          return hero
        }),
      }))
    }
    setBattle(resolved.battle)
    if (opts?.skipHitFlash) {
      return
    }
    const groups = [
      { keys: resolved.hitKeys, color: resolved.hitColor },
      { keys: resolved.healKeys, color: 'green' as HitFlashColor },
    ].filter((group) => group.keys.length > 0)
    if (groups.length > 0) {
      setHitFlash({ n: Date.now(), groups })
    }
  }

  const syncPresentAttackAfterStrike = (
    resolved: NonNullable<ReturnType<typeof resolveAttack>>,
    extraLines: string[],
    skipStandingHazards = false,
    includeStrikeFctInTurnEnd = false,
  ) => {
    const cat = catalogRef.current
    const tiles = field?.tiles ?? []
    const actor = activeStack(resolved.battle)
    const tick =
      cat && actor && !skipStandingHazards
        ? applyStandingHazards(
            resolved.battle,
            actor.id,
            cat,
            tiles,
            combatHeroesRef.current,
          )
        : { battle: resolved.battle, lines: [] as string[], hitKeys: [] as string[] }
    const endedTurn = actor
      ? endStackTurn(tick.battle, actor.id, false, cat ?? undefined)
      : { battle: tick.battle, lines: [] as string[] }
    const ended = endedTurn.battle
    const beforeEndTurnStack = actor
      ? tick.battle.stacks.find((row) => row.id === actor.id) ?? null
      : null
    let next = ended
    const liveActor = actor
      ? next.stacks.find((row) => row.id === actor.id) ?? null
      : null
    const fervorLines: string[] = []
    let grantedAnotherAction = false
    if (resolved.grantExtraTurn && liveActor && liveActor.qty > 0) {
      next = grantFervorExtraTurn(next, liveActor.id)
      grantedAnotherAction = true
    } else if (cat && liveActor && liveActor.qty > 0) {
      const fervor = tryFervorChain(liveActor)
      if (fervor.chancePct > 0) {
        fervorLines.push(
          chanceRollLog('Fervor', fervor.chancePct, fervor.triggered, {
            action: 'to act again',
          }),
        )
        if (fervor.triggered) {
          next = grantFervorExtraTurn(next, liveActor.id)
          grantedAnotherAction = true
        } else if (liveActor.fervor) {
          next = clearFervorStreak(next, liveActor.id)
        }
      } else if (liveActor.fervor) {
        next = clearFervorStreak(next, liveActor.id)
      }
    } else if (liveActor?.fervor) {
      next = clearFervorStreak(next, liveActor.id)
    }
    const hazardHasFx = Boolean(
      'spellFxMoments' in tick && tick.spellFxMoments?.length,
    )
    const hazardFlash =
      !hazardHasFx && tick.hitKeys.length > 0
        ? [{ keys: tick.hitKeys, color: 'red' as HitFlashColor }]
        : []
    if (hazardFlash.length > 0) {
      setHitFlash({ n: Date.now(), groups: hazardFlash })
    }
    const trapSet = resolved.log.trapSetLine
    const trapSetLines: string[] = []
    if (trapSet && actor) {
      const atkPlayer = attacker
        ? session.players.find((row) => row.id === attacker.player_id)
        : null
      const defPlayer = defender
        ? session.players.find((row) => row.id === defender.player_id)
        : null
      let viewerSide: 'atk' | 'def' = actor.side
      if (atkPlayer && !atkPlayer.is_ai && defPlayer && !defPlayer.is_ai) {
        viewerSide = actor.side
      } else if (
        defPlayer &&
        !defPlayer.is_ai &&
        (!atkPlayer || atkPlayer.is_ai)
      ) {
        viewerSide = 'def'
      } else if (
        atkPlayer &&
        !atkPlayer.is_ai &&
        (!defPlayer || defPlayer.is_ai)
      ) {
        viewerSide = 'atk'
      }
      if (viewerSide === actor.side) {
        trapSetLines.push(trapSet)
      }
    }
    const lines = [
      ...extraLines,
      ...trapSetLines,
      ...resolved.log.lines,
      ...tick.lines,
      ...endedTurn.lines,
      ...fervorLines,
    ]
    const appearSlots = resolved.midBattleAppears ?? []
    const leaveSlots = resolved.midBattleLeaveFields ?? []
    if (appearSlots.length > 0) {
      setAppearPaintPlaceholders(
        appearSlots,
        performance.now(),
        setMidBattleAppearPaint,
      )
    }
    const strikeDisplayBundles = includeStrikeFctInTurnEnd
      ? collectResolvedHitBundles(resolved)
      : []
    const commitAfterAttack = async (state: CombatBattle) => {
      if (cat && actor) {
        const hazardBundles =
          'displayBundles' in tick ? (tick.displayBundles ?? []) : []
        const bundles = [
          ...strikeDisplayBundles,
          ...hazardBundles,
          ...(endedTurn.displayBundles ?? []),
        ]
        const actorRow = ended.stacks.find((row) => row.id === actor.id)
        if (actorRow) {
          bundles.push({
            targetId: actorRow.id,
            events: [
              {
                stackId: actorRow.id,
                lines: [] as import('./combatDisplayEvent').FctLine[],
                badgeQty: actorRow.qty,
              },
            ],
          })
        }
        if (bundles.length > 0) {
          await emitFctWithCover(ended.stacks, bundles, {
            playTargetReactions: false,
          })
        }
      }
      setBattle(state)
      battleRef.current = state
      if (cat) {
        const nowMs = performance.now()
        vanishPaintRef.current.syncStacks(state.stacks, cat, nowMs)
        if (actor && beforeEndTurnStack) {
          const afterStack =
            state.stacks.find((row) => row.id === actor.id) ?? null
          if (vanishVisibilityChanged(beforeEndTurnStack, afterStack, cat)) {
            noteBattleMoving(true, 'vanish-fade')
            movingRef.current = true
            setMoving(true)
            await awaitVanishPaintPresentation(
              vanishPaintRef.current,
              [actor.id],
              cat,
            )
            movingRef.current = false
            setMoving(false)
            noteBattleMoving(false, 'vanish-fade-end')
          }
        }
      }
      applyOutcomeIfOver(state)
      if (lines.length > 0) {
        queueBattleLog({
          lines,
          holdTurn: grantedAnotherAction,
        })
        return
      }
      if (cat) {
        const advanced = advanceTurn(state, cat, Math.random, {
          tiles: fieldRef.current?.tiles,
          heroes: combatHeroesRef.current,
        })
        applyOutcomeIfOver(advanced)
        presentRoundAdvance(advanced)
      }
    }
    const finishAfterAttack = () => {
      if (leaveSlots.length > 0 && cat && field) {
        const gen = walkGenRef.current
        noteBattleMoving(true, 'battle-leave-field')
        movingRef.current = true
        setMoving(true)
        setBattle(next)
        battleRef.current = next
        void (async () => {
          await runMidBattleDisappearPresentation({
            catalog: cat,
            battle: next,
            slots: leaveSlots,
            originMs: performance.now(),
            sheets: unitBattleSheetsRef.current,
            hexPx: field.hexPx,
            setPaint: setMidBattleDisappearPaint,
            isCancelled: () => walkGenRef.current !== gen,
          })
          noteBattleMoving(false, 'battle-leave-field-end')
          movingRef.current = false
          setMoving(false)
          let state = next
          for (const slot of leaveSlots) {
            state = removeStackLeavesField(state, slot.stackId)
          }
          await commitAfterAttack(state)
        })()
        return
      }
      void commitAfterAttack(next)
    }
    if (appearSlots.length > 0 && cat && field) {
      const appearOriginMs = performance.now()
      setBattle(next)
      battleRef.current = next
      const gen = walkGenRef.current
      noteBattleMoving(true, 'mid-battle-appear-attack')
      movingRef.current = true
      setMoving(true)
      void (async () => {
        await runMidBattleAppearPresentation({
          catalog: cat,
          battle: next,
          slots: appearSlots,
          originMs: appearOriginMs,
          beatStartMs: [],
          beatStackIds: [],
          sheets: unitBattleSheetsRef.current,
          hexPx: field.hexPx,
          fieldHeight: field.height,
          setPaint: setMidBattleAppearPaint,
          onRevealFlash: (groups) => setHitFlash({ n: Date.now(), groups }),
          anchors: field.anchors,
          setImpacts: setBattleImpacts,
          isCancelled: () => walkGenRef.current !== gen,
          armPlaceholders: false,
        })
        noteBattleMoving(false, 'mid-battle-appear-attack-end')
        movingRef.current = false
        setMoving(false)
        finishAfterAttack()
      })()
      return
    }
    finishAfterAttack()
  }

  presentAttackRef.current = (
    resolved,
    extraLines,
    skipStandingHazards = false,
    preAttackBattle?: CombatBattle,
  ) => {
    const cat = catalogRef.current
    const fieldView = fieldRef.current
    const baseBattle = preAttackBattle ?? battleRef.current
    if (!cat || !fieldView || !baseBattle) {
      syncPresentAttackStrike(resolved)
      syncPresentAttackAfterStrike(
        resolved,
        extraLines,
        skipStandingHazards,
        true,
      )
      return
    }
    const actor = activeStack(baseBattle)
    if (!actor) {
      syncPresentAttackStrike(resolved)
      syncPresentAttackAfterStrike(
        resolved,
        extraLines,
        skipStandingHazards,
        true,
      )
      return
    }
    const beforeStacks = preAttackDisplayStacks(baseBattle, resolved, cat)
    const retreatAfterAttack = retreatAfterAttackPresentation(
      actor.id,
      baseBattle,
      resolved.battle,
      cat,
      fieldView.tiles,
    )
    const targetKeys = [
      ...resolved.hitKeys,
      ...resolved.healKeys,
    ]
    const targetIds = targetStackIdsFromResolved(
      beforeStacks,
      resolved.battle.stacks,
      targetKeys,
    )
    const tombsAfterStrike = resolved.battle.tombstones ?? []
    const settings = battleAnimSettings(cat)
    const needsTargetReactions = anyTargetReactionAnimNeeded(
      targetIds,
      beforeStacks,
      resolved.battle.stacks,
      tombsAfterStrike,
      unitBattleSheetsRef.current,
      cat,
    )
    const attackerAnim = stackUsesBattleAnim(
      actor,
      cat,
      unitBattleSheetsRef.current,
      polymorphBattleSheetRef.current,
    )
    if (!attackerAnim && !needsTargetReactions) {
      syncPresentAttackStrike(resolved)
      syncPresentAttackAfterStrike(
        resolved,
        extraLines,
        skipStandingHazards,
        true,
      )
      return
    }
    const phases: AttackAnimPhase[] =
      resolved.animPhases && resolved.animPhases.length > 0
        ? resolved.animPhases
        : [
            {
              attackerId: actor.id,
              targetStackIds: targetIds,
              hitKeys: resolved.hitKeys,
              strikeStacks: resolved.battle.stacks,
              strikeTombstones: resolved.battle.tombstones ?? [],
            },
          ]
    const fallbackExchange = {
      strikerId: actor.id,
      targetIds,
      beforeStacks,
      strikeStacks: resolved.battle.stacks,
      strikeTombstones: resolved.battle.tombstones ?? [],
      hitKeys: resolved.hitKeys,
    }
    const exchanges = buildAttackExchanges(phases, beforeStacks, fallbackExchange)
    const attackGen = walkGenRef.current
    const logAfterStrike = extraLines
    void (async () => {
      noteBattleMoving(true, 'attack-presentation')
      setMoving(true)
      let presentationOpen = true
      const describeTurnStall = (): string => {
        const battleNow = battleRef.current
        const active = battleNow ? activeStack(battleNow) : null
        const catalogNow = catalogRef.current
        const visuals = stackBattleVisualsRef.current
        const fresh = (battleNow?.tombstones ?? []).flatMap((tomb) => {
          const vis = visuals[tomb.id]
          const notKnown = !knownTombsRef.current.has(tomb.id)
          const notStrike = !strikeReactionTargetsRef.current.has(tomb.id)
          const notDieVis = vis?.kind !== 'Die'
          const noFx = !vis?.dieFallbackFx
          if (!(notKnown && notStrike && notDieVis && noFx)) {
            return []
          }
          const name =
            catalogNow != null
              ? (unitById(catalogNow, tomb.unitId)?.name ?? `unit ${tomb.unitId}`)
              : tomb.id
          return [
            `${name} (${tomb.id}) why=id absent from knownTombs and strikeReactionTargets, visual=${vis?.kind ?? 'none'}, no dieFallbackFx, anchor=${tomb.q},${tomb.r}, footprint=${tomb.footprint ?? 'unset'}`,
          ]
        })
        const open = logRef.current
        const queued = pendingBattleLogPopupRef.current
        return `movingRef=${movingRef.current}; newTombs=${
          fresh.length > 0 ? fresh.join(' | ') : 'none'
        }; active=${active?.id ?? 'none'} idx=${battleNow?.activeIndex ?? -1} acted=${active?.hasActedThisRound === true}; log=${
          open ? `open hold=${open.holdTurn === true}` : 'closed'
        }; queuedLog=${queued ? `hold=${queued.holdTurn === true}` : 'none'}`
      }
      armBattleStallWatch(
        'presentation',
        () => presentationOpen,
        describeTurnStall,
      )
      const displayStart = cloneBattleForAttackDisplay(baseBattle, beforeStacks)
      attackDisplayBattleRef.current = displayStart
      setAttackDisplayBattle(displayStart)
      battleRef.current = displayStart
      setBattle(displayStart)
      const allTargetIds = new Set<string>()
      for (const ex of exchanges) {
        allTargetIds.add(ex.strikerId)
        for (const id of ex.targetIds) {
          allTargetIds.add(id)
        }
      }
      for (const shot of resolved.extraShotAnim ?? []) {
        allTargetIds.add(shot.targetStackId)
      }
      strikeReactionTargetsRef.current = allTargetIds
      const frozenBadge: Record<string, number> = {}
      for (const id of allTargetIds) {
        const row = beforeStacks.find((stack) => stack.id === id)
        if (row && !isHeroStack(row)) {
          frozenBadge[id] = row.qty
        }
      }
      setBadgeQtyOverrides(frozenBadge)
      try {
        const onAttackDisplayChange = (next: CombatBattle) => {
          attackDisplayBattleRef.current = next
          setAttackDisplayBattle(next)
        }
        await runAttackBeatPresentation({
          exchanges,
          display: displayStart,
          onDisplayChange: onAttackDisplayChange,
          catalog: cat,
          settings,
          sheets: unitBattleSheetsRef.current,
          polymorphBattleSheet: polymorphBattleSheetRef.current,
          dieFallbackEffects: dieFallbackEffectsRef.current,
          coverEffects: coverEffectsRef.current,
          stackVisualsRef: stackBattleVisualsRef,
          anchors: fieldView.anchors,
          hexPx: fieldView.hexPx,
          hitColor: resolved.hitColor,
          setStackVisuals: setStackBattleVisuals,
          setProjectiles: setBattleProjectiles,
          setImpacts: setBattleImpacts,
          setShapeVisuals: setBattleShapes,
          projectileArtByRowId: projectileArtByRowIdRef.current,
          onHitFlash: (keys) => {
            if (keys.length > 0) {
              setHitFlash({
                n: Date.now(),
                groups: [{ keys, color: resolved.hitColor }],
              })
            }
          },
          isCancelled: () => walkGenRef.current !== attackGen,
          onWipeAnimated: (stackId) => {
            knownTombsRef.current.add(stackId)
          },
          extraShots: resolved.extraShotAnim,
          retreatAfterAttack,
          offensiveStrikeGroundEffects: resolved.battle.groundEffects ?? null,
          onHitDisplay: async (bundle, afterStacks) => {
            await emitFctWithCover(
              afterStacks ??
                attackDisplayBattleRef.current?.stacks ??
                battleRef.current?.stacks ??
                [],
              bundle,
              {
                playTargetReactions: false,
                isCancelled: () => walkGenRef.current !== attackGen,
              },
            )
          },
          onPresentCover: async (stacks, bundles) => {
            await emitFctWithCover(stacks, bundles, {
              playTargetReactions: false,
              isCancelled: () => walkGenRef.current !== attackGen,
            })
          },
          onStrikeMomentExtras: async (bundles) => {
            const stacks =
              attackDisplayBattleRef.current?.stacks ??
              battleRef.current?.stacks ??
              []
            await emitFctWithCover(stacks, bundles, {
              playTargetReactions: false,
              isCancelled: () => walkGenRef.current !== attackGen,
            })
          },
          selfRezDisplayStackIds: resolved.selfRezDisplayStackIds,
          livingStacks: resolved.battle.stacks,
          onPhoenixFctAtSwap: (stack) => {
            emitCombatDisplay(
              combatFctSinkRef.current,
              [stack],
              healStackBundle(stack, 0, stack.qty),
            )
            setBadgeQtyOverrides((prev) => ({
              ...prev,
              [stack.id]: stack.qty,
            }))
          },
        })
        const cancelledBeforeCleanup = walkGenRef.current !== attackGen
        if (!cancelledBeforeCleanup && resolved.spellFxMoments?.length) {
          await presentResolvedSpellFxMoments(
            resolved.spellFxMoments,
            baseBattle,
            resolved.battle,
            attackDisplayBattleRef.current?.stacks ?? resolved.battle.stacks,
            () => walkGenRef.current !== attackGen,
          )
        }
      } finally {
        presentationOpen = false
        setBadgeQtyOverrides({})
        const cancelled = walkGenRef.current !== attackGen
        if (!cancelled) {
          for (const ex of exchanges) {
            for (const id of [ex.strikerId, ...ex.targetIds]) {
              if (tombsAfterStrike.some((row) => row.id === id)) {
                knownTombsRef.current.add(id)
              }
            }
          }
          for (const phase of phases) {
            for (const id of phase.targetStackIds) {
              if (tombsAfterStrike.some((row) => row.id === id)) {
                knownTombsRef.current.add(id)
              }
            }
          }
        }
        noteBattleMoving(false, 'attack-presentation-end')
        movingRef.current = false
        setMoving(false)
        syncPresentAttackStrike(resolved, { skipHitFlash: true })
        battleRef.current = resolved.battle
        attackDisplayBattleRef.current = null
        setAttackDisplayBattle(null)
        syncPresentAttackAfterStrike(
          resolved,
          logAfterStrike,
          skipStandingHazards,
        )
        strikeReactionTargetsRef.current.clear()
        flushCombatPopupsAfterAnims()
        const snap = battleRef.current
        const snapId = snap ? (activeStack(snap)?.id ?? null) : null
        const snapIndex = snap?.activeIndex ?? -1
        armBattleStallWatch(
          'turn',
          () => {
            const now = battleRef.current
            if (!now) {
              return false
            }
            const id = activeStack(now)?.id ?? null
            return id === snapId && now.activeIndex === snapIndex
          },
          describeTurnStall,
        )
      }
    })()
  }

  useEffect(() => {
    if (!battle || !catalog || moving) {
      return
    }
    applyOutcomeIfOver(battle)
  }, [battle, catalog, attackerHeroId, defenderHeroId, moving])

  onHoverRef.current = (hover) => {
    setHoverTarget(hover)
  }
  onHoverInspectRef.current = (id) => {
    setHoverInspectId(id)
  }

  useEffect(() => {
    void fetchCatalog()
      .catch(() => {})
      .finally(() => setCatalogReady(true))
  }, [])

  useEffect(() => {
    const catalogLive = getCachedCatalog()
    if (!battle || !catalogLive || battleSheetPreloadKey === 0) {
      setBattleFieldPaintReady(false)
      return
    }
    setBattleFieldPaintReady(false)
    resetBattleUnitSheetSessionWarnings()
    resetHeroMountBattleSheetCache()
    resetBattleUnitSoundWarnings()
    resetDieFallbackSessionWarnings()
    resetGroundEffectArtWarnings()
    resetAdvancedBorrowSessionLog()
    resetUnitCorpsePictureSessionCache()
    resetCombatBattlefieldPropPaintLog()
    resetPolymorphBattleArtWarnings()
    resetUnitRainStillSessionCache()
    clearCoverSwapDeferredFct()
    setPolymorphBattleSheet(null)
    setDieFallbackEffects(new Map())
    setHeroMountBattleArt(new Map())
    let cancelled = false
    const unitIds = [
      ...new Set(
        battle.stacks
          .filter((row) => !isHeroStack(row))
          .map((row) => row.unitId),
      ),
    ]
    const battleStacks = battle.stacks
    const applyLoaded = (
      loaded: Map<number, BattleUnitSheetSet | null>,
      polymorphSheet: BattleUnitSheetSet | null,
    ) => {
      setUnitBattleSheets(loaded)
      setPolymorphBattleSheet(polymorphSheet)
      setStackBattleVisuals((prev) =>
        mergeIdleSeedVisuals(
          prev,
          idleVisualsForLivingStacks(
            battleStacks,
            loaded,
            (stack) =>
              stackUsesBattleAnim(stack, catalogLive, loaded, polymorphSheet),
            catalogLive,
            battleIdleSettings(catalogLive),
            (stack) =>
              battleAnimSheetForStack(
                stack,
                catalogLive,
                loaded,
                polymorphSheet,
              ),
          ),
        ),
      )
      updateSession((current) => flushBattleSheetLoadFailuresToLog(current))
      for (const id of unitIds) {
        const unit = unitById(catalogLive, id)
        const stem = unit ? unitBattleSpriteStem(unit) : null
        if (unit && !loaded.get(id) && stem) {
          updateSession((current) =>
            reportBattleUnitTypeStatic(current, id, stem),
          )
        }
      }
    }
    void (async () => {
      const openT0 = performance.now()
      logBattleOpenPhase('opening preload batch start')
      updateSession((current) => {
        let next = ensureBattleAnimConfigWarnings(current, catalogLive)
        next = ensureBattleIdleConfigWarnings(next, catalogLive)
        next = ensureBattleHitConfigWarnings(next, catalogLive)
        next = ensureAdvFallbackGlowWarning(next, catalogLive)
        next = ensureSpellFxAnimConfigWarnings(next, catalogLive)
        return next
      })
      const spellFxStems = spellFxStemsForCombatHeroes(
        catalogLive,
        combatHeroesRef.current,
      )
      const [, , opening, fxLoaded, coverLoaded, projectileArt, heroMounts, polymorphSheet] =
        await Promise.all([
          battleOpenPhase('icon-line-ui', () => preloadIconLineUiIcons()),
          battleOpenPhase('stand-picture-foot', () =>
            preloadStandPictureLayouts(catalogLive, unitIds),
          ),
          battleOpenPhase('unit-sheets-opening', () =>
            preloadBattleUnitSheetsForBattleOpening(
              catalogLive,
              unitIds,
              (id) => unitById(catalogLive, id),
              BATTLE_OPENING_SHEET_PRELOAD_MS,
            ),
          ),
          battleOpenPhase('die-fallback', () =>
            preloadDieFallbackEffects(catalogLive),
          ),
          battleOpenPhase('cover-effects', () =>
            preloadCoverEffects([
              ...new Set([
                ...coverEffectNamesForPreload(catalogLive),
                ...dieFallbackEffectNames(catalogLive),
              ]),
            ]),
          ),
          battleOpenPhase('projectile-art', () =>
            preloadProjectileArtForUnits(catalogLive, unitIds),
          ),
          battleOpenPhase('hero-mounts', () =>
            preloadHeroMountBattleArt(
              battleStacks,
              getSession(),
              catalogLive,
              combatHeroesRef.current,
            ),
          ),
          battleOpenPhase('polymorph-art', () =>
            loadPolymorphBattleArt(catalogLive),
          ),
        ])
      await battleOpenPhase('rain-stills', () =>
        preloadUnitRainStills(catalogLive, unitIds),
      )
      const { sheets, finishRemaining } = opening
      if (cancelled) {
        return
      }
      setDieFallbackEffects(fxLoaded)
      setCoverEffects(coverLoaded)
      projectileArtByRowIdRef.current = projectileArt
      const fxNames = dieFallbackEffectNames(catalogLive)
      if (
        fxNames.length > 0 &&
        !fxNames.some((name) => fxLoaded.get(name) != null)
      ) {
        updateSession((current) =>
          warnDieFallbackUnavailable(
            current,
            'no configured effect could be loaded — tombstone only.',
          ),
        )
      } else if (fxNames.length === 0) {
        updateSession((current) =>
          warnDieFallbackUnavailable(
            current,
            'die_fallback_effects empty or missing — tombstone only.',
          ),
        )
      }
      applyLoaded(sheets, polymorphSheet)
      setHeroMountBattleArt(heroMounts)
      logBattleOpenPhase(
        `paint ready (${Math.round(performance.now() - openT0)}ms since batch start)`,
      )
      setBattleFieldPaintReady(true)
      if (spellFxStems.length > 0) {
        void preloadSpellFxArt(spellFxStems).catch((err) => {
          const detail =
            err instanceof Error ? err.message : String(err ?? 'unknown')
          logBattleOpenPhase(`spell-fx background preload rejected — ${detail}`)
        })
      }
      void finishRemaining().then((full) => {
        if (cancelled) {
          return
        }
        applyLoaded(full, polymorphSheet)
      })
    })()
    return () => {
      cancelled = true
    }
  }, [battleSheetPreloadKey])

  const polymorphStacksKey = useMemo(() => {
    if (!battle) {
      return ''
    }
    return battle.stacks
      .map((row) => {
        const active = Object.entries(row.conditions ?? {})
          .filter(([, left]) => (left ?? 0) > 0)
          .map(([id]) => id)
          .sort()
        return `${row.id}:${active.join(',')}`
      })
      .join('|')
  }, [battle?.stacks])

  /** Load polymorph sheets when any stack gains Polymorph (incl. mid-battle). */
  useEffect(() => {
    if (!battle || !catalog || battleSheetPreloadKey === 0) {
      return
    }
    if (!battle.stacks.some((row) => isPolymorphed(row, catalog))) {
      return
    }
    let cancelled = false
    void (async () => {
      let sheet = polymorphBattleSheetRef.current
      if (!sheet) {
        await fetchCatalog().catch(() => {})
        const catAfter = getCachedCatalog()
        sheet = catAfter ? await loadPolymorphBattleArt(catAfter) : null
        if (cancelled) {
          return
        }
        if (sheet) {
          setPolymorphBattleSheet(sheet)
          polymorphBattleSheetRef.current = sheet
        }
      }
      if (!sheet) {
        return
      }
      setStackBattleVisuals((prev) =>
        mergeIdleSeedVisuals(
          prev,
          idleVisualsForLivingStacks(
            battle.stacks,
            unitBattleSheetsRef.current,
            (stack) =>
              stackUsesBattleAnim(
                stack,
                catalog,
                unitBattleSheetsRef.current,
                sheet,
              ),
            catalog,
            battleIdleSettings(catalog),
            (stack) =>
              battleAnimSheetForStack(
                stack,
                catalog,
                unitBattleSheetsRef.current,
                sheet,
              ),
          ),
        ),
      )
    })()
    return () => {
      cancelled = true
    }
  }, [battle, catalog, battleSheetPreloadKey, polymorphStacksKey])

  useEffect(() => {
    if (!battle || !catalog || battleSheetPreloadKey === 0) {
      return
    }
    const unitIds = [
      ...new Set(
        battle.stacks
          .filter((row) => !isHeroStack(row) && row.qty > 0)
          .map((row) => row.unitId),
      ),
    ]
    const missing = unitIds.filter(
      (id) =>
        !unitBattleSheetsRef.current.has(id) &&
        !battleUnitArtInflightRef.current.has(id),
    )
    if (missing.length === 0) {
      return
    }
    for (const id of missing) {
      battleUnitArtInflightRef.current.add(id)
    }
    let cancelled = false
    void ensureBattleUnitArtLoaded(catalog, missing).then((loaded) => {
      if (cancelled) {
        return
      }
      for (const id of missing) {
        battleUnitArtInflightRef.current.delete(id)
      }
      for (const [rowId, art] of loaded.projectilesByRowId) {
        projectileArtByRowIdRef.current.set(rowId, art)
      }
      setUnitBattleSheets((prev) => {
        const next = new Map(prev)
        for (const [id, set] of loaded.sheets) {
          next.set(id, set)
        }
        setStackBattleVisuals((prevVis) =>
          mergeIdleSeedVisuals(
            prevVis,
            idleVisualsForLivingStacks(
              battle.stacks,
              next,
              (stack) =>
                stackUsesBattleAnim(
                  stack,
                  catalog,
                  next,
                  polymorphBattleSheetRef.current,
                ),
              catalog,
              battleIdleSettings(catalog),
              (stack) =>
                battleAnimSheetForStack(
                  stack,
                  catalog,
                  next,
                  polymorphBattleSheetRef.current,
                ),
            ),
          ),
        )
        return next
      })
      updateSession((current) => loaded.sessionPatches(current))
    })
    return () => {
      cancelled = true
    }
  }, [battle, catalog, battleSheetPreloadKey])

  useEffect(() => {
    if (!field || !catalog) {
      combatFctSinkRef.current = null
      setCombatFctSink(null)
      return
    }
    const playableKeys = new Set(
      field.anchors.map((row) => `${row.q},${row.r}`),
    )
    const settings = loadPlayerSettings()
    const sink = createCombatFctSink({
      catalog,
      config: loadCombatFctConfig(catalog),
      enabled: settings.showCombatText,
      anchors: field.anchors,
      hexPx: field.hexPx,
      playableKeys,
      stacksForPlacement: () => {
        const view = attackDisplayBattleRef.current ?? battleRef.current
        return view?.stacks ?? []
      },
      tombsForPlacement: () => fctPlacementTombstones(),
      onBadgeQty: (updates) =>
        setBadgeQtyOverrides((prev) => ({ ...prev, ...updates })),
      paintNowMs: () => battlePaintNowMsRef.current,
    })
    combatFctSinkRef.current = sink
    bindBattleLeakFct(() => sink?._leakCounts?.() ?? { lines: 0, dom: 0, columns: 0 })
    setCombatFctSink(sink)
    setCoverSwapFctEmitter((_stackId, events) => {
      const stacksNow = battleRef.current?.stacks ?? []
      const bundles = events.map((ev) => ({
        targetId: ev.stackId,
        events: [ev],
      }))
      emitCombatDisplay(
        combatFctSinkRef.current,
        stacksNow,
        bundles,
        fctPlacementTombstones(),
        coverShownRef.current,
      )
      const badges: Record<string, number> = {}
      for (const ev of events) {
        badges[ev.stackId] = ev.badgeQty
      }
      setBadgeQtyOverrides((prev) => ({ ...prev, ...badges }))
    })
    return () => {
      setCoverSwapFctEmitter(null)
      clearCoverSwapDeferredFct()
      sink?.clear()
      bindBattleLeakFct(null)
      combatFctSinkRef.current = null
      setCombatFctSink(null)
    }
  }, [field, catalog])

  useEffect(() => {
    setCoverRuntimeHandoffHooks({
      onStarted: (stackId, step) => {
        handHeroCastStackToCoverRef.current(stackId, step)
      },
      onSwapped: (stackId) => {
        if (!spellCoverHandoffRef.current.has(stackId)) {
          return
        }
        const resolved = heroCastResolvedBattleRef.current
        if (resolved) {
          releaseHeroCastDisplayStacksRef.current(resolved, [stackId])
        }
      },
    })
    return () => {
      setCoverRuntimeHandoffHooks({
        onStarted: null,
        onSwapped: null,
      })
    }
  }, [])

  useLayoutEffect(() => {
    const view = paintBattleView()
    if (!catalog || !view || summary) {
      return
    }
    syncIconLineFromDisplayStacks(
      view.stacks,
      catalog,
      view,
      combatHeroes,
    )
  }, [attackDisplayBattle, battle, catalog, combatHeroes, summary])

  useLayoutEffect(() => {
    if (summary || battleFieldOverlaysHidden) {
      advanceBattlePaintClock(performance.now())
    }
  }, [summary, battleFieldOverlaysHidden])

  useEffect(() => {
    if (!battle || summary) {
      setBattleFieldOverlaysHidden(true)
      setBattlePaintLoopEnabled(false)
      clearCoverRuntimes()
      coverShownRef.current = new Map()
      clearBattleFieldOverlayChrome()
      combatFctSinkRef.current?.clear()
      return
    }
    setBattlePaintLoopEnabled(true)
    const unregisterHook = registerBattlePaintFrameHook((now) => {
      if (battleLeakFrameFrozen()) {
        return
      }
      combatFctSinkRef.current?._tick?.(now)
    })
    return () => {
      unregisterHook()
      setBattlePaintLoopEnabled(false)
    }
  }, [battle, summary])

  const leakCountersOn = useSyncExternalStore(
    subscribeBattleLeakCounters,
    battleLeakCountersEnabled,
    battleLeakCountersEnabled,
  )
  useEffect(() => {
    if (!battle || summary || !devToolsEnabled() || !leakCountersOn) {
      return
    }
    const uninstallRaf = installBattleLeakRafCounter()
    const emit = () => {
      if (!battleLeakCountersEnabled()) {
        return
      }
      appendBattleAnimCombatLog(
        formatBattleLeakSample({
          battle: battleRef.current,
          transcriptLines: combatTranscriptRef.current.length,
          battleLogLines: logRef.current?.lines.length ?? 0,
          visuals: Object.keys(stackBattleVisualsRef.current).length,
          vanish: vanishPaintRef.current,
        }),
      )
    }
    emit()
    const timer = window.setInterval(emit, 10_000)
    return () => {
      window.clearInterval(timer)
      uninstallRaf()
    }
  }, [battle, summary, leakCountersOn])

  useEffect(() => {
    if (!battle || !catalog || battleSheetPreloadKey === 0) {
      vanishPaintRef.current.clear()
      vanishPaintSnapPreloadKeyRef.current = 0
      return
    }
    if (vanishPaintSnapPreloadKeyRef.current !== battleSheetPreloadKey) {
      vanishPaintSnapPreloadKeyRef.current = battleSheetPreloadKey
      vanishPaintRef.current.snapAllStacks(battle.stacks, catalog)
    }
  }, [battle, catalog, battleSheetPreloadKey])

  const vanishSyncStacksKey = useMemo(() => {
    if (!battle || !catalog) {
      return ''
    }
    return battle.stacks
      .filter((row) => row.qty > 0)
      .map((row) => `${row.id}:${isVanished(row, catalog) ? 1 : 0}`)
      .join(',')
  }, [battle, catalog])

  useEffect(() => {
    const stacks = battleRef.current?.stacks
    if (!stacks || !catalog || battleSheetPreloadKey === 0) {
      return
    }
    vanishPaintRef.current.syncStacks(
      stacks,
      catalog,
      performance.now(),
    )
  }, [
    catalog,
    battleSheetPreloadKey,
    polymorphStacksKey,
    vanishSyncStacksKey,
  ])

  useEffect(() => {
    setBattleAnimLogSink((line) => {
      combatTranscriptRef.current.push(line)
      onLiveLogLines?.([...combatTranscriptRef.current])
    })
    return () => setBattleAnimLogSink(null)
  }, [onLiveLogLines])

  useLayoutEffect(() => {
    if (!log) {
      return
    }
    battleLogStickBottomRef.current = true
    const el = battleLogScrollRef.current
    if (el) {
      el.scrollTop = el.scrollHeight
    }
  }, [log])

  useLayoutEffect(() => {
    if (!log || !battleLogStickBottomRef.current) {
      return
    }
    const el = battleLogScrollRef.current
    if (el) {
      el.scrollTop = el.scrollHeight
    }
  }, [log?.lines])

  useEffect(() => {
    if (!moving) {
      flushCombatPopupsAfterAnims()
    }
  })

  useEffect(() => () => disarmBattleTurnWatch(), [])

  useEffect(() => {
    if (!battle || !catalog || moving) {
      return
    }
    if (attackDisplayBattleRef.current) {
      return
    }
    const tombs = battle.tombstones ?? []
    const pending = tombs.filter((tomb) => {
      const vis = stackBattleVisualsRef.current[tomb.id]
      return (
        !knownTombsRef.current.has(tomb.id) &&
        !strikeReactionTargetsRef.current.has(tomb.id) &&
        !spellPresentationHoldRef.current.has(tomb.id) &&
        vis?.kind !== 'Die' &&
        !vis?.dieFallbackFx &&
        !vis?.corpseBody
      )
    })
    if (pending.length === 0) {
      return
    }
    for (const tomb of tombs) {
      knownTombsRef.current.add(tomb.id)
    }
    const settings = battleAnimSettings(catalog)
    const gen = ++wipeAnimGenRef.current
    void (async () => {
      noteBattleMoving(true, 'tomb-wipe')
      setMoving(true)
      try {
        await runWipeDieAnimsForTombs({
          tombs: pending,
          catalog,
          settings,
          sheets: unitBattleSheetsRef.current,
          dieFallbackEffects: dieFallbackEffectsRef.current,
          setStackVisuals: setStackBattleVisuals,
          isCancelled: () => wipeAnimGenRef.current !== gen,
          shouldSkipReaction: (stackId) => {
            const vis = stackBattleVisualsRef.current[stackId]
            return Boolean(vis?.corpseBody || vis?.dieFallbackFx)
          },
        })
      } finally {
        if (wipeAnimGenRef.current === gen) {
          noteBattleMoving(false, 'tomb-wipe-end')
          movingRef.current = false
          setMoving(false)
        }
      }
    })()
  }, [battle?.tombstones, catalog, moving, unitBattleSheets])

  useEffect(() => {
    if (log || summary || (heroCast && heroCast.abilityId == null)) {
      reachApiRef.current?.draw([])
    }
  }, [log, summary, heroCast])

  useEffect(() => {
    if (!aiTurnLockedRef.current) {
      return
    }
    setHoverTarget(null)
    setHoverInspectId(null)
    reachApiRef.current?.draw([])
  }, [battle, log, moving, summary])

  useEffect(() => {
    if (!log || summary) {
      return
    }
    const secs = effectiveCombatLogTimerSec()
    if (secs === 0) {
      dismissLogRef.current()
      return
    }
    if (secs >= POPUP_NO_AUTO_SECS) {
      return
    }
    const timer = window.setTimeout(() => {
      dismissLogRef.current()
    }, secs * 1000)
    return () => window.clearTimeout(timer)
  }, [log, summary, catalog])

  useEffect(() => {
    if (!summary) {
      return
    }
    const secs = effectiveCombatEndTimerSec()
    if (secs === 0) {
      exitCombat(summary.levelUpNotice ?? null)
      return
    }
    if (secs >= POPUP_NO_AUTO_SECS) {
      return
    }
    const timer = window.setTimeout(() => {
      exitCombat(summary.levelUpNotice ?? null)
    }, secs * 1000)
    return () => window.clearTimeout(timer)
  }, [summary, catalog, onExit])

  // Space / Esc: dismiss post-turn log or post-combat summary immediately.
  useEffect(() => {
    if (
      !log &&
      !summary &&
      surrenderConfirm == null &&
      fleeConfirmSide == null &&
      !incomingSurrender
    ) {
      return
    }
    const onKey = (event: KeyboardEvent) => {
      const confirmKey =
        event.key === 'Enter' ||
        event.key === ' ' ||
        event.code === 'Space'
      const cancelKey = event.key === 'Escape'
      if (!confirmKey && !cancelKey) {
        return
      }
      if (event.repeat) {
        return
      }
      const target = event.target
      if (
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return
      }
      event.preventDefault()
      event.stopImmediatePropagation()
      if (fleeConfirmSide != null) {
        if (confirmKey) {
          const side = fleeConfirmSide
          setFleeConfirmSide(null)
          runFlee(side)
        } else {
          setFleeConfirmSide(null)
        }
        return
      }
      if (surrenderConfirm != null) {
        if (confirmKey) {
          const prompt = surrenderConfirm
          setSurrenderConfirm(null)
          sendSurrenderOffer(prompt.side, prompt.gold)
        } else {
          setSurrenderConfirm(null)
        }
        return
      }
      if (incomingSurrender) {
        if (confirmKey) {
          completeSurrender(
            incomingSurrender.escapingSide,
            incomingSurrender.gold,
          )
        } else {
          setIncomingSurrender(null)
          queueBattleLogRef.current({
            lines: ['You decline the surrender offer.'],
            holdTurn: true,
          })
        }
        return
      }
      if (summary && (confirmKey || cancelKey)) {
        exitCombat(summary.levelUpNotice ?? null)
        return
      }
      if (log && (confirmKey || cancelKey)) {
        dismissLogRef.current()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [log, summary, surrenderConfirm, fleeConfirmSide, incomingSurrender, onExit])

  useEffect(() => {
    if (!battle || !catalog || !field) {
      bridgeArtApiRef.current?.setOpen(false)
      return
    }
    bridgeArtApiRef.current?.setOpen(
      isDrawbridgeOpen(
        battle.stacks,
        catalog,
        field.tiles,
        battle.siegeGate,
      ),
    )
  }, [battle, catalog, field])

  useEffect(() => {
    const stack =
      battle && !log && !moving && !summary ? activeStack(battle) : null
    const show = stack && !stack.hasActedThisRound
    if (!show || !stack || !catalog || !battleFieldPaintReady) {
      activeApiRef.current?.setKeys([])
      return
    }
    activeApiRef.current?.setKeys(
      stackFootprint(stack, catalog).map((hex) => hexKey(hex.q, hex.r)),
    )
  }, [battle, catalog, log, moving, summary, battleFieldPaintReady])

  useEffect(() => {
    if (
      !hoverTarget?.fire ||
      !hoverTarget.attackTargetId ||
      !battle ||
      !catalog ||
      log ||
      moving ||
      summary ||
      heroCast
    ) {
      targetApiRef.current?.set(null)
      return
    }
    const target = battle.stacks.find(
      (row) => row.id === hoverTarget.attackTargetId,
    )
    if (!target || target.qty <= 0) {
      targetApiRef.current?.set(null)
      return
    }
    targetApiRef.current?.set({
      keys: stackFootprint(target, catalog).map((hex) =>
        hexKey(hex.q, hex.r),
      ),
      color: hoverTarget.allowFriendly ? 'green' : 'red',
    })
  }, [hoverTarget, battle, catalog, log, moving, summary, heroCast])

  // Divine Aura Master: light-blue radius disk while the unit is acting.
  useEffect(() => {
    if (!battle || !catalog || !field || log || moving || summary) {
      auraApiRef.current?.setKeys([])
      return
    }
    const stack = activeStack(battle)
    if (!stack || stack.hasActedThisRound || isHeroStack(stack)) {
      auraApiRef.current?.setKeys([])
      return
    }
    const abilities = unitAttackShape(unitById(catalog, stack.unitId))
    const radius = abilities.auraRadius
    if (
      !abilities.auraCountsAlliesAsExtraQty ||
      radius == null ||
      radius < 1
    ) {
      auraApiRef.current?.setKeys([])
      return
    }
    auraApiRef.current?.setKeys(
      auraRadiusHexKeys({ q: stack.q, r: stack.r }, radius, field.tiles),
    )
  }, [battle, catalog, field, log, moving, summary])

  useEffect(() => {
    return () => {
      walkGenRef.current += 1
      pushSlideGenRef.current += 1
    }
  }, [attackerHeroId, defenderHeroId])

  useEffect(() => {
  const catalogLive = getCachedCatalog()
    if (!field || !catalogLive || !catalogReady) {
      return
    }
    const prev = fieldRef.current
    // Mid-combat tile patches (Barricade stamps, Void leave-behind, clears)
    // replace `field` with a new object but keep the same markers/siege/starts.
    // Remounting createBattle here looked like Forced Retreat: everyone snaps
    // back to opening hexes and the just-placed ground effect is discarded.
    if (
      prev &&
      prev.battleStarts === field.battleStarts &&
      prev.siege === field.siege &&
      prev.heroStarts === field.heroStarts
    ) {
      fieldRef.current = field
      return
    }
    if (battleSetupFieldRef.current === field) {
      fieldRef.current = field
      return
    }
    battleSetupFieldRef.current = field
    fieldRef.current = field
    cutMountMoveSound()
    const session = getSession()
    let created = createBattle(
      session,
      catalogLive,
      attackerHeroId,
      defenderHeroId,
      field.battleStarts,
      Math.random,
      field.siege,
      field.heroStarts,
      defenderMobId,
    )
    if (field.siege) {
      const moatMult = warRoomSiegeMult(session, catalogLive, field.siege.townId)
      created = placeSiegeMoatGroundEffect(
        created,
        catalogLive,
        field.tiles,
        moatMult,
      )
    }
    const transcriptAtStart = combatTranscriptRef.current.length
    const placement = applyBattleStartPlacement(created, catalogLive, field.tiles, {
      siege: Boolean(field.siege),
      attackerCol: field.deployCols.attackerCol,
      defenderCol: field.deployCols.defenderCol,
      sessionHeroName: (heroId) =>
        session.heroes.find((hero) => hero.id === heroId)?.name ?? null,
    })
    created = placement.battle
    const deployFix = ensureValidDeployments(
      created,
      catalogLive,
      field.tiles,
      (heroId) =>
        session.heroes.find((hero) => hero.id === heroId)?.name ?? null,
      {
        attackerCol: field.deployCols.attackerCol,
        defenderCol: field.deployCols.defenderCol,
      },
    )
    created = deployFix.battle
    const tilesWithProps = seedBattlePropsFromWorld(
      field.tiles,
      catalogLive,
      field.propSampleAttacker,
      field.propSampleDefender,
      {
        seed: field.propSeed,
        siege: Boolean(field.siege),
        battle: created,
      },
    )
    const displayMarkers = battleStartDisplayMarkers(
      field.markers,
      created.stacks,
      field.anchors,
    )
    setField((prev) =>
      prev && prev.battleStarts === field.battleStarts
        ? { ...prev, tiles: tilesWithProps, markers: displayMarkers }
        : prev,
    )
    const attacker = session.heroes.find((hero) => hero.id === attackerHeroId)
    const defender = defenderHeroId
      ? session.heroes.find((hero) => hero.id === defenderHeroId)
      : undefined
    const totems = applyShamanBattleStartTotems(
      created,
      catalogLive,
      tilesWithProps,
      { atk: attacker, def: defender },
      Math.random,
      { fillToCap: true },
    )
    created = totems.battle
    const snap = snapshotOpening(created.stacks)
    updateSession((current) => ({
      ...current,
      heroes: current.heroes.map((hero) => ({
        ...hero,
        used_abilities_this_battle: [],
      })),
    }))
    const setupDevLines = combatTranscriptRef.current.slice(transcriptAtStart)
    combatTranscriptRef.current = [
      ...combatRoundMarkerLines(created.round),
      ...setupDevLines,
    ]
    escapeMetaRef.current = null
    onLiveLogLines?.([...combatTranscriptRef.current])
    setBattle(created)
    setStackBattleVisuals({})
    clearCoverRuntimes()
    coverShownRef.current = new Map(created.stacks.map((row) => [row.id, row]))
    setUnitBattleSheets(new Map())
    battleUnitArtInflightRef.current = new Set()
    setBattleSheetPreloadKey((key) => key + 1)
    knownTombsRef.current = new Set()
    strikeReactionTargetsRef.current.clear()
    setOpening(snap)
    openingRef.current = snap
    const startLines = [...placement.lines, ...deployFix.lines, ...totems.lines]
    if (startLines.length > 0) {
      queueBattleLog({ lines: startLines })
    } else {
      setLog(null)
    }
    setSummary(null)
    setBattleFieldOverlaysHidden(false)
    pendingSummaryRef.current = null
    moatStartKeyRef.current = null
  }, [field, catalogReady, attackerHeroId, defenderHeroId, siegeTownId, defenderMobId])

  useEffect(() => {
    if (!hitFlash) {
      return
    }
    const timer = window.setTimeout(() => setHitFlash(null), HIT_FLASH_MS)
    return () => window.clearTimeout(timer)
  }, [hitFlash])

  useEffect(() => {
    if (!battle) {
      setWaypointPlan(null)
      return
    }
    const acting = activeStack(battle)
    const plan = waypointPlanRef.current
    if (
      !acting ||
      (plan &&
        (plan.origin.q !== acting.q ||
          plan.origin.r !== acting.r ||
          acting.hasActedThisRound))
    ) {
      setWaypointPlan(null)
    }
  }, [battle])

  useEffect(() => {
    if (!waypointPlan) {
      return
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return
      }
      event.preventDefault()
      event.stopImmediatePropagation()
      setWaypointPlan(null)
      setHoverTarget(null)
      reachApiRef.current?.draw([])
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [waypointPlan])

  useEffect(() => {
    const skipUnitTurn = () => {
      if (
        !battle ||
        !catalog ||
        log ||
        moving ||
        summary ||
        heroCast ||
        inspectStackId
      ) {
        return
      }
      if (aiTurnLockedRef.current) {
        return
      }
      const stack = activeStack(battle)
      if (!stack || stack.hasActedThisRound || isHeroStack(stack)) {
        return
      }
      if (
        isFeared(stack, catalog) ||
        isStunned(stack, catalog) ||
        isConfused(stack, catalog) ||
        isPolymorphed(stack, catalog)
      ) {
        return
      }
      const owner = combatOwnerPlayer(
        stack,
        getSession(),
        attacker,
        defender,
        siegeTown,
        defenderMobId,
      )
      if (!owner || owner.is_ai) {
        return
      }
      setWaypointPlan(null)
      setHoverTarget(null)
      reachApiRef.current?.draw([])
      presentTurnEndRef.current(battle, stack.id, [
        movementLogLine(stack, catalog, 0),
      ])
    }
    const confirmModal = (): boolean => {
      if (fleeConfirmSide != null) {
        const side = fleeConfirmSide
        setFleeConfirmSide(null)
        runFlee(side)
        return true
      }
      if (surrenderConfirm != null) {
        const prompt = surrenderConfirm
        setSurrenderConfirm(null)
        sendSurrenderOffer(prompt.side, prompt.gold)
        return true
      }
      if (incomingSurrender) {
        completeSurrender(
          incomingSurrender.escapingSide,
          incomingSurrender.gold,
        )
        return true
      }
      if (summary) {
        exitCombat(summary.levelUpNotice ?? null)
        return true
      }
      if (log) {
        dismissLogRef.current()
        return true
      }
      return false
    }
    setCombatKeyBridge({ skipUnitTurn, confirmModal })
    return () => setCombatKeyBridge({})
  }, [
    battle,
    catalog,
    log,
    moving,
    summary,
    heroCast,
    inspectStackId,
    attacker,
    defender,
    siegeTown,
    defenderMobId,
    fleeConfirmSide,
    surrenderConfirm,
    incomingSurrender,
  ])

  useEffect(() => {
    if (!heroCast && !inspectStackId) {
      return
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'r' || event.key === 'R') {
        if (heroCast?.abilityId != null && heroCast.lineDirIndex != null) {
          event.preventDefault()
          event.stopPropagation()
          event.stopImmediatePropagation()
          setHeroCast({
            ...heroCast,
            lineDirIndex: (heroCast.lineDirIndex + 1) % 6,
          })
          return
        }
      }
      if (event.key !== 'Escape') {
        return
      }
      event.preventDefault()
      event.stopImmediatePropagation()
      if (heroCast?.abilityId != null) {
        setHoverTarget(null)
        if (heroCast.lineAnchorHex) {
          setHeroCast({ ...heroCast, lineAnchorHex: undefined })
          return
        }
        setHeroCast({ stackId: heroCast.stackId, abilityId: null })
        return
      }
      if (heroCast) {
        setHoverTarget(null)
        setHeroCast(null)
        reachApiRef.current?.draw([])
        return
      }
      setInspectStackId(null)
    }
    const onWheel = (event: WheelEvent) => {
      if (heroCast?.abilityId == null || heroCast.lineDirIndex == null) {
        return
      }
      event.preventDefault()
      const delta = event.deltaY === 0 ? event.deltaX : event.deltaY
      if (delta === 0) {
        return
      }
      const step = delta > 0 ? 1 : 5
      setHeroCast({
        ...heroCast,
        lineDirIndex: (heroCast.lineDirIndex + step) % 6,
      })
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('wheel', onWheel, { passive: false, capture: true })
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('wheel', onWheel, true)
    }
  }, [heroCast, inspectStackId])

  // Refresh Barricade preview when orientation changes without moving the mouse.
  useEffect(() => {
    if (
      !battle ||
      !catalog ||
      !field ||
      !heroCast ||
      heroCast.abilityId == null ||
      heroCast.lineDirIndex == null ||
      !hoverTarget
    ) {
      return
    }
    const ability = catalog.ability.find((row) => row.id === heroCast.abilityId)
    const heroStack = battle.stacks.find((row) => row.id === heroCast.stackId)
    if (
      !ability ||
      !heroStack ||
      !abilityUsesLinePlacementPreview(ability) ||
      abilityIsBarrierPlacement(ability)
    ) {
      return
    }
    const caster = heroForSide(heroStack.side, combatHeroes)
    const lineDir = axialNeighborDirs()[heroCast.lineDirIndex % 6] ?? null
    const impact = filterAbilityAimImpactKeys(
      catalog,
      ability,
      battle,
      abilityAimImpactKeys(
        catalog,
        ability,
        heroStack.side,
        battle,
        field.tiles,
        { q: hoverTarget.q, r: hoverTarget.r },
        caster,
        lineDir,
        null,
      ),
    )
    reachApiRef.current?.draw([], impact)
  }, [
    battle,
    catalog,
    field,
    heroCast,
    hoverTarget,
    combatHeroes,
  ])

  useEffect(() => {
    if (!inspectStackId || !battle) {
      return
    }
    const live = battle.stacks.find((row) => row.id === inspectStackId)
    if (!live || live.qty <= 0) {
      setInspectStackId(null)
    }
  }, [battle, inspectStackId])

  useEffect(() => {
    if (!battle || !catalog || !heroCast || heroCast.abilityId == null) {
      return
    }
    const ability = catalog.ability.find((row) => row.id === heroCast.abilityId)
    const heroStack = battle.stacks.find((row) => row.id === heroCast.stackId)
    if (!ability || !heroStack) {
      return
    }
    // AOE / trap: every (valid) hex is clickable, but painting that set red
    // flashes the whole field until hover supplies the real radius.
    if (
      parseTarget(catalog, ability).spread === 'aoe' ||
      abilityUsesLocalizedEmptyHexAim(ability)
    ) {
      reachApiRef.current?.draw([])
      return
    }
    reachApiRef.current?.draw(
      [],
      abilityValidHexKeys(
        catalog,
        ability,
        heroStack.side,
        battle,
        field?.tiles,
        heroCast.teleportUnitId,
      ),
    )
  }, [battle, catalog, field?.tiles, heroCast])

  useEffect(() => {
    if (
      !battle ||
      !catalog ||
      !field ||
      log ||
      moving ||
      summary ||
      surrenderConfirm != null ||
      fleeConfirmSide != null ||
      incomingSurrender
    ) {
      return
    }
    if (defeatedSide(battle, catalog)) {
      return
    }
    const stack = activeStack(battle)
    if (!stack || stack.hasActedThisRound) {
      return
    }
    const key = `${battle.round}:${stack.id}`
    if (
      moatStartKeyRef.current === key ||
      battle.moatStartKey === key
    ) {
      return
    }
    moatStartKeyRef.current = key
    const tick = applyStandingHazards(
      battle,
      stack.id,
      catalog,
      field.tiles,
      combatHeroesRef.current,
    )
    const growth = applyTerrainGrowth(
      tick.battle,
      stack.id,
      catalog,
      field.tiles,
    )
    const regen = applyUnitRegenAtTurnStart(
      growth.battle,
      stack.id,
      catalog,
    )
    const lines = [...tick.lines, ...growth.lines, ...regen.lines]
    if (lines.length === 0) {
      return
    }
    const tickHasFx = Boolean(tick.spellFxMoments?.length)
    if (!tickHasFx && tick.hitKeys.length > 0) {
      setHitFlash({
        n: Date.now(),
        groups: [{ keys: tick.hitKeys, color: 'red' }],
      })
    }
    noteBattleMoving(true, 'turn-start-hazards')
    movingRef.current = true
    setMoving(true)
    void (async () => {
      try {
        if (tickHasFx) {
          await presentResolvedSpellFxMoments(
            tick.spellFxMoments,
            battle,
            regen.battle,
            regen.battle.stacks,
          )
        }
        await emitFctWithCover(
          regen.battle.stacks,
          [
            ...(tick.displayBundles ?? []),
            ...(growth.displayBundles ?? []),
            ...(regen.displayBundles ?? []),
          ],
          { reactionsAlongsideFct: tickHasFx },
        )
        const next = { ...regen.battle, moatStartKey: key }
        setBattle(next)
        battleRef.current = next
        applyOutcomeIfOver(next)
        const still = regen.battle.stacks.find((row) => row.id === stack.id)
        if (!still || still.qty <= 0) {
          presentTurnEndRef.current(
            next,
            stack.id,
            lines,
            false,
            true,
            false,
            true,
          )
          return
        }
        queueBattleLog({
          lines,
          holdTurn: true,
        })
      } catch (err) {
        logAiTurnFailSafe(
          'turn-start-hazards',
          formatFailSafeError(err),
        )
      } finally {
        unlockBattleInput('turn-start-hazards-end')
      }
    })()
  }, [
    battle,
    catalog,
    field,
    log,
    moving,
    summary,
    surrenderConfirm,
    fleeConfirmSide,
    incomingSurrender,
  ])

  useEffect(() => {
    if (
      !battle ||
      !catalog ||
      !field ||
      log ||
      moving ||
      summary ||
      heroCast ||
      inspectStackId ||
      surrenderConfirm != null ||
      fleeConfirmSide != null ||
      incomingSurrender
    ) {
      return
    }
    if (defeatedSide(battle, catalog)) {
      return
    }
    const stack = activeStack(battle)
    if (!stack || stack.hasActedThisRound) {
      return
    }
    const unit = unitById(catalog, stack.unitId)
    const speed = stackCombatSpeed(stack, catalog) ?? 0
    const canMove =
      !unitIsStationary(unit) &&
      speed > 0 &&
      canCombatStep(
        stack,
        battle,
        field.tiles,
        catalog,
        deathKnightShadowMoveAdjust(
          battle,
          catalog,
          combatHeroes,
          stack.side,
          moveKindForUnit(unitById(catalog, stack.unitId), catalog),
        ),
      )
    const playerActs =
      unitTakesTurns(unit) &&
      !unitAutoTarget(unit) &&
      !isFeared(stack, catalog) &&
      !isStunned(stack, catalog) &&
      !isConfused(stack, catalog) &&
      !isPolymorphed(stack, catalog) &&
      (canMove || canStrikeThisTurn(stack, battle, field.tiles, catalog, combatHeroes))
    if (playerActs) {
      return
    }
    const scheduledId = stack.id
    const timer = window.setTimeout(() => {
      const liveBattle = battleRef.current
      const liveCatalog = catalogRef.current
      const liveField = fieldRef.current
      const liveStack =
        liveBattle && liveCatalog
          ? stackMayTakeTurn(liveBattle, scheduledId)
          : null
      if (
        !liveBattle ||
        !liveCatalog ||
        !liveField ||
        !liveStack ||
        movingRef.current
      ) {
        return
      }
      armAiTurnFailSafeForStack(scheduledId)
      runAiAutoActSafe(scheduledId, () => {
      const battleNow = battleRef.current ?? liveBattle
      const catalogNow = catalogRef.current ?? liveCatalog
      const actor =
        stackMayTakeTurn(battleNow, scheduledId) ?? liveStack
      if (!actor || actor.qty <= 0) {
        return
      }
      const stack = actor
      const battle = battleNow
      const catalog = catalogNow
      const field = liveField
      const unit = unitById(catalog, stack.unitId)
      if (tryAiHeroAbilityRef.current()) {
        return
      }
      if (isPolymorphed(stack, catalog)) {
        const name = unit?.name ?? 'Unknown'
        const label = polymorphConditionName(catalog)
        presentTurnEndRef.current(
          battle,
          stack.id,
          [`${stack.qty} ${name} skip this turn (${label}).`],
          false,
          false,
          true,
        )
        return
      }
      if (isStunned(stack, catalog)) {
        const name = unit?.name ?? 'Unknown'
        const stunId = stunConditionId(catalog)
        presentTurnEndRef.current(
          applyConsumedCondition(battle, stack.id, stunId),
          stack.id,
          [`${stack.qty} ${name} are stunned and skip this turn.`],
          false,
          false,
          true,
        )
        return
      }
      if (isConfused(stack, catalog)) {
        const name = unit?.name ?? 'Unknown'
        const confuseId = confuseConditionId(catalog)
        const cleared = applyConsumedCondition(battle, stack.id, confuseId)
        const blockLine = unitAttackBlockLogLine(stack, catalog)
        if (blockLine) {
          presentTurnEndRef.current(
            cleared,
            stack.id,
            [blockLine],
            false,
            true,
            true,
          )
          return
        }
        const intent = confusedAttackIntent(stack, cleared, catalog, field.tiles)
        if (!intent) {
          presentTurnEndRef.current(
            cleared,
            stack.id,
            [`${stack.qty} ${name} are confused but cannot attack.`],
            false,
            true,
            true,
          )
          return
        }
        const victim =
          (intent.attackTargetId
            ? cleared.stacks.find((row) => row.id === intent.attackTargetId)
            : null) ?? null
        const victimLabel = victim
          ? `${victim.qty} ${unitById(catalog, victim.unitId)?.name ?? 'Unknown'}`
          : 'a nearby unit'
        const started = performCombatIntentRef.current(
          {
            ...intent,
            logPrefix: [
              `${stack.qty} ${name} attack ${victimLabel} in confusion!`,
            ],
          },
          stack,
          cleared,
        )
        if (!started) {
          presentTurnEndRef.current(
            cleared,
            stack.id,
            [`${stack.qty} ${name} are confused but cannot attack.`],
            false,
            true,
            true,
          )
        }
        return
      }
      if (isFeared(stack, catalog)) {
        const name = unit?.name ?? 'Unknown'
        const fearId = fearConditionId(catalog)
        const steps = pickFleeSteps(
          stack,
          battle,
          catalog,
          field.tiles,
        )
        if (steps.length === 0) {
          presentTurnEndRef.current(
            applyConsumedCondition(battle, stack.id, fearId),
            stack.id,
            [`${stack.qty} ${name} cannot flee.`],
            false,
            true,
            true,
          )
          return
        }
        const gen = (walkGenRef.current += 1)
        noteBattleMoving(true, 'fear-flee')
        setMoving(true)
        void (async () => {
          let latest = battle
          const trapLines: string[] = []
          const hazardAcc = emptyWalkHazardAcc()
          let stepsDone = 0
          {
            const walker = latest.stacks.find((row) => row.id === stack.id)
            if (walker) {
              const left = tryLeaveGroundEffectOnMoveOrigin(
                latest,
                stack.id,
                catalog,
                { q: walker.q, r: walker.r },
                field.tiles,
              )
              latest = left.battle
              trapLines.push(...left.lines)
              if (left.tiles && left.tiles !== field.tiles) {
                setField((prev) =>
                  prev ? { ...prev, tiles: left.tiles! } : prev,
                )
                field.tiles.splice(0, field.tiles.length, ...left.tiles)
              }
            }
          }
          const moveSettings = battleAnimSettings(catalog)
          const pathMoveUnit = unitById(catalog, stack.unitId)
          const pathMoveSecPerHex = battleMoveSecPerHexForUnit(
            pathMoveUnit,
            catalog,
          )
          const pathStartStack = latest.stacks.find((row) => row.id === stack.id)
          const pathStartQ = pathStartStack?.q ?? stack.q
          const pathStartR = pathStartStack?.r ?? stack.r
          const pathFeet = buildBattleMovePathFeet(
            field.anchors,
            field.hexPx,
            moveSettings.footOffsetPct,
            combatStackFootprint(stack, catalog),
            stack.side,
            pathStartQ,
            pathStartR,
            steps,
          )
          const pathAnimSet = unitBattleSheetsRef.current.get(stack.unitId)
          const pathUseMoveSheet =
            stackUsesBattleAnim(
          stack,
          catalog,
          unitBattleSheetsRef.current,
          polymorphBattleSheetRef.current,
        ) &&
            Boolean(pathAnimSet?.sheets.Move)
          const pathSession = await beginBattleMovePathPresentation({
            stack,
            catalog,
            pathFeet,
            settings: moveSettings,
            moveSecPerHex: pathMoveSecPerHex,
            moveStem: pathUseMoveSheet ? pathAnimSet!.stem : null,
            movePartnerStem: pathAnimSet?.partnerSoundStem ?? null,
            useMoveSheet: pathUseMoveSheet,
            moveFrameCount: pathAnimSet?.sheets.Move?.frames.length ?? 1,
            idleFrameCount: pathAnimSet?.sheets.Idle?.frames.length ?? 1,
            setStackVisuals: setStackBattleVisuals,
            isCancelled: () => walkGenRef.current !== gen,
          })
          const endPathVisual = () =>
            endBattleMovePathPresentation(
              pathSession,
              pathFeet,
              catalog,
              () => walkGenRef.current !== gen,
            )
          let waypointIndex = 0
          for (const step of steps) {
            if (walkGenRef.current !== gen) {
              await endPathVisual()
              return
            }
            waypointIndex += 1
            await awaitBattleMovePathPresentationWaypoint(
              pathSession,
              waypointIndex,
              () => walkGenRef.current !== gen,
            )
            if (walkGenRef.current !== gen) {
              await endPathVisual()
              return
            }
            latest = moveStack(latest, stack.id, step.q, step.r)
            {
              const left = tryLeaveGroundEffectOnMoveStep(
                latest,
                stack.id,
                catalog,
                step,
                field.tiles,
              )
              latest = left.battle
              trapLines.push(...left.lines)
              if (left.tiles && left.tiles !== field.tiles) {
                setField((prev) =>
                  prev ? { ...prev, tiles: left.tiles! } : prev,
                )
                field.tiles.splice(0, field.tiles.length, ...left.tiles)
              }
            }
            stepsDone += 1
            const beforeTrigger = latest
            const boom = tryTriggerGroundEffectsOnEnter(
              latest,
              stack.id,
              catalog,
              field.tiles,
              combatHeroesRef.current,
              Math.random,
              { isFinalMoveStep: waypointIndex >= steps.length },
            )
            latest = boom.battle
            trapLines.push(...boom.lines)
            const hazard = applyStandingHazards(
              latest,
              stack.id,
              catalog,
              field.tiles,
              combatHeroesRef.current,
            )
            latest = hazard.battle
            absorbWalkHazard(hazardAcc, hazard)
            const flashKeys = [...boom.hitKeys, ...hazard.hitKeys]
            const triggerMoments = [
              ...(boom.spellFxMoments ?? []),
              ...(hazard.spellFxMoments ?? []),
            ]
            const triggerHasFx = triggerMoments.length > 0
            if (!triggerHasFx && flashKeys.length > 0) {
              setHitFlash({
                n: Date.now(),
                groups: [{ keys: flashKeys, color: 'red' }],
              })
            }
            if (triggerHasFx) {
              await presentResolvedSpellFxMoments(
                triggerMoments,
                beforeTrigger,
                latest,
                latest.stacks,
                () => walkGenRef.current !== gen,
              )
            }
            await emitFctWithCover(latest.stacks, [
              ...(boom.displayBundles ?? []),
              ...(hazard.displayBundles ?? []),
            ], {
              isCancelled: () => walkGenRef.current !== gen,
              reactionsAlongsideFct: triggerHasFx,
              inPlaceHitStackIds: new Set([stack.id]),
            })
            setBattle(latest)
            const walker = latest.stacks.find((row) => row.id === stack.id)
            if (!walker || walker.qty <= 0) {
              if (walkGenRef.current !== gen) {
                await endPathVisual()
                return
              }
              await endPathVisual()
              noteBattleMoving(false, 'fear-flee-wipe')
              setMoving(false)
              presentTurnEndRef.current(
                applyConsumedCondition(latest, stack.id, fearId),
                stack.id,
                [
                  `${stack.qty} ${name} flee in terror.`,
                  ...trapLines,
                  ...walkHazardLogLines(hazardAcc, name),
                  movementLogLine(stack, catalog, stepsDone),
                ],
                false,
                false,
                true,
                true,
              )
              return
            }
            if (isStunned(walker, catalog)) {
              if (walkGenRef.current !== gen) {
                await endPathVisual()
                return
              }
              await endPathVisual()
              noteBattleMoving(false, 'fear-flee-stun')
              setMoving(false)
              const stunId = stunConditionId(catalog)
              presentTurnEndRef.current(
                applyConsumedCondition(
                  applyConsumedCondition(latest, stack.id, fearId),
                  stack.id,
                  stunId,
                ),
                stack.id,
                [
                  `${stack.qty} ${name} flee in terror.`,
                  ...trapLines,
                  ...walkHazardLogLines(hazardAcc, name),
                  movementLogLine(stack, catalog, stepsDone),
                  `${walker.qty} ${name} are stunned and can act no further.`,
                ],
                false,
                false,
                true,
                true,
              )
              return
            }
          }
          await endPathVisual()
          if (walkGenRef.current !== gen) {
            return
          }
          noteBattleMoving(false, 'fear-flee-end')
          setMoving(false)
          presentTurnEndRef.current(
            applyConsumedCondition(latest, stack.id, fearId),
            stack.id,
            [
              `${stack.qty} ${name} flee in terror.`,
              ...trapLines,
              ...walkHazardLogLines(hazardAcc, name),
              movementLogLine(stack, catalog, stepsDone),
            ],
            false,
            false,
            true,
            true,
          )
        })()
        return
      }
      if (!unitTakesTurns(unit)) {
        presentTurnEndRef.current(battle, stack.id, [], false, true)
        return
      }
      if (unitAutoTarget(unit)) {
        const name = unit?.name ?? 'Unknown'
        const blockLine = unitAttackBlockLogLine(stack, catalog)
        if (blockLine) {
          presentTurnEndRef.current(
            battle,
            stack.id,
            [blockLine],
            false,
            true,
          )
          return
        }
        const plan = planAutoTargetTurn(
          stack,
          battle,
          catalog,
          field.tiles,
          combatHeroes,
        )
        if (plan.kind === 'skip') {
          presentTurnEndRef.current(
            battle,
            stack.id,
            [autoActSkipLogLine(stack, catalog)],
            false,
            true,
          )
          return
        }
        if (plan.kind === 'intent') {
          const started = performCombatIntentRef.current(
            {
              ...plan.intent,
              logPrefix: plan.logPrefix,
            },
            stack,
            battle,
          )
          if (!started) {
            presentTurnEndRef.current(
              battle,
              stack.id,
              [autoActSkipLogLine(stack, catalog)],
              false,
              true,
            )
          }
          return
        }
        const target = plan.target
        const resolved = resolveAttack(
          battle,
          stack.id,
          catalog,
          attackAimForTargetAtStand(
            { q: stack.q, r: stack.r },
            stack,
            target,
            catalog,
            field.tiles,
          ),
          field.tiles,
          combatHeroes,
        )
        if (!resolved) {
          presentTurnEndRef.current(
            battle,
            stack.id,
            [`${stack.qty} ${name} cannot attack.`],
            false,
            true,
          )
          return
        }
        // Guard empty attack logs so auto-fire never silently skips the popup.
        if (resolved.log.lines.length === 0) {
          presentAttackRef.current(
            {
              ...resolved,
              log: {
                lines: [`${stack.qty} ${name} attack but hit nothing.`],
              },
            },
            [],
          )
          return
        }
        presentAttackRef.current(resolved, [])
        return
      }
      const spec = unitAttackShape(unitById(catalog, stack.unitId))
      if (shapePulsesOnMove(spec.shape)) {
        const resolved = resolveAttack(
          battle,
          stack.id,
          catalog,
          { targetId: null, hex: { q: stack.q, r: stack.r }, stand: { q: stack.q, r: stack.r } },
          field.tiles,
          combatHeroes,
        )
        if (resolved) {
          presentAttackRef.current(resolved, [
            movementLogLine(stack, catalog, 0),
          ])
          return
        }
      }
      presentTurnEndRef.current(battle, stack.id, [
        movementLogLine(stack, catalog, 0),
      ])
      })
    }, AUTO_ACT_MS)
    return () => window.clearTimeout(timer)
  }, [
    battle,
    catalog,
    field,
    log,
    moving,
    summary,
    heroCast,
    inspectStackId,
    surrenderConfirm,
    fleeConfirmSide,
    incomingSurrender,
  ])

  useEffect(() => {
    if (
      !battle ||
      !catalog ||
      !field ||
      log ||
      moving ||
      summary ||
      heroCast ||
      inspectStackId ||
      surrenderConfirm != null ||
      fleeConfirmSide != null ||
      incomingSurrender
    ) {
      return
    }
    if (defeatedSide(battle, catalog)) {
      return
    }
    const stack = activeStack(battle)
    if (!stack || stack.hasActedThisRound) {
      return
    }
    const owner = combatOwnerPlayer(
      stack,
      session,
      attacker,
      defender,
      siegeTown,
      defenderMobId,
    )
    if (!owner?.is_ai) {
      return
    }
    const side = stack.side
    const escapingHero = side === 'atk' ? attacker : defender
    if (
      escapingHero &&
      !isSiegeDefenceSide(side, siegeTownId) &&
      playerOwnsFriendlyTown(session, owner.id)
    ) {
      const escapeKey = `${battle.round}:${side}`
      if (aiEscapeCheckedKeyRef.current !== escapeKey) {
        aiEscapeCheckedKeyRef.current = escapeKey
        if (aiShouldTryCombatEscape(catalog, battle, side)) {
          const timer = window.setTimeout(() => {
            if (aiPrefersSurrenderOverFlee(escapingHero)) {
              const gold = cappedSurrenderGold(
                session,
                owner.id,
                lastSurrenderOfferRef.current == null
                  ? baseSurrenderOfferGold(battle, catalog, side)
                  : escalateSurrenderOffer(
                      catalog,
                      lastSurrenderOfferRef.current,
                      Math.random,
                    ),
              )
              const cost = surrenderCostMap(gold)
              if (gold > 0 && canAffordCost(session, owner.id, cost)) {
                sendSurrenderOffer(side, gold)
                return
              }
            }
            runFlee(side)
          }, AUTO_ACT_MS)
          return () => window.clearTimeout(timer)
        }
      }
    }
    const unit = unitById(catalog, stack.unitId)
    const speed = stackCombatSpeed(stack, catalog) ?? 0
    const canMove =
      !unitIsStationary(unit) &&
      speed > 0 &&
      canCombatStep(
        stack,
        battle,
        field.tiles,
        catalog,
        deathKnightShadowMoveAdjust(
          battle,
          catalog,
          combatHeroes,
          stack.side,
          moveKindForUnit(unitById(catalog, stack.unitId), catalog),
        ),
      )
    const playerActs =
      unitTakesTurns(unit) &&
      !unitAutoTarget(unit) &&
      !isFeared(stack, catalog) &&
      !isStunned(stack, catalog) &&
      !isConfused(stack, catalog) &&
      !isPolymorphed(stack, catalog) &&
      (canMove || canStrikeThisTurn(stack, battle, field.tiles, catalog, combatHeroes))
    if (!playerActs) {
      return
    }
    const sideHero = stack.side === 'atk' ? attacker : defender
    const scheduledId = stack.id
    const timer = window.setTimeout(() => {
      const liveBattle = battleRef.current
      const liveCatalog = catalogRef.current
      const liveField = fieldRef.current
      const liveStack =
        liveBattle && liveCatalog
          ? stackMayTakeTurn(liveBattle, scheduledId)
          : null
      if (
        !liveBattle ||
        !liveCatalog ||
        !liveField ||
        !liveStack ||
        movingRef.current
      ) {
        return
      }
      armAiTurnFailSafeForStack(scheduledId)
      runAiAutoActSafe(scheduledId, () => {
      const battleNow = battleRef.current ?? liveBattle
      const catalogNow = catalogRef.current ?? liveCatalog
      const actor =
        stackMayTakeTurn(battleNow, scheduledId) ?? liveStack
      if (!actor || actor.qty <= 0) {
        return
      }
      const stack = actor
      const battle = battleNow
      const catalog = catalogNow
      if (tryAiHeroAbilityRef.current()) {
        return
      }
      const configWarn = allyHealMissingConfigLogLine(catalog, stack)
      const intent = decideCombatAction(
        stack,
        battle,
        liveField.tiles,
        catalog,
        owner,
        sideHero,
        combatHeroes,
      )
      if (!intent) {
        presentTurnEndRef.current(battle, stack.id, [
          ...(configWarn ? [configWarn] : []),
          movementLogLine(stack, catalog, 0),
        ])
        return
      }
      const intentWithLog = configWarn
        ? { ...intent, logPrefix: [...(intent.logPrefix ?? []), configWarn] }
        : intent
      const started = performCombatIntentRef.current(
        intentWithLog,
        stack,
        battle,
      )
      if (!started) {
        presentTurnEndRef.current(battle, stack.id, [
          movementLogLine(stack, catalog, 0),
        ])
      }
      })
    }, AUTO_ACT_MS)
    return () => window.clearTimeout(timer)
  }, [
    battle,
    catalog,
    field,
    log,
    moving,
    summary,
    heroCast,
    inspectStackId,
    session,
    attacker,
    defender,
    siegeTown,
    defenderMobId,
    surrenderConfirm,
    fleeConfirmSide,
    incomingSurrender,
  ])

  useEffect(() => {
    const canvasHost = canvasHostRef.current
    const current = getSession()
    const att = current.heroes.find((hero) => hero.id === attackerHeroId)
    const def = defenderHeroId
      ? current.heroes.find((hero) => hero.id === defenderHeroId)
      : undefined
    const siege = siegeTownId
      ? current.towns.find((row) => row.id === siegeTownId)
      : undefined
    const mob = defenderMobId
      ? current.mobs.find((row) => row.id === defenderMobId)
      : undefined
    if (!canvasHost || !att || !catalog) {
      return
    }
    if (!siege && !def && !mob) {
      return
    }
    let cancelled = false
    let app: Application | undefined
    const attackerPos = { ...att.position }
    const defenderPos = siege
      ? { ...siege.position }
      : def
        ? { ...def.position }
        : { ...mob!.position }
    const seed = combatEncounterSeed(current.game.seed, attackerPos, defenderPos)
    const useTerrainImages = mapUseTerrainImages(catalog)
    const { grid, layout } = createCombatHexGrid(
      COMBAT_COLUMNS,
      COMBAT_ROWS,
      COMBAT_HEX_SIZE,
    )
    const hexPx = Math.max(16, Math.round(grid.hexPrototype.width))
    const byOffset = hexByOffset(grid)
    const deploy = navalLayout
      ? navalDeploymentColumns(navalLayout)
      : { attackerCol: ATTACKER_COL, defenderCol: DEFENDER_COL }
    const attackerCol = deploy.attackerCol
    const defenderCol = deploy.defenderCol
    const markers = [
      ...markersForColumn(byOffset, attackerCol, layout.offsetX, layout.offsetY, 'atk'),
      ...markersForColumn(byOffset, defenderCol, layout.offsetX, layout.offsetY, 'def'),
    ]
    const atkHeroHex = byOffset.get(`${ATTACKER_HERO_COL},${HERO_ROW}`)
    const defHeroHex = byOffset.get(`${DEFENDER_HERO_COL},${HERO_ROW}`)
    const heroStarts = {
      atk: atkHeroHex ? { q: atkHeroHex.q, r: atkHeroHex.r } : undefined,
      def: defHeroHex ? { q: defHeroHex.q, r: defHeroHex.r } : undefined,
    }
    const catapult = siegeCatapultHex(byOffset)
    const wallHexes = siege ? siegeWallHexes(byOffset) : []
    const drawbridgeGridRow =
      DRAWBRIDGE_ROW_INDEX >= 0
        ? combatGridRow(DRAWBRIDGE_ROW_INDEX)
        : -1
    const drawbridge =
      drawbridgeGridRow >= 0 ? (wallHexes[drawbridgeGridRow] ?? null) : null
    const moatHex =
      drawbridgeGridRow >= 0
        ? (byOffset.get(
            `${siegeMoatColForRow(drawbridgeGridRow)},${drawbridgeGridRow}`,
          ) ?? null)
        : null
    const siegeLayout: SiegeSetup | null = siege
      ? {
          townId: siege.id,
          wallHexes,
          catapult,
          drawbridge,
          drawbridgeMoat: moatHex
            ? { q: moatHex.q, r: moatHex.r }
            : null,
        }
      : null

    void (async () => {
      const instance = new Application()
      await instance.init({
        background: 0x1a1a1a,
        width: layout.canvasWidth,
        height: layout.canvasHeight,
        antialias: true,
      })
      if (cancelled) {
        releaseCombatPixiApp(instance)
        return
      }
      app = instance
      setBattleLeakPixiApp(instance)
      canvasHost.replaceChildren(instance.canvas)
      const hexTerrainTextures = await loadHexTerrainTextures(catalog.terrain)
      const townName = siege
        ? townTypeName(catalog, siege.town_type_id)
        : 'Necropolis'
      const downTex = siegeLayout?.drawbridgeMoat
        ? await loadTextureUrl(
            unitPortraitUrl(siegeDrawbridgeDownArt(townName), townName),
            true,
          )
        : null
      if (cancelled) {
        releaseCombatPixiApp(instance)
        return
      }
      const fills = new Graphics()
      const strokes = new Graphics()
      const auraMark = new Graphics()
      const reachGoldFill = new Graphics()
      const reachGoldStroke = new Graphics()
      const reachFaintFill = new Graphics()
      const reachFaintStroke = new Graphics()
      const reachRedFill = new Graphics()
      const reachRedStroke = new Graphics()
      const reachLayer = new Container()
      reachLayer.addChild(
        reachGoldFill,
        reachGoldStroke,
        reachFaintFill,
        reachFaintStroke,
        reachRedFill,
        reachRedStroke,
      )
      const activeFill = new Graphics()
      const activeStroke = new Graphics()
      const activeLayer = new Container()
      activeLayer.addChild(activeFill, activeStroke)
      activeLayer.visible = false
      const targetFill = new Graphics()
      const targetStroke = new Graphics()
      const targetLayer = new Container()
      targetLayer.addChild(targetFill, targetStroke)
      targetLayer.visible = false
      const deckArtLayer = new Container()
      const landFillLayer = new Container()
      const waterStripLayer = new Container()
      const navalMaskLayer = new Container()
      navalMaskLayer.visible = false
      const terrainLayer = new Container()
      const propLayer = new Container()
      const moatClosedLayer = new Container()
      const moatOpenLayer = new Container()
      const gateMoat = siegeLayout?.drawbridgeMoat ?? null
      const { offsetX, offsetY } = layout
      const showHexOutlines = mapShowHexesBattle(catalog)
      const anchors: HexAnchor[] = []
      const hexByKey = new Map<string, Hex>()
      grid.forEach((hex) => {
        const floor = hexFloorAnchor(hex, offsetX, offsetY)
        anchors.push({ q: hex.q, r: hex.r, x: floor.x, y: floor.y })
        hexByKey.set(hexKey(hex.q, hex.r), hex)
      })

      const field = generateCombatHexTerrainField(
        grid,
        attackerPos,
        defenderPos,
        seed,
        catalog,
      )
      // Mask uses the same grid's offset col/row (not axial q) — see naval.ts.
      const tiles = navalLayout
        ? await generateNavalCombatTiles(
            navalCellsFromGrid(grid),
            catalog,
            navalLayout,
            seed,
            attackerPos,
          )
        : combatTilesFromHexField(field, catalog, Boolean(siegeLayout))

      // Naval deck art (Boat.png): stretch to fill each side's deck columns only
      // (outer edge → water column start, full battlefield height). No aspect lock.
      let boatDeckTexture =
        hexTerrainTextures.get('Boat') ??
        hexTerrainTextures.get('boat') ??
        null
      if (!boatDeckTexture && navalLayout) {
        const boatRow = hexTerrainByName(catalog, 'Boat')
        const file = boatRow?.image_path?.replace(/^\/+/, '') || 'Boat.png'
        boatDeckTexture =
          (await loadTextureUrl(`/assets/terrain/${file}`, true)) ??
          (await loadTextureUrl('/assets/terrain/Boat.png', true))
      }
      const waterTerrainTex =
        hexTerrainTextures.get('Water') ??
        hexTerrainTextures.get('water') ??
        null
      const shipSides = navalLayout ? navalShipSides(navalLayout) : null
      const landSides = navalLayout ? navalLandSides(navalLayout) : null
      let waterLeft = Infinity
      let waterRight = -Infinity
      let fieldMinY = Infinity
      let fieldMaxY = -Infinity
      let fieldMinX = Infinity
      let fieldMaxX = -Infinity
      if (navalLayout) {
        const waterCols = navalWaterColumns(COMBAT_COLUMNS)
        for (const tile of tiles) {
          const hex = hexByKey.get(hexKey(tile.q, tile.r))
          if (!hex || tile.col == null) {
            continue
          }
          for (const corner of hex.corners) {
            const x = corner.x + offsetX
            const y = corner.y + offsetY
            fieldMinX = Math.min(fieldMinX, x)
            fieldMaxX = Math.max(fieldMaxX, x)
            fieldMinY = Math.min(fieldMinY, y)
            fieldMaxY = Math.max(fieldMaxY, y)
            if (waterCols.includes(tile.col)) {
              waterLeft = Math.min(waterLeft, x)
              waterRight = Math.max(waterRight, x)
            }
          }
        }
        // Full-height water strip behind decks — fills zigzag notches; no black.
        if (
          waterTerrainTex &&
          Number.isFinite(waterLeft) &&
          waterRight > waterLeft
        ) {
          const stripW = Math.max(1, waterRight - waterLeft)
          const stripH = Math.max(1, fieldMaxY - fieldMinY)
          const tw = Math.max(1, waterTerrainTex.width)
          const th = Math.max(1, waterTerrainTex.height)
          const strip = new Sprite({
            texture: waterTerrainTex,
            anchor: 0.5,
            x: (waterLeft + waterRight) / 2,
            y: (fieldMinY + fieldMaxY) / 2,
          })
          strip.scale.set(stripW / tw, stripH / th)
          waterStripLayer.addChild(strip)
        }
        // Land half rectangle fill (same idea as deck / water strip).
        if (
          landSides &&
          (landSides.left || landSides.right) &&
          Number.isFinite(waterLeft) &&
          Number.isFinite(fieldMinX)
        ) {
          const landTile = tiles.find((tile) => tile.navalKind === 'land')
          const landName = landTile?.terrain?.trim() ?? ''
          const landRow = landName
            ? hexTerrainByName(catalog, landName)
            : null
          const landTex =
            (landName
              ? hexTerrainTextures.get(landName) ??
                hexTerrainTextures.get(landName.replaceAll(' ', '_'))
              : null) ?? null
          const landColor = landRow
            ? parseCssHexColor(landRow.color)
            : navalFallbackFill('land') ?? 0x5a7a3a
          const landH = Math.max(1, fieldMaxY - fieldMinY)
          const placeLandFill = (left: number, right: number) => {
            const landW = Math.max(1, right - left)
            const cx = (left + right) / 2
            const cy = (fieldMinY + fieldMaxY) / 2
            if (landTex) {
              const tw = Math.max(1, landTex.width)
              const th = Math.max(1, landTex.height)
              const sprite = new Sprite({
                texture: landTex,
                anchor: 0.5,
                x: cx,
                y: cy,
              })
              sprite.scale.set(landW / tw, landH / th)
              landFillLayer.addChild(sprite)
              return
            }
            const g = new Graphics()
            g.rect(left, fieldMinY, landW, landH)
            g.fill({ color: landColor })
            landFillLayer.addChild(g)
          }
          if (landSides.left) {
            placeLandFill(fieldMinX, waterLeft)
          }
          if (landSides.right) {
            placeLandFill(waterRight, fieldMaxX)
          }
        }
      }
      if (boatDeckTexture && shipSides && navalLayout) {
        const deckH = Math.max(1, fieldMaxY - fieldMinY)
        const placeDeck = (
          left: number,
          right: number,
          flipBoth: boolean,
        ) => {
          const deckW = Math.max(1, right - left)
          const tw = Math.max(1, boatDeckTexture!.width)
          const th = Math.max(1, boatDeckTexture!.height)
          const scaleX = deckW / tw
          const scaleY = deckH / th
          const sprite = new Sprite({
            texture: boatDeckTexture!,
            anchor: 0.5,
            x: (left + right) / 2,
            y: (fieldMinY + fieldMaxY) / 2,
          })
          if (flipBoth) {
            sprite.scale.set(-scaleX, -scaleY)
          } else {
            sprite.scale.set(scaleX, scaleY)
          }
          deckArtLayer.addChild(sprite)
        }
        if (shipSides.left) {
          placeDeck(fieldMinX, waterLeft, false)
        }
        if (shipSides.right) {
          placeDeck(waterRight, fieldMaxX, true)
        }
      }
      const hideNavalTerrainPaint = Boolean(
        boatDeckTexture && shipSides && (shipSides.left || shipSides.right),
      )
      const shoreWedges =
        navalLayout === 'boat_vs_land' || navalLayout === 'land_vs_boat'

      const terrainByCoord = new Map(
        tiles.map((tile) => [`${tile.q},${tile.r}`, tile] as const),
      )
      const terrainLookup = (q: number, r: number) =>
        terrainByCoord.get(`${q},${r}`)?.terrain ?? null

      {
        const members = tiles
          .map((tile) => {
            const hex = hexByKey.get(hexKey(tile.q, tile.r))
            return hex ? { q: tile.q, r: tile.r, hex } : null
          })
          .filter((m): m is { q: number; r: number; hex: Hex } => m != null)
        const chunkDecors = useTerrainImages
          ? buildTerrainChunkDecors(
              members,
              terrainLookup,
              (q, r) => terrainByCoord.get(`${q},${r}`)?.chunkId ?? null,
              (name) =>
                hexTerrainTextures.get(name) ??
                hexTerrainTextures.get(name.replaceAll(' ', '_')),
              offsetX,
              offsetY,
              seed,
            )
          : new Map()

        const hexCenter = (hex: Hex) => {
          let x = 0
          let y = 0
          for (const c of hex.corners) {
            x += c.x + offsetX
            y += c.y + offsetY
          }
          return { x: x / hex.corners.length, y: y / hex.corners.length }
        }

        for (const tile of tiles) {
          const hex = hexByKey.get(hexKey(tile.q, tile.r))
          if (!hex) {
            continue
          }
          const poly = hex.corners.map((corner) => ({
            x: corner.x + offsetX,
            y: corner.y + offsetY,
          }))
          const cell = new Container()
          const cellMask = new Graphics()
          cellMask.poly(poly)
          cellMask.fill({ color: 0xffffff })
          cell.addChild(cellMask)
          cell.mask = cellMask

          const hexRow = hexTerrainByName(catalog, tile.terrain)
          const isMoat =
            tile.terrain.replaceAll(' ', '_').toLowerCase() === 'moat'
          const isGateMoat =
            gateMoat != null &&
            tile.q === gateMoat.q &&
            tile.r === gateMoat.r
          const decor = chunkDecors.get(`${tile.q},${tile.r}`)

          const navalFill = navalFallbackFill(tile.navalKind ?? undefined)
          const fillColor = hexRow
            ? parseCssHexColor(hexRow.color)
            : navalFill != null
              ? navalFill
              : terrainFillColor(tile.terrain)
          const waterMinCol = Math.min(...navalWaterColumns(COMBAT_COLUMNS))
          const waterMaxCol = Math.max(...navalWaterColumns(COMBAT_COLUMNS))
          const skipDeckUnderBoat =
            hideNavalTerrainPaint &&
            shipSides != null &&
            tile.navalKind === 'deck' &&
            tile.col != null &&
            ((shipSides.left && tile.col < waterMinCol) ||
              (shipSides.right && tile.col > waterMaxCol))
          // Centre column: continuous water strip only — no per-hex Water tiles.
          const skipWaterHexTile =
            Boolean(navalLayout) &&
            (tile.navalKind === 'water' || tile.navalKind === 'gangplank')
          const skipShipTerrain = skipDeckUnderBoat || skipWaterHexTile

          if (skipShipTerrain) {
            // Deck → Boat.png; water/gangplank → full-height water strip (+ prop).
          } else if (isMoat && isGateMoat) {
            const moatTex =
              hexTerrainTextures.get('Moat') ??
              hexTerrainTextures.get('moat')
            if (moatTex) {
              addMaskedTerrainHex(
                moatClosedLayer,
                hex,
                offsetX,
                offsetY,
                moatTex,
                'contain',
              )
            } else {
              fills.poly(poly)
              fills.fill({
                color: fillColor,
              })
            }
          } else if (useTerrainImages && decor && hexRow) {
            const center = hexCenter(hex)
            const expanded = poly.map((corner) => {
              const dx = corner.x - center.x
              const dy = corner.y - center.y
              const len = Math.hypot(dx, dy) || 1
              return {
                x: corner.x + (dx / len) * 2,
                y: corner.y + (dy / len) * 2,
              }
            })
            addChunkMaskedTerrain(cell, expanded, decor)
          } else if (useTerrainImages && decor && !hexRow && navalFill == null) {
            const center = hexCenter(hex)
            const expanded = poly.map((corner) => {
              const dx = corner.x - center.x
              const dy = corner.y - center.y
              const len = Math.hypot(dx, dy) || 1
              return {
                x: corner.x + (dx / len) * 2,
                y: corner.y + (dy / len) * 2,
              }
            })
            addChunkMaskedTerrain(cell, expanded, decor)
          } else {
            // Missing Boat terrain art → naval mask colours (or catalog colour).
            fills.poly(poly)
            fills.fill({
              color: fillColor,
            })
          }

          // Shore blend: land↔Water wedges on boat/land layouts; Boat↔Water stay off.
          const runWedges = hexRow
            ? navalLayout
              ? shoreWedges &&
                (tile.navalKind === 'land' ||
                  tile.navalKind === 'water' ||
                  tile.navalKind === 'gangplank')
              : !skipShipTerrain
            : false
          if (runWedges && hexRow) {
            const wedges = wedgesForHex(
              catalog,
              hex,
              offsetX,
              offsetY,
              tile.q,
              tile.r,
              (nq, nr) => {
                const nHex = hexByKey.get(hexKey(nq, nr))
                return nHex ? hexCenter(nHex) : null
              },
              terrainLookup,
            )
            for (const wedge of wedges) {
              if (
                navalLayout &&
                isNavalBoatWaterWedge(tile.terrain, wedge.terrain.name)
              ) {
                continue
              }
              if (useTerrainImages) {
                if (wedge.fromBuffer) {
                  const bufTex =
                    hexTerrainTextures.get(wedge.terrain.name) ??
                    hexTerrainTextures.get(
                      wedge.terrain.name.replaceAll(' ', '_'),
                    )
                  if (bufTex) {
                    addMaskedTerrainWedge(cell, wedge.points, {
                      kind: 'texture',
                      texture: bufTex,
                      hex,
                      offsetX,
                      offsetY,
                    })
                    continue
                  }
                } else {
                  const wDecor = chunkDecors.get(`${wedge.nq},${wedge.nr}`)
                  if (wDecor) {
                    addMaskedTerrainWedge(cell, wedge.points, {
                      kind: 'chunk',
                      decor: wDecor,
                    })
                    continue
                  }
                }
              }
              addMaskedTerrainWedge(cell, wedge.points, {
                kind: 'color',
                color: parseCssHexColor(wedge.terrain.color),
              })
            }
          }

          terrainLayer.addChild(cell)
          if (showHexOutlines) {
            strokes.poly(poly)
            strokes.stroke({ width: 2, color: 0x111111 })
          }
          if (tile.navalKind) {
            const tint = new Graphics()
            tint.poly(poly)
            tint.fill({
              color: navalFallbackFill(tile.navalKind) ?? 0xffffff,
              alpha: 0.45,
            })
            navalMaskLayer.addChild(tint)
          }
        }
      }

      await paintCombatBattlefieldProps(
        {
          propLayer,
          hexByKey,
          byOffset,
          offsetX,
          offsetY,
          hexWidth: grid.hexPrototype.width,
          hexHeight: grid.hexPrototype.height,
        },
        tiles,
      )
      battlePropPaintCtxRef.current = {
        propLayer,
        hexByKey,
        byOffset,
        offsetX,
        offsetY,
        hexWidth: grid.hexPrototype.width,
        hexHeight: grid.hexPrototype.height,
      }
      if (cancelled) {
        releaseCombatPixiApp(instance)
        return
      }
      if (downTex && gateMoat) {
        const moatHex = hexByKey.get(hexKey(gateMoat.q, gateMoat.r))
        if (moatHex) {
          addMaskedTerrainHex(
            moatOpenLayer,
            moatHex,
            offsetX,
            offsetY,
            downTex,
            'contain',
          )
        }
      }
      moatOpenLayer.visible = false
      const canSwapBridge = moatOpenLayer.children.length > 0
      bridgeArtApiRef.current = {
        setOpen(open: boolean) {
          if (!canSwapBridge) {
            return
          }
          moatClosedLayer.visible = !open
          moatOpenLayer.visible = open
        },
      }
      const world = new Container()
      world.addChild(
        waterStripLayer,
        landFillLayer,
        deckArtLayer,
        fills,
        terrainLayer,
        moatClosedLayer,
        moatOpenLayer,
        propLayer,
        strokes,
        navalMaskLayer,
        auraMark,
        reachLayer,
        activeLayer,
        targetLayer,
      )
      instance.stage.addChild(world)
      navalMaskApiRef.current = {
        setVisible(on: boolean) {
          navalMaskLayer.visible = on
        },
      }
      navalMaskLayer.visible = false
      // Sync after mount — toggle must not remount the battlefield.
      queueMicrotask(() => {
        if (!cancelled) {
          navalMaskLayer.visible = navalMaskDebug
        }
      })

      const hexOutlinePoints = (hex: Hex) =>
        hex.corners.map((corner) => ({
          x: corner.x + offsetX,
          y: corner.y + offsetY,
        }))

      const highlightKeysSignature = (keys: string[]) =>
        keys.length === 0 ? '' : [...keys].sort().join('|')

      const paintHexFills = (
        layer: Graphics,
        keys: string[],
        color: number,
        alpha: number,
      ) => {
        layer.clear()
        for (const key of keys) {
          const hex = hexByKey.get(key)
          if (!hex) {
            continue
          }
          layer.poly(hexOutlinePoints(hex))
          layer.fill({ color, alpha })
        }
      }

      const paintHexStrokes = (
        layer: Graphics,
        keys: string[],
        color: number,
        width: number,
        alpha: number,
      ) => {
        layer.clear()
        for (const key of keys) {
          const hex = hexByKey.get(key)
          if (!hex) {
            continue
          }
          layer.poly(hexOutlinePoints(hex))
          layer.stroke({ width, color, alpha })
        }
      }

      let reachSig = ''
      const drawReach = (
        goldKeys: string[],
        redKeys: string[] = [],
        faintRedKeys: string[] = [],
      ) => {
        const sig = `${highlightKeysSignature(goldKeys)}|${highlightKeysSignature(redKeys)}|${highlightKeysSignature(faintRedKeys)}`
        if (sig === reachSig) {
          return
        }
        reachSig = sig
        paintHexFills(reachGoldFill, goldKeys, 0xffeb3b, 0.38)
        paintHexStrokes(reachGoldStroke, goldKeys, 0xfbc02d, 2, 1)
        paintHexFills(reachFaintFill, faintRedKeys, 0xe53935, 0.14)
        paintHexStrokes(reachFaintStroke, faintRedKeys, 0xc62828, 1, 0.35)
        paintHexFills(reachRedFill, redKeys, 0xe53935, 0.4)
        paintHexStrokes(reachRedStroke, redKeys, 0xc62828, 2, 1)
        const any =
          goldKeys.length > 0 ||
          faintRedKeys.length > 0 ||
          redKeys.length > 0
        reachLayer.visible = any
      }
      reachApiRef.current = { draw: drawReach }

      let auraHexKeys: string[] = []
      const drawAura = () => {
        auraMark.clear()
        for (const key of auraHexKeys) {
          const hex = hexByKey.get(key)
          if (!hex) {
            continue
          }
          auraMark.poly(
            hex.corners.map((corner) => ({
              x: corner.x + offsetX,
              y: corner.y + offsetY,
            })),
          )
          // Light-blue radius preview (same pattern as gold/red reach fills).
          auraMark.fill({ color: 0x81d4fa, alpha: 0.32 })
          auraMark.stroke({ width: 2, color: 0x4fc3f7 })
        }
      }
      auraApiRef.current = {
        setKeys(keys) {
          auraHexKeys = keys
          drawAura()
        },
      }

      let activeHexKeys: string[] = []
      let activeSig = ''
      const rebuildActiveHighlight = () => {
        paintHexFills(activeFill, activeHexKeys, 0x1565c0, 1)
        paintHexStrokes(activeStroke, activeHexKeys, 0x0d47a1, 5, 1)
        activeFill.alpha = 1
        activeStroke.alpha = 1
        activeLayer.visible = activeHexKeys.length > 0
      }
      activeApiRef.current = {
        setKeys(next) {
          const sig = highlightKeysSignature(next)
          if (sig === activeSig) {
            return
          }
          activeSig = sig
          activeHexKeys = next
          rebuildActiveHighlight()
        },
      }
      const pulseActive = () => {
        if (activeHexKeys.length === 0) {
          activeLayer.visible = false
          return
        }
        const pulse = (Math.sin(performance.now() / 140) + 1) / 2
        activeFill.alpha = 0.1 + 0.22 * pulse
        activeStroke.alpha = 0.7 + 0.3 * pulse
      }
      instance.ticker.add(pulseActive)

      let targetOutline: { keys: string[]; color: 'red' | 'green' } | null =
        null
      let targetSig = ''
      const rebuildTargetHighlight = () => {
        if (!targetOutline || targetOutline.keys.length === 0) {
          targetLayer.visible = false
          return
        }
        const enemy = targetOutline.color === 'red'
        const fillTint = enemy ? 0xc62828 : 0x43a047
        const strokeTint = enemy ? 0xb71c1c : 0x2e7d32
        paintHexFills(targetFill, targetOutline.keys, fillTint, 1)
        paintHexStrokes(targetStroke, targetOutline.keys, strokeTint, 5, 1)
        targetFill.alpha = 1
        targetStroke.alpha = 1
        targetLayer.visible = true
      }
      targetApiRef.current = {
        set(outline) {
          const sig = outline
            ? `${outline.color}:${highlightKeysSignature(outline.keys)}`
            : ''
          if (sig === targetSig) {
            return
          }
          targetSig = sig
          targetOutline = outline
          rebuildTargetHighlight()
        },
      }
      const pulseTarget = () => {
        if (!targetOutline || targetOutline.keys.length === 0) {
          targetLayer.visible = false
          return
        }
        const pulse = (Math.sin(performance.now() / 140) + 1) / 2
        targetFill.alpha = 0.1 + 0.22 * pulse
        targetStroke.alpha = 0.7 + 0.3 * pulse
      }
      instance.ticker.add(pulseTarget)

      const canvas = instance.canvas
      canvas.style.cursor = 'pointer'
      const pointerGridPoint = (event: PointerEvent) => {
        const local = clientPointInElement(canvas, event.clientX, event.clientY)
        return {
          x: local.x - offsetX,
          y: local.y - offsetY,
        }
      }
      const hexFromPointer = (event: PointerEvent) => {
        const point = pointerGridPoint(event)
        return (
          grid.pointToHex(point, { allowOutside: false }) ??
          grid.pointToHex(point, { allowOutside: true })
        )
      }
      const zoneAt = (event: PointerEvent, hex: Hex): HexZone => {
        const local = clientPointInElement(canvas, event.clientX, event.clientY)
        const corners = hex.corners
        let cx = 0
        let cy = 0
        for (const corner of corners) {
          cx += corner.x
          cy += corner.y
        }
        const n = Math.max(1, corners.length)
        return pointerHexZone(
          local.x - offsetX - cx / n,
          local.y - offsetY - cy / n,
          COMBAT_HEX_SIZE,
          combatAimCenterFrac(catalogRef.current),
        )
      }
      let lastHoverKey = ''
      let hoverCacheScopeKey = ''
      const hoverIntentCache = new Map<string, CombatHover | null>()
      const clearHover = () => {
        drawReach([])
        lastHoverKey = ''
        onHoverRef.current(null)
        onHoverInspectRef.current(null)
      }
      /** Live combat tiles (Void/Barricade stamps), not the frozen map-init copy. */
      const liveTiles = () => fieldRef.current?.tiles ?? tiles
      const setInspectHoverAt = (
        currentBattle: CombatBattle,
        currentCatalog: NonNullable<typeof catalogRef.current>,
        hex: { q: number; r: number },
      ) => {
        const hero = heroStackAtHex(
          currentBattle,
          currentCatalog,
          hex.q,
          hex.r,
        )
        if (hero) {
          onHoverInspectRef.current(hero.id)
          return
        }
        const occupant = stackOccupyingHex(
          currentBattle.stacks,
          hex.q,
          hex.r,
          currentCatalog,
        )
        if (occupant && occupant.qty > 0) {
          onHoverInspectRef.current(occupant.id)
        } else {
          onHoverInspectRef.current(null)
        }
      }
      const onPointerMove = (event: PointerEvent) => {
        if (logRef.current || movingRef.current || summaryRef.current) {
          clearHover()
          return
        }
        if (aiTurnLockedRef.current) {
          clearHover()
          return
        }
        const currentBattle = battleRef.current
        const currentCatalog = catalogRef.current
        const hex = hexFromPointer(event)
        if (!currentBattle || !currentCatalog || !hex) {
          clearHover()
          return
        }
        const cast = heroCastRef.current
        if (cast && cast.abilityId == null) {
          const stack = activeStack(currentBattle)
          const heroStack =
            stack != null
              ? ownHeroAtHex(
                  currentBattle,
                  currentCatalog,
                  hex.q,
                  hex.r,
                  stack.side,
                )
              : heroStackAtHex(currentBattle, currentCatalog, hex.q, hex.r)
          if (heroStack) {
            setInspectHoverAt(currentBattle, currentCatalog, hex)
            onHoverRef.current({
              icon: 'hero',
              q: hex.q,
              r: hex.r,
              steps: [],
              attackTargetId: null,
              fire: false,
              impactKeys: [],
            })
            return
          }
          clearHover()
          return
        }
        if (cast?.abilityId != null) {
          const ability = currentCatalog.ability.find(
            (row) => row.id === cast.abilityId,
          )
          const heroStack = currentBattle.stacks.find(
            (row) => row.id === cast.stackId,
          )
          const anchorKey = cast.lineAnchorHex
            ? `${cast.lineAnchorHex.q},${cast.lineAnchorHex.r}`
            : ''
          const hoverKey = `aim:${cast.abilityId}:${cast.teleportUnitId ?? ''}:${cast.lineDirIndex ?? ''}:${anchorKey}:${hex.q},${hex.r}`
          if (hoverKey === lastHoverKey) {
            return
          }
          lastHoverKey = hoverKey
          setInspectHoverAt(currentBattle, currentCatalog, hex)
          if (!ability || !heroStack) {
            drawReach([])
            onHoverRef.current(null)
            return
          }
          const valid = abilityValidHexKeys(
            currentCatalog,
            ability,
            heroStack.side,
            currentBattle,
            liveTiles(),
            cast.teleportUnitId,
          )
          const caster = heroForSide(heroStack.side, combatHeroesRef.current)
          const lineAnchor = cast.lineAnchorHex ?? null
          const lineDir =
            lineAnchor != null && abilityIsBarrierPlacement(ability)
              ? barrierAxisFromPointer(lineAnchor, { q: hex.q, r: hex.r })
              : cast.lineDirIndex != null
                ? axialNeighborDirs()[cast.lineDirIndex % 6] ?? null
                : null
          const impact = filterAbilityAimImpactKeys(
            currentCatalog,
            ability,
            currentBattle,
            abilityAimImpactKeys(
              currentCatalog,
              ability,
              heroStack.side,
              currentBattle,
              liveTiles(),
              { q: hex.q, r: hex.r },
              caster,
              lineDir,
              lineAnchor,
            ),
          )
          const aoeAim =
            parseTarget(currentCatalog, ability).spread === 'aoe' ||
            abilityUsesLocalizedEmptyHexAim(ability) ||
            abilityUsesLinePlacementPreview(ability)
          // Never fall back to all-valid-tiles red for AOE / trap aim (that
          // flashes the field). Preview is the localized radius disk only.
          drawReach([], aoeAim ? impact : impact.length > 0 ? impact : valid)
          const onValid = valid.includes(hexKey(hex.q, hex.r))
          if (!onValid) {
            onHoverRef.current(null)
            return
          }
          const tomb = tombstoneAt(currentBattle, hex.q, hex.r, currentCatalog)
          onHoverRef.current({
            icon: aoeAim ? 'aoe' : 'magic',
            q: hex.q,
            r: hex.r,
            steps: [],
            attackTargetId: null,
            fire: true,
            impactKeys: impact,
            label: tomb ? tombstoneName(currentCatalog, tomb) : undefined,
          })
          return
        }
        const stack = activeStack(currentBattle)
        if (
          !stack ||
          stack.hasActedThisRound ||
          isFeared(stack, currentCatalog) ||
          isStunned(stack, currentCatalog) ||
          isConfused(stack, currentCatalog) ||
          isPolymorphed(stack, currentCatalog)
        ) {
          drawReach([])
          const frameOnly = combatTileIsDisplayFrame(
            combatTileAt(liveTiles(), hex.q, hex.r),
          )
          const heroInspect = heroStackAtHex(
            currentBattle,
            currentCatalog,
            hex.q,
            hex.r,
          )
          if (frameOnly && !heroInspect) {
            onHoverRef.current(null)
            onHoverInspectRef.current(null)
            return
          }
          setInspectHoverAt(currentBattle, currentCatalog, hex)
          const tomb = tombstoneAt(currentBattle, hex.q, hex.r, currentCatalog)
          const tombKey = tomb
            ? `tomb:${tomb.id}:${hex.q},${hex.r}`
            : `idle:${hex.q},${hex.r}`
          if (tombKey === lastHoverKey) {
            return
          }
          lastHoverKey = tombKey
          onHoverRef.current(
            tomb
              ? {
                  icon: 'invalid',
                  q: hex.q,
                  r: hex.r,
                  steps: [],
                  attackTargetId: null,
                  fire: false,
                  impactKeys: [],
                  label: tombstoneName(currentCatalog, tomb),
                }
              : null,
          )
          return
        }
        const zone = zoneAt(event, hex)
        const turnKey = `${currentBattle.round}:${stack.id}:${stack.q},${stack.r}:${currentBattle.activeIndex}`
        const cacheScopeKey = `${turnKey}§${hoverBattleCommitVersionRef.current}`
        if (cacheScopeKey !== hoverCacheScopeKey) {
          hoverCacheScopeKey = cacheScopeKey
          hoverIntentCache.clear()
          lastHoverKey = ''
        }
        const hoverKey = `${stack.id}:${stack.q},${stack.r}->${hex.q},${hex.r}:${zone}`
        if (hoverKey === lastHoverKey) {
          return
        }
        lastHoverKey = hoverKey
        setInspectHoverAt(currentBattle, currentCatalog, hex)
        const heroStack = ownHeroAtHex(
          currentBattle,
          currentCatalog,
          hex.q,
          hex.r,
          stack.side,
        )
        if (heroStack) {
          drawReach([])
          onHoverRef.current({
            icon: 'hero',
            q: hex.q,
            r: hex.r,
            steps: [],
            attackTargetId: null,
            fire: false,
            impactKeys: [],
          })
          return
        }
        if (
          combatTileIsDisplayFrame(
            combatTileAt(liveTiles(), hex.q, hex.r),
          )
        ) {
          drawReach([])
          onHoverRef.current(null)
          return
        }
        const plan = waypointPlanRef.current
        const cacheKey = `${hoverKey}|wp:${plan?.end.q ?? ''},${plan?.end.r ?? ''}:${plan?.waypoints.length ?? 0}`
        let intent = hoverIntentCache.get(cacheKey)
        if (intent === undefined) {
          intent = combatHover(
            stack,
            { q: hex.q, r: hex.r },
            currentBattle,
            liveTiles(),
            currentCatalog,
            zone,
            combatHeroesRef.current,
          )
          hoverIntentCache.set(cacheKey, intent)
        }
        const planKeys = waypointStepKeys(plan)
        const hoverSteps = intent?.steps ?? []
        // Preview from last waypoint when a plan is staged.
        const previewFromPlan =
          plan && plan.waypoints.length > 0
            ? (() => {
                const wpKey = `${cacheKey}|fromWp`
                const cachedWp = hoverIntentCache.get(wpKey)
                if (cachedWp !== undefined) {
                  return cachedWp
                }
                const virtual = {
                  ...stack,
                  q: plan.end.q,
                  r: plan.end.r,
                }
                const wpIntent = combatHover(
                  virtual,
                  { q: hex.q, r: hex.r },
                  currentBattle,
                  liveTiles(),
                  currentCatalog,
                  zone,
                  combatHeroesRef.current,
                )
                hoverIntentCache.set(wpKey, wpIntent)
                return wpIntent
              })()
            : null
        const preview = previewFromPlan ?? intent
        const goldAnchors = [
          ...planKeys,
          ...(preview?.steps ?? hoverSteps).map((step) =>
            hexKey(step.q, step.r),
          ),
          ...(preview?.chargePathKeys ?? []),
          ...(preview?.chargeGhostKeys ?? []),
          ...(preview?.pullLandingKeys ?? []),
        ]
        drawReach(
          expandAnchorKeysForFootprint(goldAnchors, stack, currentCatalog),
          preview?.impactKeys ?? [],
          preview?.beamPathKeys ?? [],
        )
        if (preview || plan) {
          onHoverRef.current(
            preview
              ? {
                  ...preview,
                  steps: [...(plan?.steps ?? []), ...preview.steps],
                  label:
                    plan && plan.waypoints.length > 0
                      ? `WP ${plan.waypoints.length} · ${formatMp(plan.remaining)} left${
                          preview.label ? ` · ${preview.label}` : ''
                        }`
                      : preview.label,
                }
              : {
                  icon: 'move',
                  q: hex.q,
                  r: hex.r,
                  steps: plan?.steps ?? [],
                  attackTargetId: null,
                  fire: false,
                  impactKeys: [],
                  label: plan
                    ? `WP ${plan.waypoints.length} · ${formatMp(plan.remaining)} left`
                    : undefined,
                },
          )
          return
        }
        const tomb = tombstoneAt(currentBattle, hex.q, hex.r, currentCatalog)
        if (tomb) {
          onHoverRef.current({
            icon: 'invalid',
            q: hex.q,
            r: hex.r,
            steps: [],
            attackTargetId: null,
            fire: false,
            impactKeys: [],
            label: tombstoneName(currentCatalog, tomb),
          })
          return
        }
        onHoverRef.current(null)
      }
      const onPointerLeave = () => {
        lastHoverKey = ''
        onHoverRef.current(null)
        onHoverInspectRef.current(null)
        const cast = heroCastRef.current
        const currentBattle = battleRef.current
        const currentCatalog = catalogRef.current
        if (cast?.abilityId != null && currentBattle && currentCatalog) {
          const ability = currentCatalog.ability.find(
            (row) => row.id === cast.abilityId,
          )
          const heroStack = currentBattle.stacks.find(
            (row) => row.id === cast.stackId,
          )
          if (ability && heroStack) {
            if (
              parseTarget(currentCatalog, ability).spread === 'aoe' ||
              abilityUsesLocalizedEmptyHexAim(ability)
            ) {
              drawReach([])
              return
            }
            drawReach(
              [],
              abilityValidHexKeys(
                currentCatalog,
                ability,
                heroStack.side,
                currentBattle,
                liveTiles(),
              ),
            )
            return
          }
        }
        drawReach([])
      }
      const onPointerDown = (event: PointerEvent) => {
        if (event.button === 2) {
          const cast = heroCastRef.current
          if (cast?.abilityId != null && cast.lineAnchorHex) {
            event.preventDefault()
            setHeroCast({ ...cast, lineAnchorHex: undefined })
          }
          return
        }
        if (event.button !== 0) {
          return
        }
        const hex = hexFromPointer(event)
        if (!hex) {
          return
        }
        onHexClickRef.current(hex.q, hex.r, zoneAt(event, hex), event.shiftKey)
      }
      canvas.addEventListener('pointermove', onPointerMove)
      canvas.addEventListener('pointerleave', onPointerLeave)
      canvas.addEventListener('pointerdown', onPointerDown)

      const battleStarts: SlotStart[] = markers.map((marker) => ({
        side: marker.side,
        slot: marker.slot,
        q: marker.q,
        r: marker.r,
      }))

      setField({
        width: layout.canvasWidth,
        height: layout.canvasHeight,
        hexPx,
        markers,
        battleStarts,
        deployCols: { attackerCol, defenderCol },
        propSampleAttacker: attackerPos,
        propSampleDefender: defenderPos,
        propSeed: seed,
        anchors,
        tiles,
        siege: siegeLayout,
        heroStarts,
      })

      if (cancelled) {
        canvas.removeEventListener('pointermove', onPointerMove)
        canvas.removeEventListener('pointerleave', onPointerLeave)
        canvas.removeEventListener('pointerdown', onPointerDown)
        instance.ticker.remove(pulseActive)
        instance.ticker.remove(pulseTarget)
        reachApiRef.current = null
        auraApiRef.current = null
        bridgeArtApiRef.current = null
        activeApiRef.current = null
        targetApiRef.current = null
        releaseCombatPixiApp(instance)
      }
    })()

    return () => {
      cancelled = true
      walkGenRef.current += 1
      reachApiRef.current = null
      auraApiRef.current = null
      bridgeArtApiRef.current = null
      navalMaskApiRef.current = null
      activeApiRef.current = null
      targetApiRef.current = null
      battlePropPaintCtxRef.current = null
      fieldRef.current = null
      if (app) {
        setBattleLeakPixiApp(null)
        releaseCombatPixiApp(app)
      }
      canvasHost.replaceChildren()
    }
  }, [attackerHeroId, defenderHeroId, siegeTownId, defenderMobId, navalLayout])

  useEffect(() => {
    const ctx = battlePropPaintCtxRef.current
    const tiles = field?.tiles
    if (!ctx || !tiles) {
      return
    }
    let cancelled = false
    void paintCombatBattlefieldProps(ctx, tiles).then(() => {
      if (cancelled) {
        return
      }
    })
    return () => {
      cancelled = true
    }
  }, [field?.tiles, field?.battleStarts])

  useEffect(() => {
    navalMaskApiRef.current?.setVisible(navalMaskDebug)
  }, [navalMaskDebug])

  useEffect(() => {
    if (!navalLayout) {
      setNavalMaskDebugState(null)
      return () => setNavalMaskDebugState(null)
    }
    setNavalMaskDebugState({
      available: true,
      enabled: navalMaskDebug,
      onToggle: () => setNavalMaskDebug((on) => !on),
    })
    return () => setNavalMaskDebugState(null)
  }, [navalLayout, navalMaskDebug])

  const escapeFooterForSide = (side: CombatSide) => {
    if (!catalog || !battle || summary || log) {
      return null
    }
    const sample = battle.stacks.find((row) => row.side === side) ?? null
    if (!sample) {
      return null
    }
    const owner = combatOwnerPlayer(
      sample,
      session,
      attacker,
      defender,
      siegeTown,
      defenderMobId,
    )
    if (!owner || owner.is_ai) {
      return null
    }
    const sideHero = side === 'atk' ? attacker : defender
    const siegeDef = isSiegeDefenceSide(side, siegeTownId)
    const hasTown = playerOwnsFriendlyTown(session, owner.id)
    const offeredThisRound = surrenderOfferedRound === battle.round
    const goldOffer = nextSurrenderGold(side)
    const cost = surrenderCostMap(goldOffer)
    const canPay = canAffordCost(session, owner.id, cost)
    const fleeTip = !sideHero
      ? 'No hero in this army'
      : siegeDef
        ? "Can't flee while defending a siege"
        : !hasTown
          ? 'No friendly town to flee to'
          : ''
    const surrenderTip = !sideHero
      ? 'No hero in this army'
      : siegeDef
        ? "Can't surrender while defending a siege"
        : !hasTown
          ? 'No friendly town to flee to'
          : offeredThisRound
            ? 'Already offered this round'
            : !canPay
              ? 'Not enough gold'
              : ''
    const fleeEnabled =
      Boolean(sideHero) && hasTown && !siegeDef && !incomingSurrender
    const surrenderEnabled = fleeEnabled && canPay && !offeredThisRound
    return (
      <div className="combat-escape-controls combat-escape-controls-footer">
        <button
          type="button"
          disabled={!fleeEnabled}
          title={fleeTip || undefined}
          onClick={() => {
            if (!fleeEnabled) {
              return
            }
            setHeroCast(null)
            setFleeConfirmSide(side)
          }}
        >
          Flee
        </button>
        <button
          type="button"
          disabled={!surrenderEnabled}
          title={surrenderTip || undefined}
          onClick={() => {
            if (!surrenderEnabled) {
              return
            }
            setHeroCast(null)
            setSurrenderConfirm({ side, gold: goldOffer })
          }}
        >
          Surrender
        </button>
      </div>
    )
  }

  const requestExitCombat = () => {
    if (summary) {
      exitCombat(summary.levelUpNotice ?? null)
      return
    }
    if (battle && finishCombat(battleRef.current ?? battle)) {
      return
    }
    exitCombat(null)
  }

  return (
    <div
      className="town-management combat-screen game-window-embed"
      data-hero-cast={heroCast ? 'true' : undefined}
      data-tip-contain=""
      role="dialog"
      aria-modal="true"
      aria-labelledby="combat-screen-title"
    >
      <header className="town-management-bar combat-exit-bar">
        <h1 id="combat-screen-title" className="sr-only">Combat</h1>
        <button type="button" onClick={requestExitCombat}>
          Exit Combat
        </button>
      </header>
      {heroCast?.abilityId != null ? (
        <p className="combat-hero-aim-hint">
          {heroCast.lineAnchorHex
            ? 'Click to place the barrier. Esc or right-click picks a new middle hex.'
            : heroCast.lineDirIndex != null
              ? 'Click to place. R or scroll to rotate orientation. Esc returns to abilities.'
              : (() => {
                  const row = catalog?.ability.find(
                    (entry) => entry.id === heroCast.abilityId,
                  )
                  return row && abilityIsBarrierPlacement(row)
                    ? 'Click the middle hex of the barrier. Esc returns to abilities.'
                    : 'Select a target. Esc returns to abilities.'
                })()}
        </p>
      ) : null}
      <div className="combat-body" ref={combatBodyRef}>
        <div
          className="combat-field"
          aria-label={`Battlefield ${COMBAT_COLUMNS} by ${COMBAT_ROWS}`}
        >
          <div
            className="combat-hexes"
            style={
              field
                ? {
                    width: field.width,
                    height: field.height,
                    transform: `scale(${combatFieldScale})`,
                  }
                : undefined
            }
          >
            <CombatBattlefieldShakeWrap shakeRef={cameraShakeRef}>
            <div ref={canvasHostRef} className="combat-field-canvas" />
            {field && battle && !battleFieldPaintReady ? (
              <div
                className="combat-battle-preparing-overlay"
                aria-live="polite"
              >
                Preparing battle…
              </div>
            ) : null}
            {(() => {
              battlePaintRenderRef.current = (paintNow) => {
                  if (!field || !battle || !catalog) {
                    return null
                  }
                  const showFieldOverlays =
                    !battleFieldOverlaysHiddenRef.current &&
                    !summaryRef.current
                  const viewBattle = paintBattleView()!
                  const atkSample =
                    viewBattle.stacks.find((row) => row.side === 'atk') ?? null
                  const defSample =
                    battle.stacks.find((row) => row.side === 'def') ?? null
                  const atkPlayer = atkSample
                    ? combatOwnerPlayer(
                        atkSample,
                        session,
                        attacker,
                        defender,
                        siegeTown,
                        defenderMobId,
                      )
                    : null
                  const defPlayer = defSample
                    ? combatOwnerPlayer(
                        defSample,
                        session,
                        attacker,
                        defender,
                        siegeTown,
                        defenderMobId,
                      )
                    : null
                  let viewerSide: CombatSide = 'atk'
                  if (atkPlayer && !atkPlayer.is_ai && defPlayer && !defPlayer.is_ai) {
                    viewerSide = activeStack(battle)?.side ?? 'atk'
                  } else if (
                    defPlayer &&
                    !defPlayer.is_ai &&
                    (!atkPlayer || atkPlayer.is_ai)
                  ) {
                    viewerSide = 'def'
                  }
                  const zones = visibleGroundEffects(
                    paintBattleView()!,
                    viewerSide,
                  )
                  const combatUnitStackViews: Record<string, UnitStackView> =
                    catalog
                      ? Object.fromEntries(
                          viewBattle.stacks
                            .filter(
                              (row) => row.qty > 0 && !isHeroStack(row),
                            )
                            .map((row) => [
                              row.id,
                              stackViewFromCombat(
                                row,
                                catalog,
                                siegeTownArtName,
                                stackBattleVisuals[row.id],
                                polymorphBattleSheet,
                                paintNow,
                              ),
                            ]),
                        )
                      : {}
                  const mapZoneHexGroundEffectPaint = (
                    zone: (typeof zones)[number],
                  ) =>
                    zone.hexKeys.flatMap((key) => {
                      if (heldSpellGroundKeys.has(key)) {
                        return []
                      }
                      const [qs, rs] = key.split(',')
                      const pos = anchorAt(field.anchors, Number(qs), Number(rs))
                      if (!pos) {
                        return []
                      }
                      const foot = groundEffectFootPoint(
                        pos,
                        field.hexPx,
                        catalog,
                      )
                      return [
                        {
                          placementId: `${zone.id}:${key}`,
                          footX: foot.footX,
                          footY: foot.footY,
                          imagePath: zone.imagePath,
                          label: zone.name,
                          templateId: zone.templateId,
                          hidden: zone.hidden,
                        },
                      ]
                    })
                  const aboveUnitsGroundEffects = zones
                    .filter(
                      (zone) => (zone.layer ?? 'below_units') === 'above_units',
                    )
                    .flatMap((zone) => mapZoneHexGroundEffectPaint(zone))
                  const blockerUnitsGroundEffects = catalog
                    ? zones
                        .filter((zone) =>
                          groundEffectDepthSortsWithUnits(
                            catalog,
                            zone.templateId,
                          ),
                        )
                        .flatMap((zone) => mapZoneHexGroundEffectPaint(zone))
                    : []
                  const renderZones = (layer: 'below_units') =>
                    zones
                      .filter((zone) => (zone.layer ?? 'below_units') === layer)
                      .filter(
                        (zone) =>
                          !catalog ||
                          !groundEffectDepthSortsWithUnits(
                            catalog,
                            zone.templateId,
                          ),
                      )
                      .flatMap((zone) =>
                        zone.hexKeys.map((key) => {
                          if (heldSpellGroundKeys.has(key)) {
                            return null
                          }
                          const [qs, rs] = key.split(',')
                          const pos = anchorAt(
                            field.anchors,
                            Number(qs),
                            Number(rs),
                          )
                          if (!pos) {
                            return null
                          }
                          const foot = groundEffectFootPoint(
                            pos,
                            field.hexPx,
                            catalog,
                          )
                          const layerClass = ' combat-ground-effect-below'
                          const hiddenClass = zone.hidden
                            ? ' combat-ground-effect-hidden'
                            : ''
                          return (
                            <div
                              key={`ge:${layer}:${zone.id}:${key}`}
                              className={`combat-ground-effect${layerClass}${hiddenClass}`}
                              data-ground-effect={zone.templateId}
                              title={zone.name}
                              style={{
                                left: foot.footX,
                                top: foot.footY,
                                width: 0,
                                height: 0,
                                overflow: 'visible',
                              }}
                            >
                              <CombatGroundEffectArt
                                imagePath={zone.imagePath}
                                label={zone.name}
                                hexPx={field.hexPx}
                                catalog={catalog}
                                paintNowMs={paintNow}
                                placementId={`${zone.id}:${key}`}
                              />
                            </div>
                          )
                        }),
                      )
                  const footOffsetPct = defaultBattleFootOffsetPct(catalog)
                  const stacksPaintOrder = catalog
                    ? resolveLivingStacksPaintOrder(
                        viewBattle.stacks,
                        field.anchors,
                        catalog,
                        stackBattleVisuals,
                        field.hexPx,
                        footOffsetPct,
                        paintNow,
                      )
                    : viewBattle.stacks.filter((row) => row.qty > 0)
                  const pendingClearedGround = spellClearedGroundPending
                  const overlayGroundZones =
                    pendingClearedGround.size > 0 &&
                    (spellClearedGroundBeforeRef.current?.length ?? 0) > 0
                      ? visibleGroundEffects(
                          {
                            ...viewBattle,
                            groundEffects:
                              spellClearedGroundBeforeRef.current ?? [],
                          },
                          viewerSide,
                        )
                      : []
                  return (
                    <>
                      {renderZones('below_units')}
                      {overlayGroundZones.flatMap((zone) =>
                        zone.hexKeys.flatMap((key) => {
                          if (!pendingClearedGround.has(key)) {
                            return []
                          }
                          const [qs, rs] = key.split(',')
                          const pos = anchorAt(
                            field.anchors,
                            Number(qs),
                            Number(rs),
                          )
                          if (!pos) {
                            return []
                          }
                          const foot = groundEffectFootPoint(
                            pos,
                            field.hexPx,
                            catalog,
                          )
                          return [
                            {
                              placementId: `cleared-hold:${zone.id}:${key}`,
                              footX: foot.footX,
                              footY: foot.footY,
                              imagePath: zone.imagePath,
                              label: zone.name,
                              templateId: zone.templateId,
                              hidden: zone.hidden,
                            },
                          ]
                        }),
                      ).map((row) => (
                        <div
                          key={row.placementId}
                          className="combat-ground-effect combat-ground-effect-below"
                          data-ground-effect={row.templateId}
                          title={row.label}
                          style={{
                            left: row.footX,
                            top: row.footY,
                            width: 0,
                            height: 0,
                            overflow: 'visible',
                          }}
                        >
                          <CombatGroundEffectArt
                            imagePath={row.imagePath}
                            label={row.label}
                            hexPx={field.hexPx}
                            catalog={catalog}
                            paintNowMs={paintNow}
                            placementId={row.placementId}
                          />
                        </div>
                      ))}
                      {catalog && showFieldOverlays ? (
                        <CombatBattleSpellGroundLayer
                          paintNowMs={paintNow}
                          ground={battleSpellGround}
                        />
                      ) : null}
                      {(viewBattle.tombstones ?? []).map((tomb) => {
                  if (
                    spellPresentationHoldRef.current.has(tomb.id)
                  ) {
                    return null
                  }
                  if (!catalog) {
                    return null
                  }
                  const pos = anchorAt(field.anchors, tomb.q, tomb.r)
                  if (!pos) {
                    return null
                  }
                  const tombFp = tombFootprintCode(tomb, catalog)
                  const box = stackArtBox(pos, field.hexPx, tombFp, tomb.side)
                  return (
                    <div
                      key={`tomb:${tomb.id}`}
                      className="combat-stack combat-stack-on-hex combat-tombstone combat-tombstone-die-corpse"
                      data-tombstone={tomb.id}
                      data-side={tomb.side}
                      style={{
                        width: box.width,
                        height: box.height,
                        left: box.left,
                        top: box.top,
                        ['--combat-tombstone-hex' as string]: `${field.hexPx}px`,
                      }}
                    >
                    </div>
                  )
                      })}
                      {catalog ? (
                        <CombatBattleCorpseLayer
                          battle={viewBattle}
                          field={field}
                          catalog={catalog}
                          unitSheets={unitBattleSheets}
                          stackVisuals={stackBattleVisuals}
                          paintNowMs={paintNow}
                        />
                      ) : null}
                      {catalog ? (
                        <CombatBattleLivingSpritesLayer
                          battle={viewBattle}
                          field={field}
                          catalog={catalog}
                          unitSheets={unitBattleSheets}
                          stackVisuals={stackBattleVisuals}
                          heroMountArt={heroMountBattleArt}
                          polymorphBattleSheet={polymorphBattleSheet}
                          paintNowMs={paintNow}
                          appearPaint={midBattleAppearPaint}
                          disappearPaint={midBattleDisappearPaint}
                          stackViews={combatUnitStackViews}
                          sessionHeroes={session.heroes}
                          sheetsPreloadActive={battleSheetPreloadKey > 0}
                          vanishPaint={vanishPaintRef.current}
                          aboveUnitsGroundEffects={aboveUnitsGroundEffects}
                          blockerUnitsGroundEffects={blockerUnitsGroundEffects}
                          iconLinePaint={
                            showFieldOverlays ? iconLinePaint : null
                          }
                          stackIconLineSnaps={
                            showFieldOverlays ? stackIconLineSnaps : null
                          }
                          combatHeroes={combatHeroes}
                          spellBehindEffects={
                            showFieldOverlays ? battleSpellBehind : []
                          }
                        />
                      ) : null}
                      {catalog ? (
                        <CombatBattleBattlefieldFxLayer
                          paintNowMs={paintNow}
                          projectiles={
                            showFieldOverlays ? battleProjectiles : []
                          }
                          impacts={showFieldOverlays ? battleImpacts : []}
                          shapes={showFieldOverlays ? battleShapes : []}
                          glows={showFieldOverlays ? battleSpellGlows : []}
                          battle={viewBattle}
                          catalog={catalog}
                          field={field}
                          unitSheets={unitBattleSheets}
                          stackVisuals={stackBattleVisuals}
                        />
                      ) : null}
                      {catalog ? (
                        <CombatBattleDieFxLayer
                          battle={viewBattle}
                          field={field}
                          catalog={catalog}
                          unitSheets={unitBattleSheets}
                          stackVisuals={stackBattleVisuals}
                          dieFallbackEffects={dieFallbackEffects}
                          coverEffects={coverEffects}
                          polymorphBattleSheet={polymorphBattleSheet}
                          paintNowMs={paintNow}
                        />
                      ) : null}
                      <CombatFctLayer sink={combatFctSink} />
                      {showFieldOverlays
                        ? stacksPaintOrder.map((paintStack) => {
                  const stack = paintStack
                  if (stack.id === teleportVanishStackId) {
                    return null
                  }
                  const pos = anchorAt(field.anchors, stack.q, stack.r)
                  if (!pos) {
                    return null
                  }
                  const hero = isHeroStack(stack)
                    ? session.heroes.find((row) => row.id === stack.heroId)
                    : undefined
                  const view = hero
                    ? null
                    : (combatUnitStackViews[stack.id] ??
                      stackViewFromCombat(stack, catalog, siegeTownArtName))
                  const moveSettings = catalog
                    ? battleAnimSettings(catalog)
                    : null
                  const stackVisual = stackBattleVisuals[stack.id]
                  const heroMountArt = hero
                    ? heroMountBattleArt.get(stack.id) ?? null
                    : null
                  const heroShowsMount = Boolean(hero && heroMountArt)
                  let box =
                    hero && catalog
                      ? heroShowsMount
                        ? heroBattleMountArtBox(
                            pos,
                            field.hexPx,
                            stack.side,
                            battleHeroMountFootprint(catalog),
                          )
                        : heroBattlePortraitArtBox(pos, field.hexPx, stack.side)
                      : stackArtBox(
                          pos,
                          field.hexPx,
                          catalog ? combatStackFootprint(stack, catalog) : '1x1',
                          stack.side,
                        )
                  if (moveSettings && stackVisual?.slide) {
                    const stackFp = catalog
                      ? combatStackFootprint(stack, catalog)
                      : '1x1'
                    const baseFoot = combatUnitDrawFootPosition(
                      pos,
                      field.hexPx,
                      moveSettings.footOffsetPct,
                      stackFp,
                      stack.side,
                      undefined,
                      paintNow,
                    )
                    const foot = combatUnitDrawFootPosition(
                      pos,
                      field.hexPx,
                      moveSettings.footOffsetPct,
                      stackFp,
                      stack.side,
                      stackVisual,
                      paintNow,
                    )
                    box = {
                      ...box,
                      left: box.left + (foot.footX - baseFoot.footX),
                      top: box.top + (foot.footY - baseFoot.footY),
                    }
                  }
                  const unit = hero ? null : unitById(catalog, stack.unitId)
                  const fixture = isSiegeFixtureArt(unit)
                  const current = activeStack(battle)
                  const speed = catalog
                    ? (stackCombatSpeed(stack, catalog) ?? 0)
                    : 0
                  const hideFootprintBox =
                    catalog != null &&
                    (heroShowsMount ||
                      stackHidesFootprintBoxChrome(
                        stack,
                        catalog,
                        unitBattleSheets,
                        battleSheetPreloadKey > 0,
                        stackVisual,
                        polymorphBattleSheet,
                      ))
                  const appearScheduled = midBattleAppearPaint?.scheduled ?? []
                  const disappearScheduled =
                    midBattleDisappearPaint?.scheduled ?? []
                  const hiddenForAppear =
                    appearScheduled.length > 0 &&
                    stackHiddenBeforeAppear(
                      stack.id,
                      paintNow,
                      appearScheduled,
                    )
                  const disappearRow = disappearScheduled.find(
                    (entry) => entry.stackId === stack.id,
                  )
                  const disappearFadeOpacity =
                    disappearRow &&
                    catalog &&
                    stackInDisappearMotion(
                      stack.id,
                      paintNow,
                      disappearScheduled,
                    )
                      ? (() => {
                          const settings = battleAnimSettings(catalog)
                          const set = unitBattleSheets.get(stack.unitId)
                          const motion = resolveDisappearPaintTransform(
                            disappearRow,
                            disappearScheduled,
                            paintNow,
                            set,
                            settings,
                          )
                          return motion?.fadeOpacity ?? null
                        })()
                      : null
                  const appearMotion =
                    appearScheduled.length > 0 &&
                    catalog &&
                    stackInAppearMotion(stack.id, paintNow, appearScheduled)
                      ? (() => {
                          const row = appearScheduled.find(
                            (entry) => entry.stackId === stack.id,
                          )
                          if (!row) {
                            return null
                          }
                          const settings = battleAnimSettings(catalog)
                          const set = unitBattleSheets.get(stack.unitId)
                          const appearFp = combatStackFootprint(stack, catalog)
                          const riseBody = appearRiseBodyHeightPx(
                            field.hexPx,
                            appearFp,
                            stack.side,
                            set,
                            settings,
                            unit,
                          )
                          return resolveAppearPaintTransform(
                            row,
                            appearScheduled,
                            paintNow,
                            field.hexPx,
                            field.height,
                            riseBody,
                            set,
                            settings,
                          )
                        })()
                      : null
                  if (hiddenForAppear) {
                    return null
                  }
                  const appearRow = appearScheduled.find(
                    (entry) => entry.stackId === stack.id,
                  )
                  const riseFootClip =
                    appearRow?.kind === 'rise' &&
                    appearMotion &&
                    moveSettings
                      ? appearRiseFootClipStyle(
                          combatUnitDrawFootPosition(
                            pos,
                            field.hexPx,
                            moveSettings.footOffsetPct,
                            catalog
                              ? combatStackFootprint(stack, catalog)
                              : '1x1',
                            stack.side,
                            stackVisual,
                            paintNow,
                          ).footY,
                        )
                      : null
                  const appearStyle: React.CSSProperties | undefined =
                    appearMotion
                      ? {
                          transform: `translateY(${appearMotion.offsetY}px)`,
                        }
                      : undefined
                  const stackNode = (
                    <div
                      key={riseFootClip ? undefined : stack.id}
                      className={
                        fixture
                          ? 'combat-stack combat-stack-on-hex combat-stack-fixture'
                          : hideFootprintBox
                            ? 'combat-stack combat-stack-on-hex combat-stack-battle-anim'
                            : 'combat-stack combat-stack-on-hex'
                      }
                      data-combat-stack={stack.id}
                      data-side={stack.side}
                      data-slot={isHeroStack(stack) ? undefined : stack.slot + 1}
                      data-speed={isHeroStack(stack) ? undefined : speed}
                      data-hero={isHeroStack(stack) ? 'true' : undefined}
                      data-acted={stack.hasActedThisRound ? 'true' : 'false'}
                      data-active={current?.id === stack.id ? 'true' : 'false'}
                      data-top-health={
                        isHeroStack(stack) ? undefined : stack.topHealth
                      }
                      style={{
                        width: box.width,
                        height: box.height,
                        left: box.left,
                        top: box.top,
                        opacity: disappearFadeOpacity ?? 1,
                        ...appearStyle,
                      }}
                    >
                      {!iconLinePaint && (hero || isHeroStack(stack)) ? (
                        <HeroStackStatus acted={stack.hasActedThisRound} />
                      ) : !iconLinePaint ? (
                        <span className="combat-stack-qty">
                          {formatAmount(
                            badgeQtyOverrides[stack.id] ??
                              (view?.qty ?? stack.qty),
                          )}
                        </span>
                      ) : null}
                    </div>
                  )
                  return riseFootClip ? (
                    <div
                      key={stack.id}
                      className="combat-appear-rise-foot-clip"
                      style={riseFootClip}
                    >
                      {stackNode}
                    </div>
                  ) : (
                    stackNode
                  )
                        })
                        : null}
                    </>
                  )
              }
              return field && battle && battleFieldPaintReady ? (
                <BattlePaintFrame
                  renderRef={battlePaintRenderRef}
                  overlaySuppressKey={battleOverlaySuppressKey}
                />
              ) : null
            })()}
            {field &&
            hitFlash &&
            catalog &&
            !summary &&
            !battleFieldOverlaysHidden &&
            paintBattleView()
              ? hitFlash.groups.flatMap((group) => {
                  const keys = expandHitFlashHexKeys(
                    group.keys,
                    paintBattleView()!.stacks,
                    catalog,
                  )
                  return [...new Set(keys)].map((key) => {
                  const [qs, rs] = key.split(',')
                  const pos = anchorAt(field.anchors, Number(qs), Number(rs))
                  if (!pos) {
                    return null
                  }
                  return (
                    <div
                      key={`${hitFlash.n}:${group.color}:${key}`}
                      className={`combat-hit-flash combat-hit-flash-${group.color}`}
                      style={{
                        width: field.hexPx,
                        height: field.hexPx,
                        left: pos.x - field.hexPx / 2,
                        top: pos.y - field.hexPx,
                      }}
                    />
                  )
                  })
                })
              : null}
            </CombatBattlefieldShakeWrap>
            {field && hoverTarget && !log && !summary && heroCast?.abilityId !== null
              ? (() => {
                  const pos = anchorAt(field.anchors, hoverTarget.q, hoverTarget.r)
                  if (!pos) {
                    return null
                  }
                  const occupant = catalog
                    ? stackOccupyingHex(
                        battle?.stacks ?? [],
                        hoverTarget.q,
                        hoverTarget.r,
                        catalog,
                      )
                    : battle?.stacks.find(
                        (row) =>
                          row.q === hoverTarget.q && row.r === hoverTarget.r,
                      )
                  const box = stackArtBox(
                    pos,
                    field.hexPx,
                    occupant && catalog
                      ? combatStackFootprint(occupant, catalog)
                      : '1x1',
                    occupant?.side ?? 'atk',
                  )
                  return (
                    <div
                      className="combat-target-icon"
                      style={{
                        width: box.width,
                        height: box.height,
                        left: box.left,
                        top: box.top,
                      }}
                    >
                      <CombatTargetIcon
                        kind={hoverTarget.icon}
                        arrowDeg={
                          hoverTarget.arrowDeg != null
                            ? (hoverTarget.arrowDeg + 180) % 360
                            : null
                        }
                      />
                      {hoverTarget.label ? (
                        <span className="combat-target-label">
                          {hoverTarget.label}
                        </span>
                      ) : null}
                    </div>
                  )
                })()
              : null}
            {catalog &&
            battle &&
            field &&
            hoverInspectId &&
            !inspectStackId &&
            !log &&
            !summary
              ? (() => {
                  const stack = battle.stacks.find(
                    (row) => row.id === hoverInspectId,
                  )
                  if (!stack || stack.qty <= 0) {
                    return null
                  }
                  const pos = anchorAt(field.anchors, stack.q, stack.r)
                  if (!pos) {
                    return null
                  }
                  if (isHeroStack(stack)) {
                    const hero =
                      session.heroes.find((row) => row.id === stack.heroId) ??
                      (stack.side === 'atk' ? attacker : defender) ??
                      null
                    if (!hero) {
                      return null
                    }
                    const tipFontPx = battleTipFontPx(catalog)
                    const fct = loadCombatFctConfig(catalog)
                    const effectColors = {
                      good: fct?.types.buff.color ?? '#9fdf9f',
                      bad: fct?.types.debuff.color ?? '#df9f9f',
                    }
                    const heroTipMeta = countHeroBattleHoverTipLines(
                      catalog,
                      hero,
                    )
                    const tipEstimatePx = estimateBattleHoverTipHeightPx(
                      tipFontPx,
                      heroTipMeta.lines,
                      heroTipMeta.hasDivider,
                      estimateHeroBattleHoverPassiveWrapLines(
                        tipFontPx,
                        heroTipMeta.passive,
                        220,
                      ),
                    )
                    const mountArt = heroMountBattleArt.get(stack.id) ?? null
                    const box =
                      mountArt != null
                        ? heroBattleMountArtBox(
                            pos,
                            field.hexPx,
                            stack.side,
                            battleHeroMountFootprint(catalog),
                          )
                        : heroBattlePortraitArtBox(pos, field.hexPx, stack.side)
                    const placeBelow = box.top - 4 - tipEstimatePx < 0
                    return (
                      <CombatHoverTip
                        left={box.left + box.width / 2}
                        top={
                          placeBelow
                            ? box.top + box.height + 4
                            : box.top - 4
                        }
                        placeBelow={placeBelow}
                        battleTipFontPx={tipFontPx}
                      >
                        <HeroBattleHoverTipBody
                          catalog={catalog}
                          hero={hero}
                          effectColors={effectColors}
                        />
                      </CombatHoverTip>
                    )
                  }
                  const atkSample =
                    battle.stacks.find((row) => row.side === 'atk') ?? null
                  const defSample =
                    battle.stacks.find((row) => row.side === 'def') ?? null
                  const atkPlayer = atkSample
                    ? combatOwnerPlayer(
                        atkSample,
                        session,
                        attacker,
                        defender,
                        siegeTown,
                        defenderMobId,
                      )
                    : null
                  const defPlayer = defSample
                    ? combatOwnerPlayer(
                        defSample,
                        session,
                        attacker,
                        defender,
                        siegeTown,
                        defenderMobId,
                      )
                    : null
                  const acting = activeStack(battle)
                  let viewerSide: CombatSide = 'atk'
                  if (atkPlayer && !atkPlayer.is_ai && defPlayer && !defPlayer.is_ai) {
                    viewerSide = acting?.side ?? 'atk'
                  } else if (
                    defPlayer &&
                    !defPlayer.is_ai &&
                    (!atkPlayer || atkPlayer.is_ai)
                  ) {
                    viewerSide = 'def'
                  }
                  const tipFontPx = battleTipFontPx(catalog)
                  const fct = loadCombatFctConfig(catalog)
                  const effectColors = {
                    good: fct?.types.buff.color ?? '#9fdf9f',
                    bad: fct?.types.debuff.color ?? '#df9f9f',
                  }
                  const unitTipMeta = countUnitBattleHoverTipLines(
                    stack,
                    catalog,
                    viewerSide,
                    battle,
                    combatHeroes,
                  )
                  const tipEstimatePx = estimateBattleHoverTipHeightPx(
                    tipFontPx,
                    unitTipMeta.lines,
                    unitTipMeta.hasDivider,
                  )
                  const box = stackArtBox(
                    pos,
                    field.hexPx,
                    combatStackFootprint(stack, catalog),
                    stack.side,
                  )
                  const placeBelow = box.top - 4 - tipEstimatePx < 0
                  return (
                    <CombatHoverTip
                      left={box.left + box.width / 2}
                      top={
                        placeBelow
                          ? box.top + box.height + 4
                          : box.top - 4
                      }
                      placeBelow={placeBelow}
                      battleTipFontPx={tipFontPx}
                    >
                      <UnitBattleHoverTipBody
                        stack={stack}
                        catalog={catalog}
                        viewerSide={viewerSide}
                        battle={battle}
                        heroes={combatHeroes}
                        effectColors={effectColors}
                      />
                    </CombatHoverTip>
                  )
                })()
              : null}
            <CombatBattleSpellBoltLayer
              paintNowMs={battlePaintNowMsRef.current}
              bolts={battleSpellBolts}
            />
          </div>
        </div>
      </div>
      {fleeConfirmSide != null ||
      surrenderConfirm != null ||
      incomingSurrender ||
      (log && !summary) ||
      summary ? (
        <div className="combat-modal-stack">
          {fleeConfirmSide != null ? (
            <GameWindowModal
              aria-labelledby="combat-flee-confirm-title"
              onBackdropClick={() => setFleeConfirmSide(null)}
            >
              <h1 id="combat-flee-confirm-title">Flee</h1>
              <p>Flee the battle? You may lose troops.</p>
              <p className="surrender-prompt-actions">
                <button
                  type="button"
                  onClick={() => {
                    const side = fleeConfirmSide
                    setFleeConfirmSide(null)
                    runFlee(side)
                  }}
                >
                  Yes
                </button>
                <button
                  type="button"
                  onClick={() => setFleeConfirmSide(null)}
                >
                  No
                </button>
              </p>
            </GameWindowModal>
          ) : null}
          {surrenderConfirm != null ? (
            <GameWindowModal
              aria-labelledby="combat-surrender-confirm-title"
              onBackdropClick={() => setSurrenderConfirm(null)}
            >
              <h1 id="combat-surrender-confirm-title">Surrender</h1>
              <p>
                Offer {formatAmount(surrenderConfirm.gold)} gold and surrender?
              </p>
              <p className="surrender-prompt-actions">
                <button
                  type="button"
                  onClick={() => {
                    const prompt = surrenderConfirm
                    setSurrenderConfirm(null)
                    sendSurrenderOffer(prompt.side, prompt.gold)
                  }}
                >
                  Yes
                </button>
                <button
                  type="button"
                  onClick={() => setSurrenderConfirm(null)}
                >
                  No
                </button>
              </p>
            </GameWindowModal>
          ) : null}
          {incomingSurrender ? (
            <GameWindowModal
              aria-labelledby="combat-surrender-incoming-title"
              onBackdropClick={() => {
                setIncomingSurrender(null)
                queueBattleLogRef.current({
                  lines: ['You decline the surrender offer.'],
                  holdTurn: true,
                })
              }}
            >
              <h1 id="combat-surrender-incoming-title">Surrender offer</h1>
              <p>
                {incomingSurrender.heroName} offers{' '}
                {formatAmount(incomingSurrender.gold)} gold to surrender.
              </p>
              <p className="surrender-prompt-actions">
                <button
                  type="button"
                  onClick={() => {
                    completeSurrender(
                      incomingSurrender.escapingSide,
                      incomingSurrender.gold,
                    )
                  }}
                >
                  Accept
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIncomingSurrender(null)
                    queueBattleLogRef.current({
                      lines: ['You decline the surrender offer.'],
                      holdTurn: true,
                    })
                  }}
                >
                  Decline
                </button>
              </p>
            </GameWindowModal>
          ) : null}
          {log && !summary ? (
            <GameWindowModal
              aria-label="Battle log"
              className="combat-battle-log-modal"
              onBackdropClick={() => dismissLogRef.current()}
            >
              <div
                className="combat-battle-log-scroll"
                ref={battleLogScrollRef}
                onScroll={() => {
                  const el = battleLogScrollRef.current
                  if (!el) {
                    return
                  }
                  const gap = el.scrollHeight - el.scrollTop - el.clientHeight
                  battleLogStickBottomRef.current = gap < 12
                }}
              >
                {log.lines.map((line, index) => (
                  <p key={index}>{line}</p>
                ))}
              </div>
            </GameWindowModal>
          ) : null}
          {summary ? (
            <GameWindowModal
              aria-label="Combat summary"
              className="combat-summary-modal"
              onBackdropClick={() => exitCombat(summary.levelUpNotice ?? null)}
            >
              <div className="combat-summary-card">
                <div className="combat-summary-side">
                  <h2>
                    Player {summary.loserPlayer} - {summary.loserHeroName} LOST
                  </h2>
                  {summary.loserLosses.map((line, index) => (
                    <p key={`lose-${index}`}>
                      Lost {line.qty} {line.unitName}
                    </p>
                  ))}
                </div>
                <div className="combat-summary-side">
                  <h2>
                    Player {summary.winnerPlayer} - {summary.winnerHeroName} WON
                  </h2>
                  {summary.winnerLosses.map((line, index) => (
                    <p key={`win-${index}`}>
                      Lost {line.qty} {line.unitName}
                    </p>
                  ))}
                  {summary.winnerGains.map((line, index) => (
                    <p key={`gain-${index}`}>
                      Gained {line.qty} {line.unitName}
                    </p>
                  ))}
                  {(summary.itemsTakenLines ?? []).map((line, index) => (
                    <p key={`items-${index}`}>{line}</p>
                  ))}
                  {(summary.rewardLines ?? []).map((line, index) => (
                    <p key={`reward-${index}`}>{line}</p>
                  ))}
                  {summary.xpLines.map((line, index) => (
                    <p key={`xp-${index}`}>{line}</p>
                  ))}
                </div>
              </div>
            </GameWindowModal>
          ) : null}
        </div>
      ) : null}
      {catalog && battle && heroCast && heroCast.abilityId == null
        ? (() => {
            const stack = battle.stacks.find((row) => row.id === heroCast.stackId)
            const hero = stack?.heroId
              ? session.heroes.find((row) => row.id === stack.heroId)
              : undefined
            if (!stack || !hero) {
              return null
            }
            return (
              <HeroAbilityPopup
                catalog={catalog}
                hero={hero}
                learned={hero.learned_abilities ?? []}
                canCast={!stack.hasActedThisRound}
                battle={battle}
                casterSide={stack.side}
                footer={escapeFooterForSide(stack.side)}
                onCancel={() => {
                  setHeroCast(null)
                  setHoverTarget(null)
                  reachApiRef.current?.draw([])
                }}
                onChoose={(ability) => {
                  if (
                    stack.hasActedThisRound ||
                    !canAffordAbility(hero, ability) ||
                    !abilityCooldownReady(hero, ability) ||
                    !abilityMeetsCastGate(catalog, ability, battle, stack.side)
                  ) {
                    return
                  }
                  if (!abilityNeedsHexTarget(catalog, ability)) {
                    finishHeroCast(
                      ability,
                      hero,
                      stack.side,
                      stack.id,
                      {
                        targetId: null,
                        hex: { q: stack.q, r: stack.r },
                      },
                      false,
                      'popup',
                    )
                    return
                  }
                  setHoverTarget(null)
                  setHeroCast({
                    stackId: stack.id,
                    abilityId: ability.id,
                    ...(abilityUsesLinePlacementPreview(ability) &&
                    !abilityIsBarrierPlacement(ability)
                      ? { lineDirIndex: 0 }
                      : {}),
                  })
                }}
              />
            )
          })()
        : null}
      {catalog && battle && inspectStackId
        ? (() => {
            const stack = battle.stacks.find((row) => row.id === inspectStackId)
            if (!stack || stack.qty <= 0) {
              return null
            }
            const atkSample =
              battle.stacks.find((row) => row.side === 'atk') ?? null
            const defSample =
              battle.stacks.find((row) => row.side === 'def') ?? null
            const atkPlayer = atkSample
              ? combatOwnerPlayer(
                  atkSample,
                  session,
                  attacker,
                  defender,
                  siegeTown,
                  defenderMobId,
                )
              : null
            const defPlayer = defSample
              ? combatOwnerPlayer(
                  defSample,
                  session,
                  attacker,
                  defender,
                  siegeTown,
                  defenderMobId,
                )
              : null
            const acting = activeStack(battle)
            let viewerSide: CombatSide = 'atk'
            if (atkPlayer && !atkPlayer.is_ai && defPlayer && !defPlayer.is_ai) {
              viewerSide = acting?.side ?? 'atk'
            } else if (
              defPlayer &&
              !defPlayer.is_ai &&
              (!atkPlayer || atkPlayer.is_ai)
            ) {
              viewerSide = 'def'
            }
            return (
              <StackInspectPopup
                catalog={catalog}
                stack={stack}
                viewerSide={viewerSide}
                battle={battle}
                heroes={combatHeroes}
                onClose={() => setInspectStackId(null)}
              />
            )
          })()
        : null}
    </div>
  )
}
