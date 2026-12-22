import type { CombatBattle, CombatSide, CombatStack } from './battle'
import type { HitDisplayBundle } from './combatDisplayEvent'
import type { ReferenceCatalog } from '../town/catalog'
import type { SpellFxTargetSnapshot } from './spellFxTypes'
import type { MidBattleAppearSlot } from './battleAppear'
import { mergeClearedBlockerHexesIntoSnapshot } from './spellClearPresentation'
import { snapshotSpellDisplayStack } from './spellEffectFct'
import { stackOccupyingHex } from './occupancy'

function stackConditionsChanged(
  before: Record<number, number> | undefined,
  after: Record<number, number> | undefined,
): boolean {
  const keys = new Set([
    ...Object.keys(before ?? {}),
    ...Object.keys(after ?? {}),
  ])
  for (const key of keys) {
    const id = Number(key)
    if ((before?.[id] ?? 0) !== (after?.[id] ?? 0)) {
      return true
    }
  }
  return false
}

function stackSpellStateAffected(
  beforeStack: CombatStack,
  afterStack: CombatStack,
  catalog: ReferenceCatalog,
): boolean {
  const b = snapshotSpellDisplayStack(beforeStack, catalog)
  const a = snapshotSpellDisplayStack(afterStack, catalog)
  if (stackConditionsChanged(b.conditions, a.conditions)) {
    return true
  }
  if (b.oneOffJson !== a.oneOffJson) {
    return true
  }
  const pairs = [
    ['speed', b.speed, a.speed],
    ['defense', b.defense, a.defense],
    ['resistance', b.resistance, a.resistance],
    ['minDmg', b.minDmg, a.minDmg],
    ['maxDmg', b.maxDmg, a.maxDmg],
  ] as const
  for (const [, bv, av] of pairs) {
    if (bv != null && av != null && bv !== av) {
      return true
    }
  }
  if (
    b.timedDamagePct !== a.timedDamagePct ||
    b.defensePct !== a.defensePct ||
    b.resistancePct !== a.resistancePct
  ) {
    return true
  }
  return false
}

/** One stack id + single-event bundle per damage FCT line, in resolve order. */
export function spellFxOrderedDamageHits(
  bundles: HitDisplayBundle[],
  casterSide: CombatSide,
  beforeStacks: CombatStack[],
  afterStacks: CombatStack[],
): { stackIds: string[]; eventBundles: HitDisplayBundle[] } {
  const stackIds: string[] = []
  const eventBundles: HitDisplayBundle[] = []
  for (const bundle of bundles) {
    const side =
      stackSideOf(afterStacks, bundle.targetId) ??
      stackSideOf(beforeStacks, bundle.targetId)
    if (side == null || side === casterSide) {
      continue
    }
    for (const ev of bundle.events) {
      if (!ev.lines.some((line) => line.kind === 'damage')) {
        continue
      }
      stackIds.push(bundle.targetId)
      eventBundles.push({
        targetId: bundle.targetId,
        events: [ev],
      })
    }
  }
  return { stackIds, eventBundles }
}

/** Nth damage-hit bundle aligned to resolve-order stack ids (duplicates allowed). */
export function spellFxDamageBundleAt(
  hitIndex: number,
  damageHits: string[],
  bundles: HitDisplayBundle[] | undefined,
): HitDisplayBundle | undefined {
  if (!bundles || hitIndex < 0 || hitIndex >= damageHits.length) {
    return undefined
  }
  const stackId = damageHits[hitIndex]!
  const byIndex = bundles[hitIndex]
  if (byIndex?.targetId === stackId) {
    return byIndex
  }
  let nth = 0
  for (let i = 0; i < hitIndex; i += 1) {
    if (damageHits[i] === stackId) {
      nth += 1
    }
  }
  let seen = 0
  for (let i = 0; i < bundles.length && i < damageHits.length; i += 1) {
    if (damageHits[i] === stackId) {
      if (seen === nth) {
        return bundles[i]
      }
      seen += 1
    }
  }
  return byIndex
}

function keyToHex(key: string): { q: number; r: number } | null {
  const parts = key.split(',')
  if (parts.length !== 2) {
    return null
  }
  const q = Number(parts[0])
  const r = Number(parts[1])
  if (!Number.isFinite(q) || !Number.isFinite(r)) {
    return null
  }
  return { q, r }
}

