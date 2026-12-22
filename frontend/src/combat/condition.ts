import type { Axial } from '../hex/hero'
import { hexDistance } from '../hex/pathfinding'
import type { ReferenceCatalog } from '../town/catalog'
import {
  conditionName,
  unitAttackShape,
  unitById,
  unitHasTag,
  unitIsStationary,
} from '../town/catalog'
import type { CombatBattle, CombatStack, CombatTile } from './battle'
import { isHeroStack, stackMoveSpeed, stackDefense, stackResistance, scaleBySignedPct } from './battle'
import { chanceRollLog, rollChancePct } from './combatLog'
import { polymorphBreakChancePct } from './abilityStatMath'
import {
  fctConditionLine,
  fctResistedConditionLine,
  type FctLine,
} from './combatDisplayEvent'
import {
  combatReachable,
  footprintSpecFor,
  hexKey,
  landingOccupiedForMover,
  moveKindForUnit,
  occupiedForMover,
  stopOnlyForMover,
} from './movement'
import { isCreatureArmyUnit, openBridgeMoatKeys, isUntargetableStack } from './siege'
import { isTerrainLosBlockerStack } from './terrainLosBlocker'
import { tombstoneOccupancyBodies } from './tombstone'

export const FEAR_CONDITION_ID = 1
export const STUN_CONDITION_ID = 2
export const CONFUSE_CONDITION_ID = 3
export const SILENCE_CONDITION_ID = 4
export const BLIND_CONDITION_ID = 5
export const TAUNT_CONDITION_ID = 6
/** Self-taunt / Intimidate — bait on afflicted stack (catalog id 11 when seeded). */
export const INTIMIDATE_CONDITION_ID = 11
export const VANISH_CONDITION_ID = 9
/** BR S7-4: Slow — Speed −33% while active (duration from source ability). */
export const SLOW_CONDITION_ID = 12
/** BR G14-7: Polymorph — harmless transform; catalog `condition.id` is 7 when seeded. */
export const POLYMORPH_CONDITION_ID = 7
/** Blind: attacks from the afflicted stack miss this often. */
export const BLIND_MISS_PCT = 50

/** Flat Speed reduction while Slow is active (not stat-scaled). */
export const SLOW_SPEED_REDUCTION_PCT = 33

export type ConditionExtra = {
  /** Duration ticks down at the end of this stack's own turn (hero + unit inflicts). */
  roundTick?: boolean
  /**
   * Inflicted after this stack already acted this round — no turn-end ticks until
   * its next activation (turn start, Fervor, extra turn).
   */
  roundTickPausedUntilNextActivation?: boolean
  /** Vanish from vanish_on_move_no_attack: cleared when this stack's turn begins. */
  untilOwnNextTurn?: boolean
  /** Decrement duration once per hit taken (Taunt), not per round. */
  hitTick?: boolean
  breaksOnDamage?: boolean
  breakChancePctStat?: number
}

export type InflictSpec = {
  conditionId: number
  resistStat: 'resistance' | 'defense' | null
  duration: number
  requiredTag?: number | null
  extra?: ConditionExtra
}

export function conditionRemaining(
  stack: CombatStack,
  conditionId: number,
): number {
  const map = stack.conditions
  if (!map) {
    return 0
  }
  const direct = map[conditionId]
  if (direct != null) {
    return direct
  }
  const keyed = (map as Record<string, number | undefined>)[String(conditionId)]
  return keyed ?? 0
}

export function fearConditionId(catalog: ReferenceCatalog): number {
  const named = catalog.condition.find(
    (row) => row.value.trim().toLowerCase() === 'fear',
  )
  return named?.id ?? FEAR_CONDITION_ID
}

export function isFeared(
  stack: CombatStack,
  catalog?: ReferenceCatalog,
): boolean {
  const id = catalog ? fearConditionId(catalog) : FEAR_CONDITION_ID
  return conditionRemaining(stack, id) > 0
}

