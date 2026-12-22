import type { ReferenceCatalog } from '../town/catalog'
import { positiveAnimConfig } from '../config/animConfig'
import { appendBattleAnimCombatLog } from './battleAnimLogBridge'

const KEYS = [
  'spell_cue_lead_pct',
  'spell_glow_size_pct',
  'spell_ground_size_pct',
  'spell_target_stagger_sec',
  'spell_bolt_hold_sec',
  'spell_shake_px',
  'spell_still_sec',
] as const

const warnedMissing = new Set<string>()
let warnedAny = false

export type SpellFxSettings = {
  cueLeadPct: number
  glowSizePct: number
  groundSizePct: number
  targetStaggerSec: number
  boltHoldSec: number
  shakePx: number
  stillSec: number
}

export function spellFxSettings(
  catalog: ReferenceCatalog | null | undefined,
): SpellFxSettings | null {
  if (!catalog) {
    return null
  }
  const values: Partial<Record<(typeof KEYS)[number], number | null>> = {}
  let ok = true
  for (const key of KEYS) {
    const v = positiveAnimConfig(catalog, key)
    values[key] = v
    if (v == null) {
      ok = false
      if (!warnedMissing.has(key)) {
        warnedMissing.add(key)
        appendBattleAnimCombatLog(
          `[Dev] [anim_config] ${key} missing or invalid — spell fx disabled until set.`,
        )
      }
    }
  }
  if (!ok) {
    return null
  }
  return {
    cueLeadPct: values.spell_cue_lead_pct!,
    glowSizePct: values.spell_glow_size_pct!,
    groundSizePct: values.spell_ground_size_pct!,
    targetStaggerSec: values.spell_target_stagger_sec!,
    boltHoldSec: values.spell_bolt_hold_sec!,
    shakePx: values.spell_shake_px!,
    stillSec: values.spell_still_sec!,
  }
}

export function ensureSpellFxAnimConfigWarnings(
  session: import('../session/types').GameSession,
  catalog: ReferenceCatalog | null | undefined,
): import('../session/types').GameSession {
  if (!catalog || warnedAny) {
    return session
  }
  warnedAny = true
  spellFxSettings(catalog)
  return session
}