function stackSideOf(
  stacks: CombatStack[],
  stackId: string,
): CombatSide | null {
  return stacks.find((row) => row.id === stackId)?.side ?? null
}

/** Paint stacks first; pre-cast fallback so FX pins wipes still on the battlefield. */
export function stackForSpellFxPin(
  stackId: string,
  paintStacks: CombatStack[],
  beforeStacks: CombatStack[],
): CombatStack | null {
  const painted = paintStacks.find((row) => row.id === stackId)
  if (painted) {
    return painted
  }
  return beforeStacks.find((row) => row.id === stackId) ?? null
}

export function buildSpellFxTargetSnapshot(opts: {
  before: CombatBattle
  after: CombatBattle
  casterSide: CombatSide
  casterStackId: string
  aim: { q: number; r: number }
  aimTargetStackId?: string | null
  bundles: HitDisplayBundle[]
  appearSlots?: MidBattleAppearSlot[]
  catalog: ReferenceCatalog
  spellAimHexes?: Array<{ q: number; r: number }>
}): SpellFxTargetSnapshot {
  const { before, after, casterSide, casterStackId, aim, bundles, appearSlots } =
    opts
  const beforeStacks = before.stacks
  const afterStacks = after.stacks
  const beforeById = new Map(beforeStacks.map((row) => [row.id, row]))
  const targetIds = new Set<string>()
  const damage_hits: string[] = []
  const enemies_hit = new Set<string>()
  const friends_healed = new Set<string>()
  const healed = new Set<string>()
  const revived = new Set<string>()
  const saved = new Set<string>()
  const condition_applied = new Set<string>()

  if (opts.aimTargetStackId) {
    targetIds.add(opts.aimTargetStackId)
    const aimSide =
      stackSideOf(afterStacks, opts.aimTargetStackId) ??
      stackSideOf(beforeStacks, opts.aimTargetStackId)
    if (aimSide && aimSide !== casterSide) {
      enemies_hit.add(opts.aimTargetStackId)
    }
  } else {
    const occupant =
      stackOccupyingHex(afterStacks, aim.q, aim.r, opts.catalog) ??
      stackOccupyingHex(beforeStacks, aim.q, aim.r, opts.catalog)
    if (occupant && occupant.side !== casterSide && occupant.qty > 0) {
      targetIds.add(occupant.id)
      enemies_hit.add(occupant.id)
    }
  }

  for (const bundle of bundles) {
    targetIds.add(bundle.targetId)
    const side =
      stackSideOf(afterStacks, bundle.targetId) ??
      stackSideOf(beforeStacks, bundle.targetId)
    for (const ev of bundle.events) {
      const hadResist = ev.lines.some((line) => line.kind === 'resisted')
      const dmg = ev.lines.some((line) => line.kind === 'damage')
      const healLine = ev.lines.some(
        (line) =>
          (line.kind === 'heal' || line.kind === 'growth') && line.amount > 0,
      )
      const reviveLine = ev.lines.some(
        (line) => line.kind === 'revive' && line.count > 0,
      )
      const condGood = ev.lines.some((line) => line.kind === 'condition_good')
      const condBad = ev.lines.some((line) => line.kind === 'condition_bad')
      if (dmg && side && side !== casterSide) {
        enemies_hit.add(bundle.targetId)
      }
      if (healLine) {
        healed.add(bundle.targetId)
        if (side === casterSide) {
          friends_healed.add(bundle.targetId)
        }
      }
      if (reviveLine) {
        revived.add(bundle.targetId)
      }
      if (
        ev.lines.some(
          (line) =>
            line.kind === 'resisted' &&
            line.label.includes('Guardian Angel'),
        )
      ) {
        saved.add(bundle.targetId)
      }
      if (!hadResist && (condGood || condBad)) {
        condition_applied.add(bundle.targetId)
      }
    }
  }

  const summoned = new Set<string>()
  for (const row of afterStacks) {
    if (row.qty <= 0) {
      continue
    }
    if (!beforeById.has(row.id)) {
      summoned.add(row.id)
    }
  }
  for (const slot of appearSlots ?? []) {
    summoned.add(slot.stackId)
  }

  const placed: Array<{ q: number; r: number }> = []
  const beforeGe = new Set(
    (before.groundEffects ?? []).flatMap((ge) => ge.hexKeys ?? []),
  )
  const afterGe = after.groundEffects ?? []
  for (const ge of afterGe) {
    for (const key of ge.hexKeys ?? []) {
      if (!beforeGe.has(key)) {
        const hex = keyToHex(key)
        if (hex) {
          placed.push(hex)
        }
      }
    }
  }

  const cleared: Array<{ q: number; r: number }> = []
  const cleared_stack_at: Record<string, string> = {}
  const afterGeKeys = new Set(afterGe.flatMap((ge) => ge.hexKeys ?? []))
  for (const ge of before.groundEffects ?? []) {
    for (const key of ge.hexKeys ?? []) {
      if (!afterGeKeys.has(key)) {
        const hex = keyToHex(key)
        if (hex) {
          cleared.push(hex)
        }
      }
    }
  }
  mergeClearedBlockerHexesIntoSnapshot(
    cleared,
    cleared_stack_at,
    before,
    after,
    opts.catalog,
  )

  const moved_from: SpellFxTargetSnapshot['moved_from'] = []
  const moved_to: SpellFxTargetSnapshot['moved_to'] = []
  for (const row of afterStacks) {
    const prev = beforeById.get(row.id)
    if (!prev || prev.qty <= 0 || row.qty <= 0) {
      continue
    }
    if (prev.q !== row.q || prev.r !== row.r) {
      moved_from.push({ stackId: row.id, q: prev.q, r: prev.r })
      moved_to.push({ stackId: row.id, q: row.q, r: row.r })
    }
  }

  const caster =
    afterStacks.find((row) => row.id === casterStackId) ??
    beforeStacks.find((row) => row.id === casterStackId)
  const heroHex = caster
    ? { q: caster.q, r: caster.r }
    : { q: aim.q, r: aim.r }

  const aim_points: Array<{ q: number; r: number }> = []
  if (opts.spellAimHexes && opts.spellAimHexes.length > 0) {
    for (const hex of opts.spellAimHexes) {
      aim_points.push({ q: hex.q, r: hex.r })
    }
  }
  for (const bundle of aim_points.length > 0 ? [] : bundles) {
    const beforeStack = beforeById.get(bundle.targetId)
    const stack = afterStacks.find((row) => row.id === bundle.targetId)
    if (beforeStack && beforeStack.qty > 0) {
      aim_points.push({ q: beforeStack.q, r: beforeStack.r })
    } else if (stack && stack.qty > 0) {
      aim_points.push({ q: stack.q, r: stack.r })
    } else if (targetIds.has(bundle.targetId)) {
      const pin = beforeStack ?? stack
      if (pin) {
        aim_points.push({ q: pin.q, r: pin.r })
      }
    }
  }
  if (aim_points.length === 0) {
    aim_points.push({ q: aim.q, r: aim.r })
  }

  const trap_hex: Array<{ q: number; r: number }> = []

  const orderedDamage = spellFxOrderedDamageHits(
    bundles,
    casterSide,
    beforeStacks,
    afterStacks,
  )
  damage_hits.push(...orderedDamage.stackIds)

  for (const afterStack of afterStacks) {
    if (afterStack.qty <= 0) {
      continue
    }
    const beforeStack = beforeById.get(afterStack.id)
    if (!beforeStack) {
      targetIds.add(afterStack.id)
      continue
    }
    if (
      stackSpellStateAffected(beforeStack, afterStack, opts.catalog)
    ) {
      targetIds.add(afterStack.id)
    }
  }

  const beforeSideRecurring = (before.recurringHeals ?? []).filter(
    (row) => row.side === casterSide,
  ).length
  const afterSideRecurring = (after.recurringHeals ?? []).filter(
    (row) => row.side === casterSide,
  ).length
  if (afterSideRecurring > beforeSideRecurring) {
    for (const row of afterStacks) {
      if (row.qty > 0 && row.side === casterSide) {
        targetIds.add(row.id)
      }
    }
  }

  return {
    targets: [...targetIds],
    damage_hits,
    enemies_hit: [...enemies_hit],
    friends_healed: [...friends_healed],
    healed: [...healed],
    revived: [...revived],
    saved: [...saved],
    summoned: [...summoned],
    placed,
    cleared,
    cleared_stack_at,
    aim: { q: aim.q, r: aim.r },
    aim_points,
    hero: heroHex,
    moved_from,
    moved_to,
    trap_hex,
    condition_applied: [...condition_applied],
  }
}