export function stunConditionId(catalog: ReferenceCatalog): number {
  const named = catalog.condition.find(
    (row) => row.value.trim().toLowerCase() === 'stun',
  )
  return named?.id ?? STUN_CONDITION_ID
}

export function isStunned(
  stack: CombatStack,
  catalog?: ReferenceCatalog,
): boolean {
  const id = catalog ? stunConditionId(catalog) : STUN_CONDITION_ID
  return conditionRemaining(stack, id) > 0
}

export function slowConditionId(catalog: ReferenceCatalog): number {
  const named = catalog.condition.find(
    (row) => row.value.trim().toLowerCase() === 'slow',
  )
  return named?.id ?? SLOW_CONDITION_ID
}

/** Slow: effective Speed reduced by SLOW_SPEED_REDUCTION_PCT while active. */
export function isSlowed(
  stack: CombatStack,
  catalog?: ReferenceCatalog,
): boolean {
  const id = catalog ? slowConditionId(catalog) : SLOW_CONDITION_ID
  return conditionRemaining(stack, id) > 0
}

export function confuseConditionId(catalog: ReferenceCatalog): number {
  const named = catalog.condition.find(
    (row) => row.value.trim().toLowerCase() === 'confuse',
  )
  return named?.id ?? CONFUSE_CONDITION_ID
}

/** Confuse: next action is a forced attack on the nearest unit (any side). */
export function isConfused(
  stack: CombatStack,
  catalog?: ReferenceCatalog,
): boolean {
  const id = catalog ? confuseConditionId(catalog) : CONFUSE_CONDITION_ID
  return conditionRemaining(stack, id) > 0
}

export function silenceConditionId(catalog: ReferenceCatalog): number {
  const named = catalog.condition.find(
    (row) => row.value.trim().toLowerCase() === 'silence',
  )
  return named?.id ?? SILENCE_CONDITION_ID
}

/**
 * Silence condition (and legacy stack.silenced flag). Blocks Magic-type unit
 * attacks (and magic retaliation); Physical attacks and movement still work.
 */
export function isSilenced(
  stack: CombatStack,
  catalog?: ReferenceCatalog,
): boolean {
  if (stack.silenced === true) {
    return true
  }
  const id = catalog ? silenceConditionId(catalog) : SILENCE_CONDITION_ID
  return conditionRemaining(stack, id) > 0
}

/**
 * Silence blocks this stack's unit attacks. Default (and
 * `silence_blocks_magic_attack_only: true`): Magic dmg only. When the flag is
 * explicitly false on the silenced unit, all attacks are blocked (legacy).
 */
export function isMagicAttackSilenced(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): boolean {
  if (!isSilenced(stack, catalog)) {
    return false
  }
  const unit = unitById(catalog, stack.unitId)
  const spec = unitAttackShape(unit)
  if (spec.silenceBlocksMagicAttackOnly === false) {
    return true
  }
  return (unit?.dmg_type ?? '').trim().toLowerCase() === 'magic'
}

export function disarmConditionId(catalog: ReferenceCatalog): number {
  const named = catalog.condition.find(
    (row) => row.value.trim().toLowerCase() === 'disarm',
  )
  return named?.id ?? 0
}

/** Disarm condition — blocks Physical unit attacks (and physical retaliation). */
export function isDisarmed(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): boolean {
  const id = disarmConditionId(catalog)
  return id > 0 && conditionRemaining(stack, id) > 0
}

function unitDealsMagicDamage(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): boolean {
  const unit = unitById(catalog, stack.unitId)
  return (unit?.dmg_type ?? '').trim().toLowerCase() === 'magic'
}

/**
 * True when this stack cannot fire its unit attack because of Disarm.
 * The Disarm condition and the Disarm debuff (min-damage mark) both block:
 * Physical-only disarm blocks non-Magic attacks; a full disarm blocks every attack.
 */
export function isPhysicalAttackDisarmed(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): boolean {
  if (isDisarmed(stack, catalog) && !unitDealsMagicDamage(stack, catalog)) {
    return true
  }
  const debuff = stack.disarm
  if (debuff == null || debuff.roundsLeft <= 0) {
    return false
  }
  if (debuff.physicalOnly) {
    return !unitDealsMagicDamage(stack, catalog)
  }
  return true
}

