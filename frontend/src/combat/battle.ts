import type { GameSession, Hero, Town } from '../session/types'
import { ARMY_STACK_SLOTS, slotFromPlayerId } from '../session/types'
import type { ReferenceCatalog } from '../town/catalog'
import {
  retaliationCharges,
  unitAttackShape,
  unitById,
} from '../town/catalog'
import { siegeStructureStacks } from './siege'
import {
  applyTurnStartConditionHooks,
  tickRoundConditions,
  tickTurnEndConditions,
  resumeConditionRoundTicks,
  isSlowed,
  SLOW_SPEED_REDUCTION_PCT,
  type ConditionExtra,
} from './condition'
import {
  snapshotActiveTurnStartHex,
  snapshotTurnStartHex,
} from './retreatAfterAttack'
import {
  expireVanishUntilOwnNextTurnAtTurnStart,
  tryVanishOnMoveNoAttack,
} from './vanishOnMove'
import { applyStackHeal } from './attack'
import {
  BRISK_RENEWAL_ABILITY_ID,
  pushSpellFxMoment,
} from './spellFxMoments'
import type { CombatHeroes } from './attack'
import type { FootprintCode } from './footprint'
import { layerFieldValue } from './combatStatLayer'
import { tickShadowGrowth } from './shadow'
import { freezeArmyTagCounts, HUMANOID_TAG } from './armyTags'
import {
  applyBattleStartArmyPassives,
  freezeArmyTownCounts,
} from './heroArmyPassives'
import {
  stripTerrainLosBlockerEffects,
  stripTerrainLosBlockerEffectsOnStacks,
  isTerrainLosBlockerStack,
} from './terrainLosBlocker'
import { applyTempleEndOfRoundPassives } from './templePassive'
import {
  applyShamanBattleStartTotems,
  applyShamanEndOfRoundNatureHeals,
} from './summon'
import { detonateFusedUnitTrapsAtRound } from './groundEffect'
import { healStackBundle } from './combatDisplayBuilders'

export type CombatSide = 'atk' | 'def'

/** Tag id → creature qty per side, frozen when the battle opens. */
export type ArmyTagCounts = Record<number, Partial<Record<CombatSide, number>>>

/** Faction town id → stack counts per side, frozen at battle start. */
export type ArmyTownCounts = Record<
  number,
  Partial<Record<CombatSide, number>>
>

export type CombatTile = {
  q: number
  r: number
  /** Offset column, when known (combat grid). */
  col?: number
  /** Offset row, when known (combat grid). */
  row?: number
  terrain: string
  movementCostMultiplier: number | null
  blocked: boolean
  /** From hex terrain is_blocker / blocks_los. */
  blocksLos: boolean
  /** BR S9-34 frame border — render only, never enter combat logic. */
  displayOnly?: boolean
  /** Generation chunk id for continuous hex-terrain texturing. */
  chunkId?: number | null
  /** Battle prop from world sample (`prop` table id). */
  propId?: number | null
  /** 1-based prop art variant. */
  propVariant?: number | null
  /** Base prop file name under `/assets/props/` (no extension). */
  propFile?: string | null
  /** Battle-only footprint shape; only set on the anchor hex. */
  propFootprint?: string | null
  /** Naval battlefield mask kind (BR S9-12). */
  navalKind?: 'deck' | 'water' | 'gangplank' | 'land' | null
}

export type CombatStack = {
  id: string
  side: CombatSide
  /** Original army slot 0–5. Tie-break uses this, not the current hex. */
  slot: number
  unitId: number
  qty: number
  /** Live HP of the front creature. Starts at unit.health. */
  topHealth: number
  /** Unit count at battle start. Revival/Resurrection cap. */
  startingQty: number
  q: number
  r: number
  hasActedThisRound: boolean
  /** Moved at least once during the current activation (before turn ends). */
  movedThisTurn?: boolean
  /** Resolved an attack during the current activation. */
  attackedThisTurn?: boolean
  /** Remaining retaliations this round. Infinity = unlimited. */
  retaliationsLeft: number
  /** Wall-column ends. Never damaged. */
  indestructible?: boolean
  /** Session hero id when this stack is a Hero portrait, not a unit. */
  heroId?: string
  /** Signed % on this stack's outgoing damage (buff +, debuff −). */
  outputMods?: CombatOutputMods
  /** Extra incoming-mitigation % after unit soak and hero Defense/Resistance. */
  mitigationPct?: CombatMitigationPct
  /** Vampiric Strike: revive from damage this stack deals (whole battle). */
  vampiricStrike?: boolean
  /** Session unit id when this stack maps to a permanent army slot. */
  sessionStackId?: string
  /** Permanent army slot 0–5. Summons omit this. */
  armySlot?: number
  /** From the summoning ability's stats. Reconciliation reads this, not ability id. */
  persistOnSummon?: boolean
  /** Creation order for post-battle summon reconciliation. */
  summonSeq?: number
  /** Permanent army raised by summon_on_kill (not a hero-ability temp summon). */
  fromSummonOnKill?: boolean
  /** Remaining forced turns by catalog condition.id. */
  conditions?: Record<number, number>
  /**
   * Casting ability.id for spell-granted inspect rows (icon line stats.icon).
   * Keys match inspect effect labels (e.g. "Fervor", "Guard").
   */
  effectSourceAbilityId?: Record<string, number>
  /** Polymorph-style extras keyed by condition.id. */
  conditionExtra?: Record<number, ConditionExtra>
  /** Hyper Focus: remaining condition-block attempts (any condition). */
  conditionImmunityUsesLeft?: number
  /**
   * Iron Will: round-based immunity to conditions + stat debuffs.
   * Distinct from Hyper Focus (uses-based, conditions only).
   */
  debuffImmunityRoundsLeft?: number
  /** Flat speed change for the rest of the battle (Mass Slow). */
  speedMod?: number
  /** Multiplies catalog `max_dmg` before flat bonuses (Berserk). */
  maxDmgMult?: number
  /** Multiplies catalog `min_dmg` before flat bonuses (Berserk). */
  minDmgMult?: number
  /** When set, unit Defense is this value (Rend/Berserk). Ignores base and flat deltas. */
  defenseSet?: number
  /** Rounds left for defenseSet; omit = permanent (legacy). */
  defenseSetRoundsLeft?: number
  /** When set, unit Resistance is this value (Berserk). */
  resistanceSet?: number
  /** Rounds left for resistanceSet; omit = permanent. */
  resistanceSetRoundsLeft?: number
  /** Signed % on live Defense after base/flat, before the floor (legacy Blood Lust). */
  defensePct?: number
  /** Floor for live Defense after % (Blood Lust). */
  defenseFloor?: number
  /** Blood Lust S7-10: divide live Defense by divisor, with floor, for N rounds. */
  defenseDiv?: {
    divisor: number
    floor: number
    roundsLeft: number
    casterSide?: CombatSide
    sourceAbilityId?: number
  }
  /** Timed +% to physical/magic total damage (Blood Lust duration). */
  timedDamagePct?: {
    pct: number
    roundsLeft: number
    casterSide?: CombatSide
    sourceAbilityId?: number
  }
  /** Rounds left for minDmgMult/maxDmgMult; omit = permanent. */
  dmgMultRoundsLeft?: number
  /** Signed % on live Resistance after base/flat (Druid Grove passive). */
  resistancePct?: number
  /** Added to the owning hero's crit_pct for this stack's attacks. */
  critPctBonus?: number
  /** Added to the owning hero's crit_amt for this stack's attacks. */
  critAmtBonus?: number
  /** Floor for a landed crit's bonus damage (standing rule default is 1). */
  minCritBonusDmg?: number
  /** Uses-based speed burst (Adrenaline Rush). Consumed when this stack's next real turn ends. */
  speedUses?: { amount: number; usesLeft: number }
  /** Furious Rush: consumed on this stack's next real turn (movement + one attack). */
  chargeRush?: {
    usesLeft: number
    coefficient: number
    guaranteedHit: boolean
    guaranteedMaxDmg: boolean
  }
  /** Steady Aim: this stack ignores the min-range penalty. */
  ignoreMinRangePenalty?: boolean
  /** Parry: remaining incoming physical attacks to fully negate. */
  parryPhysicalUses?: number
  /** Parry: retaliation never consumes or negates. */
  parryIgnoresRetaliation?: boolean
  /** Barrage: extra strike vs the same target at this dmg % before retaliation. */
  barragePct?: number
  /** Remaining Barrage second-attacks this battle. Omitted = uncapped. */
  barrageUsesLeft?: number
  /** Deflect: flat % of attacker min roll, no mitigation; use budget. */
  deflect?: { pct: number; usesLeft: number }
  /** Double Tap: extra attack after the defender retaliates; use budget. */
  doubleTapUsesLeft?: number
  /** Preemptive Strike: retaliate before incoming damage; use budget. */
  preemptiveStrikeUsesLeft?: number
  /** Battle Cry: override retaliation damage % for a use budget. */
  battleCryRetaliation?: { pct: number; usesLeft: number }
  /** Charge: temporary flat speed from caster hero Speed. */
  speedBoost?: {
    amount: number
    roundsLeft: number
    casterSide?: CombatSide
    sourceAbilityId?: number
  }
  /** Guard: Defense multiplier for a number of rounds. */
  defenseMult?: {
    mult: number
    roundsLeft: number
    casterSide?: CombatSide
    sourceAbilityId?: number
  }
  /** Guard S7-10: flat Defense bonus for a number of rounds. */
  defenseBonus?: {
    amount: number
    roundsLeft: number
    casterSide?: CombatSide
    sourceAbilityId?: number
  }
  /** Shield Wall: Resistance multiplier for a number of rounds. */
  resistanceMult?: {
    mult: number
    roundsLeft: number
    casterSide?: CombatSide
    sourceAbilityId?: number
  }
  /** Stoneskin S7-10: flat Resistance bonus for a number of rounds. */
  resistanceBonus?: {
    amount: number
    roundsLeft: number
    casterSide?: CombatSide
    sourceAbilityId?: number
  }
  /** Immunity: remaining hits that deal zero damage (any source). */
  immunityHitsLeft?: number
  /** One-shot: this stack does not retaliate after the hit that just resolved. */
  skipRetaliationOnce?: boolean
  /** Camouflage: flat miss chance for incoming attacks, ticked at round start. */
  evasion?: {
    pct: number
    roundsLeft: number
    casterSide?: CombatSide
    sourceAbilityId?: number
  }
  /** Mark Target: remaining hits that deal the attacker's guaranteed max_dmg. */
  markHitsLeft?: number
  /** Disarm: force outgoing min dmg; ticked at round start. */
  disarm?: {
    roundsLeft: number
    physicalOnly: boolean
    casterSide?: CombatSide
    sourceAbilityId?: number
  }
  /** Sunder Armor: Physical (or all) attacks skip target Defense soak. */
  ignoreTargetArmor?: boolean
  /** When true with ignoreTargetArmor, only Physical attacks bypass soak. */
  ignoreTargetArmorPhysicalOnly?: boolean
  /** Sunder Armor duration; omit = permanent (legacy). */
  ignoreTargetArmorRoundsLeft?: number
  /** Reflect: bounce a % of incoming damage for a hit budget. */
  reflect?: { pct: number; hitsLeft: number; physicalOnly: boolean }
  /**
   * Spell Reflect: next Magic hits are redirected to a random enemy.
   * Uses consume per redirected attack (not bounce Reflect).
   */
  spellReflect?: { usesLeft: number }
  /** Expose: enemy stats visible on inspect for the rest of the battle. */
  exposed?: boolean
  /** Battle-start hex (Forced Retreat paths back here). */
  startHex?: { q: number; r: number }
  /** Hex when this activation began (retreat_after_attack). */
  turnStartHex?: { q: number; r: number }
  /**
   * Absolute Speed override for N rounds (Chronomancer Temporal Bolt swap).
   * When set, replaces live speed entirely (does not stack with speedBoost).
   */
  speedLock?: {
    value: number
    roundsLeft: number
    casterSide?: CombatSide
    sourceAbilityId?: number
  }
  /** Fervor: chance to repeat turn/retaliation; ticked each round. */
  fervor?: {
    chancePct: number
    roundsLeft: number
    streak?: number
    casterSide?: CombatSide
    sourceAbilityId?: number
  }
  /** Ordinary attacks use Finger of Death overflow kills (Execute). */
  killOnOverflow?: boolean
  /**
   * Guardian Angel: cast-time qty snapshot. If a hit would wipe this stack,
   * restore to snapshotQty once, then clear. Separate from startingQty
   * (battle-start / vampiric / resurrection caps).
   */
  guardianAngel?: { snapshotQty: number; usesLeft: number }
  /** Fortify: ignore hits that would not kill at least one creature. */
  ignoresSublethal?: boolean
  /**
   * Last Stand: qty cannot drop below minQty; when floored, front unit
   * sits at lastUnitHp (other creatures remain implicitly full HP).
   */
  lastStand?: { minQty: number; lastUnitHp: number }
  /** Flat deltas on live combat stats (Mutation). Current HP is never stored here. */
  statFlat?: CombatStatFlat
  /** Inspect/icon label for statFlat when not the Mutation spell (e.g. Shaman totems). */
  statFlatSource?: string
  /**
   * Permanent battle-long shred (Ghoul etc.): replaces catalog base for each
   * field before temporary buffs (Rend, Guard, …).
   */
  statShred?: CombatStatShred
  /** Permanent battle-long self-buff layer (S9-59). */
  statBuff?: CombatStatShred
  /** Time Warp: extra turn after this stack's normal turn this round. */
  extraTurnThisRound?: boolean
  /** extra_turn_chance: consecutive bonus turns granted this activation. */
  extraTurnChanceChain?: number
  /** Legacy; no longer set for Unstable Rift (dissipate instead). Enemy Silence uses conditions. */
  silenced?: boolean
  /** Battle round when this stack was summoned. */
  spawnedRound?: number
  /** Battle round this stack appeared (mid-battle summon, mirror image, etc.). */
  appearedRound?: number
  /** Unstable Rift: remaining scheduled shots before dissipate. Independent per stack. */
  silenceShotsLeft?: number
  /** Curse: outgoing attacks cannot crit for N rounds. */
  preventsCriticalRoundsLeft?: number
  /** Mirror Image duplicate — battle-only, not a permanent army stack. */
  mirrorImageCopy?: boolean
  /**
   * Mirror Image: per-creature max HP cap (INT formula at cast time).
   * When set, stackMaxHealth returns this instead of catalog max + flat HP.
   */
  mirrorPerUnitMaxHp?: number
}

