import type { AbilityBeat, AbilityResolve } from './ability'
import type { MidBattleAppearSlot } from './battleAppear'
import type { CoverSwapStep } from './battleCoverSwap'
import type { CombatBattle, CombatStack, CombatTombstone } from './battle'
import type { HitDisplayBundle } from './combatDisplayEvent'
import {
  battleAtPushSlidesOrigin,
  type PushSlidePresentation,
} from './pushSlidePresentation'

/** Every FCT bundle from this resolve (top-level + beat pacing). */
export function heroCastHitBundles(
  resolved: AbilityResolve,
): HitDisplayBundle[] {
  const out: HitDisplayBundle[] = [...(resolved.displayBundles ?? [])]
  for (const beat of resolved.beats ?? []) {
    if (beat.displayBundles) {
      out.push(...beat.displayBundles)
    }
  }
  return out
}

/** Earth Spikes / paced blockers: every appear slot is tied to a beat, not a post-cast summon. */
export function heroCastBeatLinkedAppears(
  beats: AbilityBeat[] | undefined,
  appearSlots: MidBattleAppearSlot[],
): boolean {
  if (!beats?.length || appearSlots.length === 0) {
    return false
  }
  const linked = new Set<string>()
  for (const beat of beats) {
    for (const id of beat.appearStackIds ?? []) {
      linked.add(id)
    }
  }
  if (linked.size === 0) {
    return false
  }
  return appearSlots.every((slot) => linked.has(slot.stackId))
}

export function heroCastAppearStackIds(
  resolved: AbilityResolve,
): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const slot of resolved.appears ?? []) {
    if (!slot.stackId || seen.has(slot.stackId)) {
      continue
    }
    seen.add(slot.stackId)
    out.push(slot.stackId)
  }
  return out
}

/** Defer icon line until per-target spell landing (army-wide buff tags, etc.). */
export function collectSpellBuffIconHoldStackIds(
  before: CombatBattle,
  resolvedBattle: CombatBattle,
): string[] {
  const ids: string[] = []
  const beforeById = new Map(before.stacks.map((row) => [row.id, row]))
  for (const after of resolvedBattle.stacks) {
    if (after.qty <= 0) {
      continue
    }
    const prior = beforeById.get(after.id)
    if (!prior) {
      continue
    }
    const afterMap = after.effectSourceAbilityId ?? {}
    const beforeMap = prior.effectSourceAbilityId ?? {}
    for (const [label, abilityId] of Object.entries(afterMap)) {
      if (beforeMap[label] !== abilityId) {
        ids.push(after.id)
        break
      }
    }
  }
  return ids
}

/** Stack ids that must stay on the pre-cast picture until spell landing. */
export function collectHeroCastAffectedStackIds(
  resolved: AbilityResolve,
  extraStackIds?: Iterable<string>,
): Set<string> {
  const ids = new Set<string>()
  for (const id of heroCastAppearStackIds(resolved)) {
    ids.add(id)
  }
  for (const bundle of heroCastHitBundles(resolved)) {
    ids.add(bundle.targetId)
    for (const ev of bundle.events) {
      ids.add(ev.stackId)
    }
  }
  for (const slide of resolved.pushSlides ?? []) {
    ids.add(slide.stackId)
  }
  for (const id of extraStackIds ?? []) {
    if (id) {
      ids.add(id)
    }
  }
  return ids
}

export function stackIdsFromHitBundles(
  bundles: HitDisplayBundle[],
): string[] {
  const ids = new Set<string>()
  for (const bundle of bundles) {
    ids.add(bundle.targetId)
    for (const ev of bundle.events) {
      ids.add(ev.stackId)
    }
  }
  return [...ids]
}

