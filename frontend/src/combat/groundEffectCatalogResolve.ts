import type { GroundEffectRow, ReferenceCatalog } from '../town/catalog'

export const MOAT_GROUND_EFFECT_TEMPLATE_ID = 8

const DEFAULT_STORM_EXPIRES_ROUNDS = 2
const DEFAULT_MOAT_FLAT_DMG = 15

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  return null
}

function fallbackGroundEffectRow(templateId: number): GroundEffectRow | null {
  if (templateId === 1) {
    return {
      id: 1,
      name: 'Smoke Cloud',
      description: null,
      mechanic: { type: 'passive_zone', effect: 'evasion_pct_stat' },
      hidden: false,
      image_path: 'Smoke_Cloud.png',
      display_rules: { layer: 'above_units' },
    }
  }
  if (templateId === 2) {
    return {
      id: 2,
      name: 'Explosive Trap',
      description: null,
      mechanic: {
        type: 'trigger_zone',
        trigger_move_types: ['Ground'],
        effect: 'aoe_dmg_and_stun',
      },
      hidden: true,
      image_path: 'Explosive_Trap.png',
      display_rules: { layer: 'below_units' },
    }
  }
  if (templateId === 3) {
    return {
      id: 3,
      name: 'Shadow',
      description: null,
      mechanic: {
        type: 'passive_zone',
        effect: 'shadow',
        growth: {
          trigger: 'end_of_round',
          chance_pct_per_hero_level: 2,
          blocked_by_other_ground_effects: true,
          stacks_per_necromancer_hero: true,
        },
      },
      hidden: false,
      image_path: 'Shadow.png',
      display_rules: { layer: 'below_units' },
    }
  }
  if (templateId === 4) {
    return {
      id: 4,
      name: 'Barricade',
      description: null,
      mechanic: {
        type: 'passive_zone',
        effect: 'obstacle',
        blocks_movement: true,
        blocks_los: true,
        is_blocked: true,
      },
      hidden: false,
      image_path: 'Barricade.png',
      display_rules: { layer: 'below_units' },
    }
  }
  if (templateId === 5) {
    return {
      id: 5,
      name: 'Void',
      description: null,
      mechanic: {
        type: 'passive_zone',
        effect: 'void',
        blocks_movement: true,
        blocks_los: true,
        is_blocked: true,
      },
      hidden: false,
      image_path: 'Void.png',
      display_rules: { layer: 'below_units' },
    }
  }
  if (templateId === 6) {
    return {
      id: 6,
      name: 'Fire',
      description: null,
      mechanic: {
        type: 'entry_and_turn_start_damage',
        effect: 'fire',
        blocks_movement: false,
        blocks_los: false,
        fizzle_still_counts_as_drop: true,
      },
      hidden: false,
      image_path: 'Fire.png',
      display_rules: { layer: 'above_units' },
    }
  }
  if (templateId === 7) {
    return {
      id: 7,
      name: 'Storm',
      description: null,
      mechanic: {
        type: 'entry_and_turn_start_damage',
        effect: 'storm',
        bonus_dmg_tag: 8,
        bonus_dmg_mult: 1.5,
        auto_expires_rounds: DEFAULT_STORM_EXPIRES_ROUNDS,
        blocks_movement: false,
        blocks_los: false,
      },
      hidden: false,
      image_path: 'Storm.png',
      display_rules: { layer: 'above_units' },
    }
  }
  if (templateId === MOAT_GROUND_EFFECT_TEMPLATE_ID) {
    return {
      id: MOAT_GROUND_EFFECT_TEMPLATE_ID,
      name: 'Moat',
      description: null,
      mechanic: {
        type: 'entry_and_turn_start_damage',
        effect: 'moat',
        flat_dmg: DEFAULT_MOAT_FLAT_DMG,
        blocks_movement: false,
        blocks_los: false,
      },
      hidden: false,
      image_path: null,
      display_rules: { layer: 'below_units' },
    }
  }
  return null
}

function groundEffectById(
  catalog: ReferenceCatalog,
  id: number,
): GroundEffectRow | null {
  return catalog.ground_effect.find((row) => row.id === id) ?? null
}

/** Catalog row, or known-id fallback when ground_effect isn't loaded yet. */
export function resolveGroundEffectTemplate(
  catalog: ReferenceCatalog,
  templateId: number,
): GroundEffectRow {
  const live = groundEffectById(catalog, templateId)
  const fallback = fallbackGroundEffectRow(templateId)
  if (!live && !fallback) {
    return {
      id: templateId,
      name: 'Ground Effect',
      description: null,
      mechanic: null,
      hidden: false,
      image_path: null,
      display_rules: { layer: 'below_units' },
    }
  }
  if (!live) {
    return fallback!
  }
  if (!fallback) {
    return live
  }
  const fallbackLayer = fallback.display_rules?.layer
  const liveLayer = live.display_rules?.layer
  return {
    ...fallback,
    ...live,
    mechanic: {
      ...(asRecord(fallback.mechanic) ?? {}),
      ...(asRecord(live.mechanic) ?? {}),
    },
    image_path: live.image_path ?? fallback.image_path,
    display_rules: {
      ...(fallback.display_rules ?? {}),
      ...(live.display_rules ?? {}),
      layer:
        fallbackLayer === 'above_units' || liveLayer === 'above_units'
          ? 'above_units'
          : (liveLayer ?? fallbackLayer ?? 'below_units'),
    },
    hidden: live.hidden || fallback.hidden,
    name: live.name || fallback.name,
  }
}

export function combatGroundEffectDisplayLayer(
  catalog: ReferenceCatalog,
  templateId: number,
): 'above_units' | 'below_units' {
  const layer = resolveGroundEffectTemplate(catalog, templateId).display_rules
    ?.layer
  return layer === 'above_units' ? 'above_units' : 'below_units'
}

/** Barricade-style zones paint in foot-y order with living units (not flat below_units). */
export function groundEffectDepthSortsWithUnits(
  catalog: ReferenceCatalog,
  templateId: number,
): boolean {
  const row = resolveGroundEffectTemplate(catalog, templateId)
  const mechanic = row.mechanic
  if (mechanic?.blocks_movement === true && mechanic?.is_blocked === true) {
    return true
  }
  return templateId === 4
}