export type CombatOutputMods = {
  physicalTotal: number
  magicTotal: number
  physicalMin: number
  magicMin: number
  physicalMax: number
  magicMax: number
}

export type CombatMitigationPct = {
  defense: number
  resistance: number
}

export type CombatStatFlat = {
  speed: number
  defense: number
  resistance: number
  minDmg: number
  maxDmg: number
  maxRange: number
  health: number
}

/** Permanent shredded catalog bases (before temporary combat modifiers). */
export type CombatStatShred = {
  speed?: number
  defense?: number
  resistance?: number
  minDmg?: number
  maxDmg?: number
  maxHp?: number
  critPct?: number
  critAmt?: number
}

export function emptyStatFlat(): CombatStatFlat {
  return {
    speed: 0,
    defense: 0,
    resistance: 0,
    minDmg: 0,
    maxDmg: 0,
    maxRange: 0,
    health: 0,
  }
}

export function addStatFlat(
  current: CombatStatFlat | undefined,
  delta: number,
): CombatStatFlat {
  const base = current ?? emptyStatFlat()
  return {
    speed: base.speed + delta,
    defense: base.defense + delta,
    resistance: base.resistance + delta,
    minDmg: base.minDmg + delta,
    maxDmg: base.maxDmg + delta,
    maxRange: base.maxRange + delta,
    health: base.health + delta,
  }
}

/** True while Iron Will-style round immunity is active. */
export function hasDebuffImmunity(stack: CombatStack): boolean {
  return (stack.debuffImmunityRoundsLeft ?? 0) > 0
}

/**
 * Strip stat-style combat debuffs (not catalog conditions).
 * Keeps positive buffs on the same fields. Used by clears_stat_debuffs.
 */
export function clearStatDebuffs(
  stack: CombatStack,
): { stack: CombatStack; cleared: string[] } {
  const cleared: string[] = []
  let next: CombatStack = { ...stack }

  if (next.outputMods) {
    const keys = Object.keys(next.outputMods) as (keyof CombatOutputMods)[]
    let changed = false
    const out: CombatOutputMods = { ...next.outputMods }
    for (const key of keys) {
      if (out[key] < 0) {
        out[key] = 0
        changed = true
      }
    }
    if (changed) {
      cleared.push('damage debuffs')
      const any = keys.some((key) => out[key] !== 0)
      next = { ...next, outputMods: any ? out : undefined }
    }
  }

  if (next.mitigationPct) {
    let changed = false
    const mit: CombatMitigationPct = { ...next.mitigationPct }
    if (mit.defense < 0) {
      mit.defense = 0
      changed = true
    }
    if (mit.resistance < 0) {
      mit.resistance = 0
      changed = true
    }
    if (changed) {
      cleared.push('mitigation debuffs')
      next = {
        ...next,
        mitigationPct:
          mit.defense !== 0 || mit.resistance !== 0 ? mit : undefined,
      }
    }
  }

  if ((next.speedMod ?? 0) < 0) {
    cleared.push('speed debuff')
    next = { ...next, speedMod: undefined }
  }
  if (next.speedUses && next.speedUses.amount < 0) {
    cleared.push('speed debuff')
    next = { ...next, speedUses: undefined }
  }

  if (next.statFlat) {
    const flat = { ...next.statFlat }
    let changed = false
    for (const key of Object.keys(flat) as (keyof CombatStatFlat)[]) {
      if (flat[key] < 0) {
        flat[key] = 0
        changed = true
      }
    }
    if (changed) {
      cleared.push('stat debuffs')
      const any = (Object.keys(flat) as (keyof CombatStatFlat)[]).some(
        (key) => flat[key] !== 0,
      )
      next = { ...next, statFlat: any ? flat : undefined }
    }
  }

  if ((next.defensePct ?? 0) < 0) {
    cleared.push('defense debuff')
    next = { ...next, defensePct: undefined, defenseFloor: undefined }
  }
  if ((next.resistancePct ?? 0) < 0) {
    cleared.push('resistance debuff')
    next = { ...next, resistancePct: undefined }
  }

  if (next.disarm) {
    cleared.push('disarm')
    next = { ...next, disarm: undefined }
  }
  if ((next.preventsCriticalRoundsLeft ?? 0) > 0) {
    cleared.push('crit lock')
    next = { ...next, preventsCriticalRoundsLeft: undefined }
  }
  if ((next.markHitsLeft ?? 0) > 0) {
    cleared.push('mark')
    next = { ...next, markHitsLeft: undefined }
  }
  return { stack: next, cleared }
}

