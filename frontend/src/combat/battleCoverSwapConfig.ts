import {
  animConfigRaw,
  nonNegativeAnimConfig,
  positiveAnimConfig,
} from '../config/animConfig'
import type { ReferenceCatalog } from '../town/catalog'
import { appendBattleAnimWorldLog } from './battleAnimConfig'
import type { GameSession } from '../session/types'

export type CoverConfigPair = {
  effectName: string
  swapPct: number
}

const warnedKeys = new Set<string>()

export function resetCoverSwapConfigWarnings(): void {
  warnedKeys.clear()
}

export function warnCoverConfigOnce(
  session: GameSession,
  key: string,
  detail: string,
): GameSession {
  if (warnedKeys.has(key)) {
    return session
  }
  warnedKeys.add(key)
  return appendBattleAnimWorldLog(
    session,
    `[anim_config] ${key} ${detail} — cover swap skipped (instant art change).`,
  )
}

/** `EffectName,swapPct` from anim_config (swapPct 0–100). */
export function parseCoverConfigPair(
  catalog: ReferenceCatalog | null | undefined,
  key: string,
): CoverConfigPair | null {
  const raw = animConfigRaw(catalog, key)?.trim()
  if (!raw) {
    return null
  }
  const comma = raw.indexOf(',')
  if (comma < 0) {
    return null
  }
  const effectName = raw.slice(0, comma).trim()
  const swapPct = Number(raw.slice(comma + 1).trim())
  if (!effectName || !Number.isFinite(swapPct) || swapPct < 0 || swapPct > 100) {
    return null
  }
  return { effectName, swapPct }
}

export function coverSizePct(
  catalog: ReferenceCatalog | null | undefined,
): number {
  return positiveAnimConfig(catalog, 'cover_size_pct') ?? 100
}

export function coverGrowPct(
  catalog: ReferenceCatalog | null | undefined,
): number {
  const n = nonNegativeAnimConfig(catalog, 'cover_grow_pct')
  return n != null ? Math.min(100, n) : 25
}

export function coverFadePct(
  catalog: ReferenceCatalog | null | undefined,
): number {
  const n = nonNegativeAnimConfig(catalog, 'cover_fade_pct')
  return n != null ? Math.min(100, n) : 25
}

export function selfRezCorpseSec(
  catalog: ReferenceCatalog | null | undefined,
): number {
  return positiveAnimConfig(catalog, 'self_rez_corpse_sec') ?? 0.8
}

export function coverPolymorphConfig(
  catalog: ReferenceCatalog | null | undefined,
): CoverConfigPair | null {
  return parseCoverConfigPair(catalog, 'cover_polymorph')
}

export function coverRezConfig(
  catalog: ReferenceCatalog | null | undefined,
): CoverConfigPair | null {
  return parseCoverConfigPair(catalog, 'cover_rez')
}

export function coverRezPhoenixConfig(
  catalog: ReferenceCatalog | null | undefined,
): CoverConfigPair | null {
  return parseCoverConfigPair(catalog, 'cover_rez_phoenix')
}

const COVER_CONFIG_KEYS = [
  'cover_polymorph',
  'cover_rez',
  'cover_rez_phoenix',
] as const

export function coverEffectNamesForPreload(
  catalog: ReferenceCatalog | null | undefined,
): string[] {
  const out: string[] = []
  for (const key of COVER_CONFIG_KEYS) {
    const pair = parseCoverConfigPair(catalog, key)
    if (pair) {
      out.push(pair.effectName)
    }
  }
  return [...new Set(out)]
}