/** Unit attack blocked by Silence (magic) or Disarm (physical). */
export function isUnitAttackBlocked(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): boolean {
  return (
    isMagicAttackSilenced(stack, catalog) ||
    isPhysicalAttackDisarmed(stack, catalog)
  )
}

export function unitAttackBlockHoverLabel(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): 'Silenced' | 'Disarmed' | null {
  if (isMagicAttackSilenced(stack, catalog)) {
    return 'Silenced'
  }
  if (isPhysicalAttackDisarmed(stack, catalog)) {
    return 'Disarmed'
  }
  return null
}

export function unitAttackBlockLogLine(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): string | null {
  const name = unitById(catalog, stack.unitId)?.name ?? 'Unknown'
  if (isMagicAttackSilenced(stack, catalog)) {
    return `${stack.qty} ${name} are silenced and cannot use Magic attacks.`
  }
  if (isPhysicalAttackDisarmed(stack, catalog)) {
    return `${stack.qty} ${name} are disarmed and cannot use Physical attacks.`
  }
  return null
}

export function vanishConditionId(catalog: ReferenceCatalog): number {
  const named = catalog.condition.find(
    (row) => row.value.trim().toLowerCase() === 'vanish',
  )
  return named?.id ?? VANISH_CONDITION_ID
}

/** Vanish: blocks direct single-target selection; AOE still hits. */
export function isVanished(
  stack: CombatStack,
  catalog?: ReferenceCatalog,
): boolean {
  const id = catalog ? vanishConditionId(catalog) : VANISH_CONDITION_ID
  return conditionRemaining(stack, id) > 0
}

export function blindConditionId(catalog: ReferenceCatalog): number {
  const named = catalog.condition.find(
    (row) => row.value.trim().toLowerCase() === 'blind',
  )
  return named?.id ?? BLIND_CONDITION_ID
}

/** Blind: afflicted stack's outgoing attacks have a miss chance. */
export function isBlinded(
  stack: CombatStack,
  catalog?: ReferenceCatalog,
): boolean {
  const id = catalog ? blindConditionId(catalog) : BLIND_CONDITION_ID
  return conditionRemaining(stack, id) > 0
}

export function tauntConditionId(catalog: ReferenceCatalog): number {
  const named = catalog.condition.find(
    (row) => row.value.trim().toLowerCase() === 'taunt',
  )
  return named?.id ?? TAUNT_CONDITION_ID
}

export function intimidateConditionId(catalog: ReferenceCatalog): number {
  const named = catalog.condition.find(
    (row) => row.value.trim().toLowerCase() === 'intimidate',
  )
  return named?.id ?? INTIMIDATE_CONDITION_ID
}

/** True while this stack is attack bait (Taunt or Intimidate on the stack). */
export function isTaunting(
  stack: CombatStack,
  catalog?: ReferenceCatalog,
): boolean {
  if (!catalog) {
    return (
      conditionRemaining(stack, TAUNT_CONDITION_ID) > 0 ||
      conditionRemaining(stack, INTIMIDATE_CONDITION_ID) > 0
    )
  }
  const tauntId = tauntConditionId(catalog)
  const intimidateId = intimidateConditionId(catalog)
  return (
    (tauntId > 0 && conditionRemaining(stack, tauntId) > 0) ||
    (intimidateId > 0 && conditionRemaining(stack, intimidateId) > 0)
  )
}

/**
 * Living taunting stack among `candidates` (usually the deciding unit's
 * enemies). Null if none — normal targeting applies.
 */
export function findTauntingStack(
  candidates: readonly CombatStack[],
  catalog: ReferenceCatalog,
): CombatStack | null {
  for (const row of candidates) {
    if (row.qty > 0 && isTaunting(row, catalog)) {
      return row
    }
  }
  return null
}