export function stackMaxHealth(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): number {
  if (
    stack.mirrorPerUnitMaxHp != null &&
    Number.isFinite(stack.mirrorPerUnitMaxHp) &&
    stack.mirrorPerUnitMaxHp > 0
  ) {
    return Math.max(1, Math.floor(stack.mirrorPerUnitMaxHp))
  }
  const base = layerFieldValue(stack, catalog, 'maxHp')
  return Math.max(1, base + (stack.statFlat?.health ?? 0))
}

export function combatStackDisplayName(
  catalog: ReferenceCatalog,
  stack: CombatStack,
): string {
  const base = unitById(catalog, stack.unitId)?.name ?? 'Unknown'
  return stack.mirrorImageCopy ? `${base} Copy` : base
}

/**
 * Apply a signed percentage to an integer-ish base (floor).
 * Nonzero modifiers that would otherwise round to no change get a ±1 floor
 * so a real buff/debuff is never indistinguishable from casting nothing.
 */
export function scaleBySignedPct(n: number, signedPct: number): number {
  if (!signedPct) {
    return Math.max(0, n)
  }
  if (n <= 0) {
    // 0 × anything % is still 0 before rounding — still force ±1 when the
    // modifier itself is nonzero so the cast is visible.
    return Math.max(0, signedPct > 0 ? 1 : 0)
  }
  const scaled = Math.floor((n * (100 + signedPct)) / 100)
  if (scaled === n) {
    return Math.max(0, n + (signedPct > 0 ? 1 : -1))
  }
  return Math.max(0, scaled)
}

export function stackDefense(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): number {
  if (stack.defenseSet != null) {
    return Math.max(0, stack.defenseSet)
  }
  const base = layerFieldValue(stack, catalog, 'defense')
  const flat = base + (stack.statFlat?.defense ?? 0)
  const bonus = stack.defenseBonus?.amount ?? 0
  const withBonus = flat + bonus
  const mult = stack.defenseMult?.mult
  const multiplied =
    mult != null && Number.isFinite(mult) && mult > 0
      ? Math.max(0, Math.floor(withBonus * mult))
      : withBonus
  const pct = stack.defensePct ?? 0
  let scaled = scaleBySignedPct(multiplied, pct)
  const div = stack.defenseDiv
  if (div != null && div.divisor > 0) {
    scaled = Math.max(
      div.floor,
      Math.floor(scaled / div.divisor),
    )
  }
  const floor = stack.defenseFloor ?? 0
  return Math.max(floor, scaled)
}

export function stackResistance(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): number {
  if (stack.resistanceSet != null) {
    return Math.max(0, stack.resistanceSet)
  }
  const base = layerFieldValue(stack, catalog, 'resistance')
  const flat = Math.max(
    0,
    base +
      (stack.statFlat?.resistance ?? 0) +
      (stack.resistanceBonus?.amount ?? 0),
  )
  const mult = stack.resistanceMult?.mult
  const multiplied =
    mult != null && Number.isFinite(mult) && mult > 0
      ? Math.max(0, Math.floor(flat * mult))
      : flat
  const pct = stack.resistancePct ?? 0
  return scaleBySignedPct(multiplied, pct)
}

export function stackMinDmg(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): number {
  const base = layerFieldValue(stack, catalog, 'minDmg')
  const mult = stack.minDmgMult
  const scaled =
    mult != null && Number.isFinite(mult) && mult > 0
      ? Math.max(0, Math.floor(base * mult))
      : base
  return Math.max(0, scaled + (stack.statFlat?.minDmg ?? 0))
}

export function stackMaxDmg(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): number {
  const base = layerFieldValue(stack, catalog, 'maxDmg')
  const mult = stack.maxDmgMult
  const scaled =
    mult != null && Number.isFinite(mult) && mult > 0
      ? Math.max(0, Math.floor(base * mult))
      : base
  return Math.max(0, scaled + (stack.statFlat?.maxDmg ?? 0))
}

export function stackMaxRange(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): number {
  const base = unitById(catalog, stack.unitId)?.max_range ?? 1
  return Math.max(1, base + (stack.statFlat?.maxRange ?? 0))
}

/** min_range ≥ 1 → ranged delivery; min_range 0 is melee (no projectile streak). charge_line never uses projectile visuals. */
export function unitUsesRangedProjectileVisuals(
  unit: import('../town/catalog').UnitRow | null | undefined,
): boolean {
  if (!unit) {
    return false
  }
  if (unitAttackShape(unit).shape === 'charge_line') {
    return false
  }
  return (unit.min_range ?? 0) >= 1
}

export function stackUsesRangedProjectileVisuals(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): boolean {
  return unitUsesRangedProjectileVisuals(unitById(catalog, stack.unitId))
}

export type SiegeGate = {
  q: number
  r: number
  moatQ: number
  moatR: number
}

/** Marker left when a creature stack is wiped. Battle-scoped only. */
export type CombatTombstone = {
  /** Former combat stack id — reused on successful Resurrection. */
  id: string
  side: CombatSide
  unitId: number
  q: number
  r: number
  /** Revive qty cap (battle-start count). */
  startingQty: number
  /** Creatures lost when the stack was wiped (usually === startingQty). */
  deadQty: number
  /** Footprint at wipe (anchor `q`,`r`). Legacy saves omit → 1×1. */
  footprint?: FootprintCode
  sessionStackId?: string
  armySlot?: number
  slot: number
}

/**
 * Placed battlefield zone from a `ground_effect` template + casting ability.
 * Numbers are snapshotted at cast time; template only defines mechanic kind.
 */
export type CombatGroundEffect = {
  id: string
  templateId: number
  name: string
  imagePath: string | null
  /** From ground_effect.display_rules.layer — default below units. */
  layer: 'above_units' | 'below_units'
  hexKeys: string[]
  casterSide: CombatSide
  /** Invisible to opposing UI/AI; caster still sees it. */
  hidden: boolean
  /** Null = until cleared / triggered. */
  roundsLeft: number | null
  mechanicType: string
  effect: string
  triggerMoveTypes: Array<'ground' | 'flying' | 'hover'>
  evasionPct: number
  flatDmg: number
  explodeRadius: number
  stunChancePct: number
  stunConditionId: number
  resistStat: 'resistance' | 'defense' | null
  consumeOnTrigger: boolean
  /** When false, detonation never damages/stuns the caster's side. */
  friendlyTakesDmg: boolean
  /** Unit trap (S9-56): mitigation uses this instead of physical when set. */
  trapDamageKind?: 'physical' | 'magic'
  /** Combat round when a unit trap was placed (BR S13-73 fuse). */
  trapPlacedRound?: number
  /** Fuse length in rounds; omit = no auto-detonation. */
  trapFuseRounds?: number | null
  /** Barricade-style: hexes block standing / pathing. */
  blocksMovement?: boolean
  /** Barricade-style: hexes block line of sight. */
  blocksLos?: boolean
  /**
   * Tile snapshots taken when this zone stamped blocking onto the board.
   * Restored when Sanctify / Gaia / overlap-replace clears the zone.
   */
  tilePrevious?: Array<{
    q: number
    r: number
    terrain: string
    blocked: boolean
    blocksLos: boolean
    movementCostMultiplier: number | null
  }>
}

