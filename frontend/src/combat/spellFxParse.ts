import type {
  AbilityFx,
  SpellFxFrom,
  SpellFxStep,
  SpellFxStepKind,
  SpellFxTargetSet,
  SpellFxWhen,
} from './spellFxTypes'
import { warnSpellFxStepSkipped } from './spellFxArt'

const KINDS: ReadonlySet<string> = new Set([
  'glow',
  'effect',
  'ground',
  'flight',
  'bolt',
  'shake',
])

const SETS: ReadonlySet<string> = new Set([
  'targets',
  'enemies_hit',
  'friends_healed',
  'healed',
  'revived',
  'saved',
  'summoned',
  'placed',
  'cleared',
  'aim',
  'aim_points',
  'hero',
  'moved_from',
  'moved_to',
  'trap_hex',
])

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function asNumber(value: unknown): number | undefined {
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : undefined
}

export function parseAbilityFx(raw: unknown): AbilityFx | null {
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) {
    return null
  }
  const rec = raw as Record<string, unknown>
  const stepsRaw = rec.steps
  const steps: SpellFxStep[] = []
  if (Array.isArray(stepsRaw)) {
    for (const row of stepsRaw) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        continue
      }
      const step = row as Record<string, unknown>
      const kind = asString(step.kind) as SpellFxStepKind | undefined
      if (!kind || !KINDS.has(kind)) {
        warnSpellFxStepSkipped(`unknown step kind '${String(step.kind)}'`)
        continue
      }
      const on = asString(step.on) as SpellFxTargetSet | undefined
      const to = asString(step.to) as SpellFxTargetSet | undefined
      if (on && !SETS.has(on)) {
        warnSpellFxStepSkipped(`unknown target set '${on}'`)
        continue
      }
      if (to && !SETS.has(to)) {
        warnSpellFxStepSkipped(`unknown target set '${to}'`)
        continue
      }
      const from = asString(step.from) as SpellFxFrom | undefined
      if (from && from !== 'hero' && from !== 'sky' && from !== 'enemies_hit') {
        warnSpellFxStepSkipped(`unknown from '${from}'`)
        continue
      }
      const when = (asString(step.when) ?? 'cast') as SpellFxWhen
      const parsed: SpellFxStep = {
        kind,
        ...(asString(step.art) ? { art: asString(step.art) } : {}),
        ...(on ? { on } : {}),
        ...(to ? { to } : {}),
        ...(from ? { from } : {}),
        ...(asString(step.color) ? { color: asString(step.color) } : {}),
        ...(step.tint === 'multiply' ? { tint: 'multiply' as const } : {}),
        ...(asString(step.impact) ? { impact: asString(step.impact) } : {}),
        when,
        ...(step.only === 'condition_applied'
          ? { only: 'condition_applied' as const }
          : {}),
        ...(asNumber(step.scale_pct) != null
          ? { scale_pct: asNumber(step.scale_pct) }
          : {}),
        ...(asNumber(step.stagger_sec) != null
          ? { stagger_sec: asNumber(step.stagger_sec) }
          : {}),
        ...(step.behind === true ? { behind: true } : {}),
        ...(step.chain === true ? { chain: true } : {}),
        ...(asNumber(step.chain_shrink_pct) != null
          ? { chain_shrink_pct: asNumber(step.chain_shrink_pct) }
          : {}),
        ...(step.low === true ? { low: true } : {}),
        ...(step.reveal_ground === 'trail'
          ? { reveal_ground: 'trail' as const }
          : {}),
        ...(asNumber(step.sec) != null ? { sec: asNumber(step.sec) } : {}),
        ...(asNumber(step.px) != null ? { px: asNumber(step.px) } : {}),
      }
      steps.push(parsed)
    }
  }
  const soundsRaw = rec.sounds
  let sounds: AbilityFx['sounds']
  if (soundsRaw && typeof soundsRaw === 'object' && !Array.isArray(soundsRaw)) {
    const s = soundsRaw as Record<string, unknown>
    sounds = {
      cast: (asString(s.cast) ?? null) as string | null,
      travel: (asString(s.travel) ?? null) as string | null,
      impact: (asString(s.impact) ?? null) as string | null,
    }
  }
  const cue = asString(rec.cue)
  const cue_color = asString(rec.cue_color)
  if (!cue && steps.length === 0) {
    return null
  }
  return {
    ...(cue ? { cue } : {}),
    ...(cue_color ? { cue_color } : {}),
    ...(steps.length > 0 ? { steps } : {}),
    ...(sounds ? { sounds } : {}),
  }
}

export function abilityHasSpellFx(
  ability: { fx?: AbilityFx | null },
): boolean {
  const fx = ability.fx
  return fx != null && (Boolean(fx.cue) || (fx.steps?.length ?? 0) > 0)
}