/** True when Taunt/Intimidate bait forces this enemy target off-limits. */
export function attackBlockedByTauntBait(
  attacker: CombatStack,
  target: CombatStack,
  battle: CombatBattle,
  catalog: ReferenceCatalog,
): boolean {
  if (target.side === attacker.side) {
    return false
  }
  const bait = findTauntingStack(
    battle.stacks.filter((row) => row.qty > 0 && row.side !== attacker.side),
    catalog,
  )
  return bait != null && target.id !== bait.id
}

export function polymorphConditionId(catalog: ReferenceCatalog): number {
  const named = catalog.condition.find(
    (row) => row.value.trim().toLowerCase() === 'polymorph',
  )
  if (named) {
    return named.id
  }
  const byId = catalog.condition.find((row) => row.id === POLYMORPH_CONDITION_ID)
  if (byId) {
    return POLYMORPH_CONDITION_ID
  }
  return POLYMORPH_CONDITION_ID
}

export function isPolymorphed(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): boolean {
  const id = polymorphConditionId(catalog)
  if (id > 0 && conditionRemaining(stack, id) > 0) {
    return true
  }
  for (const [rawId, left] of Object.entries(stack.conditions ?? {})) {
    if ((left ?? 0) <= 0) {
      continue
    }
    const conditionId = Number(rawId)
    if (!Number.isInteger(conditionId)) {
      continue
    }
    if (conditionName(catalog, conditionId).trim().toLowerCase() === 'polymorph') {
      return true
    }
  }
  return false
}

export function polymorphConditionName(catalog: ReferenceCatalog): string {
  const id = polymorphConditionId(catalog)
  if (id > 0) {
    return conditionName(catalog, id)
  }
  return 'Polymorph'
}

export function applyConsumedCondition(
  battle: CombatBattle,
  stackId: string,
  conditionId: number,
): CombatBattle {
  return {
    ...battle,
    stacks: battle.stacks.map((row) =>
      row.id === stackId ? consumeCondition(row, conditionId) : row,
    ),
  }
}

export function clearCondition(
  stack: CombatStack,
  conditionId: number,
  _catalog?: ReferenceCatalog | null,
): CombatStack {
  const conditions = { ...(stack.conditions ?? {}) }
  delete conditions[conditionId]
  const conditionExtra = { ...(stack.conditionExtra ?? {}) }
  delete conditionExtra[conditionId]
  return { ...stack, conditions, conditionExtra }
}

/** Beneficial conditions Cleanse / Mass Dispel leave alone. */
const POSITIVE_CONDITION_NAMES = new Set([
  'immunity',
  'vanish',
  'hyper focus',
])

export function isNegativeCondition(
  catalog: ReferenceCatalog,
  conditionId: number,
): boolean {
  const name = conditionName(catalog, conditionId).trim().toLowerCase()
  return name.length > 0 && !POSITIVE_CONDITION_NAMES.has(name)
}

export function hasNegativeCondition(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): boolean {
  for (const [rawId, left] of Object.entries(stack.conditions ?? {})) {
    if ((left ?? 0) <= 0) {
      continue
    }
    const id = Number(rawId)
    if (Number.isInteger(id) && isNegativeCondition(catalog, id)) {
      return true
    }
  }
  return false
}

/** Strip every active negative condition; returns cleared labels. */
export function clearNegativeConditions(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): { stack: CombatStack; cleared: string[] } {
  const cleared: string[] = []
  let next = stack
  for (const [rawId, left] of Object.entries(stack.conditions ?? {})) {
    if ((left ?? 0) <= 0) {
      continue
    }
    const id = Number(rawId)
    if (!Number.isInteger(id) || !isNegativeCondition(catalog, id)) {
      continue
    }
    cleared.push(conditionName(catalog, id))
    next = clearCondition(next, id, catalog)
  }
  return { stack: next, cleared }
}