export type CombatBattle = {
  round: number
  stacks: CombatStack[]
  order: string[]
  activeIndex: number
  attackerPlayer: number
  defenderPlayer: number
  /** Prevents a second start-of-turn Moat tick on the same stack. */
  moatStartKey?: string
  /** Siege Drawbridge + its Moat hex. Survives after the stack is destroyed. */
  siegeGate?: SiegeGate | null
  /** Kills this battle, keyed by catalog unit id. Source for tag-based summons. */
  unitDeaths: Record<number, number>
  /** Kills this round only (Phoenix self-rez). Cleared when a new round starts. */
  roundUnitDeaths?: Record<number, number>
  /**
   * Markers for fully wiped creature stacks. Block movement; Resurrection
   * may revive own-side tombstones. Cleared when combat ends (battle state).
   */
  tombstones: CombatTombstone[]
  /**
   * Reusable battlefield zones (Smoke, traps, …). Newest placement replaces
   * any overlapping zone hex. Hidden zones must not inform AI decisions.
   */
  groundEffects: CombatGroundEffect[]
  /**
   * Tag → side → creature qty, frozen at battle start (Humanoid for Citadel
   * passives; reusable for Factory Non-Living-style synergies later).
   */
  armyTagCounts?: ArmyTagCounts
  /**
   * Town / scoped counts frozen at battle start (Grove, Fortress, Confluence,
   * Non-Living Factory) for S6-46 army passives.
   */
  armyTownCounts?: ArmyTownCounts
  /** Start-of-round condition logs (Polymorph break/expiry). */
  roundLog?: string[]
  /** FCT bundles emitted with roundLog (Brisk Renewal, etc.). */
  roundDisplayBundles?: import('./combatDisplayEvent').HitDisplayBundle[]
  /** G22-14 tick/trigger FX bundled with roundDisplayBundles. */
  roundSpellFxMoments?: import('./spellFxMoments').SpellFxMoment[]
  /** End-of-round splash keys (Cleric heal / legacy Temple passives). */
  roundHitKeys?: string[]
  roundHealKeys?: string[]
  /** Brisk Renewal-style heals: tick at end of every round for the side. */
  recurringHeals?: Array<{
    side: CombatSide
    healPctStat: number
    healMin: number
    intel: number
    sourceAbilityId?: number
  }>
  /**
   * Rally: when this stack completes its activation, skip remaining turns
   * this round and start the next round (see advanceTurn).
   */
  rallyEndAfterStackId?: string
  /** Rally: pass through to startRound as skipDurationTicks. */
  rallySkipDurationTicks?: boolean
}

/**
 * Battle log grows toward this shape:
 *   16 Bats flew 6 spaces.
 *   16 Bats attacked 12 Worms for ## dmg and ## Worms died.
 *   ## Worms retaliated against 16 Bats for ## dmg and ## Bats died.
 *   Player 1 now has ## Bats and Player 2 has ## Worms.
 * Movement, attack, and melee retaliation are real.
 */
export type BattleLog = {
  lines: string[]
  /** Start-of-turn hazard: dismiss without advancing the active stack. */
  holdTurn?: boolean
}

export type SlotStart = {
  side: CombatSide
  slot: number
  q: number
  r: number
}

export function isHeroStack(
  stack: CombatStack | null | undefined,
): boolean {
  return stack != null && Boolean(stack.heroId)
}

export function noteUnitDeaths(
  battle: CombatBattle,
  unitId: number,
  killed: number,
): CombatBattle {
  if (killed <= 0) {
    return battle
  }
  return {
    ...battle,
    unitDeaths: {
      ...(battle.unitDeaths ?? {}),
      [unitId]: (battle.unitDeaths?.[unitId] ?? 0) + killed,
    },
    roundUnitDeaths: {
      ...(battle.roundUnitDeaths ?? {}),
      [unitId]: (battle.roundUnitDeaths?.[unitId] ?? 0) + killed,
    },
  }
}

export function mergeUnitDeaths(
  into: Record<number, number>,
  unitId: number,
  killed: number,
): Record<number, number> {
  if (killed <= 0) {
    return into
  }
  return { ...into, [unitId]: (into[unitId] ?? 0) + killed }
}

function fullHealth(catalog: ReferenceCatalog, unitId: number): number {
  return Math.max(1, unitById(catalog, unitId)?.health ?? 1)
}

function playerNumber(hero: Hero | undefined): number {
  return slotFromPlayerId(hero?.player_id ?? '') ?? 1
}

function padArmySlots(
  slots: Array<string | null> | undefined,
): Array<string | null> {
  const next = (slots ?? []).slice(0, ARMY_STACK_SLOTS)
  while (next.length < ARMY_STACK_SLOTS) {
    next.push(null)
  }
  return next
}

function stackFromSlotId(
  session: GameSession,
  catalog: ReferenceCatalog,
  slotId: string | null | undefined,
  side: CombatSide,
  start: SlotStart,
): CombatStack | null {
  if (!slotId) {
    return null
  }
  const unitStack = session.units.find((row) => row.id === slotId)
  if (!unitStack || unitStack.qty <= 0) {
    return null
  }
  return {
    id: `combat-${side}-${start.slot}`,
    side,
    slot: start.slot,
    unitId: unitStack.unit_id,
    qty: unitStack.qty,
    topHealth: fullHealth(catalog, unitStack.unit_id),
    startingQty: unitStack.qty,
    q: start.q,
    r: start.r,
    startHex: { q: start.q, r: start.r },
    hasActedThisRound: false,
    retaliationsLeft: retaliationCharges(unitById(catalog, unitStack.unit_id)),
    sessionStackId: unitStack.id,
    armySlot: start.slot,
  }
}

function hasLivingStacks(
  session: GameSession,
  slots: Array<string | null> | undefined,
): boolean {
  if (!slots) {
    return false
  }
  return slots.some((id) => {
    if (!id) {
      return false
    }
    const row = session.units.find((unit) => unit.id === id)
    return row != null && row.qty > 0
  })
}

function defendingHero(
  session: GameSession,
  town: Town,
  attackerId: string,
): Hero | undefined {
  return session.heroes.find((hero) => {
    if (hero.id === attackerId) {
      return false
    }
    if (
      hero.position.q !== town.position.q ||
      hero.position.r !== town.position.r
    ) {
      return false
    }
    if (town.player_id && hero.player_id !== town.player_id) {
      return false
    }
    return true
  })
}

/** Defending hero army if present, else town garrison. */
function siegeDefenderSlots(
  session: GameSession,
  town: Town,
  attackerId: string,
): Array<string | null> | undefined {
  const hero = defendingHero(session, town, attackerId)
  const heroSlots = hero?.army.slots_1_to_6
  if (hasLivingStacks(session, heroSlots)) {
    return heroSlots
  }
  const garrison = town.garrison.slots_1_to_6
  if (hasLivingStacks(session, garrison)) {
    return garrison
  }
  return heroSlots ?? garrison
}

/** True when this siege fights the town garrison, not a visiting hero's army. */
export function defenderArmyIsGarrison(
  session: GameSession,
  town: Town,
  attackerId: string,
): boolean {
  const hero = defendingHero(session, town, attackerId)
  if (hasLivingStacks(session, hero?.army.slots_1_to_6)) {
    return false
  }
  return hasLivingStacks(session, town.garrison.slots_1_to_6)
}

/**
 * Army slot index N maps only to the battlefield start for slot N.
 * Empty army slots leave the matching battlefield stand empty — never pack
 * living stacks upward to fill gaps.
 */
function stacksForSide(
  session: GameSession,
  catalog: ReferenceCatalog,
  slotIds: Array<string | null> | undefined,
  side: CombatSide,
  starts: SlotStart[],
): CombatStack[] {
  const slots = padArmySlots(slotIds)
  const startBySlot = new Map<number, SlotStart>()
  for (const start of starts) {
    if (start.side !== side) {
      continue
    }
    if (start.slot < 0 || start.slot >= ARMY_STACK_SLOTS) {
      continue
    }
    startBySlot.set(start.slot, start)
  }
  const live: CombatStack[] = []
  for (let slot = 0; slot < ARMY_STACK_SLOTS; slot += 1) {
    const start = startBySlot.get(slot)
    if (!start) {
      continue
    }
    const stack = stackFromSlotId(session, catalog, slots[slot], side, start)
    if (stack) {
      live.push(stack)
    }
  }
  return live
}

export function stackCombatSpeed(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): number | null {
  const unit = unitById(catalog, stack.unitId)
  const catalogSpeed = unit?.speed
  if (
    catalogSpeed == null &&
    stack.statShred?.speed == null &&
    stack.statBuff?.speed == null
  ) {
    return null
  }
  const base = layerFieldValue(stack, catalog, 'speed')
  if (stack.speedLock != null) {
    return Math.max(0, stack.speedLock.value)
  }
  let speed = Math.max(
    0,
    base +
      (stack.speedMod ?? 0) +
      (stack.statFlat?.speed ?? 0) +
      (stack.speedUses?.amount ?? 0) +
      (stack.speedBoost?.amount ?? 0),
  )
  // BR S7-4 Slow: flat −33% of live Speed for initiative / turn order.
  if (isSlowed(stack, catalog) && speed > 0) {
    let cut = Math.floor((speed * SLOW_SPEED_REDUCTION_PCT) / 100)
    if (cut === 0) {
      cut = 1
    }
    speed = Math.max(0, speed - cut)
  }
  if (
    catalogSpeed != null ||
    stack.statShred?.speed != null ||
    stack.statBuff?.speed != null
  ) {
    speed = Math.max(1, speed)
  }
  return speed
}

/** Movement budget this turn. Furious Rush multiplies live speed; initiative does not. */
export function stackMoveSpeed(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): number | null {
  const live = stackCombatSpeed(stack, catalog)
  if (live == null) {
    return null
  }
  const coeff = stack.chargeRush?.coefficient
  if (coeff == null || coeff <= 0) {
    return live
  }
  return Math.max(0, live * coeff)
}

