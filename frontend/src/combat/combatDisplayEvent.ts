import type { ReferenceCatalog } from '../town/catalog'
import { conditionIsBuff, conditionName } from '../town/catalog'
import type { CombatStack } from './battle'
import { statLabelForFct } from './combatFctStatLabel'

export type FctLineKind =
  | 'kill'
  | 'revive'
  | 'damage'
  | 'heal'
  | 'growth'
  | 'condition_good'
  | 'condition_bad'
  | 'buff'
  | 'debuff'
  | 'resisted'
  | 'immune'

export type FctLine =
  | { kind: 'kill' | 'revive'; count: number }
  | { kind: 'damage'; amount: number }
  | { kind: 'heal' | 'growth'; amount: number }
  | { kind: 'condition_good' | 'condition_bad'; label: string }
  | {
      kind: 'buff' | 'debuff'
      statLabel: string
      delta: number
      asPercent?: boolean
      tagOnly?: boolean
    }
  | { kind: 'resisted'; label: string }
  | { kind: 'immune' }

export type CombatDisplayEvent = {
  stackId: string
  lines: FctLine[]
  badgeQty: number
  /** BR G22-3: optional cover-and-swap cue synced with this FCT moment. */
  cover?: import('./coverSwapDisplay').CoverDisplayCue
}

export type HitDisplayBundle = {
  targetId: string
  events: CombatDisplayEvent[]
}

export function combatDisplayEvent(
  stack: CombatStack,
  lines: FctLine[],
): CombatDisplayEvent {
  return { stackId: stack.id, lines, badgeQty: stack.qty }
}

export function fctDamageLine(amount: number): FctLine {
  return { kind: 'damage', amount: Math.max(0, Math.floor(amount)) }
}

export function fctKillLine(count: number): FctLine | null {
  const n = Math.floor(count)
  return n > 0 ? { kind: 'kill', count: n } : null
}

export function fctReviveLine(count: number): FctLine | null {
  const n = Math.floor(count)
  return n > 0 ? { kind: 'revive', count: n } : null
}

export function fctHealLine(amount: number): FctLine | null {
  const n = Math.floor(amount)
  return n >= 0 ? { kind: 'heal', amount: n } : null
}

export function fctGrowthLine(amount: number): FctLine | null {
  const n = Math.floor(amount)
  return n > 0 ? { kind: 'growth', amount: n } : null
}

export function fctConditionLine(
  catalog: ReferenceCatalog,
  conditionId: number,
): FctLine {
  const label = conditionName(catalog, conditionId)
  const buff = conditionIsBuff(catalog, conditionId)
  return buff
    ? { kind: 'condition_good', label }
    : { kind: 'condition_bad', label }
}

export function fctResistedConditionLine(
  catalog: ReferenceCatalog,
  conditionId: number,
): FctLine {
  return {
    kind: 'resisted',
    label: conditionName(catalog, conditionId),
  }
}

export function fctResistedStatLine(statLabel: string): FctLine {
  return { kind: 'resisted', label: statLabel }
}

export function fctImmuneLine(): FctLine {
  return { kind: 'immune' }
}

export function fctStatDeltaLine(
  catalog: ReferenceCatalog,
  statKey: string,
  before: number,
  after: number,
): FctLine | null {
  const delta = after - before
  if (delta === 0) {
    return null
  }
  const statLabel = statLabelForFct(catalog, statKey)
  return delta > 0
    ? { kind: 'buff', statLabel, delta }
    : { kind: 'debuff', statLabel, delta }
}

export function mergeHitBundle(
  targetId: string,
  events: CombatDisplayEvent[],
): HitDisplayBundle {
  return { targetId, events }
}

export function bundleHasVisibleLines(bundle: HitDisplayBundle): boolean {
  return bundle.events.some((ev) => ev.lines.length > 0)
}

export function collectResolvedHitBundles(
  resolved: {
    animPhases?: {
      hitBundles?: Record<string, HitDisplayBundle>
      strikeMomentExtras?: HitDisplayBundle[]
    }[]
    extraShotAnim?: { hitBundle?: HitDisplayBundle }[]
  },
): HitDisplayBundle[] {
  const out: HitDisplayBundle[] = []
  for (const phase of resolved.animPhases ?? []) {
    for (const bundle of Object.values(phase.hitBundles ?? {})) {
      out.push(bundle)
    }
    if (phase.strikeMomentExtras) {
      out.push(...phase.strikeMomentExtras)
    }
  }
  for (const shot of resolved.extraShotAnim ?? []) {
    if (shot.hitBundle) {
      out.push(shot.hitBundle)
    }
  }
  return out
}

export function flattenBundleBadgeUpdates(
  bundle: HitDisplayBundle,
): Record<string, number> {
  const out: Record<string, number> = {}
  for (const ev of bundle.events) {
    out[ev.stackId] = ev.badgeQty
  }
  return out
}