export function consumeCondition(
  stack: CombatStack,
  conditionId: number,
  catalog?: ReferenceCatalog | null,
): CombatStack {
  const left = conditionRemaining(stack, conditionId) - 1
  if (left <= 0) {
    return clearCondition(stack, conditionId, catalog)
  }
  return {
    ...stack,
    conditions: { ...(stack.conditions ?? {}), [conditionId]: left },
  }
}

export function liveResistance(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  stat: 'resistance' | 'defense',
): number {
  const base =
    stat === 'defense'
      ? stackDefense(stack, catalog)
      : stackResistance(stack, catalog)
  const pct =
    stat === 'defense'
      ? (stack.mitigationPct?.defense ?? 0)
      : (stack.mitigationPct?.resistance ?? 0)
  if (!pct) {
    return Math.max(0, base)
  }
  return scaleBySignedPct(base, pct)
}

function canReceiveCondition(
  target: CombatStack,
  catalog: ReferenceCatalog,
  requiredTag?: number | null,
): boolean {
  if (
    target.indestructible ||
    isHeroStack(target) ||
    isTerrainLosBlockerStack(target, catalog) ||
    !isCreatureArmyUnit(unitById(catalog, target.unitId))
  ) {
    return false
  }
  if (requiredTag != null && requiredTag > 0) {
    return unitHasTag(unitById(catalog, target.unitId), requiredTag)
  }
  return true
}

function normalizeInflictConditionExtra(spec: InflictSpec): ConditionExtra {
  const merged: ConditionExtra = { ...(spec.extra ?? {}) }
  if (merged.hitTick) {
    merged.roundTick = undefined
    return merged
  }
  if (!merged.untilOwnNextTurn && Math.max(1, spec.duration) > 0) {
    merged.roundTick = true
  }
  return merged
}

/** AI / preview: would a new condition attempt do anything (not immune, not already active)? */
export function conditionInflictWouldBeUseful(
  target: CombatStack,
  catalog: ReferenceCatalog,
  conditionId: number,
  requiredTag?: number | null,
): boolean {
  if (conditionId <= 0 || !canReceiveCondition(target, catalog, requiredTag)) {
    return false
  }
  if (conditionRemaining(target, conditionId) > 0) {
    return false
  }
  if ((target.conditionImmunityUsesLeft ?? 0) > 0) {
    return false
  }
  if ((target.debuffImmunityRoundsLeft ?? 0) > 0) {
    return false
  }
  return true
}

export function tryInflictSpec(
  target: CombatStack,
  catalog: ReferenceCatalog,
  spec: InflictSpec,
  random: () => number = Math.random,
): { stack: CombatStack; lines: string[]; fctLines: FctLine[] } {
  if (spec.conditionId <= 0 || !canReceiveCondition(target, catalog, spec.requiredTag)) {
    return { stack: target, lines: [], fctLines: [] }
  }
  const name = unitById(catalog, target.unitId)?.name ?? 'Unknown'
  const label = conditionName(catalog, spec.conditionId)
  // Hyper Focus: block any condition once, then consume the buff.
  const focusLeft = target.conditionImmunityUsesLeft ?? 0
  if (focusLeft > 0) {
    const left = focusLeft - 1
    return {
      stack: {
        ...target,
        conditionImmunityUsesLeft: left > 0 ? left : undefined,
      },
      lines: [
        `${target.qty} ${name} shrug off ${label} (Hyper Focus${left > 0 ? ` — ${left} left` : ''}).`,
      ],
      fctLines: [],
    }
  }
  // Iron Will: round-based immunity to conditions (does not consume on block).
  if ((target.debuffImmunityRoundsLeft ?? 0) > 0) {
    return {
      stack: target,
      lines: [
        `${target.qty} ${name} shrug off ${label} (Iron Will).`,
      ],
      fctLines: [],
    }
  }
  if (spec.resistStat) {
    const chance = Math.min(100, liveResistance(target, catalog, spec.resistStat))
    if (Math.floor(random() * 100) < chance) {
      return {
        stack: target,
        lines: [
          `${target.qty} ${name}: ${chance}% ${spec.resistStat} vs ${label} — resisted!`,
        ],
        fctLines: [fctResistedConditionLine(catalog, spec.conditionId)],
      }
    }
  }
  const duration = Math.max(1, spec.duration)
  let next: CombatStack = {
    ...target,
    conditions: { ...(target.conditions ?? {}), [spec.conditionId]: duration },
  }
  const extra = normalizeInflictConditionExtra(spec)
  if (extra.roundTick && target.hasActedThisRound === true) {
    extra.roundTickPausedUntilNextActivation = true
  }
  next = {
    ...next,
    conditionExtra: {
      ...(target.conditionExtra ?? {}),
      [spec.conditionId]: extra,
    },
  }
  const turnLabel = duration === 1 ? '1 turn' : `${duration} turns`
  return {
    stack: next,
    lines: [`${target.qty} ${name} are afflicted with ${label} (${turnLabel}).`],
    fctLines: [fctConditionLine(catalog, spec.conditionId)],
  }
}