function stackSpeed(stack: CombatStack, catalog: ReferenceCatalog): number | null {
  return stackCombatSpeed(stack, catalog)
}

function shuffleStacks(
  stacks: CombatStack[],
  random: () => number,
): CombatStack[] {
  const out = [...stacks]
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.min(i, Math.floor(random() * (i + 1)))
    const tmp = out[i]!
    out[i] = out[j]!
    out[j] = tmp
  }
  return out
}

/**
 * Recalculated every round: Speed desc, then a fresh random shuffle of all
 * stacks at that speed (both sides together — no attacker/defender bias).
 */
export function initiativeOrder(
  stacks: CombatStack[],
  catalog: ReferenceCatalog,
  random: () => number,
): string[] {
  const bySpeed = new Map<number, CombatStack[]>()
  for (const stack of stacks) {
    const speed = stackSpeed(stack, catalog)
    if (speed == null) {
      continue
    }
    const list = bySpeed.get(speed) ?? []
    list.push(stack)
    bySpeed.set(speed, list)
  }
  const speeds = [...bySpeed.keys()].sort((a, b) => b - a)
  const order: CombatStack[] = []
  for (const speed of speeds) {
    order.push(...shuffleStacks(bySpeed.get(speed) ?? [], random))
  }
  return order.map((stack) => stack.id)
}

/**
 * Sides whose live combat speed changed between two battle snapshots
 * (buff or debuff). Used to re-sort initiative for the affected side(s).
 */
export function combatSpeedChangedSides(
  before: CombatBattle,
  after: CombatBattle,
  catalog: ReferenceCatalog,
): CombatSide[] {
  const prev = new Map(
    before.stacks.map((stack) => [
      stack.id,
      stackCombatSpeed(stack, catalog),
    ]),
  )
  const sides = new Set<CombatSide>()
  for (const stack of after.stacks) {
    if (stack.qty <= 0) {
      continue
    }
    const was = prev.get(stack.id)
    const now = stackCombatSpeed(stack, catalog)
    if (was !== now) {
      sides.add(stack.side)
    }
  }
  return [...sides]
}

function compareInitiativeTieBreak(
  a: CombatStack,
  b: CombatStack,
  orderIndex: Map<string, number>,
): number {
  const idxA = orderIndex.get(a.id) ?? 0
  const idxB = orderIndex.get(b.id) ?? 0
  if (idxA !== idxB) {
    return idxA - idxB
  }
  return a.slot - b.slot
}

export type InitiativeHandover = {
  newActiveStackId: string
  previousActiveStackId: string
}

export type InitiativeResortResult = {
  battle: CombatBattle
  handover?: InitiativeHandover
}

/** Unacted stack eligible for mid-round speed resort (incl. current actor when idle). */
export function stackEligibleForMidRoundResort(
  stack: CombatStack,
  opts: { isCurrentActor: boolean },
): boolean {
  if (stack.qty <= 0) {
    return false
  }
  if (opts.isCurrentActor) {
    // Hero spells at turn start do not count — only move / attack / unit ability.
    return stack.movedThisTurn !== true && stack.attackedThisTurn !== true
  }
  return !stack.hasActedThisRound
}

function resortTailSegment(
  segment: string[],
  byId: Map<string, CombatStack>,
  catalog: ReferenceCatalog,
  currentActorInPool: boolean,
): string[] | null {
  const segmentIndex = new Map(segment.map((id, index) => [id, index]))
  const movable: CombatStack[] = []
  for (let i = 0; i < segment.length; i += 1) {
    const id = segment[i]!
    if (i === 0 && !currentActorInPool) {
      continue
    }
    const stack = byId.get(id)
    if (!stack || stack.qty <= 0) {
      continue
    }
    const isCurrent = currentActorInPool && i === 0
    const eligible = stackEligibleForMidRoundResort(stack, {
      isCurrentActor: isCurrent,
    })
    if (!eligible) {
      continue
    }
    if (stackCombatSpeed(stack, catalog) == null) {
      continue
    }
    movable.push(stack)
  }
  if (movable.length < 2) {
    return null
  }
  const sorted = [...movable].sort((a, b) => {
    const speedA = stackCombatSpeed(a, catalog) ?? 0
    const speedB = stackCombatSpeed(b, catalog) ?? 0
    if (speedB !== speedA) {
      return speedB - speedA
    }
    return compareInitiativeTieBreak(a, b, segmentIndex)
  })
  const movableIds = new Set(movable.map((stack) => stack.id))
  let cursor = 0
  return segment.map((id, i) => {
    if (i === 0 && !currentActorInPool) {
      return id
    }
    if (!movableIds.has(id)) {
      return id
    }
    const isCurrent = currentActorInPool && i === 0
    const stack = byId.get(id)
    if (
      !stack ||
      !stackEligibleForMidRoundResort(stack, { isCurrentActor: isCurrent })
    ) {
      return id
    }
    const nextId = sorted[cursor]!.id
    cursor += 1
    return nextId
  })
}

/**
 * Re-sort every not-yet-acted stack from the current actor onward by live Speed
 * desc when eligible; ties keep prior order, then army slot. Prefix before the
 * current actor stays frozen.
 */
export function resortRemainingInitiative(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
): InitiativeResortResult {
  const actorIdx = battle.activeIndex
  if (actorIdx < 0 || actorIdx >= battle.order.length) {
    return { battle }
  }
  const byId = new Map(battle.stacks.map((stack) => [stack.id, stack]))
  const currentId = battle.order[actorIdx]!
  const currentStack = byId.get(currentId)
  const currentInPool =
    currentStack != null &&
    stackEligibleForMidRoundResort(currentStack, { isCurrentActor: true }) &&
    stackCombatSpeed(currentStack, catalog) != null
  const head = battle.order.slice(0, actorIdx)
  const tailSegment = battle.order.slice(actorIdx)
  if (tailSegment.length <= 1 && !currentInPool) {
    return { battle }
  }
  const nextTail = resortTailSegment(
    tailSegment,
    byId,
    catalog,
    currentInPool,
  )
  if (nextTail == null) {
    return { battle }
  }
  const nextOrder = [...head, ...nextTail]
  if (nextOrder.join('\0') === battle.order.join('\0')) {
    return { battle }
  }
  let nextActiveIndex = actorIdx
  let handover: InitiativeHandover | undefined
  if (currentInPool) {
    const idx = nextOrder.findIndex((id) => {
      const stack = byId.get(id)
      return stack != null && stack.qty > 0 && !stack.hasActedThisRound
    })
    if (idx >= 0) {
      nextActiveIndex = idx
    }
    const newActiveId = nextOrder[nextActiveIndex]
    if (newActiveId && newActiveId !== currentId) {
      handover = {
        newActiveStackId: newActiveId,
        previousActiveStackId: currentId,
      }
    }
  }
  return {
    battle: { ...battle, order: nextOrder, activeIndex: nextActiveIndex },
    handover,
  }
}

/** After any live speed change, re-sort the unacted tail once. */
export function resortBattleAfterCombatSpeedChange(
  before: CombatBattle,
  after: CombatBattle,
  catalog: ReferenceCatalog,
): InitiativeResortResult {
  if (combatSpeedChangedSides(before, after, catalog).length === 0) {
    return { battle: after }
  }
  return resortRemainingInitiative(after, catalog)
}

/** @deprecated Use resortBattleAfterCombatSpeedChange — kept for call-site clarity. */
export function resortRemainingInitiativeForSides(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  _sides?: readonly CombatSide[],
): CombatBattle {
  return resortRemainingInitiative(battle, catalog).battle
}

/**
 * Splice a newly summoned stack into the remaining (not-yet-acted) suffix
 * by live speed, descending. Prefix through the current actor is frozen.
 */
export function insertIntoRemainingInitiative(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  stackId: string,
): CombatBattle {
  const stack = battle.stacks.find((row) => row.id === stackId)
  if (!stack || stack.qty <= 0) {
    return battle
  }
  // Wall / Arcane Shield / other null-speed fixtures never join the queue.
  if (stackCombatSpeed(stack, catalog) == null) {
    return {
      ...battle,
      order: battle.order.filter((id) => id !== stackId),
    }
  }
  const speed = stackCombatSpeed(stack, catalog) ?? 0
  const actorIdx = Math.max(0, battle.activeIndex)
  const without = battle.order.filter((id) => id !== stackId)
  const prefix = without.slice(0, Math.min(actorIdx + 1, without.length))
  const suffix = without.slice(prefix.length)
  const byId = new Map(battle.stacks.map((row) => [row.id, row]))
  let insertAt = suffix.length
  for (let i = 0; i < suffix.length; i += 1) {
    const other = byId.get(suffix[i]!)
    const otherSpeed = other ? (stackCombatSpeed(other, catalog) ?? 0) : 0
    if (speed > otherSpeed) {
      insertAt = i
      break
    }
  }
  return {
    ...battle,
    order: [...prefix, ...suffix.slice(0, insertAt), stackId, ...suffix.slice(insertAt)],
  }
}

