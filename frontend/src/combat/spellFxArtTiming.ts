import type { BattleImpactEffectArt } from './battleProjectile'
import type { BattleAnimSettings } from './battleAnimConfig'
import { battleUnitSheetFps } from './battleAnimConfig'
import type { SpellFxSettings } from './spellFxConfig'

export function isSpellFxStillArt(art: BattleImpactEffectArt): boolean {
  return art.spellFxStill === true
}

export function spellFxArtPlaybackFps(
  art: BattleImpactEffectArt,
  settings: BattleAnimSettings,
): number {
  const sheetFps = (art as { sheetAnimFps?: number }).sheetAnimFps
  if (sheetFps != null && sheetFps > 0) {
    return sheetFps
  }
  return battleUnitSheetFps(settings, 'Hit')
}

/** In-place spell art (glow, ground, cue, …): sheet plays frames; still holds + fades. */
export function spellFxInPlacePlayTiming(
  art: BattleImpactEffectArt,
  battleSettings: BattleAnimSettings,
  spellSettings: SpellFxSettings,
  stepSec?: number | null,
): { fps: number; durationMs: number; still: boolean } {
  const fps = spellFxArtPlaybackFps(art, battleSettings)
  if (isSpellFxStillArt(art)) {
    const sec =
      stepSec != null && stepSec > 0 ? stepSec : spellSettings.stillSec
    return {
      fps,
      durationMs: Math.max(1, sec * 1000),
      still: true,
    }
  }
  return {
    fps,
    durationMs: Math.max(1, art.durationMs(fps)),
    still: false,
  }
}

export function spellFxArtPlayDurationMs(
  art: BattleImpactEffectArt,
  settings: BattleAnimSettings,
  spellSettings?: SpellFxSettings | null,
  stepSec?: number | null,
): number {
  if (spellSettings) {
    return spellFxInPlacePlayTiming(
      art,
      settings,
      spellSettings,
      stepSec,
    ).durationMs
  }
  const fps = spellFxArtPlaybackFps(art, settings)
  return Math.max(1, art.durationMs(fps))
}

/** Opacity 0→1 in the first ~12%, 1→0 over the last third. */
export function spellFxStillFadeOpacity(progress: number): number {
  if (progress <= 0 || progress >= 1) {
    return 0
  }
  const fadeInEnd = 0.12
  if (progress < fadeInEnd) {
    return progress / fadeInEnd
  }
  const fadeOutStart = 2 / 3
  if (progress >= fadeOutStart) {
    return (1 - progress) / (1 - fadeOutStart)
  }
  return 1
}