/** Hero-spell parity for unit on-hit conditions (turn-end tick + optional break keys). */
export function conditionExtraFromAttackAbilities(
  abilities: ReturnType<typeof unitAttackShape>,
): ConditionExtra {
  const extra: ConditionExtra = { roundTick: true }
  if (abilities.breaksOnDamage) {
    extra.breaksOnDamage = true
  }
  if (abilities.breakChancePctStat != null) {
    extra.breakChancePctStat = abilities.breakChancePctStat
  }
  return extra
}

function inflictSpecFromUnitAttack(
  abilities: ReturnType<typeof unitAttackShape>,
  conditionId: number,
): InflictSpec {
  return {
    conditionId,
    resistStat: abilities.resistStat,
    duration: abilities.conditionDuration,
    extra: conditionExtraFromAttackAbilities(abilities),
  }
}

export function tryInflictCondition(
  striker: CombatStack,
  target: CombatStack,
  catalog: ReferenceCatalog,
  random: () => number = Math.random,
  _battle?: CombatBattle,
): { stack: CombatStack; lines: string[]; fctLines: FctLine[] } {
  const abilities = unitAttackShape(unitById(catalog, striker.unitId))
  const conditionId = abilities.inflictsCondition
  if (conditionId == null || conditionId <= 0) {
    return { stack: target, lines: [], fctLines: [] }
  }
  const inflictSpec: InflictSpec = {
    ...inflictSpecFromUnitAttack(abilities, conditionId),
  }
  // Weeping Angel / similar: chance_pct gates the condition when it is not an
  // Assassin-style extra-attack roll (extra_attack_on_attack_only).
  if (
    !abilities.extraAttackOnAttackOnly &&
    abilities.chancePct != null &&
    abilities.chancePct < 100
  ) {
    const chance = abilities.chancePct
    const triggered = rollChancePct(chance, random)
    const label = conditionName(catalog, conditionId)
    const rollLine = chanceRollLog(
      unitById(catalog, striker.unitId)?.name ?? 'Attacker',
      chance,
      triggered,
      { action: `to inflict ${label}` },
    )
    if (!triggered) {
      return { stack: target, lines: [rollLine], fctLines: [] }
    }
    const inflicted = tryInflictSpec(target, catalog, inflictSpec, random)
    return {
      stack: inflicted.stack,
      lines: [rollLine, ...inflicted.lines],
      fctLines: inflicted.fctLines,
    }
  }
  return tryInflictSpec(target, catalog, inflictSpec, random)
}

export function applyBreaksOnDamage(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): { stack: CombatStack; lines: string[] } {
  const extra = stack.conditionExtra ?? {}
  const lines: string[] = []
  let next = stack
  for (const [rawId, spec] of Object.entries(extra)) {
    if (!spec?.breaksOnDamage) {
      continue
    }
    const conditionId = Number(rawId)
    if (!Number.isInteger(conditionId) || conditionRemaining(next, conditionId) <= 0) {
      continue
    }
    const name = unitById(catalog, next.unitId)?.name ?? 'Unknown'
    const label = conditionName(catalog, conditionId)
    lines.push(`${next.qty} ${name} break free of ${label}.`)
    next = clearCondition(next, conditionId, catalog)
  }
  return { stack: next, lines }
}