function tickEvasion(stack: CombatStack): CombatStack {
  const ev = stack.evasion
  if (!ev) {
    return stack
  }
  const left = ev.roundsLeft - 1
  if (left <= 0) {
    return { ...stack, evasion: undefined }
  }
  return { ...stack, evasion: { ...ev, roundsLeft: left } }
}

function tickDisarm(stack: CombatStack): CombatStack {
  const debuff = stack.disarm
  if (!debuff) {
    return stack
  }
  const left = debuff.roundsLeft - 1
  if (left <= 0) {
    return { ...stack, disarm: undefined }
  }
  return { ...stack, disarm: { ...debuff, roundsLeft: left } }
}

function tickFervor(stack: CombatStack): CombatStack {
  const buff = stack.fervor
  if (!buff) {
    return stack
  }
  const left = buff.roundsLeft - 1
  if (left <= 0) {
    return { ...stack, fervor: undefined }
  }
  return { ...stack, fervor: { ...buff, roundsLeft: left } }
}

function tickSpeedBoost(stack: CombatStack): CombatStack {
  const boost = stack.speedBoost
  if (!boost) {
    return stack
  }
  const left = boost.roundsLeft - 1
  if (left <= 0) {
    return { ...stack, speedBoost: undefined }
  }
  return { ...stack, speedBoost: { ...boost, roundsLeft: left } }
}

function tickSpeedLock(stack: CombatStack): CombatStack {
  const lock = stack.speedLock
  if (!lock) {
    return stack
  }
  const left = lock.roundsLeft - 1
  if (left <= 0) {
    return { ...stack, speedLock: undefined }
  }
  return { ...stack, speedLock: { ...lock, roundsLeft: left } }
}

function tickDefenseMult(stack: CombatStack): CombatStack {
  const buff = stack.defenseMult
  if (!buff) {
    return stack
  }
  const left = buff.roundsLeft - 1
  if (left <= 0) {
    return { ...stack, defenseMult: undefined }
  }
  return { ...stack, defenseMult: { ...buff, roundsLeft: left } }
}

function tickDefenseBonus(stack: CombatStack): CombatStack {
  const buff = stack.defenseBonus
  if (!buff) {
    return stack
  }
  const left = buff.roundsLeft - 1
  if (left <= 0) {
    return { ...stack, defenseBonus: undefined }
  }
  return { ...stack, defenseBonus: { ...buff, roundsLeft: left } }
}

function tickResistanceMult(stack: CombatStack): CombatStack {
  const buff = stack.resistanceMult
  if (!buff) {
    return stack
  }
  const left = buff.roundsLeft - 1
  if (left <= 0) {
    return { ...stack, resistanceMult: undefined }
  }
  return { ...stack, resistanceMult: { ...buff, roundsLeft: left } }
}

function tickResistanceBonus(stack: CombatStack): CombatStack {
  const buff = stack.resistanceBonus
  if (!buff) {
    return stack
  }
  const left = buff.roundsLeft - 1
  if (left <= 0) {
    return { ...stack, resistanceBonus: undefined }
  }
  return { ...stack, resistanceBonus: { ...buff, roundsLeft: left } }
}

function tickDefenseSet(stack: CombatStack): CombatStack {
  if (stack.defenseSetRoundsLeft == null) {
    return stack
  }
  const left = stack.defenseSetRoundsLeft - 1
  if (left <= 0) {
    return {
      ...stack,
      defenseSet: undefined,
      defenseSetRoundsLeft: undefined,
    }
  }
  return { ...stack, defenseSetRoundsLeft: left }
}

function tickResistanceSet(stack: CombatStack): CombatStack {
  if (stack.resistanceSetRoundsLeft == null) {
    return stack
  }
  const left = stack.resistanceSetRoundsLeft - 1
  if (left <= 0) {
    return {
      ...stack,
      resistanceSet: undefined,
      resistanceSetRoundsLeft: undefined,
    }
  }
  return { ...stack, resistanceSetRoundsLeft: left }
}

function tickDmgMult(stack: CombatStack): CombatStack {
  if (stack.dmgMultRoundsLeft == null) {
    return stack
  }
  const left = stack.dmgMultRoundsLeft - 1
  if (left <= 0) {
    return {
      ...stack,
      minDmgMult: undefined,
      maxDmgMult: undefined,
      dmgMultRoundsLeft: undefined,
    }
  }
  return { ...stack, dmgMultRoundsLeft: left }
}

function tickIgnoreTargetArmor(stack: CombatStack): CombatStack {
  if (stack.ignoreTargetArmorRoundsLeft == null) {
    return stack
  }
  const left = stack.ignoreTargetArmorRoundsLeft - 1
  if (left <= 0) {
    return {
      ...stack,
      ignoreTargetArmor: undefined,
      ignoreTargetArmorPhysicalOnly: undefined,
      ignoreTargetArmorRoundsLeft: undefined,
    }
  }
  return { ...stack, ignoreTargetArmorRoundsLeft: left }
}

function tickDefenseDiv(stack: CombatStack): CombatStack {
  const buff = stack.defenseDiv
  if (!buff) {
    return stack
  }
  const left = buff.roundsLeft - 1
  if (left <= 0) {
    return { ...stack, defenseDiv: undefined }
  }
  return { ...stack, defenseDiv: { ...buff, roundsLeft: left } }
}

function tickTimedDamagePct(stack: CombatStack): CombatStack {
  const buff = stack.timedDamagePct
  if (!buff) {
    return stack
  }
  const left = buff.roundsLeft - 1
  if (left <= 0) {
    return { ...stack, timedDamagePct: undefined }
  }
  return { ...stack, timedDamagePct: { ...buff, roundsLeft: left } }
}

function tickPreventsCritical(stack: CombatStack): CombatStack {
  if (stack.preventsCriticalRoundsLeft == null) {
    return stack
  }
  const left = stack.preventsCriticalRoundsLeft - 1
  if (left <= 0) {
    return { ...stack, preventsCriticalRoundsLeft: undefined }
  }
  return { ...stack, preventsCriticalRoundsLeft: left }
}

function tickDebuffImmunity(stack: CombatStack): CombatStack {
  if (stack.debuffImmunityRoundsLeft == null) {
    return stack
  }
  const left = stack.debuffImmunityRoundsLeft - 1
  if (left <= 0) {
    return { ...stack, debuffImmunityRoundsLeft: undefined }
  }
  return { ...stack, debuffImmunityRoundsLeft: left }
}

