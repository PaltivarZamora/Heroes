import type { Axial } from '../hex/hero'
import type { Hero } from '../session/types'
import { resolveAbility } from '../combat/ability'
import type {
  CombatBattle,
  CombatSide,
  CombatStack,
  CombatTile,
} from '../combat/battle'
import { clearStatDebuffs, stackMaxHealth } from '../combat/battle'
import type { CombatHeroes } from '../combat/attack'
import {
  conditionInflictWouldBeUseful,
  hasNegativeCondition,
} from '../combat/condition'
import type { AbilityRow, ReferenceCatalog } from '../town/catalog'
import { healMinUsePctFromCatalog } from './allyHealCombat'
import type { AbilityEffectKind } from './heroAbility'
import { aiAbilityPreviewTimedOut } from './abilityPreviewBudget'
import { appendAiTrace } from './trace'

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  return value as Record<string, unknown>
}

function asFinite(value: unknown): number | null {
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : null
}

function effectProbe(
  stats: Record<string, unknown>,
  kind: AbilityEffectKind,
): Record<string, unknown> {
  if (kind === 'dmg' || kind === 'debuff' || kind === 'condition') {
    return asRecord(stats.enemy_effect) ?? stats
  }
  if (kind === 'heal' || kind === 'buff') {
    return asRecord(stats.ally_effect) ?? stats
  }
  return stats
}

function cloneBattleForPreview(battle: CombatBattle): CombatBattle | null {
  try {
    return structuredClone(battle)
  } catch {
    try {
      return JSON.parse(JSON.stringify(battle)) as CombatBattle
    } catch {
      return null
    }
  }
}

function battleStateFingerprint(
  battle: CombatBattle,
  tiles: CombatTile[],
): string | null {
  try {
    const stacks = [...battle.stacks].sort((a, b) => a.id.localeCompare(b.id))
    const tombs = [...(battle.tombstones ?? [])].sort((a, b) =>
      a.id.localeCompare(b.id),
    )
    const ground = [...(battle.groundEffects ?? [])].sort((a, b) =>
      a.id.localeCompare(b.id),
    )
    const tilesNorm = [...tiles].sort((a, b) => a.q - b.q || a.r - b.r)
    return JSON.stringify({
      stacks,
      tombstones: tombs,
      groundEffects: ground,
      recurringHeals: battle.recurringHeals ?? [],
      tiles: tilesNorm,
    })
  } catch {
    return null
  }
}

function quickRejectReason(
  stats: Record<string, unknown>,
  kind: AbilityEffectKind,
  targets: CombatStack[],
  catalog: ReferenceCatalog,
): string | null {
  const probe = effectProbe(stats, kind)
  const conditionId = Math.floor(asFinite(stats.inflicts_condition) ?? 0)
  if (conditionId > 0) {
    const tag = asFinite(stats.target_tag_required)
    const useful = targets.filter((row) =>
      conditionInflictWouldBeUseful(
        row,
        catalog,
        conditionId,
        tag != null ? Math.floor(tag) : null,
      ),
    )
    if (targets.length > 0 && useful.length === 0) {
      return 'condition already active or blocked'
    }
  }
  if (stats.clears_conditions === true || stats.clears_stat_debuffs === true) {
    const anyClear = targets.some((row) => {
      if (stats.clears_conditions === true && hasNegativeCondition(row, catalog)) {
        return true
      }
      if (stats.clears_stat_debuffs === true) {
        return clearStatDebuffs(row).cleared.length > 0
      }
      return false
    })
    if (targets.length > 0 && !anyClear) {
      return 'nothing to cleanse'
    }
  }
  const wantHeal =
    probe.drain_heal === true ||
    probe.heals_to_full === true ||
    asFinite(probe.flat_heal) != null
  if (kind === 'heal' && wantHeal) {
    const minPct = healMinUsePctFromCatalog(catalog)
    let anyHeal = false
    for (const row of targets) {
      if (row.qty <= 0) {
        continue
      }
      const full = stackMaxHealth(row, catalog)
      if (probe.heals_to_full === true) {
        if (row.topHealth < full) {
          anyHeal = true
          break
        }
        continue
      }
      const missing = Math.max(0, full - row.topHealth)
      if (missing <= 0) {
        continue
      }
      if (minPct == null) {
        anyHeal = true
        break
      }
      const pool =
        probe.drain_heal === true
          ? 9999
          : Math.max(0, Math.floor(asFinite(probe.flat_heal) ?? 0))
      const landed = Math.min(missing, pool)
      if (landed >= (pool * minPct) / 100) {
        anyHeal = true
        break
      }
    }
    if (targets.length > 0 && !anyHeal) {
      return 'no healable damage'
    }
  }
  return null
}

/** Same outcome rules as resolveAbility — deterministic rolls for preview (resist / chance). */
export function abilityCastWouldHaveEffect(
  battle: CombatBattle,
  catalog: ReferenceCatalog,
  tiles: CombatTile[],
  ability: AbilityRow,
  caster: Hero,
  casterSide: CombatSide,
  aim: { targetId: string | null; hex: Axial; lineDir?: Axial | null },
  heroes: CombatHeroes,
  targets: CombatStack[],
  kind: AbilityEffectKind,
): { ok: true } | { ok: false; reason: string } {
  try {
    if (aiAbilityPreviewTimedOut()) {
      return { ok: false, reason: 'preview time budget' }
    }
    const stats = asRecord(ability.stats)
    if (!stats) {
      return { ok: false, reason: 'not designed' }
    }
    if (
      stats.recurring_trigger === 'end_of_round' &&
      asFinite(stats.heal_pct_stat) != null
    ) {
      const pct = asFinite(stats.heal_pct_stat)
      if (
        (battle.recurringHeals ?? []).some(
          (row) =>
            row.side === casterSide && (pct == null || row.healPctStat === pct),
        )
      ) {
        return { ok: false, reason: 'recurring heal already active' }
      }
    }
    const quick = quickRejectReason(stats, kind, targets, catalog)
    if (quick) {
      return { ok: false, reason: quick }
    }
    const beforeFp = battleStateFingerprint(battle, tiles)
    if (beforeFp == null) {
      return { ok: false, reason: 'preview fingerprint failed' }
    }
    const cloned = cloneBattleForPreview(battle)
    if (!cloned) {
      return { ok: false, reason: 'preview clone failed' }
    }
    const resolved = resolveAbility(
      cloned,
      catalog,
      tiles,
      ability,
      caster,
      casterSide,
      aim,
      heroes,
      () => 0,
    )
    if (!resolved) {
      return { ok: false, reason: 'not designed' }
    }
    if (resolved.noOp === true) {
      return { ok: false, reason: 'resolve no-op' }
    }
    const afterTiles = resolved.tiles ?? tiles
    const afterFp = battleStateFingerprint(resolved.battle, afterTiles)
    if (afterFp == null) {
      return { ok: false, reason: 'preview fingerprint failed' }
    }
    if (beforeFp === afterFp) {
      return { ok: false, reason: 'unchanged after resolve' }
    }
    return { ok: true }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return { ok: false, reason: `preview error: ${msg}` }
  }
}

export function logAiSkipsAbility(abilityName: string, reason: string): void {
  appendAiTrace(`AI skips ${abilityName}: no effect (${reason})`)
}