/** Taunt-style conditions: one hit taken consumes one duration charge. */
export function applyHitTickConditions(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): { stack: CombatStack; lines: string[] } {
  const extra = stack.conditionExtra ?? {}
  const lines: string[] = []
  let next = stack
  for (const [rawId, spec] of Object.entries(extra)) {
    if (!spec?.hitTick) {
      continue
    }
    const conditionId = Number(rawId)
    if (!Number.isInteger(conditionId) || conditionRemaining(next, conditionId) <= 0) {
      continue
    }
    const before = conditionRemaining(next, conditionId)
    next = consumeCondition(next, conditionId, catalog)
    if (before > 0 && conditionRemaining(next, conditionId) <= 0) {
      const name = unitById(catalog, next.unitId)?.name ?? 'Unknown'
      const label = conditionName(catalog, conditionId)
      lines.push(`${next.qty} ${name} are no longer under ${label}.`)
    }
  }
  return { stack: next, lines }
}

/** Round-start hook retained for future global ticks; duration uses turn-end ticks. */
export function tickRoundConditions(
  stacks: CombatStack[],
  _catalog: ReferenceCatalog,
  _random: () => number,
): { stacks: CombatStack[]; lines: string[] } {
  return { stacks, lines: [] }
}

/** break_chance_pct_stat at the start of this stack's turn, before it acts. */
export function tryConditionBreakRollsAtTurnStart(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  random: () => number = Math.random,
): { stack: CombatStack; lines: string[] } {
  const lines: string[] = []
  let live = stack
  const name = unitById(catalog, live.unitId)?.name ?? 'Unknown'
  for (const [rawId, spec] of Object.entries(stack.conditionExtra ?? {})) {
    if (!spec?.roundTick || spec.breakChancePctStat == null) {
      continue
    }
    const conditionId = Number(rawId)
    if (!Number.isInteger(conditionId) || conditionRemaining(live, conditionId) <= 0) {
      continue
    }
    const label = conditionName(catalog, conditionId)
    const chance =
      polymorphBreakChancePct(liveResistance(live, catalog, 'resistance'), {
        break_chance_pct_stat: spec.breakChancePctStat,
      }) ?? 0
    if (chance <= 0) {
      continue
    }
    const triggered = Math.floor(random() * 100) < chance
    lines.push(
      chanceRollLog(`${live.qty} ${name}`, chance, triggered, {
        action: `to break free of ${label}`,
      }),
    )
    if (triggered) {
      live = clearCondition(live, conditionId, catalog)
    }
  }
  return { stack: live, lines }
}

/** −1 duration charge at the end of this stack's own turn (acted or skipped). */
export function tickTurnEndConditions(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): { stack: CombatStack; lines: string[] } {
  const lines: string[] = []
  let live = stack
  const name = unitById(catalog, live.unitId)?.name ?? 'Unknown'
  for (const [rawId, spec] of Object.entries(stack.conditionExtra ?? {})) {
    if (!spec?.roundTick) {
      continue
    }
    const conditionId = Number(rawId)
    if (!Number.isInteger(conditionId) || conditionRemaining(live, conditionId) <= 0) {
      continue
    }
    if (spec.roundTickPausedUntilNextActivation) {
      continue
    }
    const label = conditionName(catalog, conditionId)
    const before = conditionRemaining(live, conditionId)
    live = consumeCondition(live, conditionId, catalog)
    if (before > 0 && conditionRemaining(live, conditionId) <= 0) {
      lines.push(`${label} fades from ${live.qty} ${name}.`)
    }
  }
  return { stack: live, lines }
}