function tickDurationBuffs(stack: CombatStack): CombatStack {
  return tickDebuffImmunity(
    tickPreventsCritical(
      tickTimedDamagePct(
        tickDefenseDiv(
          tickIgnoreTargetArmor(
            tickDmgMult(
              tickResistanceSet(
                tickDefenseSet(
                  tickResistanceBonus(
                    tickDefenseBonus(
                      tickResistanceMult(
                        tickDefenseMult(
                          tickSpeedLock(
                            tickSpeedBoost(
                              tickFervor(tickDisarm(tickEvasion(stack))),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  )
}

export function startRound(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  random: () => number = Math.random,
  opts?: { skipDurationTicks?: boolean },
): CombatBattle {
  const skipTicks = opts?.skipDurationTicks === true
  const ticked = skipTicks
    ? { stacks: battle.stacks, lines: [] as string[] }
    : tickRoundConditions(battle.stacks, catalog, random)
  const newRound = battle.round + 1
  const stacks: CombatStack[] = ticked.stacks.map((stack) => {
    const reset: CombatStack = {
      ...stack,
      hasActedThisRound: false,
      extraTurnThisRound: false,
      extraTurnChanceChain: undefined,
      movedThisTurn: undefined,
      attackedThisTurn: undefined,
      turnStartHex: undefined,
      retaliationsLeft: retaliationCharges(unitById(catalog, stack.unitId)),
    }
    return skipTicks ? reset : tickDurationBuffs(reset)
  })
  const order = initiativeOrder(stacks, catalog, random)
  let groundEffects = battle.groundEffects ?? []
  if (!skipTicks && groundEffects.length > 0) {
    groundEffects = groundEffects
      .map((row) =>
        row.roundsLeft == null
          ? row
          : { ...row, roundsLeft: row.roundsLeft - 1 },
      )
      .filter((row) => row.roundsLeft == null || row.roundsLeft > 0)
  }
  const firstId = order[0]
  let roundBattle = {
    ...battle,
    round: newRound,
    stacks,
    order,
    activeIndex: 0,
  }
  const turnStartVanish = firstId
    ? expireVanishUntilOwnNextTurnAtTurnStart(roundBattle, firstId, catalog)
    : { battle: roundBattle, lines: [] as string[] }
  roundBattle = turnStartVanish.battle
  const turnStartBreak = firstId
    ? applyTurnStartConditionHooks(roundBattle, firstId, catalog, random)
    : { battle: roundBattle, lines: [] as string[] }
  const roundLog = [
    ...ticked.lines,
    ...turnStartVanish.lines,
    ...turnStartBreak.lines,
  ]
  return snapshotActiveTurnStartHex({
    ...turnStartBreak.battle,
    round: newRound,
    stacks: turnStartBreak.battle.stacks,
    order,
    activeIndex: 0,
    roundLog,
    groundEffects,
    roundUnitDeaths: {},
  })
}

/** Icon line + inspect labels for battle-long recurring heals (Brisk Renewal). */
export function stampStackRecurringHealIconTags(
  battle: CombatBattle,
  stack: CombatStack,
  catalog: ReferenceCatalog,
): CombatStack {
  if (isTerrainLosBlockerStack(stack, catalog)) {
    return stripTerrainLosBlockerEffects(stack, catalog)
  }
  let out = stack
  for (const entry of battle.recurringHeals ?? []) {
    const abilityId = entry.sourceAbilityId
    if (abilityId == null || entry.side !== stack.side || stack.qty <= 0) {
      continue
    }
    const row = catalog.ability.find((ability) => ability.id === abilityId)
    const label = row?.name?.trim()
    if (!label) {
      continue
    }
    if (out.effectSourceAbilityId?.[label] === abilityId) {
      continue
    }
    out = {
      ...out,
      effectSourceAbilityId: {
        ...out.effectSourceAbilityId,
        [label]: abilityId,
      },
    }
  }
  return out
}

/** End-of-round recurring heals (Brisk Renewal), then start the next round. */
function applyRecurringEndOfRoundHeals(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
): {
  battle: CombatBattle
  lines: string[]
  displayBundles: import('./combatDisplayEvent').HitDisplayBundle[]
  spellFxMoments: import('./spellFxMoments').SpellFxMoment[]
} {
  const entries = battle.recurringHeals ?? []
  if (entries.length === 0) {
    return { battle, lines: [], displayBundles: [], spellFxMoments: [] }
  }
  let stacks = battle.stacks
  const lines: string[] = []
  const displayBundles: import('./combatDisplayEvent').HitDisplayBundle[] = []
  const spellFxMoments: import('./spellFxMoments').SpellFxMoment[] = []
  for (const entry of entries) {
    const amount = Math.max(
      entry.healMin,
      Math.floor(entry.intel * (entry.healPctStat / 100)),
    )
    if (amount <= 0) {
      continue
    }
    for (const stack of stacks) {
      if (
        stack.side !== entry.side ||
        stack.qty <= 0 ||
        isHeroStack(stack) ||
        stack.indestructible ||
        isTerrainLosBlockerStack(stack, catalog)
      ) {
        continue
      }
      const full = stackMaxHealth(stack, catalog)
      if (stack.topHealth >= full) {
        continue
      }
      const healed = applyStackHeal(stack, amount, full)
      if (healed.healed <= 0) {
        continue
      }
      stacks = stacks.map((row) =>
        row.id === stack.id ? healed.stack : row,
      )
      const unit = unitById(catalog, stack.unitId)
      lines.push(
        `Brisk Renewal: ${stack.qty} ${unit?.name ?? 'unit'} healed ${healed.healed}.`,
      )
      const bundle = healStackBundle(healed.stack, healed.healed)
      displayBundles.push(bundle)
      pushSpellFxMoment(
        spellFxMoments,
        catalog,
        BRISK_RENEWAL_ABILITY_ID,
        'tick',
        {
          healed: [stack.id],
          targets: [stack.id],
        },
        { syncStackId: stack.id, bundles: [bundle] },
      )
    }
  }
  return {
    battle: { ...battle, stacks },
    lines,
    displayBundles,
    spellFxMoments,
  }
}

export function advanceTurn(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  random: () => number = Math.random,
  opts?: {
    tiles?: CombatTile[]
    heroes?: CombatHeroes
  },
): CombatBattle {
  const rallyId = battle.rallyEndAfterStackId
  if (rallyId) {
    const rallyStack = battle.stacks.find((row) => row.id === rallyId)
    if (rallyStack != null && rallyStack.hasActedThisRound) {
      const skipTicks = battle.rallySkipDurationTicks === true
      const cleared: CombatBattle = {
        ...battle,
        rallyEndAfterStackId: undefined,
        rallySkipDurationTicks: undefined,
      }
      const ended = forceEndRound(cleared, catalog, random, {
        skipDurationTicks: skipTicks,
        tiles: opts?.tiles,
        heroes: opts?.heroes,
      })
      return {
        ...ended,
        roundLog: [
          'Rally: round ended, turn order restarts',
          ...(ended.roundLog ?? []),
        ],
      }
    }
  }
  const next = battle.order.findIndex((id) => {
    const stack = battle.stacks.find((row) => row.id === id)
    return stack != null && !stack.hasActedThisRound
  })
  if (next < 0) {
    return forceEndRound(battle, catalog, random, {
      skipDurationTicks: false,
      tiles: opts?.tiles,
      heroes: opts?.heroes,
    })
  }
  const stackId = battle.order[next]
  const turnStartVanish = stackId
    ? expireVanishUntilOwnNextTurnAtTurnStart(battle, stackId, catalog)
    : { battle, lines: [] as string[] }
  const turnStartBreak = stackId
    ? applyTurnStartConditionHooks(
        turnStartVanish.battle,
        stackId,
        catalog,
        random,
      )
    : { battle: turnStartVanish.battle, lines: [] as string[] }
  return snapshotActiveTurnStartHex({
    ...turnStartBreak.battle,
    activeIndex: next,
    roundLog: [...turnStartVanish.lines, ...turnStartBreak.lines],
  })
}

/** Jump straight to the next round (Rally). Optionally skip duration ticks. */
export function forceEndRound(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  random: () => number = Math.random,
  opts?: {
    skipDurationTicks?: boolean
    tiles?: CombatTile[]
    heroes?: CombatHeroes
  },
): CombatBattle {
  const healed = applyRecurringEndOfRoundHeals(battle, catalog)
  const temple = applyTempleEndOfRoundPassives(
    healed.battle,
    catalog,
    opts?.heroes,
  )
  const nature = applyShamanEndOfRoundNatureHeals(
    temple.battle,
    catalog,
    opts?.heroes,
  )
  const grown =
    opts?.tiles && opts.tiles.length > 0
      ? tickShadowGrowth(
          nature.battle,
          catalog,
          opts.heroes,
          opts.tiles,
          random,
        )
      : { battle: nature.battle, lines: [] as string[] }
  const started = startRound(grown.battle, catalog, random, {
    skipDurationTicks: opts?.skipDurationTicks,
  })
  const fuse =
    opts?.tiles && opts.tiles.length > 0
      ? detonateFusedUnitTrapsAtRound(
          started,
          catalog,
          opts.tiles,
          opts?.heroes,
          started.round,
          random,
        )
      : { battle: started, lines: [] as string[], hitKeys: [] as string[] }
  const roundStarted = fuse.battle
  // Shaman: +totem_spawn_per_round at the start of each new round (battle-start
  // fill is handled separately with fillToCap in CombatScreen).
  const totems =
    opts?.tiles && opts.tiles.length > 0
      ? applyShamanBattleStartTotems(
          roundStarted,
          catalog,
          opts.tiles,
          { atk: opts.heroes?.atk, def: opts.heroes?.def },
          random,
        )
      : { battle: roundStarted, lines: [] as string[] }
  const prefix = [
    ...healed.lines,
    ...temple.lines,
    ...nature.lines,
    ...grown.lines,
    ...fuse.lines,
    ...totems.lines,
  ]
  const hitKeys = [...(temple.hitKeys ?? []), ...fuse.hitKeys]
  const healKeys = [
    ...(temple.healKeys ?? []),
    ...(nature.healKeys ?? []),
  ]
  const roundDisplayBundles =
    healed.displayBundles.length > 0 ? healed.displayBundles : undefined
  const roundSpellFxMoments =
    healed.spellFxMoments.length > 0 ? healed.spellFxMoments : undefined
  if (
    prefix.length === 0 &&
    hitKeys.length === 0 &&
    healKeys.length === 0 &&
    !roundDisplayBundles &&
    !roundSpellFxMoments
  ) {
    return totems.battle
  }
  return {
    ...totems.battle,
    roundLog: [...prefix, ...(totems.battle.roundLog ?? [])],
    ...(roundDisplayBundles ? { roundDisplayBundles } : {}),
    ...(roundSpellFxMoments ? { roundSpellFxMoments } : {}),
    roundHitKeys: hitKeys.length > 0 ? hitKeys : undefined,
    roundHealKeys: healKeys.length > 0 ? healKeys : undefined,
  }
}

export type SiegeSetup = {
  townId: string
  wallHexes: { q: number; r: number }[]
  catapult: { q: number; r: number } | null
  drawbridge?: { q: number; r: number } | null
  drawbridgeMoat?: { q: number; r: number } | null
}

function makeHeroStack(
  hero: Hero,
  side: CombatSide,
  pos: { q: number; r: number },
): CombatStack {
  return {
    id: `combat-${side}-hero`,
    side,
    slot: -1,
    unitId: 0,
    qty: 1,
    topHealth: 1,
    startingQty: 1,
    q: pos.q,
    r: pos.r,
    startHex: { q: pos.q, r: pos.r },
    hasActedThisRound: false,
    retaliationsLeft: 0,
    indestructible: true,
    heroId: hero.id,
  }
}

export function createBattle(
  session: GameSession,
  catalog: ReferenceCatalog,
  attackerHeroId: string,
  defenderHeroId: string | null,
  starts: SlotStart[],
  random: () => number = Math.random,
  siege?: SiegeSetup | null,
  heroStarts?: { atk?: { q: number; r: number }; def?: { q: number; r: number } },
  defenderMobId?: string | null,
): CombatBattle {
  const attacker = session.heroes.find((hero) => hero.id === attackerHeroId)
  const defender = defenderHeroId
    ? session.heroes.find((hero) => hero.id === defenderHeroId)
    : undefined
  const town = siege
    ? session.towns.find((row) => row.id === siege.townId)
    : undefined
  const mob = defenderMobId
    ? session.mobs.find((row) => row.id === defenderMobId)
    : undefined
  const portraits: CombatStack[] = []
  if (attacker && heroStarts?.atk) {
    portraits.push(makeHeroStack(attacker, 'atk', heroStarts.atk))
  }
  if (defender && heroStarts?.def) {
    portraits.push(makeHeroStack(defender, 'def', heroStarts.def))
  }
  const atk = stacksForSide(
    session,
    catalog,
    attacker?.army.slots_1_to_6,
    'atk',
    starts,
  )
  const defSlots = siege && town
    ? siegeDefenderSlots(session, town, attackerHeroId)
    : (mob?.slots_1_to_6 ?? defender?.army.slots_1_to_6)
  const def = stacksForSide(
    session,
    catalog,
    defSlots,
    'def',
    starts,
  )
  const extra = siege
    ? siegeStructureStacks(
        session,
        catalog,
        siege.townId,
        siege.wallHexes,
        siege.catapult,
      )
    : []
  const stacksRaw = [...portraits, ...atk, ...def, ...extra].map((stack) => ({
    ...stack,
    startingQty: stack.qty,
    startHex: stack.startHex ?? { q: stack.q, r: stack.r },
  }))
  const armyTownCounts = freezeArmyTownCounts(stacksRaw, catalog)
  const stacks = stripTerrainLosBlockerEffectsOnStacks(
    applyBattleStartArmyPassives(
      stacksRaw,
      catalog,
      { atk: attacker, def: defender },
      armyTownCounts,
    ),
    catalog,
  )
  const gate =
    siege?.drawbridge && siege.drawbridgeMoat
      ? {
          q: siege.drawbridge.q,
          r: siege.drawbridge.r,
          moatQ: siege.drawbridgeMoat.q,
          moatR: siege.drawbridgeMoat.r,
        }
      : null
  return startRound(
    {
      round: 0,
      stacks,
      order: [],
      activeIndex: 0,
      attackerPlayer: playerNumber(attacker),
      defenderPlayer: defender
        ? playerNumber(defender)
        : slotFromPlayerId(town?.player_id ?? '') ?? (mob ? 2 : 1),
      siegeGate: gate,
      unitDeaths: {},
      roundUnitDeaths: {},
      tombstones: [],
      groundEffects: [],
      armyTagCounts: freezeArmyTagCounts(stacks, catalog, [HUMANOID_TAG]),
      armyTownCounts,
    },
    catalog,
    random,
  )
}

export function activeStack(battle: CombatBattle): CombatStack | null {
  const id = battle.order[battle.activeIndex]
  if (!id) {
    return null
  }
  return battle.stacks.find((stack) => stack.id === id) ?? null
}

/** Turn scheduling: active, living, and has not spent this round yet. */
export function stackMayTakeTurn(
  battle: CombatBattle,
  stackId: string,
): CombatStack | null {
  const active = activeStack(battle)
  if (!active || active.id !== stackId || active.qty <= 0) {
    return null
  }
  if (active.hasActedThisRound) {
    return null
  }
  return active
}

export function moveStack(
  battle: CombatBattle,
  stackId: string,
  q: number,
  r: number,
): CombatBattle {
  const target = battle.stacks.find((stack) => stack.id === stackId)
  if (isHeroStack(target)) {
    return battle
  }
  return {
    ...battle,
    stacks: battle.stacks.map((stack) => {
      if (stack.id !== stackId) {
        return stack
      }
      const moved = stack.q !== q || stack.r !== r
      return {
        ...stack,
        q,
        r,
        ...(moved ? { movedThisTurn: true } : {}),
      }
    }),
  }
}

export function endStackTurn(
  battle: CombatBattle,
  stackId: string,
  wasteExtraTurn = false,
  catalog?: ReferenceCatalog,
): {
  battle: CombatBattle
  lines: string[]
  displayBundles?: import('./combatDisplayEvent').HitDisplayBundle[]
} {
  let lines: string[] = []
  if (catalog) {
    const vanished = tryVanishOnMoveNoAttack(battle, stackId, catalog)
    battle = vanished.battle
    lines = vanished.lines
  }
  const current = battle.stacks.find((stack) => stack.id === stackId)
  const grantExtra = !wasteExtraTurn && current?.extraTurnThisRound === true
  const condLines: string[] = []
  let turnEndStacks = battle.stacks
  turnEndStacks = battle.stacks.map((stack) => {
    if (stack.id !== stackId) {
      return stack
    }
    let row = stack
    if (catalog && row.qty > 0) {
      const ticked = tickTurnEndConditions(row, catalog)
      row = ticked.stack
      condLines.push(...ticked.lines)
    }
    const spent = consumeTurnUses(row)
    const cleared = {
      ...spent,
      movedThisTurn: undefined,
      attackedThisTurn: undefined,
    }
    if (grantExtra) {
      return resumeConditionRoundTicks({
        ...cleared,
        hasActedThisRound: false,
        extraTurnThisRound: false,
      })
    }
    return {
      ...cleared,
      hasActedThisRound: true,
      extraTurnThisRound: false,
    }
  })
  return {
    battle: {
      ...battle,
      stacks: turnEndStacks,
    },
    lines: [...lines, ...condLines],
  }
}

/** Hard stop so STR×pct ≈ 100% cannot hang the engine. */
export const FERVOR_CHAIN_SAFETY = 32

export function rollFervorChain(
  stack: CombatStack | null | undefined,
  random: () => number = Math.random,
): boolean {
  return tryFervorChain(stack, random).triggered
}

/** Fervor roll with chance% for battle-log formatting. */
export function tryFervorChain(
  stack: CombatStack | null | undefined,
  random: () => number = Math.random,
): { triggered: boolean; chancePct: number } {
  const buff = stack?.fervor
  const chancePct = buff?.chancePct ?? 0
  if (!buff || buff.roundsLeft <= 0 || chancePct <= 0) {
    return { triggered: false, chancePct }
  }
  if ((buff.streak ?? 0) >= FERVOR_CHAIN_SAFETY) {
    return { triggered: false, chancePct }
  }
  return { triggered: random() * 100 < chancePct, chancePct }
}

/** After a completed turn, Fervor lets the stack act again immediately. */
export function grantFervorExtraTurn(
  battle: CombatBattle,
  stackId: string,
): CombatBattle {
  const next: CombatBattle = {
    ...battle,
    stacks: battle.stacks.map((row) => {
      if (row.id !== stackId) {
        return row
      }
      const buff = row.fervor
      return resumeConditionRoundTicks({
        ...row,
        hasActedThisRound: false,
        movedThisTurn: undefined,
        attackedThisTurn: undefined,
        fervor: buff
          ? { ...buff, streak: (buff.streak ?? 0) + 1 }
          : undefined,
      })
    }),
  }
  return snapshotTurnStartHex(next, stackId)
}

export function clearFervorStreak(
  battle: CombatBattle,
  stackId: string,
): CombatBattle {
  return {
    ...battle,
    stacks: battle.stacks.map((row) => {
      if (row.id !== stackId || !row.fervor || row.fervor.streak == null) {
        return row
      }
      return { ...row, fervor: { ...row.fervor, streak: 0 } }
    }),
  }
}

function consumeTurnUses(stack: CombatStack): CombatStack {
  return consumeChargeRush(consumeSpeedUse(stack))
}

function consumeSpeedUse(stack: CombatStack): CombatStack {
  const burst = stack.speedUses
  if (!burst) {
    return stack
  }
  const left = burst.usesLeft - 1
  if (left <= 0) {
    return { ...stack, speedUses: undefined }
  }
  return { ...stack, speedUses: { amount: burst.amount, usesLeft: left } }
}

function consumeChargeRush(stack: CombatStack): CombatStack {
  const rush = stack.chargeRush
  if (!rush) {
    return stack
  }
  const left = rush.usesLeft - 1
  if (left <= 0) {
    return { ...stack, chargeRush: undefined }
  }
  return { ...stack, chargeRush: { ...rush, usesLeft: left } }
}

export function applyMove(
  battle: CombatBattle,
  stackId: string,
  q: number,
  r: number,
  catalog?: ReferenceCatalog,
): CombatBattle {
  return endStackTurn(moveStack(battle, stackId, q, r), stackId, false, catalog)
    .battle
}