/** Resolved battle with affected stacks (and tombs) rewound to pre-cast paint. */
export function buildHeroCastDisplayHold(
  before: CombatBattle,
  resolved: CombatBattle,
  affected: Set<string>,
  pushSlides?: PushSlidePresentation[],
): CombatBattle {
  if (affected.size === 0) {
    return pushSlides?.length
      ? battleAtPushSlidesOrigin(resolved, pushSlides)
      : resolved
  }
  const beforeById = new Map(before.stacks.map((row) => [row.id, row]))
  const resolvedById = new Map(resolved.stacks.map((row) => [row.id, row]))
  const beforeTombs = before.tombstones ?? []
  const beforeTombIds = new Set(beforeTombs.map((row) => row.id))

  const heldStacks: CombatStack[] = []
  const seen = new Set<string>()
  for (const row of resolved.stacks) {
    if (!affected.has(row.id)) {
      heldStacks.push({ ...row })
      seen.add(row.id)
      continue
    }
    const prior = beforeById.get(row.id)
    const priorTomb = beforeTombs.find((tomb) => tomb.id === row.id)
    if (priorTomb && (!prior || prior.qty <= 0)) {
      continue
    }
    if (prior) {
      heldStacks.push({ ...prior })
      seen.add(row.id)
    } else {
      // Mid-battle summon: omit until spell FX / appear release.
      continue
    }
  }
  for (const id of affected) {
    if (seen.has(id)) {
      continue
    }
    const prior = beforeById.get(id)
    if (prior && prior.qty > 0) {
      heldStacks.push({ ...prior })
      seen.add(id)
    }
  }

  let tombstones = [...(resolved.tombstones ?? [])]
  for (const id of affected) {
    const prior = beforeById.get(id)
    const resolvedTomb = tombstones.find((row) => row.id === id)
    const after = resolvedById.get(id)
    const killed =
      prior != null &&
      prior.qty > 0 &&
      (after == null || after.qty <= 0)
    if (killed && resolvedTomb) {
      tombstones = tombstones.filter((row) => row.id !== id)
    }
    if (beforeTombIds.has(id)) {
      const priorTomb = beforeTombs.find((row) => row.id === id)
      if (priorTomb && !tombstones.some((row) => row.id === id)) {
        tombstones = [...tombstones, priorTomb]
      }
    }
  }

  let out: CombatBattle = { ...resolved, stacks: heldStacks, tombstones }
  if (pushSlides?.length) {
    out = battleAtPushSlidesOrigin(out, pushSlides)
  }
  return out
}

/** Apply resolved outcome for these stacks on the display battle (spell landing). */
export function releaseHeroCastStacksOnDisplay(
  display: CombatBattle,
  resolved: CombatBattle,
  stackIds: string[],
): CombatBattle {
  const ids = new Set(stackIds)
  let stacks = display.stacks.map((row) => {
    if (!ids.has(row.id)) {
      return row
    }
    const next = resolved.stacks.find((s) => s.id === row.id)
    return next ? { ...next } : { ...row, qty: 0, topHealth: 0 }
  })
  for (const id of ids) {
    if (stacks.some((row) => row.id === id)) {
      continue
    }
    const next = resolved.stacks.find((s) => s.id === id)
    if (next && next.qty > 0) {
      stacks = [...stacks, { ...next }]
    }
  }
  let tombstones = [...(display.tombstones ?? [])]
  for (const id of ids) {
    const resolvedTomb = (resolved.tombstones ?? []).find((row) => row.id === id)
    const after = resolved.stacks.find((s) => s.id === id)
    const wiped = after == null || after.qty <= 0
    if (wiped && resolvedTomb) {
      stacks = stacks.filter((row) => row.id !== id)
      if (!tombstones.some((row) => row.id === id)) {
        tombstones = [...tombstones, resolvedTomb]
      }
    } else {
      tombstones = tombstones.filter((row) => row.id !== id)
    }
  }
  return { ...display, stacks, tombstones }
}

/** Stop spell hold rewind; display data matches cover \"before\" (cover owns picture). */
export function heroCastDisplayForCoverHandoff(
  display: CombatBattle,
  stackId: string,
  step: CoverSwapStep,
  before: CombatStack | undefined,
  after: CombatStack | undefined,
  battleTombs: CombatTombstone[],
): CombatBattle {
  let stacks = [...display.stacks]
  let tombstones = [...(display.tombstones ?? [])]

  if (step === 'rez' || step === 'rez_phoenix') {
    stacks = stacks.filter((row) => row.id !== stackId)
    if (
      after &&
      !tombstones.some((row) => row.id === stackId) &&
      !stacks.some((row) => row.id === stackId)
    ) {
      const tomb =
        battleTombs.find((row) => row.id === stackId) ??
        tombstones.find((row) => row.id === stackId) ??
        ({
          id: stackId,
          side: after.side,
          unitId: after.unitId,
          q: after.q,
          r: after.r,
          startingQty: Math.max(after.qty, before?.qty ?? 0, 1),
          deadQty: Math.max(after.qty, before?.qty ?? 0, 1),
          slot: after.slot ?? before?.slot ?? -1,
        } satisfies CombatTombstone)
      tombstones = [...tombstones, tomb]
    }
    return { ...display, stacks, tombstones }
  }

  if (step === 'die') {
    tombstones = tombstones.filter((row) => row.id !== stackId)
    if (before && before.qty > 0) {
      const idx = stacks.findIndex((row) => row.id === stackId)
      if (idx >= 0) {
        stacks = stacks.map((row, i) => (i === idx ? { ...before } : row))
      } else {
        stacks = [...stacks, { ...before }]
      }
    }
    return { ...display, stacks, tombstones }
  }

  if (
    (step === 'polymorph_in' || step === 'polymorph_out') &&
    before &&
    before.qty > 0
  ) {
    const idx = stacks.findIndex((row) => row.id === stackId)
    if (idx >= 0) {
      stacks = stacks.map((row, i) => (i === idx ? { ...before } : row))
    } else {
      stacks = [...stacks, { ...before }]
    }
    return { ...display, stacks, tombstones }
  }

  return display
}