/** Clear turn-end pause when this stack begins a new activation (G22-72). */
export function resumeConditionRoundTicks(stack: CombatStack): CombatStack {
  const extra = stack.conditionExtra
  if (!extra) {
    return stack
  }
  let touched = false
  const nextExtra: typeof extra = { ...extra }
  for (const [rawId, spec] of Object.entries(extra)) {
    if (!spec?.roundTickPausedUntilNextActivation) {
      continue
    }
    const { roundTickPausedUntilNextActivation: _pause, ...rest } = spec
    nextExtra[Number(rawId)] = rest
    touched = true
  }
  if (!touched) {
    return stack
  }
  return { ...stack, conditionExtra: nextExtra }
}

export function applyTurnStartConditionHooks(
  battle: CombatBattle,
  stackId: string,
  catalog: ReferenceCatalog,
  random: () => number = Math.random,
): { battle: CombatBattle; lines: string[] } {
  const stack = battle.stacks.find((row) => row.id === stackId)
  if (!stack || stack.qty <= 0) {
    return { battle, lines: [] }
  }
  const resumed = resumeConditionRoundTicks(stack)
  const broke = tryConditionBreakRollsAtTurnStart(resumed, catalog, random)
  if (broke.lines.length === 0 && broke.stack === resumed) {
    return {
      battle: {
        ...battle,
        stacks: battle.stacks.map((row) =>
          row.id === stackId ? resumed : row,
        ),
      },
      lines: [],
    }
  }
  return {
    battle: {
      ...battle,
      stacks: battle.stacks.map((row) =>
        row.id === stackId ? broke.stack : row,
      ),
    },
    lines: broke.lines,
  }
}

/** Random legal flee path, or empty if boxed in. Shooter-style pick-from-pool. */
export function pickFleeSteps(
  stack: CombatStack,
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  tiles: CombatTile[],
  random: () => number = Math.random,
): Axial[] {
  const unit = unitById(catalog, stack.unitId)
  const speed = stackMoveSpeed(stack, catalog) ?? 0
  if (!unit || unitIsStationary(unit) || speed <= 0) {
    return []
  }
  const kind = moveKindForUnit(unit, catalog)
  const tombs = tombstoneOccupancyBodies(battle.tombstones, catalog)
  const occupied = occupiedForMover(battle.stacks, catalog, stack.id, kind)
  const landOccupied = landingOccupiedForMover(
    battle.stacks,
    catalog,
    stack.id,
    tombs,
  )
  const reachable = combatReachable(
    { q: stack.q, r: stack.r },
    speed,
    tiles,
    kind,
    occupied,
    footprintSpecFor(stack, catalog),
    openBridgeMoatKeys(battle, catalog, tiles),
    stopOnlyForMover(battle, catalog, tiles, kind),
    landOccupied,
  )
  const here = hexKey(stack.q, stack.r)
  const options = [...reachable.entries()].filter(([key]) => key !== here)
  if (options.length === 0) {
    return []
  }
  const i = Math.min(options.length - 1, Math.floor(random() * options.length))
  return options[i]?.[1] ?? []
}

/**
 * Nearest living stack (friend or foe) by hex distance. Ties broken randomly.
 * Heroes and untargetable stacks are eligible only if living and not self.
 */
export function pickNearestUnitAnySide(
  stack: CombatStack,
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  random: () => number = Math.random,
): CombatStack | null {
  const candidates: CombatStack[] = []
  let bestDist = Infinity
  for (const row of battle.stacks) {
    if (row.id === stack.id || row.qty <= 0 || isHeroStack(row)) {
      continue
    }
    if (isUntargetableStack(row, catalog) || isVanished(row, catalog)) {
      continue
    }
    const dist = hexDistance(
      { q: stack.q, r: stack.r },
      { q: row.q, r: row.r },
    )
    if (dist < 1) {
      continue
    }
    if (dist < bestDist) {
      bestDist = dist
      candidates.length = 0
      candidates.push(row)
    } else if (dist === bestDist) {
      candidates.push(row)
    }
  }
  if (candidates.length === 0) {
    return null
  }
  const i = Math.min(
    candidates.length - 1,
    Math.floor(random() * candidates.length),
  )
  return candidates[i] ?? null
}