function hexForStackFxPin(
  snap: SpellFxTargetSnapshot,
  stack: CombatStack,
): { q: number; r: number } {
  const moved = snap.moved_from.find((row) => row.stackId === stack.id)
  return moved
    ? { q: moved.q, r: moved.r }
    : { q: stack.q, r: stack.r }
}

export function spellFxPointsForStackIds(
  snap: SpellFxTargetSnapshot,
  stackIds: string[],
  paintStacks: CombatStack[],
  beforeStacks: CombatStack[],
): Array<{ stackId: string; q: number; r: number }> {
  const out: Array<{ stackId: string; q: number; r: number }> = []
  for (const id of stackIds) {
    const row = stackForSpellFxPin(id, paintStacks, beforeStacks)
    if (!row) {
      continue
    }
    out.push({ stackId: id, ...hexForStackFxPin(snap, row) })
  }
  return out
}

export function occupancyKeysFromSnapshot(
  snap: SpellFxTargetSnapshot,
  set: import('./spellFxTypes').SpellFxTargetSet,
  catalog: ReferenceCatalog,
  paintStacks: CombatStack[],
  beforeStacks: CombatStack[],
): Array<{ stackId?: string; q: number; r: number }> {
  const pin = (row: CombatStack) => ({
    stackId: row.id,
    ...hexForStackFxPin(snap, row),
  })
  const resolve = (id: string): CombatStack | null =>
    stackForSpellFxPin(id, paintStacks, beforeStacks)
  switch (set) {
    case 'targets':
      return snap.targets
        .map((id) => resolve(id))
        .filter((row): row is CombatStack => row != null)
        .map(pin)
    case 'enemies_hit':
      return snap.enemies_hit
        .map((id) => resolve(id))
        .filter((row): row is CombatStack => row != null)
        .map(pin)
    case 'friends_healed':
    case 'healed':
      return (set === 'friends_healed' ? snap.friends_healed : snap.healed)
        .map((id) => resolve(id))
        .filter((row): row is CombatStack => row != null)
        .map(pin)
    case 'revived':
      return snap.revived
        .map((id) => resolve(id))
        .filter((row): row is CombatStack => row != null)
        .map(pin)
    case 'saved':
      return snap.saved
        .map((id) => resolve(id))
        .filter((row): row is CombatStack => row != null)
        .map(pin)
    case 'summoned':
      return snap.summoned
        .map((id) => resolve(id))
        .filter((row): row is CombatStack => row != null && row.qty > 0)
        .map(pin)
    case 'placed':
      return snap.placed.map((hex) => ({ q: hex.q, r: hex.r }))
    case 'cleared':
      return snap.cleared.map((hex) => {
        const key = `${hex.q},${hex.r}`
        const stackId = snap.cleared_stack_at[key]
        return stackId
          ? { q: hex.q, r: hex.r, stackId }
          : { q: hex.q, r: hex.r }
      })
    case 'aim':
      return [{ q: snap.aim.q, r: snap.aim.r }]
    case 'aim_points':
      return snap.aim_points.map((hex) => {
        const occupant =
          stackOccupyingHex(beforeStacks, hex.q, hex.r, catalog) ??
          stackOccupyingHex(paintStacks, hex.q, hex.r, catalog)
        return occupant
          ? { stackId: occupant.id, q: hex.q, r: hex.r }
          : { q: hex.q, r: hex.r }
      })
    case 'hero':
      return [{ q: snap.hero.q, r: snap.hero.r }]
    case 'moved_from':
      return snap.moved_from.map((row) => ({
        stackId: row.stackId,
        q: row.q,
        r: row.r,
      }))
    case 'moved_to':
      return snap.moved_to.map((row) => ({
        stackId: row.stackId,
        q: row.q,
        r: row.r,
      }))
    case 'trap_hex':
      return snap.trap_hex.map((hex) => ({ q: hex.q, r: hex.r }))
    default:
      return []
  }
}