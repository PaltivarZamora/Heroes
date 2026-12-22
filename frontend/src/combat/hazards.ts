import type { ReferenceCatalog } from '../town/catalog'
import type { CombatHeroes } from './attack'
import type { CombatBattle, CombatTile } from './battle'
import { applyFireGroundDamage } from './groundEffect'
import { applyMoatEntryDamage, type MoatTick } from './moat'

export type HazardTick = MoatTick & {
  fireDamage: number
  fireHits: number
  fireKilled: number
  fireLabel: string
  /** Moat / non-fire lines only (Fire is summarized separately when walking). */
  moatLines: string[]
  displayBundles?: import('./combatDisplayEvent').HitDisplayBundle[]
  spellFxMoments?: import('./spellFxMoments').SpellFxMoment[]
}

/**
 * Moat + Fire/Storm. Call at turn-start, walk entry, and turn-end
 * (skip turn-end when walk entry already applied hazards this action).
 * Moat damage comes from ground_effect (siege stamp); Fire/Storm from zones.
 * Mud Sprite absorb growth is turn-start only — see applyTerrainGrowth.
 */
export function applyStandingHazards(
  battle: CombatBattle,
  stackId: string,
  catalog: ReferenceCatalog,
  tiles: CombatTile[],
  heroes?: CombatHeroes,
  random: () => number = Math.random,
): HazardTick {
  const moat = applyMoatEntryDamage(battle, stackId, catalog, tiles)
  const fire = applyFireGroundDamage(
    moat.battle,
    stackId,
    catalog,
    tiles,
    heroes,
    random,
  )
  const spellFxMoments = [
    ...(moat.spellFxMoments ?? []),
    ...(fire.spellFxMoments ?? []),
  ]
  return {
    battle: fire.battle,
    lines: [...moat.lines, ...fire.lines],
    hitKeys: [...new Set([...moat.hitKeys, ...fire.hitKeys])],
    fireDamage: fire.damage,
    fireHits: fire.damage > 0 ? 1 : 0,
    fireKilled: fire.killed,
    fireLabel: fire.label,
    moatLines: moat.lines,
    displayBundles: [
      ...(moat.displayBundles ?? []),
      ...(fire.displayBundles ?? []),
    ],
    ...(spellFxMoments.length > 0 ? { spellFxMoments } : {}),
  }
}
