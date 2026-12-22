import {
  GOLD_RESOURCE_ID,
  RESOURCES,
  applyResourceCatalog,
  costKeyToResourceId,
  formatAmount,
  resourceById,
} from '../hex/resources'
import type { DataStatus } from '../hex/debug'
import { slotFromPlayerId } from '../session/types'
import { appendBattleAnimCombatLog } from '../combat/battleAnimLogBridge'
import { parseAbilityFx } from '../combat/spellFxParse'
import type { AbilityFx } from '../combat/spellFxTypes'
import { logConfigOnce } from '../session/configLog'
import { parseFootprint as parseFootprintCode } from '../combat/footprint'
import {
  BUILDING_SLOT_HANGER,
  BUILDING_SLOT_LIBRARY,
  BUILDING_SLOT_MARKETPLACE,
  BUILDING_SLOT_TAVERN,
  BUILDING_SLOT_TOWN_UNIQUE,
  buildingInSlot,
} from './buildingSlots'
import { enrichCatalogUnits } from './enrichCatalogUnits'
import { asStatRows, type StatRow } from './statCatalog'
import {
  asItemAdjs,
  asItemTemplates,
  asItemTypes,
  asRarities,
  auditItemSlotTypes,
  type ItemAdjRow,
  type ItemTemplateRow,
  type ItemTypeRow,
  type RarityRow,
} from '../items/itemCatalog'
import {
  equippedItemBonuses,
  mergeHeroStats,
} from '../items/bonuses'
import type { Hero } from '../session/types'
import {
  auditUpgradePairing,
  unitDwellingLevel,
  advancedUnitsFor,
} from './unitUpgrade'
import {
  TAG_AUTO_TARGET_RANDOM_ENEMY,
  TAG_AUTO_TARGET_RANDOM_WALL,
  unitHasNamedTag,
  unitHasTag,
} from './unitTags'

export type CostMap = Record<number, number>

export type RequireClause = { all: number[] } | { any: number[] }

export type BuildingRow = {
  id: number
  name: string
  town_id: number
  class_id: number | null
  cost: CostMap | null
  effect_type: string
  payload: Record<string, unknown> | null
  destroy_cost: CostMap | null
  slot_num: number | null
  image_path: string | null
  /** Catalog building level in its slot. 1 = Build root; 2+ = Upgrade. */
  level: number
  /** Cross-slot gates. Null/empty always passes. */
  requires: RequireClause[] | null
  /** Weekly unit growth added to recruit_qty on week rollover. */
  growth: number | null
}

export type UnitRow = {
  id: number
  name: string
  bldg_id: number | null
  /** Catalog `unit.town_id` (faction). Null falls back to dwelling town. */
  town_id: number | null
  /** Catalog `unit.class_id`. Null falls back to the dwelling's class. */
  class_id: number | null
  /** Catalog `unit.tier`. Null falls back to dwelling army slot only. */
  tier: number | null
  cost: CostMap | null
  image_path: string | null
  /**
   * Battlefield footprint shape code (`1x1` | `1x2` | `2x1` | `2x2` | `3x2` | `3x3`).
   * Null / missing → `1x1`.
   */
  footprint: string | null
  /** Null speed = never acts (no initiative, no log). */
  speed: number | null
  /** Attack-in-place only; Speed may still be set for turn order. */
  stationary: boolean
  move_type_id: number | null
  health: number
  defense: number
  resistance: number
  dmg_type: string | null
  min_dmg: number
  max_dmg: number
  min_range: number
  max_range: number
  /** Battlefield retaliation. Always a resolved spec (null data → default). */
  retaliation: UnitRetaliation
  abilities: UnitCombatAbilities
  /** Catalog `unit_tag.id` values from unit.tags. */
  tags: number[]
  /** True when catalog JSON had a non-empty `abilities` object. */
  has_abilities: boolean
  /** True when `abilities.shape` was set explicitly in catalog JSON. */
  abilities_shape_in_data: boolean
  /** Sight blocker. Drawbridge open/closed is separate and ignores this. */
  blocks_los: boolean
  /** Per-creature cost to upgrade this base unit into its Advanced form. */
  upgrade_cost: CostMap | null
  /** Dwelling tier in catalog: 1 = base, 2 = upgraded (same town/tier/class branch). */
  level: number
  /** Reference `projectile.id`; null = streak fallback when ranged. */
  projectile_id: number | null
  /** Battle move slide seconds per hex; null = anim_config.battle_move_sec_per_hex. */
  move_sec_per_hex: number | null
  /** Idle sheet frames per second; null = anim_config.battle_idle_fps. Advanced uses its own row. */
  idle_fps: number | null
  /** When true, own Idle sheet loops continuously; when false, play once then stand pause cycle. */
  idle_loop: boolean
  /** Battle/world sprite scale vs global anim_config; null = 100. Advanced uses its own row. */
  sprite_scale_pct: number | null
  /** Attack sheet loop range [start, end] (0-based) for charge_line spin during travel. */
  charge_loop_frames: readonly [number, number] | null
  /** Move sheet loop range [first, last] (anim frames, no _Stand); null = legacy full-sheet loop. */
  move_loop_frames: readonly [number, number] | null
  /**
   * When set (0–100), display strike moment = Attack clip × pct/100 (not sound).
   * NULL → sheet sound_start_pct; advanced may inherit basic when Attack sheet is borrowed.
   */
  attack_strike_pct: number | null
  /** Mid-battle appear motion when no Appear sheet: rise | rain | null. */
  appear_style: 'rise' | 'rain' | null
  /** Optional impact sheet name under assets/projectiles. */
  appear_effect: string | null
}

export type ProjectileRow = {
  id: number
  name: string
  /** `flight` (default) or `shape` area overlay. */
  kind: string
  scale_pct: number
  /** Flight impact height % of hex; null → anim_config.impact_scale_pct. */
  impact_scale_pct: number | null
  start_offset_pct: number
  end_offset_pct: number
  height_pct: number
  motion: string
  impact_effect: string | null
  /** When Hit/Die start during shape overlay (0–100). */
  hit_pct: number
}

export type UnitRetaliation = {
  /** `'default'` → `retaliation_default_dmg_mult` at read time. */
  dmgPct: number | 'max' | 'default'
  times: number | 'unlimited'
  preemptive: boolean
  /**
   * When set (and not `single`), retaliation uses the same geometry as
   * normal attacks (pulse, cleave, …). Omitted = classic single-target.
   */
  shape?: AttackShapeKind
  radius?: number
  /** Chain retaliation: hop count (Zealot). */
  jumps?: number
  /** Chain retaliation: % damage drop per hop (Zealot). */
  falloff?: number
  /** Chronomancer: on retaliation trigger, roll to teleport the attacker. */
  teleportsAttacker?: boolean
  /** Flat % chance (before resist) for teleportsAttacker. */
  teleportChancePct?: number
  /** Stat the attacker rolls to resist the teleport. */
  resistStat?: 'resistance' | 'defense' | null
}

export type AttackShapeKind =
  | 'single'
  | 'cleave'
  | 'aoe'
  | 'pulse'
  | 'chain'
  | 'beam'
  /** Move like CHARGE; pierce-damage enemies on the traveled origin→target corridor. */
  | 'charge_line'
  | 'multi'
  | 'rain'
  | 'breath'
  /** Pyromaniac: single-target damage + clockwise Fire spiral (no AOE damage). */
  | 'spiral'

export type AutoTargetKind =
  | 'random_wall_segment'
  | 'random_enemy'
  | 'random_enemy_los'
  | 'most_injured_ally'

export type UnitCombatAbilities = {
  no_enemy_retaliation: boolean
  shape: AttackShapeKind
  radius: number
  jumps: number
  falloff: number
  targets: number
  rows: number
  autoTarget: AutoTargetKind | null
  skipIfNone: boolean
  /** Catalog condition.id inflicted on a successful attack. */
  inflictsCondition: number | null
  /** Which unit stat the target rolls to resist that condition. */
  resistStat: 'resistance' | 'defense' | null
  /** Forced turns remaining when the condition lands. */
  conditionDuration: number
  /** Same as hero ability breaks_on_damage → conditionExtra on inflict. */
  breaksOnDamage: boolean
  /** Same as hero ability break_chance_pct_stat (× target Res per round). */
  breakChancePctStat: number | null
  /** Finger of Death / Assassin: overflow kills an extra creature. */
  killOnOverflow: boolean
  /** Assassin: % chance of a free second attack on own turns. */
  chancePct: number | null
  /** When true with chancePct, bonus attack never fires on retaliation. */
  extraAttackOnAttackOnly: boolean
  /**
   * Flat % of live Speed to cut on hit (Vines Thorned Lash). Paired with
   * chancePct + resistStat + conditionDuration (from debuff_duration).
   */
  speedDebuffPct: number | null
  /** Leave ground_effect while moving (Void origin, or full_path trail). */
  leavesGroundEffectOnMove: boolean
  /** Leave ground_effect on attack geometry (any shape via geometricHexes). */
  leavesGroundEffectOnAttack: boolean
  leavesGroundEffectOnRetaliate: boolean
  /** Catalog ground_effect.id for leave-on-move / leave-on-attack. */
  groundEffectId: number | null
  /** Fire (and similar): take zero damage from Fire entry/turn-start. */
  immuneToFire: boolean
  /** Storm ground effect (id 7): zero entry/turn-start damage. */
  immuneToLightning: boolean
  /** Nature-tagged spell damage (stats.element nature): no damage. */
  immuneToNature: boolean
  /**
   * When true with leaves_ground_effect_on_move: paint every entered hex
   * (Worms / Skeleton Riders). When false: only the single vacated origin
   * hex once per move (Void).
   */
  fullPath: boolean
  /** Goblin Hammersmith: may also target allies with this unit_tag.id. */
  canTargetAllyIfTag: number | null
  /** When targeting a tagged ally, heal instead of damaging. */
  healOnAllyTarget: boolean
  /** Heal amount per creature in this stack (× qty). */
  healAmtPerUnit: number | null
  /** Ally heal: floor(heroStat / div × healer qty); replaces heal_amt_per_unit. */
  healFormula: { heroStatId: number; div: number } | null
  /** Ally heal: leftover pool may revive fallen creatures (up to startingQty). */
  healRevive: boolean
  /** Bouncy Bomb: when this stack's creatures die, pulse min_dmg × deaths. */
  killChainPulse: boolean
  /** Flesh Golem: flat % chance per Living kill to grow qty by growsQtyOnKill. */
  killAbsorbChancePct: number | null
  /** Victim must have ALL of these unit_tag.ids (e.g. Humanoid+Living). */
  killAbsorbTagsRequired: number[]
  /** Victim creature tier must equal this (Pit Fiend Arch). */
  killAbsorbRequiresTier: number | null
  /**
   * `per_attack`: +growsQtyOnKill once when the attack kills ≥1 qualifying
   * creature. Default / omitted: roll or grant once per creature killed.
   */
  killAbsorbTrigger: 'per_attack' | null
  /** Qty (and startingQty) gained on a successful absorb. */
  growsQtyOnKill: number | null
  /** Beam: flat damage adds this × hex-distance to min_dmg along the line. */
  dmgIncreasePerHex: number | null
  /** Charge: escalate damage once per hex walked before the strike. */
  chargeDmgEscalation: boolean
  /** Charge: chance% = hero.strength × this (usually 1). */
  escalationChancePctStat: number | null
  /** Charge: multiply current damage by this on a successful roll (e.g. 1.5). */
  escalationMult: number | null
  /** Charge: if floor(mult) gains &lt; this, force +this instead. */
  escalationMinIncrease: number | null
  /**
   * Flat speed cut of floor(hero.strength / div) on hit (Gladiator).
   * Uses chancePct + resistStat + conditionDuration for proc/resist/length.
   */
  speedDebuffFlatStatDiv: number | null
  /** Bonus damage vs targets with any of these unit_tag.ids (with bonusDmgMult). */
  bonusDmgTags: number[]
  /** Multiply strike damage when the target has any bonusDmgTags entry (e.g. 2 = double). */
  bonusDmgMult: number | null
  /** Illusions: AI threat scoring treats this stack as a real combat threat. */
  aiTreatAsThreat: boolean
  /** Arcane Shield: Magic damage is fully negated; Physical applies normally. */
  immuneToMagicDmg: boolean
  /**
   * Blink movement: relocate to any LOS hex (ignore Speed distance budget).
   * Pair with requiresLos / respectsHexSize.
   */
  blinkMovement: boolean
  /** When blinkMovement: destination must have clear line of sight. */
  requiresLos: boolean
  /** When blinkMovement: footprint/hex_size must fit (always enforced). */
  respectsHexSize: boolean
  /** Chronomancer: swap Speeds with a faster target for speedSwapDuration. */
  speedSwapIfTargetFaster: boolean
  /** Rounds the speed swap lasts (default 1). */
  speedSwapDuration: number
  /** High Priestess: after a kill, fully heal the most-injured Temple ally. */
  healMostInjuredOnKill: boolean
  /** With healMostInjuredOnKill: restore the stack completely (qty + front HP). */
  healFull: boolean
  /**
   * Inquisitor Grand: after a kill, chance% = hero.strength × this to act again.
   * Uncapped across successive turns (Fervor-style).
   */
  extraTurnOnKill: boolean
  /** Multiplier for strength→% chance (extra_turn_on_kill / Ninja chain). */
  chancePctFlatStat: number | null
  /**
   * Ninja: after each successful bonus attack, halve the chance and roll again
   * until a roll fails (STR × chancePctFlatStat starts the chain).
   */
  chanceHalvesEachAttempt: boolean
  /**
   * Ninja / similar: enable STR×chancePctFlatStat bonus-attack rolls
   * (distinct from Assassin's flat chancePct + extraAttackOnAttackOnly).
   */
  grantsSecondAttack: boolean
  /** Angelic Warrior: always fire a second strike in the same action. */
  dualAttack: boolean
  /** Damage type of the second dual-attack strike. */
  secondAttackDmgType: 'Physical' | 'Magic' | null
  secondAttackMinDmg: number | null
  secondAttackMaxDmg: number | null
  /** Dual attack: defender retaliates once after both hits (not between). */
  retaliateOnceAfterBoth: boolean
  /** Divine Aura Master: ally stacks within this hex radius pool into attack qty (+1 per stack). */
  auraRadius: number | null
  /** When true with auraRadius: +1 effective qty per nearby Temple ally stack (not sum of their units). */
  auraCountsAlliesAsExtraQty: boolean
  /** Mud Sprite: grow at turn-start only when on these `terrain.id` values. */
  absorbTerrainIds: number[]
  /**
   * Legacy: old terrain_type.id for Mud growth (unused — prefer absorbTerrainIds).
   */
  terrainGrowthTerrainTypeId: number | null
  /**
   * Legacy flat growth amount (unused). Mud Sprite grows by floor(qty/10), min 1.
   */
  terrainGrowthAmount: number | null
  /** Fire leave-behind / spiral: `terrain.id` values that fizzle Fire placement. */
  fizzleTerrainIds: number[]
  /** Tidal Caller: clear this ground_effect.id along the attack path (Fire = 6). */
  clearsGroundEffectId: number | null
  /** Thunder Lizard / Tempest: chance% = hero.intel × this. */
  chancePctIntelStat: number | null
  /** Tempest: after move stops, scatter ground_effect in attack radius. */
  scatterGroundEffectOnMoveStop: boolean
  /** Pyromaniac spiral: % subtracted from chance after each successful Fire place. */
  spiralChanceDecayPct: number | null
  /** Phoenix: roll self-rez immediately on full wipe. */
  selfRezOnWipe: boolean
  /** Phoenix: chance uses floor(intel / this). */
  selfRezChanceStatDiv: number | null
  /** Phoenix: max self-rez chance (never 100%). */
  selfRezCapPct: number | null
  /** Phoenix: multiply chance by Phoenix deaths this round (incl. wipe). */
  selfRezBasedOnKillsThisRound: boolean
  /** Ghoul-style permanent stat debuff on hit (see `stat_shred` JSON). */
  statShred: UnitStatShredConfig | null
  /** Self stacking buff on own landed hits (see `self_buff` JSON). */
  selfBuff: UnitStatShredConfig | null
  /** Bless a random ally on own landed hits (see `ally_buff` JSON). */
  allyBuff: UnitAllyBuffConfig | null
  /** Heal tagged allies in the attack shape area (see `area_ally_heal` JSON). */
  areaAllyHeal: AreaAllyHealConfig | null
  /** Bonus ranged shots after a qualifying main attack (see `extra_shots`). */
  extraShots: ExtraShotsConfig | null
  /** After each own attack: chance for another turn (see `extra_turn_chance`). */
  extraTurnChance: ExtraTurnChanceConfig | null
  /** Siege battles: +heroStat × mult % physical damage. */
  siegeBonusPhys: HeroStatMultConfig | null
  /** Summon this unit id after offensive kills (see summonOnKillStat/Div). */
  summonOnKillUnitId: number | null
  /** `stat.id` on the commanding hero for qty (e.g. 2 = STR). */
  summonOnKillStat: number | null
  /** Qty per kill: max(1, floor(heroStat / div)) × kills this attack. */
  summonOnKillStatDiv: number | null
  /** Pull a ranged target adjacent before resolving the attack shape. */
  pullTarget: boolean
  /** Attack places a hidden trap on an empty in-range hex (no direct damage). */
  placesTrap: boolean
  /** `ground_effect` template for `places_trap` (e.g. Explosive Trap). */
  trapGroundEffectId: number | null
  /** Blast radius when the trap triggers. */
  trapRadius: number
  /** Auto-detonate at start of round placed + N if untripped (null = never). */
  trapFuseRounds: number | null
  /** Start of own turn: heal front creature by this % of missing HP (100 = full). */
  regenPct: number | null
  /** After moving without attacking this turn: gain Vanish until this stack's next turn. */
  vanishOnMoveNoAttack: boolean
  /** After own attack + retaliation: snap back to turn-start hex. */
  retreatAfterAttack: boolean
  /**
   * When false on the silenced unit: Silence blocks all attacks (legacy).
   * Omitted or true: Silence blocks Magic attacks only (default).
   */
  silenceBlocksMagicAttackOnly: boolean
  /** Chance to leave `ground_effect_id` on attack path (before condition `chance_pct`). */
  groundEffectChancePct: number | null
}

export const DEFAULT_UNIT_RETALIATION: UnitRetaliation = {
  dmgPct: 'default',
  times: 1,
  preemptive: false,
}

export type StatShredTarget =
  | 'speed'
  | 'defense'
  | 'resistance'
  | 'phys_dmg'
  | 'magic_dmg'
  | 'max_hp'
  | 'crit'
  | 'random'

export type UnitStatShredConfig = {
  targetStat: StatShredTarget
  heroStatId: number
  mult: number
}

export type UnitAllyBuffConfig = UnitStatShredConfig & {
  minGain: number
  target: 'random_ally' | 'adjacent_allies'
}

export type AreaAllyHealConfig = {
  heroStatId: number
  mult: number
  allyTagId: number | null
}

export type ExtraShotsConfig = {
  count: number
  dmgPct: number
}

export type HeroStatMultConfig = {
  heroStatId: number
  mult: number
}

export type ExtraTurnChanceConfig = HeroStatMultConfig & {
  maxChain: number
}

export const DEFAULT_UNIT_ABILITIES: UnitCombatAbilities = {
  no_enemy_retaliation: false,
  shape: 'single',
  radius: 1,
  jumps: 1,
  falloff: 0,
  targets: 1,
  rows: 2,
  autoTarget: null,
  skipIfNone: false,
  inflictsCondition: null,
  resistStat: null,
  conditionDuration: 1,
  breaksOnDamage: false,
  breakChancePctStat: null,
  killOnOverflow: false,
  chancePct: null,
  extraAttackOnAttackOnly: false,
  speedDebuffPct: null,
  leavesGroundEffectOnMove: false,
  leavesGroundEffectOnAttack: false,
  leavesGroundEffectOnRetaliate: false,
  groundEffectId: null,
  immuneToFire: false,
  immuneToLightning: false,
  immuneToNature: false,
  fullPath: false,
  canTargetAllyIfTag: null,
  healOnAllyTarget: false,
  healAmtPerUnit: null,
  healFormula: null,
  healRevive: false,
  killChainPulse: false,
  killAbsorbChancePct: null,
  killAbsorbTagsRequired: [],
  killAbsorbRequiresTier: null,
  killAbsorbTrigger: null,
  growsQtyOnKill: null,
  dmgIncreasePerHex: null,
  chargeDmgEscalation: false,
  escalationChancePctStat: null,
  escalationMult: null,
  escalationMinIncrease: null,
  speedDebuffFlatStatDiv: null,
  bonusDmgTags: [],
  bonusDmgMult: null,
  aiTreatAsThreat: false,
  immuneToMagicDmg: false,
  blinkMovement: false,
  requiresLos: false,
  respectsHexSize: false,
  speedSwapIfTargetFaster: false,
  speedSwapDuration: 1,
  healMostInjuredOnKill: false,
  healFull: false,
  extraTurnOnKill: false,
  chancePctFlatStat: null,
  chanceHalvesEachAttempt: false,
  grantsSecondAttack: false,
  dualAttack: false,
  secondAttackDmgType: null,
  secondAttackMinDmg: null,
  secondAttackMaxDmg: null,
  retaliateOnceAfterBoth: false,
  auraRadius: null,
  auraCountsAlliesAsExtraQty: false,
  absorbTerrainIds: [],
  terrainGrowthTerrainTypeId: null,
  terrainGrowthAmount: null,
  fizzleTerrainIds: [],
  clearsGroundEffectId: null,
  chancePctIntelStat: null,
  scatterGroundEffectOnMoveStop: false,
  spiralChanceDecayPct: null,
  selfRezOnWipe: false,
  selfRezChanceStatDiv: null,
  selfRezCapPct: null,
  selfRezBasedOnKillsThisRound: false,
  statShred: null,
  selfBuff: null,
  allyBuff: null,
  areaAllyHeal: null,
  extraShots: null,
  extraTurnChance: null,
  siegeBonusPhys: null,
  summonOnKillUnitId: null,
  summonOnKillStat: null,
  summonOnKillStatDiv: null,
  pullTarget: false,
  placesTrap: false,
  trapGroundEffectId: null,
  trapRadius: 0,
  trapFuseRounds: null,
  regenPct: null,
  vanishOnMoveNoAttack: false,
  retreatAfterAttack: false,
  silenceBlocksMagicAttackOnly: true,
  groundEffectChancePct: null,
}

export type MoveTypeRow = {
  id: number
  /** Display / legacy alias — usually same as `value`. */
  name: string
  /** Canonical `move_type.value` from the DB (prefer this for lookups). */
  value: string
  description: string | null
}

export type AppConfigRow = {
  key: string
  value: string
  description: string | null
}

export type KeybindRow = {
  action: string
  label: string
  key: string
  alt_key: string | null
  scope: string
  rebindable: boolean
  sort_order: number
}

/** `map_config` / `ai_config` jsonb rows — value stays decoded (object/number/array). */
export type JsonConfigRow = {
  key: string
  value: unknown
  description: string | null
}

/** Hex-transition / wedge system (`terrain` table). */
export type TerrainRow = {
  id: number
  name: string
  z_order: number
  is_blocker: boolean
  is_seedable: boolean
  exclusion: unknown[]
  /**
   * Pair buffers: `{ other_terrain_id: buffer_terrain_id }`.
   * When this terrain would share an edge with `other`, wedges use `buffer`
   * instead (2-hex border: both sides wedge toward the buffer).
   */
  required_buffer: Record<number, number>
  color: string
  image_path: string | null
  move_cost: number | null
}

/** World prop seed definitions (`prop` table). */
export type PropRow = {
  id: number
  name: string
  file_name: string
  variant_count: number
  is_blocker: boolean
  /**
   * Battle LOS: independent of `is_blocker`. When true, every hex in the
   * prop's footprint blocks line of sight.
   */
  is_los_blocker: boolean
  /** terrain.id → density (0..1 independent placement chance). */
  terrain_rules: Record<number, number>
  /**
   * From `terrain_rules.naval_only` — excluded from world + normal battle
   * prop rolls; naval layout places these explicitly (BR S9-12).
   */
  naval_only: boolean
  /**
   * From `terrain_rules.wall` — placed only by the zones/walls layer.
   * Excluded from world scatter and from battlefield prop sampling.
   */
  wall: boolean
  /** From `terrain_rules.bridge_only` — river bridges; not town scatter. */
  bridge_only: boolean
  /** World / town scatter may mirror horizontally when true (default true). */
  flippable: boolean
  /**
   * Battle-only footprint shape (`1x1` default). World map always paints 1x1.
   */
  footprint: string
  /** Visual scale on the world map (blocking unchanged). Default 1. */
  render_scale: number
}

/** Adventure-map feature kinds (`feature_type` table). */
export type FeatureTypeRow = {
  id: number
  name: string
  default_stats: Record<string, unknown> | null
}

/** Adventure-map features (`feature` table) — loose resources + resource nodes. */
export type FeatureRow = {
  id: number
  name: string
  feature_type_id: number | null
  is_blocker: boolean
  terrain_rules: Record<number, number>
  interact: Record<string, unknown> | null
  stats: Record<string, unknown> | null
  /** Filename under `/assets/features/` (may include `.png`). */
  image_path: string
  /**
   * When true, world placement may mirror the sprite horizontally.
   * Defaults true when the column is absent.
   */
  flippable: boolean
  /** Visual scale on the world map (blocking unchanged). Default 1. */
  render_scale: number
}

/** World sign copy pool (`sign_text` table). */
export type SignTextRow = {
  id: number
  category: string
  text: string
  /** Set when `category === 'terrain'`; otherwise null. */
  terrain_id: number | null
  weight: number
}

/** Notice Board quest flavour pool (`quest_text` table). */
export type QuestTextRow = {
  id: number
  category: string
  text: string
  resource_id: number | null
  terrain_id: number | null
  weight: number
}

export type ClassTypeRow = {
  id: number
  name: string
}

export type HeroTypeRow = {
  id: number
  name: string
  town_id: number
  /** Caster / Physical / Hybrid — drives daily pool regen. */
  class_type_id: number | null
  /**
   * Per-town design order (1 = primary / Library default tab).
   * Not alphabetical and not the same as `id` after the Session 8 renumber.
   */
  sort_order: number
  speed: number
  strength: number
  intel: number
  defense: number
  resist: number
  crit_pct: number
  crit_amt: number
  stamina: number
  /** Town synergy passive (first engine support: Necromancer / Death Knight). */
  passive_ability: Record<string, unknown> | null
  /**
   * Tunable constants for the class passive (BR S7-2). Engine formulas read
   * named keys from here — not from hardcoded literals.
   */
  passive_stats: Record<string, unknown> | null
}

export const HERO_STAT_KEYS = [
  'speed',
  'stamina',
  'strength',
  'intel',
  'defense',
  'resist',
  'crit_pct',
  'crit_amt',
] as const

export type HeroStatKey = (typeof HERO_STAT_KEYS)[number]

export type HeroStats = Record<HeroStatKey, number>

export type LevelRow = {
  id: number
  xp: number
}

export type HeroLevelRow = {
  hero_type_id: number
  level_id: number
  stat_bumps: Partial<HeroStats>
}

export type HeroPoolRow = {
  id: number
  name: string
  class_id: number
  image_path: string | null
  /** Nullable hero archetype. Null = pure player blend. */
  arch_id: number | null
}

export type AiArchRow = {
  id: number
  name: string
  description: string | null
}

export type AiArchWeightRow = {
  arch_id: number
  decision_key: string
  factor_key: string
  weight: number
}

export type ResourcePayload = {
  loose_min: number
  loose_max: number
  weekly_node: number
}

export type ResourceRow = {
  id: number
  name: string
  base_value: number
  /** Mine/pile economy (`loose_min`/`loose_max`/`weekly_node`). */
  payload: ResourcePayload | null
}

export type MarketRow = {
  qty: number
  conversion_rate: number
}

export type AbilityRow = {
  id: number
  discipline_id: number
  level_id: number
  name: string
  description: string
  /** ability_resource.id — 1=Energy, 2=Mana. */
  resource_id: number
  /** Flat spend from that resource. 10/25/50 by tier. */
  cost: number
  /** ability_cooldown.id — 0=None, 1=Once, 2=Daily. */
  cooldown_id: number
  /** ability_target.id. Null = not designed yet. */
  target_id: number | null
  /** ability_type.id. Null = not designed yet. */
  ability_type_id: number | null
  /** Effect payload. Null = not designed yet; skip, not an error. */
  stats: Record<string, unknown> | null
  /** Spell battlefield FX (G22-14). Null = use legacy hit flash only. */
  fx: AbilityFx | null
}

export type AbilityResourceRow = {
  id: number
  value: string
}

export type AbilityCooldownRow = {
  id: number
  value: string
  description: string
}

export type AbilityTargetRow = {
  id: number
  value: string
}

export type ConditionRow = AbilityTargetRow & {
  is_buff?: boolean
  /** Icon-line basename (Icon_{icon}.png); absent = Up/Down; "none" = no slot. */
  icon?: string | null
}

export type AbilityTypeRow = {
  id: number
  value: string
}

export type DisciplineRow = {
  id: number
  name: string
}

export type AbilityLevelRow = {
  id: number
  value: string
}

export type HeroDisciplineRow = {
  hero_id: number
  discipline_id: number
}

export type DifficultyRow = {
  id: number
  name: string
  payload: Record<string, unknown> | null
}

export type PlayerColorRow = {
  id: number
  name: string
  hex_value: string
}

/** `town.map`: drawbridge hex and the road hexes (1–221 on the town grid). */
export type TownGroundPlan = {
  entry: number | null
  road: number[]
}

export type TownRow = {
  id: number
  name: string
  map: TownGroundPlan | null
  /** When false, town is reference-only (not placed or offered in new games). */
  enabled: boolean
}

/** `town_layout.hexes`: footprint (`blocked`) and visit hex (`door`). */
export type TownLayoutHexes = {
  door: number | null
  blocked: number[]
}

/**
 * Optional `town_layout.display_rules.map`. Other display_rules keys are
 * left unread so they do not clash with this tuning.
 */
export type TownLayoutMapDisplay = {
  scale: number
  dx: number
  dy: number
}

export type TownLayoutRow = {
  id: number
  town_type_id: number
  slot: number
  hexes: TownLayoutHexes
  mapDisplay: TownLayoutMapDisplay | null
}

export type ReferenceCatalog = {
  building: BuildingRow[]
  unit: UnitRow[]
  hero_type: HeroTypeRow[]
  hero_pool: HeroPoolRow[]
  resource: ResourceRow[]
  town: TownRow[]
  town_layout: TownLayoutRow[]
  market: MarketRow[]
  ability: AbilityRow[]
  ability_resource: AbilityResourceRow[]
  ability_cooldown: AbilityCooldownRow[]
  ability_target: AbilityTargetRow[]
  ability_type: AbilityTypeRow[]
  unit_tag: AbilityTargetRow[]
  condition: ConditionRow[]
  discipline: DisciplineRow[]
  ability_level: AbilityLevelRow[]
  hero_discipline: HeroDisciplineRow[]
  difficulty: DifficultyRow[]
  player_color: PlayerColorRow[]
  move_type: MoveTypeRow[]
  /** Hex-transition wedge terrains (`terrain` table). */
  terrain: TerrainRow[]
  /** World / battle prop catalog (`prop` table). */
  prop: PropRow[]
  /** Adventure-map feature kinds (`feature_type` table). */
  feature_type: FeatureTypeRow[]
  /** Adventure-map features (`feature` table). */
  feature: FeatureRow[]
  /** World sign copy pool (`sign_text` table). */
  sign_text: SignTextRow[]
  /** Notice Board quest flavour pool (`quest_text` table). */
  quest_text: QuestTextRow[]
  stat: StatRow[]
  class_type: ClassTypeRow[]
  rarity: RarityRow[]
  item_kind: { id: number; name: string }[]
  item_type: ItemTypeRow[]
  item: ItemTemplateRow[]
  item_adj: ItemAdjRow[]
  app_config: AppConfigRow[]
  anim_config: AppConfigRow[]
  keybind: KeybindRow[]
  map_config: JsonConfigRow[]
  combat_config: JsonConfigRow[]
  ai_config: JsonConfigRow[]
  ai_arch: AiArchRow[]
  ai_arch_weight: AiArchWeightRow[]
  levels: LevelRow[]
  hero_levels: HeroLevelRow[]
  ground_effect: GroundEffectRow[]
  event: EventRow[]
  battle_hit_reaction: BattleHitReactionRow[]
  projectile: ProjectileRow[]
}

export type BattleHitDirection = 'level' | 'above' | 'below'

export type BattleHitTiltPivot = 'feet' | 'centre'

export type BattleHitReactionRow = {
  direction: BattleHitDirection
  knockback_min: number
  knockback_max: number
  squash_min: number
  squash_max: number
  lift_min: number
  lift_max: number
  tilt_min: number
  tilt_max: number
  tilt_pivot: BattleHitTiltPivot
  description: string
}

export type EventRow = {
  id: number
  name: string
  timeframe: 'week' | 'month'
  polarity: 'neutral' | 'positive' | 'negative'
  weight: number
  target_type:
    | 'none'
    | 'unit'
    | 'class'
    | 'tier'
    | 'town'
    | 'resource'
    | 'all'
  recruit_pct: number | null
  waiting_recruit_pct: number | null
  spawn_stacks: unknown
  existing_mob_pct: number | null
  res_drops: unknown
  block_town_income: boolean
  /** Player-facing copy; may include `{target}`. Empty string if omitted in DB. */
  description: string
}

export type GroundEffectLayer = 'above_units' | 'below_units'

export type GroundEffectDisplayRules = {
  layer: GroundEffectLayer
}

export type GroundEffectRow = {
  id: number
  name: string
  description: string | null
  mechanic: Record<string, unknown> | null
  hidden: boolean
  image_path: string | null
  display_rules: GroundEffectDisplayRules | null
}

function asCost(value: CostMap | Record<string, number> | null | undefined): CostMap {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {}
  }
  const cost: CostMap = {}
  for (const [key, amount] of Object.entries(value)) {
    const n = Number(amount)
    // Same id-key path as building.cost — names only for legacy rows.
    const id = costKeyToResourceId(key)
    if (id != null && Number.isFinite(n) && n !== 0) {
      cost[id] = n
    }
  }
  return cost
}

function asHeroPool(rows: unknown): HeroPoolRow[] {
  if (!Array.isArray(rows)) {
    return []
  }
  const pool: HeroPoolRow[] = []
  for (const row of rows) {
    if (row == null || typeof row !== 'object') {
      continue
    }
    const rec = row as Record<string, unknown>
    const id = Number(rec.id)
    const classId = Number(rec.class_id)
    const name = typeof rec.name === 'string' ? rec.name.trim() : ''
    if (!Number.isInteger(id) || !Number.isInteger(classId) || !name) {
      continue
    }
    const image =
      typeof rec.image_path === 'string' ? rec.image_path.trim() : ''
    pool.push({
      id,
      name,
      class_id: classId,
      image_path: image || null,
      arch_id: asOptionalId(rec.arch_id),
    })
  }
  return pool
}

function asInt(value: unknown, fallback = 0): number {
  const n = Number(value)
  return Number.isFinite(n) ? Math.trunc(n) : fallback
}

function asOptionalId(value: unknown): number | null {
  if (value == null || value === '') {
    return null
  }
  const n = asInt(value)
  return n > 0 ? n : null
}

function asIdList(value: unknown): number[] {
  if (!Array.isArray(value)) {
    return []
  }
  return value
    .map((item) => asInt(item))
    .filter((id) => id > 0)
}

function asRequires(value: unknown): RequireClause[] | null {
  if (value == null) {
    return null
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) {
      return null
    }
    try {
      return asRequires(JSON.parse(trimmed))
    } catch {
      return null
    }
  }
  // Some rows store a bare {"any":[...]} / {"all":[...]} instead of a list.
  if (!Array.isArray(value) && typeof value === 'object') {
    return asRequires([value])
  }
  if (!Array.isArray(value) || value.length === 0) {
    return null
  }
  const clauses: RequireClause[] = []
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') {
      continue
    }
    const rec = entry as Record<string, unknown>
    if (Array.isArray(rec.all)) {
      const all = asIdList(rec.all)
      if (all.length > 0) {
        clauses.push({ all })
      }
      continue
    }
    if (Array.isArray(rec.any)) {
      const any = asIdList(rec.any)
      if (any.length > 0) {
        clauses.push({ any })
      }
    }
  }
  return clauses.length > 0 ? clauses : null
}

function catalogLevel(value: unknown): number {
  const n = asInt(value, 1)
  return n > 0 ? n : 1
}

function asHexNumber(value: unknown): number | null {
  if (value == null || value === '') {
    return null
  }
  const n = asInt(value)
  return n > 0 ? n : null
}

function asHexNumberList(value: unknown): number[] {
  if (!Array.isArray(value)) {
    return []
  }
  const out: number[] = []
  const seen = new Set<number>()
  for (const entry of value) {
    const n = asHexNumber(entry)
    if (n == null || seen.has(n)) {
      continue
    }
    seen.add(n)
    out.push(n)
  }
  return out
}

function asTownGroundPlan(value: unknown): TownGroundPlan | null {
  const rec = asJsonObject(value)
  if (!rec) {
    return null
  }
  const entry = asHexNumber(rec.entry)
  const road = asHexNumberList(rec.road)
  if (entry == null && road.length === 0) {
    return null
  }
  return { entry, road }
}

function asTownRows(rows: unknown): TownRow[] {
  if (!Array.isArray(rows)) {
    return []
  }
  const towns: TownRow[] = []
  for (const row of rows) {
    if (row == null || typeof row !== 'object') {
      continue
    }
    const raw = row as Record<string, unknown>
    const id = asInt(raw.id)
    const name = typeof raw.name === 'string' ? raw.name : ''
    if (id <= 0) {
      continue
    }
    const enabledRaw = raw.enabled
    const enabled =
      enabledRaw === false ||
      enabledRaw === 0 ||
      enabledRaw === 'false' ||
      enabledRaw === 'f'
        ? false
        : true
    towns.push({
      id,
      name,
      map: asTownGroundPlan(raw.map),
      enabled,
    })
  }
  return towns
}

export function isTownEnabled(
  catalog: ReferenceCatalog,
  townTypeId: number,
): boolean {
  const row = catalog.town.find((entry) => entry.id === townTypeId)
  if (!row) {
    return false
  }
  return row.enabled
}

export function enabledTownRows(catalog: ReferenceCatalog): TownRow[] {
  return catalog.town.filter((row) => row.enabled)
}

/** Hero classes offered in taverns / new game (faction town must be enabled). */
export function isHeroTypeOffered(
  catalog: ReferenceCatalog,
  classId: number,
): boolean {
  const row = catalog.hero_type.find((entry) => entry.id === classId)
  if (!row) {
    return false
  }
  return isTownEnabled(catalog, row.town_id)
}

function asTownLayoutHexes(value: unknown): TownLayoutHexes {
  const rec = asJsonObject(value)
  if (!rec) {
    return { door: null, blocked: [] }
  }
  return {
    door: asHexNumber(rec.door),
    blocked: asHexNumberList(rec.blocked),
  }
}

function asTownLayoutMapDisplay(value: unknown): TownLayoutMapDisplay | null {
  const rules = asJsonObject(value)
  const map = rules ? asJsonObject(rules.map) : null
  if (!map) {
    return null
  }
  const scale = Number(map.scale)
  const dx = Number(map.dx)
  const dy = Number(map.dy)
  return {
    scale: Number.isFinite(scale) && scale > 0 ? scale : 1,
    dx: Number.isFinite(dx) ? dx : 0,
    dy: Number.isFinite(dy) ? dy : 0,
  }
}

function asTownLayout(rows: unknown): TownLayoutRow[] {
  if (!Array.isArray(rows)) {
    return []
  }
  return rows.map((row) => {
    const raw = row as Record<string, unknown>
    return {
      id: asInt(raw.id),
      town_type_id: asInt(raw.town_type_id),
      slot: asInt(raw.slot),
      hexes: asTownLayoutHexes(raw.hexes),
      mapDisplay: asTownLayoutMapDisplay(raw.display_rules),
    }
  })
}

function asMarket(rows: unknown): MarketRow[] {
  if (!Array.isArray(rows)) {
    return []
  }
  return rows
    .map((row) => {
      const raw = row as Partial<MarketRow>
      return {
        qty: asInt(raw.qty),
        conversion_rate: asInt(raw.conversion_rate),
      }
    })
    .filter((row) => row.qty > 0 && row.conversion_rate > 0)
}

function asResourcePayload(value: unknown): ResourcePayload | null {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  const rec = value as Record<string, unknown>
  const looseMin = Number(rec.loose_min)
  const looseMax = Number(rec.loose_max)
  const weekly = Number(rec.weekly_node)
  if (
    !Number.isFinite(looseMin) ||
    !Number.isFinite(looseMax) ||
    !Number.isFinite(weekly)
  ) {
    return null
  }
  const min = Math.max(0, Math.floor(looseMin))
  const max = Math.max(min, Math.floor(looseMax))
  return {
    loose_min: min,
    loose_max: max,
    weekly_node: Math.max(0, Math.floor(weekly)),
  }
}

function asResources(rows: unknown): ResourceRow[] {
  if (!Array.isArray(rows)) {
    return []
  }
  return rows
    .map((row) => {
      const raw = row as Partial<ResourceRow> & { payload?: unknown }
      const name = typeof raw.name === 'string' ? raw.name.trim() : ''
      return {
        id: asInt(raw.id),
        name,
        base_value: asInt(raw.base_value),
        payload: asResourcePayload(raw.payload),
      }
    })
    .filter((row) => row.id > 0 && row.name.length > 0)
}

function asNamed(rows: unknown): Array<{ id: number; name: string }> {
  if (!Array.isArray(rows)) {
    return []
  }
  return rows
    .map((row) => {
      const raw = row as { id?: unknown; name?: unknown }
      const name = typeof raw.name === 'string' ? raw.name.trim() : ''
      return { id: asInt(raw.id), name }
    })
    .filter((row) => row.id > 0 && row.name.length > 0)
}

function asMoveTypes(rows: unknown): MoveTypeRow[] {
  if (!Array.isArray(rows)) {
    return []
  }
  return rows
    .map((row) => {
      const rec = row as Record<string, unknown>
      const value =
        typeof rec.value === 'string'
          ? rec.value.trim()
          : typeof rec.name === 'string'
            ? rec.name.trim()
            : ''
      const name =
        typeof rec.name === 'string' && rec.name.trim()
          ? rec.name.trim()
          : value
      const description =
        typeof rec.description === 'string' ? rec.description.trim() : null
      return {
        id: asInt(rec.id),
        name,
        value: value || name,
        description: description || null,
      }
    })
    .filter((row) => row.id > 0 && row.value.length > 0)
    .sort((a, b) => a.id - b.id)
}

/**
 * Resolve `move_type.value` for a unit's move_type_id (falls back to name).
 * Null / missing id → empty string (non-mover; not an error, not Walker).
 */
export function moveTypeValue(
  catalog: ReferenceCatalog | null | undefined,
  moveTypeId: number | null | undefined,
): string {
  if (!catalog || moveTypeId == null || moveTypeId <= 0) {
    return ''
  }
  const row = catalog.move_type.find((entry) => entry.id === moveTypeId)
  const raw = row?.value?.trim() || row?.name?.trim() || ''
  return raw
}

/** Hover rule text — overrides stale DB copy after Submerge retirement. */
const HOVER_MOVE_DESCRIPTION =
  'Flies. Takes half damage from ground melee.'

/**
 * Display name + description for a move_type id.
 * Null id → null (non-mover; omit from tips).
 */
export function moveTypeDisplay(
  catalog: ReferenceCatalog | null | undefined,
  moveTypeId: number | null | undefined,
): { name: string; description: string } | null {
  if (!catalog || moveTypeId == null || moveTypeId <= 0) {
    return null
  }
  const row = catalog.move_type.find((entry) => entry.id === moveTypeId)
  const value = row?.value?.trim() || row?.name?.trim() || ''
  if (!value) {
    return null
  }
  const name = row?.name?.trim() || value
  if (value.toLowerCase().includes('hover')) {
    return { name, description: HOVER_MOVE_DESCRIPTION }
  }
  const description = row?.description?.trim() || ''
  return { name, description }
}

function asKeybind(rows: unknown): KeybindRow[] {
  if (!Array.isArray(rows)) {
    return []
  }
  return rows
    .map((row) => {
      const rec = row as Record<string, unknown>
      const action = typeof rec.action === 'string' ? rec.action.trim() : ''
      const label = typeof rec.label === 'string' ? rec.label.trim() : action
      const key = typeof rec.key === 'string' ? rec.key.trim().toLowerCase() : ''
      const altRaw = rec.alt_key
      const alt_key =
        typeof altRaw === 'string' && altRaw.trim()
          ? altRaw.trim().toLowerCase()
          : null
      const scope = typeof rec.scope === 'string' ? rec.scope.trim() : 'world'
      const rebindable = Number(rec.rebindable) !== 0
      const sort_order = Number(rec.sort_order) || 0
      return { action, label, key, alt_key, scope, rebindable, sort_order }
    })
    .filter((row) => row.action.length > 0 && row.key.length > 0)
}

const EVENT_TARGET_TYPES = new Set([
  'none',
  'unit',
  'class',
  'tier',
  'town',
  'resource',
  'all',
])

const BATTLE_HIT_DIRECTIONS = new Set(['level', 'above', 'below'])
const BATTLE_HIT_PIVOTS = new Set(['feet', 'centre'])

function battleHitNumField(
  rec: Record<string, unknown>,
  key: string,
): number | null {
  const raw = rec[key]
  if (raw == null || raw === '') {
    return null
  }
  const n = typeof raw === 'number' ? raw : Number(String(raw).trim())
  return Number.isFinite(n) ? n : null
}

function normalizeLeverRange(
  min: number | null,
  max: number | null,
  label: string,
): { min: number; max: number } | { error: string } {
  if (min == null || max == null) {
    return { error: `${label} missing or not numeric` }
  }
  return min <= max ? { min, max } : { min: max, max: min }
}

export type BattleHitReactionLoadStatus = {
  ok: boolean
  message: string
}

let battleHitReactionLoadStatus: BattleHitReactionLoadStatus = {
  ok: false,
  message: 'catalog not loaded yet',
}

export function getBattleHitReactionLoadStatus(): BattleHitReactionLoadStatus {
  return battleHitReactionLoadStatus
}

function parseBattleHitReactions(rows: unknown): {
  rows: BattleHitReactionRow[]
  status: BattleHitReactionLoadStatus
} {
  if (rows === undefined) {
    return {
      rows: [],
      status: {
        ok: false,
        message:
          '[battle_hit_reaction] catalog API omitted battle_hit_reaction — restart Spring after deploy so /api/reference/catalog includes the table',
      },
    }
  }
  if (!Array.isArray(rows)) {
    return {
      rows: [],
      status: {
        ok: false,
        message: `[battle_hit_reaction] catalog API sent ${typeof rows} instead of a row array`,
      },
    }
  }
  if (rows.length === 0) {
    return {
      rows: [],
      status: {
        ok: false,
        message:
          '[battle_hit_reaction] API returned 0 rows — table empty or backend failed to load (check /api/system/data-status for battle_hit_reaction)',
      },
    }
  }
  const out: BattleHitReactionRow[] = []
  const dropReasons: string[] = []
  for (const row of rows) {
    const rec = row as Record<string, unknown>
    const directionRaw =
      typeof rec.direction === 'string'
        ? rec.direction.trim().toLowerCase()
        : rec.direction != null
          ? String(rec.direction).trim().toLowerCase()
          : ''
    if (!BATTLE_HIT_DIRECTIONS.has(directionRaw)) {
      dropReasons.push(
        `direction ${JSON.stringify(rec.direction)}: must be level, above, or below`,
      )
      continue
    }
    const knockback = normalizeLeverRange(
      battleHitNumField(rec, 'knockback_min'),
      battleHitNumField(rec, 'knockback_max'),
      'knockback',
    )
    const squash = normalizeLeverRange(
      battleHitNumField(rec, 'squash_min'),
      battleHitNumField(rec, 'squash_max'),
      'squash',
    )
    const lift = normalizeLeverRange(
      battleHitNumField(rec, 'lift_min'),
      battleHitNumField(rec, 'lift_max'),
      'lift',
    )
    const tilt = normalizeLeverRange(
      battleHitNumField(rec, 'tilt_min'),
      battleHitNumField(rec, 'tilt_max'),
      'tilt',
    )
    const pivotRaw =
      typeof rec.tilt_pivot === 'string'
        ? rec.tilt_pivot.trim().toLowerCase()
        : rec.tilt_pivot != null
          ? String(rec.tilt_pivot).trim().toLowerCase()
          : ''
    if ('error' in knockback) {
      dropReasons.push(`row ${directionRaw}: ${knockback.error}`)
      continue
    }
    if ('error' in squash) {
      dropReasons.push(`row ${directionRaw}: ${squash.error}`)
      continue
    }
    if ('error' in lift) {
      dropReasons.push(`row ${directionRaw}: ${lift.error}`)
      continue
    }
    if ('error' in tilt) {
      dropReasons.push(`row ${directionRaw}: ${tilt.error}`)
      continue
    }
    if (!BATTLE_HIT_PIVOTS.has(pivotRaw)) {
      dropReasons.push(
        `row ${directionRaw}: tilt_pivot must be feet or centre (got ${JSON.stringify(rec.tilt_pivot)})`,
      )
      continue
    }
    out.push({
      direction: directionRaw as BattleHitDirection,
      knockback_min: knockback.min,
      knockback_max: knockback.max,
      squash_min: squash.min,
      squash_max: squash.max,
      lift_min: lift.min,
      lift_max: lift.max,
      tilt_min: tilt.min,
      tilt_max: tilt.max,
      tilt_pivot: pivotRaw as BattleHitTiltPivot,
      description:
        typeof rec.description === 'string' ? rec.description.trim() : '',
    })
  }
  if (out.length === 0) {
    return {
      rows: [],
      status: {
        ok: false,
        message: `[battle_hit_reaction] all ${rows.length} row(s) rejected: ${dropReasons.join('; ')}`,
      },
    }
  }
  if (!out.some((entry) => entry.direction === 'level')) {
    return {
      rows: out,
      status: {
        ok: false,
        message: `[battle_hit_reaction] no level row after parse (have ${out.map((entry) => entry.direction).join(', ')})`,
      },
    }
  }
  if (dropReasons.length > 0) {
    logConfigOnce(
      'battle_hit_reaction:partial',
      `[battle_hit_reaction] kept ${out.length}/${rows.length} row(s); dropped: ${dropReasons.join('; ')}`,
    )
  }
  return {
    rows: out,
    status: {
      ok: true,
      message: `[battle_hit_reaction] loaded ${out.length} row(s)`,
    },
  }
}

function asEvents(rows: unknown): EventRow[] {
  if (!Array.isArray(rows)) {
    return []
  }
  const parsed: EventRow[] = []
  for (const row of rows) {
    const rec = row as Record<string, unknown>
    const id = Math.floor(Number(rec.id))
    if (!Number.isFinite(id) || id <= 0) {
      continue
    }
    const name = typeof rec.name === 'string' ? rec.name.trim() : ''
    const descriptionRaw =
      typeof rec.description === 'string' ? rec.description.trim() : ''
    const timeframeRaw =
      typeof rec.timeframe === 'string' ? rec.timeframe.trim().toLowerCase() : ''
    const polarityRaw =
      typeof rec.polarity === 'string' ? rec.polarity.trim().toLowerCase() : ''
    const targetRaw =
      typeof rec.target_type === 'string' ? rec.target_type.trim().toLowerCase() : ''
    const weight = Number(rec.weight)
    if (
      !name ||
      (timeframeRaw !== 'week' && timeframeRaw !== 'month') ||
      (polarityRaw !== 'neutral' &&
        polarityRaw !== 'positive' &&
        polarityRaw !== 'negative') ||
      !EVENT_TARGET_TYPES.has(targetRaw) ||
      !Number.isFinite(weight) ||
      weight <= 0
    ) {
      continue
    }
    const recruitRaw = rec.recruit_pct
    const waitingRaw = rec.waiting_recruit_pct
    const mobRaw = rec.existing_mob_pct
    parsed.push({
      id,
      name,
      description: descriptionRaw,
      timeframe: timeframeRaw as EventRow['timeframe'],
      polarity: polarityRaw as EventRow['polarity'],
      weight,
      target_type: targetRaw as EventRow['target_type'],
      recruit_pct:
        recruitRaw == null || recruitRaw === ''
          ? null
          : Number.isFinite(Number(recruitRaw))
            ? Math.floor(Number(recruitRaw))
            : null,
      waiting_recruit_pct:
        waitingRaw == null || waitingRaw === ''
          ? null
          : Number.isFinite(Number(waitingRaw))
            ? Math.floor(Number(waitingRaw))
            : null,
      spawn_stacks: rec.spawn_stacks ?? null,
      existing_mob_pct:
        mobRaw == null || mobRaw === ''
          ? null
          : Number.isFinite(Number(mobRaw))
            ? Number(mobRaw)
            : null,
      res_drops: rec.res_drops ?? null,
      block_town_income: Number(rec.block_town_income) !== 0,
    })
  }
  return parsed
}

function asAppConfig(rows: unknown): AppConfigRow[] {
  if (!Array.isArray(rows)) {
    return []
  }
  return rows
    .map((row) => {
      const rec = row as Record<string, unknown>
      const key = typeof rec.key === 'string' ? rec.key.trim() : ''
      const value = rec.value == null ? '' : String(rec.value)
      const description =
        typeof rec.description === 'string' ? rec.description : null
      return { key, value, description }
    })
    .filter((row) => row.key.length > 0)
}

/** Keep jsonb values as objects/numbers/arrays (do not stringify). */
function asJsonConfig(rows: unknown): JsonConfigRow[] {
  if (!Array.isArray(rows)) {
    return []
  }
  return rows
    .map((row) => {
      const rec = row as Record<string, unknown>
      const key = typeof rec.key === 'string' ? rec.key.trim() : ''
      const description =
        typeof rec.description === 'string' ? rec.description : null
      return { key, value: rec.value, description }
    })
    .filter((row) => row.key.length > 0)
}

function asAiArch(rows: unknown): AiArchRow[] {
  if (!Array.isArray(rows)) {
    return []
  }
  const out: AiArchRow[] = []
  for (const row of rows) {
    if (row == null || typeof row !== 'object') {
      continue
    }
    const rec = row as Record<string, unknown>
    const id = asInt(rec.id)
    const name = typeof rec.name === 'string' ? rec.name.trim() : ''
    if (id <= 0 || !name) {
      continue
    }
    out.push({
      id,
      name,
      description: typeof rec.description === 'string' ? rec.description : null,
    })
  }
  return out
}

function asAiArchWeight(rows: unknown): AiArchWeightRow[] {
  if (!Array.isArray(rows)) {
    return []
  }
  const out: AiArchWeightRow[] = []
  for (const row of rows) {
    if (row == null || typeof row !== 'object') {
      continue
    }
    const rec = row as Record<string, unknown>
    const archId = asInt(rec.arch_id)
    const decision =
      typeof rec.decision_key === 'string' ? rec.decision_key.trim() : ''
    const factor =
      typeof rec.factor_key === 'string' ? rec.factor_key.trim() : ''
    const weight = Number(rec.weight)
    if (archId <= 0 || !decision || !factor || !Number.isFinite(weight)) {
      continue
    }
    out.push({ arch_id: archId, decision_key: decision, factor_key: factor, weight })
  }
  return out
}

function asBoolFlag(value: unknown): boolean {
  if (value === true || value === 1) {
    return true
  }
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase()
    return text === 'true' || text === 't' || text === '1'
  }
  return false
}

function asRequiredBuffer(value: unknown): Record<number, number> {
  let raw: unknown = value
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) {
      return {}
    }
    try {
      raw = JSON.parse(trimmed)
    } catch {
      return {}
    }
  }
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) {
    return {}
  }
  const out: Record<number, number> = {}
  for (const [key, entry] of Object.entries(raw as Record<string, unknown>)) {
    const otherId = Math.floor(Number(key))
    const bufferId = Math.floor(Number(entry))
    if (
      Number.isFinite(otherId) &&
      otherId > 0 &&
      Number.isFinite(bufferId) &&
      bufferId > 0
    ) {
      out[otherId] = bufferId
    }
  }
  return out
}

function asHexTerrains(rows: unknown): TerrainRow[] {
  if (!Array.isArray(rows)) {
    return []
  }
  return rows
    .map((row) => {
      const rec = row as Record<string, unknown>
      const name = typeof rec.name === 'string' ? rec.name.trim() : ''
      const color =
        typeof rec.color === 'string' && rec.color.trim() !== ''
          ? rec.color.trim()
          : '#607D8B'
      const imageRaw = rec.image_path
      const image_path =
        typeof imageRaw === 'string' && imageRaw.trim() !== ''
          ? imageRaw.trim()
          : null
      const costRaw = rec.move_cost
      const cost =
        costRaw == null || costRaw === ''
          ? null
          : Number(costRaw)
      const exclusion = Array.isArray(rec.exclusion) ? rec.exclusion : []
      return {
        id: asInt(rec.id),
        name,
        z_order: asInt(rec.z_order),
        is_blocker: asBoolFlag(rec.is_blocker),
        is_seedable:
          rec.is_seedable == null || rec.is_seedable === ''
            ? true
            : asBoolFlag(rec.is_seedable),
        exclusion,
        required_buffer: asRequiredBuffer(rec.required_buffer),
        color,
        image_path,
        move_cost: cost != null && Number.isFinite(cost) ? cost : null,
      }
    })
    .filter((row) => row.id > 0 && row.name.length > 0)
    .sort((a, b) => a.z_order - b.z_order || a.id - b.id)
}

function asPropTerrainRules(value: unknown): Record<number, number> {
  let raw: unknown = value
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) {
      return {}
    }
    try {
      raw = JSON.parse(trimmed)
    } catch {
      return {}
    }
  }
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) {
    return {}
  }
  const out: Record<number, number> = {}
  for (const [key, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (key === 'naval_only' || key === 'bridge_only' || key === 'wall') {
      continue
    }
    const terrainId = Math.floor(Number(key))
    const density = Number(entry)
    if (
      Number.isFinite(terrainId) &&
      terrainId > 0 &&
      Number.isFinite(density) &&
      density > 0
    ) {
      out[terrainId] = density
    }
  }
  return out
}

function asPropWall(value: unknown): boolean {
  let raw: unknown = value
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) {
      return false
    }
    try {
      raw = JSON.parse(trimmed)
    } catch {
      return false
    }
  }
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) {
    return false
  }
  const flag = (raw as Record<string, unknown>).wall
  return flag === true || flag === 1 || flag === 'true' || flag === '1'
}

function asPropBridgeOnly(value: unknown): boolean {
  let raw: unknown = value
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) {
      return false
    }
    try {
      raw = JSON.parse(trimmed)
    } catch {
      return false
    }
  }
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) {
    return false
  }
  const flag = (raw as Record<string, unknown>).bridge_only
  return flag === true || flag === 1 || flag === 'true' || flag === '1'
}

function asPropNavalOnly(value: unknown): boolean {
  let raw: unknown = value
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) {
      return false
    }
    try {
      raw = JSON.parse(trimmed)
    } catch {
      return false
    }
  }
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) {
    return false
  }
  const flag = (raw as Record<string, unknown>).naval_only
  return flag === true || flag === 1 || flag === 'true' || flag === '1'
}

function asProps(rows: unknown): PropRow[] {
  if (!Array.isArray(rows)) {
    return []
  }
  return rows
    .map((row) => {
      const rec = row as Record<string, unknown>
      const name = typeof rec.name === 'string' ? rec.name.trim() : ''
      let file =
        typeof rec.file_name === 'string'
          ? rec.file_name.trim()
          : typeof rec.filename === 'string'
            ? rec.filename.trim()
            : typeof rec.image_path === 'string'
              ? rec.image_path.trim()
              : ''
      file = file.replaceAll('\\', '/')
      const slash = file.lastIndexOf('/')
      if (slash >= 0) {
        file = file.slice(slash + 1)
      }
      if (file.toLowerCase().endsWith('.png')) {
        file = file.slice(0, -4)
      }
      const variantRaw = Number(rec.variant_count)
      const footprintRaw =
        rec.footprint ?? rec.hex_size ?? rec.hexSize ?? '1x1'
      return {
        id: asInt(rec.id),
        name: name || file,
        file_name: file,
        variant_count:
          Number.isFinite(variantRaw) && variantRaw > 0
            ? Math.floor(variantRaw)
            : 1,
        is_blocker: asBoolFlag(rec.is_blocker),
        is_los_blocker: asBoolFlag(rec.is_los_blocker),
        terrain_rules: asPropTerrainRules(rec.terrain_rules),
        naval_only: asPropNavalOnly(rec.terrain_rules),
        wall: asPropWall(rec.terrain_rules),
        bridge_only: asPropBridgeOnly(rec.terrain_rules),
        flippable:
          rec.flippable == null || rec.flippable === ''
            ? true
            : asBoolFlag(rec.flippable),
        footprint: parseFootprintCode(footprintRaw),
        render_scale: (() => {
          const n = Number(rec.render_scale)
          return Number.isFinite(n) && n > 0 ? n : 1
        })(),
      }
    })
    .filter((row) => row.id > 0 && row.file_name.length > 0)
    .sort((a, b) => a.id - b.id)
}

export function propRowById(
  catalog: ReferenceCatalog | null | undefined,
  propId: number | null | undefined,
): PropRow | null {
  if (catalog == null || propId == null || propId <= 0) {
    return null
  }
  return catalog.prop.find((row) => row.id === propId) ?? null
}

function normalizeAssetFileName(raw: unknown): string {
  let file =
    typeof raw === 'string'
      ? raw.trim()
      : ''
  file = file.replaceAll('\\', '/')
  const slash = file.lastIndexOf('/')
  if (slash >= 0) {
    file = file.slice(slash + 1)
  }
  return file
}

function asFeatureTypes(rows: unknown): FeatureTypeRow[] {
  if (!Array.isArray(rows)) {
    return []
  }
  return rows
    .map((row) => {
      const rec = row as Record<string, unknown>
      const name = typeof rec.name === 'string' ? rec.name.trim() : ''
      return {
        id: asInt(rec.id),
        name,
        default_stats: asJsonObject(rec.default_stats),
      }
    })
    .filter((row) => row.id > 0 && row.name.length > 0)
    .sort((a, b) => a.id - b.id)
}

function asFeatures(rows: unknown): FeatureRow[] {
  if (!Array.isArray(rows)) {
    return []
  }
  return rows
    .map((row) => {
      const rec = row as Record<string, unknown>
      const name = typeof rec.name === 'string' ? rec.name.trim() : ''
      const typeRaw = rec.feature_type_id
      const typeId =
        typeRaw == null || typeRaw === ''
          ? null
          : asInt(typeRaw)
      return {
        id: asInt(rec.id),
        name,
        feature_type_id: typeId != null && typeId > 0 ? typeId : null,
        is_blocker: asBoolFlag(rec.is_blocker),
        terrain_rules: asPropTerrainRules(rec.terrain_rules),
        interact: asJsonObject(rec.interact),
        stats: asJsonObject(rec.stats),
        image_path: normalizeAssetFileName(rec.image_path),
        flippable:
          rec.flippable == null || rec.flippable === ''
            ? true
            : asBoolFlag(rec.flippable),
        render_scale: (() => {
          const n = Number(rec.render_scale)
          return Number.isFinite(n) && n > 0 ? n : 1
        })(),
      }
    })
    .filter((row) => row.id > 0 && row.image_path.length > 0)
    .sort((a, b) => a.id - b.id)
}

/** Catalog `feature.render_scale` (default 1). Read at draw time, not from tiles. */
export function featureRenderScale(row: FeatureRow | null | undefined): number {
  const n = row?.render_scale
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 1
}

function asSignText(rows: unknown): SignTextRow[] {
  if (!Array.isArray(rows)) {
    return []
  }
  return rows
    .map((row) => {
      const rec = row as Record<string, unknown>
      const category =
        typeof rec.category === 'string' ? rec.category.trim().toLowerCase() : ''
      const text = typeof rec.text === 'string' ? rec.text : ''
      const terrainRaw = rec.terrain_id
      const terrainId =
        terrainRaw == null || terrainRaw === ''
          ? null
          : asInt(terrainRaw)
      const weight = Math.max(1, asInt(rec.weight) || 1)
      return {
        id: asInt(rec.id),
        category,
        text,
        terrain_id: terrainId != null && terrainId > 0 ? terrainId : null,
        weight,
      }
    })
    .filter((row) => row.id > 0 && row.category.length > 0 && row.text.length > 0)
    .sort((a, b) => a.id - b.id)
}

function asQuestText(rows: unknown): QuestTextRow[] {
  if (!Array.isArray(rows)) {
    return []
  }
  return rows
    .map((row) => {
      const rec = row as Record<string, unknown>
      const category =
        typeof rec.category === 'string' ? rec.category.trim().toLowerCase() : ''
      const text = typeof rec.text === 'string' ? rec.text : ''
      const resourceRaw = rec.resource_id
      const resourceId =
        resourceRaw == null || resourceRaw === ''
          ? null
          : asInt(resourceRaw)
      const terrainRaw = rec.terrain_id
      const terrainId =
        terrainRaw == null || terrainRaw === ''
          ? null
          : asInt(terrainRaw)
      const weight = Math.max(1, asInt(rec.weight) || 1)
      return {
        id: asInt(rec.id),
        category,
        text,
        resource_id: resourceId != null && resourceId > 0 ? resourceId : null,
        terrain_id: terrainId != null && terrainId > 0 ? terrainId : null,
        weight,
      }
    })
    .filter((row) => row.id > 0 && row.category.length > 0 && row.text.length > 0)
    .sort((a, b) => a.id - b.id)
}

/**
 * Loose pickup or claimable node art for a resource.
 * `kind` maps to `feature_type.name`: pickup → loose_resource, mine → resource_node.
 */
export function featureForResource(
  catalog: ReferenceCatalog | null | undefined,
  resourceId: number,
  kind: 'mine' | 'pickup',
): FeatureRow | undefined {
  if (!catalog || !Number.isFinite(resourceId) || resourceId <= 0) {
    return undefined
  }
  const typeName = kind === 'mine' ? 'resource_node' : 'loose_resource'
  const typeId = catalog.feature_type.find((row) => row.name === typeName)?.id
  const candidates = catalog.feature.filter((row) => {
    const rid = Number(row.stats?.resource_id)
    return Number.isFinite(rid) && rid === resourceId
  })
  if (candidates.length === 0) {
    return undefined
  }
  if (typeId != null) {
    const byType = candidates.find((row) => row.feature_type_id === typeId)
    if (byType) {
      return byType
    }
  }
  const needle = kind === 'mine' ? 'node' : 'loose'
  const byName = candidates.find((row) =>
    row.name.toLowerCase().includes(needle),
  )
  if (byName) {
    return byName
  }
  if (kind === 'mine') {
    return (
      candidates.find((row) => /_node\.png$/i.test(row.image_path)) ??
      candidates[0]
    )
  }
  return (
    candidates.find((row) => !/_node\.png$/i.test(row.image_path)) ??
    candidates[0]
  )
}

/** Alternate art filenames for UI only (resource bar). World map never
 * cross-falls between Loose and Node — each kind uses its own image_path. */
export function featureFallbackImagePaths(
  catalog: ReferenceCatalog | null | undefined,
  resourceId: number,
  kind: 'mine' | 'pickup',
): string[] {
  const paths: string[] = []
  const name = catalog?.resource.find((row) => row.id === resourceId)?.name
  if (name) {
    const base = name.trim().replaceAll(' ', '_')
    // Prefer the kind's own filename; Node is last-resort for UI icons only.
    if (kind === 'pickup') {
      paths.push(`${base}.png`, `${base}_Node.png`)
    } else {
      paths.push(`${base}_Node.png`, `${base}.png`)
    }
  }
  const other = featureForResource(
    catalog,
    resourceId,
    kind === 'mine' ? 'pickup' : 'mine',
  )
  if (other?.image_path) {
    paths.push(other.image_path)
  }
  return paths
}

function asHeroTypes(rows: unknown): HeroTypeRow[] {
  if (!Array.isArray(rows)) {
    return []
  }
  return rows
    .map((row) => {
      const rec = row as Record<string, unknown>
      const name = typeof rec.name === 'string' ? rec.name.trim() : ''
      const livePassive = asJsonObject(rec.passive_ability)
      const lower = name.toLowerCase()
      // Warlock / Heretic (Pandemonium): keep DB payload, finalize display copy.
      // Knight / Monk / Shaman: display fallbacks only — passive_stats come from DB as-is.
      let passive_ability = livePassive
      if (lower === 'warlock') {
        passive_ability = {
          ...(livePassive ?? {}),
          display:
            'Post-battle: converts Humanoid+Living kills into demon reinforcements. Max tier = floor(INT/6), capped by highest tier killed. Qty = INT.',
        }
      } else if (lower === 'heretic') {
        passive_ability = {
          ...(livePassive ?? {}),
          display:
            'Post-battle: converts Humanoid+Living kills into demon reinforcements. Max tier = floor(INT/4), capped by highest tier killed. Qty = INT.',
        }
      } else if (lower === 'knight') {
        // Display from DB when present; fallback only if display text missing.
        passive_ability = {
          ...(livePassive ?? {}),
          display:
            livePassive?.display ??
            'Chance to Retaliate Twice STR x2.5%',
        }
      } else if (lower === 'monk') {
        passive_ability = {
          ...(livePassive ?? {}),
          display:
            livePassive?.display ??
            'Chance to Reflect Retaliation Dmg STR x2.5%',
        }
      } else if (lower === 'wizard') {
        passive_ability = {
          ...(livePassive ?? {}),
          mana_on_tower_magic_attack: true,
          display:
            livePassive?.display ??
            'When a Tower unit deals Magic damage with an attack, gain +1 Mana (once per attack action, capped at max).',
        }
      } else if (lower === 'sorcerer') {
        passive_ability = {
          ...(livePassive ?? {}),
          mana_on_tower_magic_taken: true,
          display:
            livePassive?.display ??
            'When a Tower unit takes Magic damage from an attack, gain +1 Mana (once per unit hit per attack action, capped at max).',
        }
      } else if (lower === 'cleric') {
        // End-of-round heal pool + end-of-battle rez chance.
        passive_ability = {
          ...(livePassive ?? {}),
          display:
            'End of round: heals damaged Temple stacks (most-hurt first) from a pool of INT x Temple stack count HP. End of battle: 1% chance to fully resurrect a random Temple stack that took casualties.',
        }
      } else if (lower === 'paladin') {
        // BR S7-1: Temple stack dmg% bonuses replace the prior end-of-round execute copy.
        passive_ability = {
          ...(livePassive ?? {}),
          display:
            'STR + Temple stacks bonus Physical dmg%; INT + Temple stacks bonus Magic dmg%',
        }
      } else if (lower === 'druid') {
        passive_ability = {
          ...(livePassive ?? {}),
          display:
            'Hero gains +1 Mana when a Grove stack attacks (once per attack action, capped at max)',
        }
      } else if (lower === 'ranger') {
        passive_ability = {
          ...(livePassive ?? {}),
          display:
            livePassive?.display ??
            'STR + (Grove stacks x5) chance to avoid enemy retaliation 1-90%',
        }
      } else if (lower === 'barbarian') {
        passive_ability = {
          ...(livePassive ?? {}),
          display:
            livePassive?.display ??
            'Bonus Physical Dmg STR + (Fortress Stacks)%',
        }
      } else if (lower === 'rogue') {
        passive_ability = {
          ...(livePassive ?? {}),
          display:
            livePassive?.display ??
            '+1 current hero Energy whenever a Fortress unit attack is retaliated against',
        }
      } else if (lower === 'forge master') {
        passive_ability = {
          ...(livePassive ?? {}),
          display:
            'STR + (Non-Living Factory stacks x2) bonus Physical dmg%, applies only to Non-Living Factory units',
        }
      } else if (lower === 'conjurer') {
        passive_ability = {
          ...(livePassive ?? {}),
          display:
            'INT + (Non-Living Factory stacks x2) bonus Magic dmg%, applies only to Non-Living Factory units',
        }
      } else if (lower === 'shaman') {
        // Display from DB when present; passive_stats are DB-only (no loader pin).
        passive_ability = {
          ...(livePassive ?? {}),
          display:
            livePassive?.display ??
            'Battle start: drops all totems behind the army (up to INT/4, min 1). Each later round, adds 1 if below max — random Fire, Air, or Earth. Earth totems heal the most injured stack INT x4 at end of round if they survive.',
        }
      } else if (lower === 'evoker') {
        passive_ability = {
          ...(livePassive ?? {}),
          display:
            livePassive?.display ??
            '(INT + Confluence STACKS in army)% bonus dmg on Hero own spell casts',
        }
      } else if (lower === 'death knight') {
        passive_ability = {
          ...(livePassive ?? {}),
          display:
            'On Shadow: step cost × (1 - STR × 2%), max 75% reduction. While standing in Shadow, Ground units deal STR% bonus Physical damage.',
        }
      }
      return {
        id: asInt(rec.id),
        name,
        town_id: asInt(rec.town_id),
        class_type_id:
          rec.class_type_id == null || rec.class_type_id === ''
            ? null
            : asInt(rec.class_type_id) || null,
        // Prefer DB sort_order; fall back to id so older payloads still order stably.
        sort_order: asInt(rec.sort_order, asInt(rec.id)),
        speed: asInt(rec.speed, 10),
        strength: asInt(rec.strength, 10),
        intel: asInt(rec.intel, 10),
        defense: asInt(rec.defense, 10),
        resist: asInt(rec.resist, 10),
        crit_pct: asInt(rec.crit_pct, 10),
        crit_amt: asInt(rec.crit_amt, 10),
        stamina: asInt(rec.stamina, 10),
        passive_ability,
        // Cleric S7-3: ensure engine keys exist when DB still has the old
        // 1%-rez-only payload. DB values override defaults when present.
        // Knight / Monk / Shaman: no loader pin — passive_stats is DB-only.
        passive_stats:
          lower === 'death knight'
              ? {
                  // Move reduction (existing) + S7-1 addendum Physical dmg on Shadow.
                  stat_source: 'STR',
                  pct_per_point: 2,
                  max_reduction_pct: 75,
                  condition: 'standing_in_shadow',
                  dmg_stat_source: 'STR',
                  dmg_multiplier_pct: 1,
                  unit_filter: ['Ground'],
                  ...(asJsonObject(rec.passive_stats) ?? {}),
                }
              : asJsonObject(rec.passive_stats),
      }
    })
    .filter((row) => row.id > 0 && row.name.length > 0)
}

function asLevels(rows: unknown): LevelRow[] {
  if (!Array.isArray(rows)) {
    return []
  }
  return rows
    .map((row) => {
      const rec = row as Record<string, unknown>
      return { id: asInt(rec.id), xp: asInt(rec.xp) }
    })
    .filter((row) => row.id > 0)
    .sort((a, b) => a.id - b.id)
}

function asStatBumps(value: unknown): Partial<HeroStats> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {}
  }
  const rec = value as Record<string, unknown>
  const bumps: Partial<HeroStats> = {}
  for (const key of HERO_STAT_KEYS) {
    if (rec[key] == null || rec[key] === '') {
      continue
    }
    bumps[key] = asInt(rec[key])
  }
  return bumps
}

function asHeroLevels(rows: unknown): HeroLevelRow[] {
  if (!Array.isArray(rows)) {
    return []
  }
  return rows
    .map((row) => {
      const rec = row as Record<string, unknown>
      return {
        hero_type_id: asInt(rec.hero_type_id),
        level_id: asInt(rec.level_id),
        stat_bumps: asStatBumps(rec.stat_bumps),
      }
    })
    .filter((row) => row.hero_type_id > 0 && row.level_id > 0)
}

function asAbilityCost(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(0, Math.trunc(value))
  }
  if (typeof value === 'string' && value.trim()) {
    const n = Number(value)
    return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    let total = 0
    for (const amount of Object.values(value as Record<string, unknown>)) {
      const n = Number(amount)
      if (Number.isFinite(n)) {
        total += Math.trunc(n)
      }
    }
    return Math.max(0, total)
  }
  return 0
}

function asAbilities(rows: unknown): AbilityRow[] {
  if (!Array.isArray(rows)) {
    return []
  }
  return rows
    .map((row) => {
      const rec = row as Record<string, unknown>
      const name = typeof rec.name === 'string' ? rec.name.trim() : ''
      const description =
        typeof rec.description === 'string' ? rec.description.trim() : ''
      return {
        id: asInt(rec.id),
        discipline_id: asInt(rec.discipline_id),
        level_id: asInt(rec.level_id),
        name,
        description,
        resource_id: asInt(rec.resource_id),
        cost: asAbilityCost(rec.cost),
        cooldown_id: asInt(rec.cooldown_id),
        target_id: asOptionalId(rec.target_id),
        ability_type_id: asOptionalId(rec.ability_type_id),
        stats: normalizeAbilityStatFlags(asJsonObject(rec.stats)),
        fx: parseAbilityFx(rec.fx),
      }
    })
    .filter((row) => row.id > 0 && row.name.length > 0)
}

/** Boolean-like ability.stats keys — coerce 1/"true" at catalog load. */
const ABILITY_BOOL_STAT_KEYS = [
  'resorts_remaining_initiative',
  'reveals_enemy_stats',
  'forces_return_to_start',
  'return_to_start',
  'persists_on_summon',
  'duplicates_target',
  'places_on_nearest_open_hex',
  'insert_into_current_round_queue',
  'summon_as_separate_stacks',
  'condition_immunity',
  'revive_on_dmg_dealt',
  'drain_heal',
  'vampiric_strike',
  'grants_extra_turn',
  'grants_kill_on_overflow',
  'guaranteed_max_dmg',
  'guaranteed_hit',
  'disable_min_range_penalty',
  'guarantees_miss_next_physical_hit',
  'instant',
  'no_turn_cost',
  'forces_max_dmg_on_target',
  'forces_min_dmg_on_target',
  'prevents_critical',
  'grants_ignore_target_armor',
  'physical_only',
  'reflects_physical_only',
  'ends_round_immediately',
  'skips_duration_tick',
  'direction_by_target_side',
  'clears_conditions',
  'clears_stat_debuffs',
  'grants_condition_immunity',
  'clears_terrain',
  'clears_los_blockers',
  'heals_to_full',
  'snapshot_qty_on_cast',
  'prevents_death_once',
  'targets_hexes',
  'friendly_takes_dmg',
  'no_stat_threshold',
  'before_retaliation',
  'ignores_retaliation',
  'insert_into_current_round_queue',
  'kill_on_overflow',
  'breaks_on_damage',
  'skip_occupied_adjacent',
  'redistribute_if_single_adjacent',
  'self_teleport',
  'respects_hex_size',
  'ignores_mitigation',
  'second_attack_after_retaliation',
  'blocks_direct_targeting',
  'aoe_still_hits',
  'can_still_retaliate',
  'retaliates_before_attack_resolves',
  'targets_empty_hexes',
  'prefers_empty_ground_effect_hexes',
  'ignores_sublethal_damage',
  'show_placement_preview',
  'avoids_occupied_hexes',
  'stops_if_blocked',
] as const

function normalizeAbilityStatFlags(
  stats: Record<string, unknown> | null,
): Record<string, unknown> | null {
  if (!stats) {
    return null
  }
  let changed = false
  const next: Record<string, unknown> = { ...stats }
  for (const key of ABILITY_BOOL_STAT_KEYS) {
    if (!(key in next) || next[key] == null) {
      continue
    }
    const raw = next[key]
    const normalized = asBoolFlag(raw)
    if (raw !== normalized) {
      next[key] = normalized
      changed = true
    }
  }
  return changed ? next : stats
}

function fillDesignedAbilities(
  abilities: AbilityRow[],
  targets: AbilityTargetRow[],
  types: AbilityTypeRow[],
): AbilityRow[] {
  const friendSingle =
    targets.find(
      (row) => row.value.trim().toLowerCase().replaceAll(' ', '_') === 'friend_single',
    )?.id ?? 1
  const buffType =
    types.find((row) => row.value.trim().toLowerCase() === 'buff')?.id ?? 2
  return abilities.map((row) => {
    if (row.name === 'Vampiric Strike') {
      return {
        ...row,
        target_id: row.target_id ?? friendSingle,
        ability_type_id: row.ability_type_id ?? buffType,
        stats: { revive_on_dmg_dealt: true, ...(row.stats ?? {}) },
      }
    }
    if (row.name === 'Raise Skeleton') {
      const friendAll =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'friend_all',
        )?.id ?? 3
      const summonType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'summon')?.id ?? 4
      return {
        ...row,
        target_id: row.target_id ?? friendAll,
        ability_type_id: row.ability_type_id ?? summonType,
        stats: {
          kill_pct_stat: 4,
          kill_tag: 2,
          summon_tag: 12,
          persists_on_summon: true,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Recruit the Dead') {
      const friendAll =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'friend_all',
        )?.id ?? 3
      const summonType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'summon')?.id ?? 4
      const rest = { ...(row.stats ?? {}) }
      delete rest.requires_existing_summon_tag
      return {
        ...row,
        target_id: row.target_id ?? friendAll,
        ability_type_id: row.ability_type_id ?? summonType,
        stats: {
          kill_pct_stat: 4,
          kill_tag: 2,
          summon_tag: 12,
          persists_on_summon: true,
          ...rest,
        },
      }
    }
    if (row.name === 'Summon Bound Spirit') {
      const friendAll =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'friend_all',
        )?.id ?? 3
      const summonType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'summon')?.id ?? 4
      return {
        ...row,
        target_id: row.target_id ?? friendAll,
        ability_type_id: row.ability_type_id ?? summonType,
        stats: {
          persists_on_summon: false,
          summon_qty_int_stat: 1,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Unstable Rift') {
      const summonType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'summon')?.id ?? 4
      const rest = { ...(row.stats ?? {}) }
      delete rest.silence_schedule
      const raw = rest.bolt_schedule
      const scheduleOk =
        Array.isArray(raw) &&
        raw.length > 0 &&
        raw.every(
          (n) =>
            (typeof n === 'number' || typeof n === 'string') &&
            Number.isFinite(Number(n)),
        )
      if (!scheduleOk) {
        logConfigOnce(
          'ability:unstable-rift:bolt_schedule',
          '[Unstable Rift] ability stats.bolt_schedule missing or invalid — rifts spawn with no shots',
        )
      }
      if (asFiniteNumber(rest.summon_count) == null) {
        logConfigOnce(
          'ability:unstable-rift:summon_count',
          '[Unstable Rift] ability stats.summon_count missing — summons none until set in data',
        )
      }
      return {
        ...row,
        ability_type_id: row.ability_type_id ?? summonType,
        stats: {
          ...rest,
          persists_on_summon: false,
        },
      }
    }
    if (row.name === 'Earth Spikes') {
      const allAoe =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'all_aoe',
        )?.id ?? 8
      const attackType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'attack')?.id ?? 1
      return {
        ...row,
        target_id: row.target_id ?? allAoe,
        ability_type_id: row.ability_type_id ?? attackType,
        stats: {
          shape: 'multi',
          radius: 4,
          bolts_stat: 1,
          int_dmg: 1.5,
          friendly_takes_dmg: false,
          move_type: 'random',
          move_dist_range: [1, 2],
          move_dist_fallback: 3,
          // Terrain object per erupted hex — summon_unit_id from DB.
          targets_hexes: true,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Brisk Renewal') {
      const friendAll =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'friend_all',
        )?.id ?? 3
      const buffTypeId =
        types.find((entry) => entry.value.trim().toLowerCase() === 'buff')?.id ?? 2
      return {
        ...row,
        target_id: row.target_id ?? friendAll,
        ability_type_id: row.ability_type_id ?? buffTypeId,
        stats: {
          recurring_trigger: 'end_of_round',
          heal_pct_stat: 2,
          heal_min: 1,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Gift of Gaia') {
      const allAll =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'all_all',
        )?.id ??
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'friend_all',
        )?.id ??
        3
      const utilType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'utility')
          ?.id ?? 5
      return {
        ...row,
        target_id: row.target_id ?? allAll,
        ability_type_id: row.ability_type_id ?? utilType,
        stats: {
          clear_chance_pct_stat: 2,
          clears_terrain: true,
          clears_los_blockers: true,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Ice Shards') {
      const enemySingle =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') ===
            'enemy_single',
        )?.id ?? 4
      const attackType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'attack')?.id ?? 1
      // Live DB has swapped stats with Earthquake on some rows — keep placement keys.
      const raw = { ...(row.stats ?? {}) }
      delete raw.min_dmg
      delete raw.max_dmg
      delete raw.inflicts_condition
      delete raw.chance_pct_flat_stat
      delete raw.no_stat_threshold
      delete raw.duration
      delete raw.resist_stat
      return {
        ...row,
        target_id: enemySingle,
        ability_type_id: row.ability_type_id ?? attackType,
        stats: {
          ...raw,
          int_dmg: 5,
          summon_count: 5,
          shard_radius: 1,
          skip_occupied_adjacent: true,
          redistribute_if_single_adjacent: true,
        },
      }
    }
    if (row.name === 'Blizzard') {
      const enemyAll =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'enemy_all',
        )?.id ?? 6
      const attackType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'attack')?.id ?? 1
      return {
        ...row,
        target_id: row.target_id ?? enemyAll,
        ability_type_id: row.ability_type_id ?? attackType,
        stats: {
          ...(row.stats ?? {}),
          min_dmg: 10,
          max_dmg: 20,
          // BR S7-4: Slow (condition 12), not Stun — differentiates from Earthquake.
          inflicts_condition: 12,
          duration: 1,
          resist_stat: 'resistance',
        },
      }
    }
    if (row.name === 'Earthquake') {
      const enemyAoe =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'enemy_aoe',
        )?.id ?? 5
      const attackType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'attack')?.id ?? 1
      const raw = { ...(row.stats ?? {}) }
      delete raw.skip_occupied_adjacent
      delete raw.shard_radius
      delete raw.redistribute_if_single_adjacent
      delete raw.summon_unit_id
      delete raw.summon_count
      delete raw.int_dmg
      return {
        ...row,
        target_id: row.target_id ?? enemyAoe,
        ability_type_id: row.ability_type_id ?? attackType,
        stats: {
          ...raw,
          min_dmg: 10,
          max_dmg: 20,
          shape: 'aoe',
          radius: 3,
          inflicts_condition: 2,
          duration: 1,
          resist_stat: 'resistance',
        },
      }
    }
    if (row.name === 'Summon Mud Golem') {
      const friendAll =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'friend_all',
        )?.id ?? 3
      const summonType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'summon')?.id ?? 4
      return {
        ...row,
        target_id: row.target_id ?? friendAll,
        ability_type_id: row.ability_type_id ?? summonType,
        stats: {
          summon_qty_stat_div: 2,
          persists_on_summon: true,
          insert_into_current_round_queue: true,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Time Warp') {
      return {
        ...row,
        stats: {
          grants_extra_turn: true,
          duration: 1,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Mass Slow') {
      const enemyAll =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'enemy_all',
        )?.id ?? 6
      return {
        ...row,
        target_id: enemyAll,
      }
    }
    if (row.name === 'Berserk') {
      const rest = { ...(row.stats ?? {}) }
      // S7-10: strip legacy permanent-only payload; force duration + Res=0.
      delete rest.def_mult
      return {
        ...row,
        target_id: row.target_id ?? friendSingle,
        ability_type_id: row.ability_type_id ?? buffType,
        stats: {
          ...rest,
          min_dmg_mult: 2,
          max_dmg_mult: 2,
          set_defense: 0,
          set_resistance: 0,
          duration_stat_div: 9,
        },
      }
    }
    if (row.name === 'Execute') {
      return {
        ...row,
        target_id: row.target_id ?? friendSingle,
        ability_type_id: row.ability_type_id ?? buffType,
        stats: {
          grants_kill_on_overflow: true,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Furious Rush') {
      const rest = { ...(row.stats ?? {}) }
      return {
        ...row,
        target_id: friendSingle,
        ability_type_id: row.ability_type_id ?? buffType,
        stats: {
          movement: 'max_distance',
          speed_bonus_stat_div: 10,
          max_dmg_mult_stat_div: 10,
          guaranteed_max_dmg: true,
          guaranteed_hit: true,
          crit_pct_flat_stat_div: 10,
          crit_amt_flat_stat_div: 10,
          no_stat_threshold: true,
          uses: 1,
          ...rest,
        },
      }
    }
    if (row.name === 'Critical Attacks') {
      const friendAll =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'friend_all',
        )?.id ?? 3
      return {
        ...row,
        target_id: row.target_id ?? friendAll,
        ability_type_id: row.ability_type_id ?? buffType,
        stats: {
          crit_pct_flat_stat: 1.5,
          crit_amt_flat_stat: 0.8,
          no_stat_threshold: true,
          min_crit_bonus_dmg: 1,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Adrenaline Rush') {
      const friendAll =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'friend_all',
        )?.id ?? 3
      const rest = { ...(row.stats ?? {}) }
      delete rest.duration
      return {
        ...row,
        target_id: row.target_id ?? friendAll,
        ability_type_id: row.ability_type_id ?? buffType,
        // resorts_remaining_initiative must come from DB stats (not hardcoded).
        stats: {
          speed_buff_stat_div: 4,
          uses: 1,
          ...rest,
        },
      }
    }
    if (row.name === 'Blood Lust') {
      const friendAll =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'friend_all',
        )?.id ?? 3
      const utilityType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'utility')?.id ?? 5
      const rest = { ...(row.stats ?? {}) }
      // S7-10: replace % Def decay with flat halving.
      delete rest.def_debuff_pct_stat
      return {
        ...row,
        target_id: row.target_id ?? friendAll,
        ability_type_id: row.ability_type_id ?? utilityType,
        stats: {
          ...rest,
          dmg_buff_pct_stat: 10,
          def_divisor: 2,
          def_floor: 1,
          duration: 1,
        },
      }
    }
    if (row.name === 'Steady Aim') {
      return {
        ...row,
        target_id: row.target_id ?? friendSingle,
        ability_type_id: row.ability_type_id ?? buffType,
        stats: {
          disable_min_range_penalty: true,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Parry') {
      return {
        ...row,
        target_id: row.target_id ?? friendSingle,
        ability_type_id: row.ability_type_id ?? buffType,
        stats: {
          guarantees_miss_next_physical_hit: true,
          uses: 1,
          ignores_retaliation: true,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Call Beast') {
      const friendAll =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'friend_all',
        )?.id ?? 3
      const summonType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'summon')?.id ?? 4
      return {
        ...row,
        target_id: row.target_id ?? friendAll,
        ability_type_id: row.ability_type_id ?? summonType,
        stats: {
          summon_qty_stat_div: 2,
          persists_on_summon: true,
          insert_into_current_round_queue: true,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Critical Chance') {
      const friendAll =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'friend_all',
        )?.id ?? 3
      return {
        ...row,
        target_id: row.target_id ?? friendAll,
        ability_type_id: row.ability_type_id ?? buffType,
        stats: {
          crit_pct_flat_stat: 2,
          no_stat_threshold: true,
          min_crit_bonus_dmg: 1,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Barrage') {
      return {
        ...row,
        target_id: row.target_id ?? friendSingle,
        ability_type_id: row.ability_type_id ?? buffType,
        stats: {
          grants_second_attack_pct: 50,
          second_attack_pct_flat_stat: 1,
          before_retaliation: true,
          no_stat_threshold: true,
          uses_stat_div: 5,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Overcharge') {
      const attackType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'attack')?.id ?? 1
      return {
        ...row,
        target_id: row.target_id ?? friendSingle,
        ability_type_id: row.ability_type_id ?? attackType,
        stats: {
          shape: 'pulse',
          guaranteed_max_dmg: true,
          instant: true,
          no_turn_cost: true,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Camouflage') {
      return {
        ...row,
        target_id: row.target_id ?? friendSingle,
        ability_type_id: row.ability_type_id ?? buffType,
        stats: {
          evasion_pct: 25,
          duration_stat_div: 7,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Mark Target') {
      const enemySingle =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'enemy_single',
        )?.id ?? 4
      const debuffType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'debuff')?.id ?? 3
      return {
        ...row,
        target_id: enemySingle,
        ability_type_id: row.ability_type_id ?? debuffType,
        stats: {
          forces_max_dmg_on_target: true,
          hit_count_stat_div: 7,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Expose') {
      const enemyAll =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'enemy_all',
        )?.id ?? 5
      const utilityType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'utility')?.id ?? 5
      return {
        ...row,
        target_id: row.target_id ?? enemyAll,
        ability_type_id: row.ability_type_id ?? utilityType,
        stats: {
          reveals_enemy_stats: true,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Forced Retreat' || row.name === 'Retreat') {
      const allSingle =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'all_single',
        )?.id ?? 7
      const debuffType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'debuff')?.id ?? 3
      return {
        ...row,
        target_id: row.target_id ?? allSingle,
        ability_type_id: row.ability_type_id ?? debuffType,
        stats: {
          return_to_start: true,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Curse' || row.id === 2) {
      const enemySingle =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'enemy_single',
        )?.id ?? 4
      const debuffType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'debuff')?.id ?? 3
      const rest = { ...(row.stats ?? {}) }
      // S7-11: replace obsolete flat_dmg attack payload.
      delete rest.flat_dmg
      return {
        ...row,
        target_id: row.target_id ?? enemySingle,
        ability_type_id: row.ability_type_id ?? debuffType,
        stats: {
          ...rest,
          duration_stat_div: 10,
          forces_min_dmg_on_target: true,
          prevents_critical: true,
        },
      }
    }
    if (row.name === 'Fervor') {
      const friendAll =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'friend_all',
        )?.id ?? 3
      const buffType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'buff')?.id ?? 2
      return {
        ...row,
        target_id: row.target_id ?? friendAll,
        ability_type_id: row.ability_type_id ?? buffType,
        stats: {
          chain_trigger_pct_stat: 1,
          duration: 3,
          applies_to: ['turn', 'retaliation'],
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Battle Cry') {
      return {
        ...row,
        target_id: row.target_id ?? friendSingle,
        ability_type_id: row.ability_type_id ?? buffType,
        stats: {
          retaliation_dmg_pct: 100,
          uses_stat_div: 6,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Hyper Focus') {
      return {
        ...row,
        target_id: row.target_id ?? friendSingle,
        ability_type_id: row.ability_type_id ?? buffType,
        stats: {
          condition_immunity: true,
          uses: 1,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Illusions') {
      const friendAll =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'friend_all',
        )?.id ?? 3
      const summonType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'summon')?.id ?? 4
      return {
        ...row,
        target_id: row.target_id ?? friendAll,
        ability_type_id: row.ability_type_id ?? summonType,
        stats: {
          summon_qty_stat_div: 3,
          summon_as_separate_stacks: true,
          placement: 'map_center_scattered',
          persists_on_summon: false,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Animate Weapon') {
      const friendAll =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'friend_all',
        )?.id ?? 3
      const summonType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'summon')?.id ?? 4
      return {
        ...row,
        target_id: row.target_id ?? friendAll,
        ability_type_id: row.ability_type_id ?? summonType,
        stats: {
          summon_qty_stat_div: 2,
          persists_on_summon: false,
          insert_into_current_round_queue: true,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Mirror Image') {
      const summonType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'summon')?.id ?? 4
      return {
        ...row,
        target_id: row.target_id ?? friendSingle,
        ability_type_id: row.ability_type_id ?? summonType,
        stats: {
          duplicates_target: true,
          duplicate_hp_cap_stat: 1,
          places_on_nearest_open_hex: true,
          insert_into_current_round_queue: true,
          persists_on_summon: false,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Arcane Shield') {
      const enemySingle =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'enemy_single',
        )?.id ?? 4
      const summonType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'summon')?.id ?? 4
      return {
        ...row,
        target_id: row.target_id ?? enemySingle,
        ability_type_id: row.ability_type_id ?? summonType,
        stats: {
          summon_count: 4,
          placement: 'front_of_target',
          persists_on_summon: false,
          ...(row.stats ?? {}),
          // Pure blocker — never join initiative (same as Wall/Drawbridge).
          insert_into_current_round_queue: false,
        },
      }
    }
    if (row.name === 'Charge') {
      return {
        ...row,
        target_id: row.target_id ?? friendSingle,
        ability_type_id: row.ability_type_id ?? buffType,
        // resorts_remaining_initiative must come from DB stats (not hardcoded).
        stats: {
          speed_buff_flat_stat: 1,
          duration: 1,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Guard') {
      const rest = { ...(row.stats ?? {}) }
      // S7-10: additive Def (STR/3), not ×2 multiplier.
      delete rest.def_mult
      return {
        ...row,
        target_id: row.target_id ?? friendSingle,
        ability_type_id: row.ability_type_id ?? buffType,
        stats: {
          ...rest,
          def_bonus_stat_div: 3,
          duration_stat_div: 5,
        },
      }
    }
    if (row.name === 'Rend') {
      const enemySingle =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') ===
            'enemy_single',
        )?.id ?? 4
      const rest = { ...(row.stats ?? {}) }
      return {
        ...row,
        target_id: row.target_id ?? enemySingle,
        ability_type_id: row.ability_type_id ?? buffType,
        stats: {
          ...rest,
          set_defense: 0,
          duration_stat_div: 5,
        },
      }
    }
    if (row.name === 'Sunder Armor') {
      const friendAll =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'friend_all',
        )?.id ?? 3
      const rest = { ...(row.stats ?? {}) }
      return {
        ...row,
        // S7-10: army-wide (DB may still say friend_single).
        target_id: friendAll,
        ability_type_id: row.ability_type_id ?? buffType,
        stats: {
          ...rest,
          physical_only: true,
          grants_ignore_target_armor: true,
          duration_stat_div: 9,
        },
      }
    }
    if (row.name === 'Stoneskin') {
      const friendAll =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'friend_all',
        )?.id ?? 3
      const rest = { ...(row.stats ?? {}) }
      // S7-10: flat Res bonus — strip old Def% key.
      delete rest.unit_defense_pct_stat
      return {
        ...row,
        target_id: row.target_id ?? friendAll,
        ability_type_id: row.ability_type_id ?? buffType,
        stats: {
          ...rest,
          res_bonus_stat_div: 7,
          duration_stat_div: 5,
        },
      }
    }
    if (row.name === 'Shield Wall') {
      return {
        ...row,
        target_id: row.target_id ?? friendSingle,
        ability_type_id: row.ability_type_id ?? buffType,
        resource_id: row.resource_id > 0 ? row.resource_id : 1,
        stats: {
          def_mult_stat_div: 5,
          res_mult_stat_div: 5,
          duration_stat_div: 5,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Immunity') {
      return {
        ...row,
        target_id: row.target_id ?? friendSingle,
        ability_type_id: row.ability_type_id ?? buffType,
        resource_id: row.resource_id > 0 ? row.resource_id : 1,
        stats: {
          dmg_taken_pct: 0,
          hit_count_stat_div: 9,
          ignores_retaliation: true,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Rally') {
      const friendAll =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'friend_all',
        )?.id ?? 3
      const utilityType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'utility')?.id ?? 5
      return {
        ...row,
        target_id: row.target_id ?? friendAll,
        ability_type_id: row.ability_type_id ?? utilityType,
        stats: {
          ends_round_immediately: true,
          skips_duration_tick: true,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Mutation') {
      const allSingle =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'all_single',
        )?.id ?? 7
      const utilityType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'utility')?.id ?? 5
      return {
        ...row,
        target_id: allSingle,
        ability_type_id: row.ability_type_id ?? utilityType,
        description:
          "Target any single stack, either side. Friendly targets are buffed, enemy targets are debuffed: Speed, Defense, Resistance, Min/Max damage, Max Range, and Max HP all shift by the same amount, scaled off the caster's Intelligence.",
        stats: {
          delta_all_stats_stat: 0.10,
          direction_by_target_side: true,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Cleanse') {
      return {
        ...row,
        target_id: row.target_id ?? friendSingle,
        ability_type_id: row.ability_type_id ?? buffType,
        stats: {
          clears_conditions: true,
          clears_stat_debuffs: true,
          secondary_random_targets_stat_div: 5,
          secondary_pool: 'friend_with_negative_condition',
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Mass Dispel') {
      const friendAll =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'friend_all',
        )?.id ?? 3
      return {
        ...row,
        target_id: row.target_id ?? friendAll,
        ability_type_id: row.ability_type_id ?? buffType,
        stats: {
          clears_conditions: true,
          clears_stat_debuffs: true,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Iron Will') {
      return {
        ...row,
        target_id: row.target_id ?? friendSingle,
        ability_type_id: row.ability_type_id ?? buffType,
        stats: {
          clears_conditions: true,
          clears_stat_debuffs: true,
          grants_condition_immunity: true,
          duration: 1,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Guardian Angel') {
      return {
        ...row,
        target_id: row.target_id ?? friendSingle,
        ability_type_id: row.ability_type_id ?? buffType,
        stats: {
          snapshot_qty_on_cast: true,
          prevents_death_once: true,
          uses: 1,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Fortify') {
      const friendAoe =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'friend_aoe',
        )?.id ?? 2
      return {
        ...row,
        target_id: row.target_id ?? friendAoe,
        ability_type_id: row.ability_type_id ?? buffType,
        resource_id: row.resource_id > 0 ? row.resource_id : 1,
        stats: {
          shape: 'aoe',
          radius_stat_div: 6,
          ignores_sublethal_damage: true,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Last Stand') {
      return {
        ...row,
        target_id: row.target_id ?? friendSingle,
        ability_type_id: row.ability_type_id ?? buffType,
        resource_id: row.resource_id > 0 ? row.resource_id : 1,
        stats: {
          min_qty_stat_div: 8,
          min_qty_last_unit_hp: 1,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Barrier') {
      const allSingle =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'all_single',
        )?.id ?? 7
      const utilityType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'utility')?.id ?? 5
      // Force empty-hex line placement. Live DB still has target_id=8 (all_aoe).
      const raw = { ...(row.stats ?? {}) }
      delete raw.targets_empty_hexes
      delete raw.show_placement_preview
      return {
        ...row,
        target_id: allSingle,
        ability_type_id: row.ability_type_id ?? utilityType,
        resource_id: row.resource_id > 0 ? row.resource_id : 1,
        stats: {
          ground_effect_id: 4,
          line_length_stat_div: 5,
          avoids_occupied_hexes: true,
          ...raw,
          targets_empty_hexes: true,
          show_placement_preview: true,
        },
      }
    }
    if (row.name === 'Push Back') {
      const enemySingle =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'enemy_single',
        )?.id ?? 4
      const attackType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'attack')?.id ?? 1
      return {
        ...row,
        target_id: row.target_id ?? enemySingle,
        ability_type_id: row.ability_type_id ?? attackType,
        resource_id: row.resource_id > 0 ? row.resource_id : 1,
        stats: {
          str_dmg: 2.5,
          push_dist_stat_div: 7,
          push_direction: 'away_from_caster',
          stops_if_blocked: true,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Wind Shear' || row.id === 42) {
      const enemySingle =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'enemy_single',
        )?.id ?? 4
      const attackType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'attack')?.id ?? 1
      return {
        ...row,
        target_id: row.target_id ?? enemySingle,
        ability_type_id: row.ability_type_id ?? attackType,
        resource_id: row.resource_id > 0 ? row.resource_id : 2,
        stats: {
          shape: 'cleave',
          int_dmg: 2,
          chance_pct: 50,
          resist_stat: 'resistance',
          push_dist: 1,
          push_direction: 'away_from_caster',
          stops_if_blocked: true,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Chain Lightning' || row.id === 48) {
      const enemySingle =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'enemy_single',
        )?.id ?? 4
      const attackType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'attack')?.id ?? 1
      return {
        ...row,
        target_id: row.target_id ?? enemySingle,
        ability_type_id: row.ability_type_id ?? attackType,
        resource_id: row.resource_id > 0 ? row.resource_id : 2,
        stats: {
          shape: 'chain',
          int_dmg: 3,
          jumps: 5,
          falloff: 15,
          allow_repeat_target: true,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Fireball' || row.id === 41) {
      const enemySingle =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'enemy_single',
        )?.id ?? 4
      const attackType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'attack')?.id ?? 1
      return {
        ...row,
        target_id: row.target_id ?? enemySingle,
        ability_type_id: row.ability_type_id ?? attackType,
        resource_id: row.resource_id > 0 ? row.resource_id : 2,
        stats: {
          int_dmg: 2,
          ground_effect_id: 6,
          fire_radius_stat_div: 9,
          fire_drop_chance_pct: 50,
          includes_target_hex: true,
          ...(row.stats ?? {}),
          // Force after DB spread — `terrain` ids Water / Shallow / Swamp.
          fizzle_terrain_ids: (() => {
            const fromDb = asIdList(
              (row.stats as Record<string, unknown> | null | undefined)
                ?.fizzle_terrain_ids,
            )
            return fromDb.length > 0 ? fromDb : [3, 20, 21]
          })(),
        },
      }
    }
    if (row.name === 'Wildfire' || row.id === 45) {
      const enemySingle =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'enemy_single',
        )?.id ?? 4
      const attackType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'attack')?.id ?? 1
      return {
        ...row,
        target_id: row.target_id ?? enemySingle,
        ability_type_id: row.ability_type_id ?? attackType,
        resource_id: row.resource_id > 0 ? row.resource_id : 2,
        stats: {
          ground_effect_id: 6,
          line_from_caster_to_target: true,
          skips_los_blocker_hexes: true,
          ...(row.stats ?? {}),
          fizzle_terrain_ids: (() => {
            const fromDb = asIdList(
              (row.stats as Record<string, unknown> | null | undefined)
                ?.fizzle_terrain_ids,
            )
            return fromDb.length > 0 ? fromDb : [3, 20, 21]
          })(),
        },
      }
    }
    if (row.name === 'Spell Reflect' || row.id === 46) {
      const friendSingle =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') ===
            'friend_single',
        )?.id ?? 2
      const buffType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'buff')?.id ?? 2
      return {
        ...row,
        target_id: row.target_id ?? friendSingle,
        ability_type_id: row.ability_type_id ?? buffType,
        resource_id: row.resource_id > 0 ? row.resource_id : 2,
        stats: {
          uses_stat_div: 7,
          redirects_dmg_type: 'Magic',
          redirect_target: 'random_enemy',
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Meteor' || row.id === 47) {
      const allAll =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'all_all',
        )?.id ??
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'all_aoe',
        )?.id ??
        8
      const attackType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'attack')?.id ?? 1
      // Force whole-board auto-cast. Live DB may still ship all_aoe / aimed targeting.
      return {
        ...row,
        target_id: allAll,
        ability_type_id: row.ability_type_id ?? attackType,
        resource_id: row.resource_id > 0 ? row.resource_id : 2,
        stats: {
          shape: 'multi',
          bolts_stat: 2,
          targets_hexes: true,
          avoids_friendly_hexes: true,
          avoids_los_blocker_hexes: true,
          int_dmg: 3,
          drops_fire_on_hit: true,
          ground_effect_id: 6,
          ...(row.stats ?? {}),
          fizzle_terrain_ids: (() => {
            const fromDb = asIdList(
              (row.stats as Record<string, unknown> | null | undefined)
                ?.fizzle_terrain_ids,
            )
            return fromDb.length > 0 ? fromDb : [3, 20, 21]
          })(),
        },
      }
    }
    if (row.name === 'Confuse') {
      const enemySingle =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'enemy_single',
        )?.id ?? 4
      const debuffType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'debuff')?.id ?? 3
      return {
        ...row,
        target_id: row.target_id ?? enemySingle,
        ability_type_id: row.ability_type_id ?? debuffType,
        stats: {
          inflicts_condition: 3,
          resist_stat: 'resistance',
          duration: 1,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Shadow Step') {
      const friendSingleTarget =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'friend_single',
        )?.id ?? 1
      const utilityType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'utility')?.id ?? 5
      return {
        ...row,
        target_id: row.target_id ?? friendSingleTarget,
        ability_type_id: row.ability_type_id ?? utilityType,
        stats: {
          self_teleport: true,
          respects_hex_size: true,
          move_delay_ms: 500,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Deflect') {
      return {
        ...row,
        target_id: row.target_id ?? friendSingle,
        ability_type_id: row.ability_type_id ?? buffType,
        stats: {
          takes_dmg_source: 'attacker_min_dmg',
          dmg_taken_pct: 50,
          ignores_mitigation: true,
          uses_stat_div: 7,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Double Tap') {
      return {
        ...row,
        target_id: row.target_id ?? friendSingle,
        ability_type_id: row.ability_type_id ?? buffType,
        stats: {
          second_attack_after_retaliation: true,
          uses_stat_div: 10,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Vanish') {
      return {
        ...row,
        target_id: row.target_id ?? friendSingle,
        ability_type_id: row.ability_type_id ?? buffType,
        stats: {
          inflicts_condition: 9,
          duration_stat_div: 7,
          blocks_direct_targeting: true,
          aoe_still_hits: true,
          can_still_retaliate: true,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Preemptive Strike') {
      return {
        ...row,
        target_id: row.target_id ?? friendSingle,
        ability_type_id: row.ability_type_id ?? buffType,
        stats: {
          retaliates_before_attack_resolves: true,
          uses_stat_div: 10,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Smoke Bomb') {
      const allAoe =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') === 'all_aoe',
        )?.id ?? 8
      const utilityType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'utility')
          ?.id ?? 5
      return {
        ...row,
        target_id: row.target_id ?? allAoe,
        ability_type_id: row.ability_type_id ?? utilityType,
        stats: {
          shape: 'aoe',
          radius: 2,
          ground_effect_id: 1,
          evasion_pct_flat_stat: 3,
          // Rod: duration not specified — default 3 rounds until confirmed.
          duration: 3,
          ...(row.stats ?? {}),
        },
      }
    }
    if (row.name === 'Explosive Trap') {
      const allSingle =
        targets.find(
          (entry) =>
            entry.value.trim().toLowerCase().replaceAll(' ', '_') ===
            'all_single',
        )?.id ?? 7
      const utilityType =
        types.find((entry) => entry.value.trim().toLowerCase() === 'utility')
          ?.id ?? 5
      // Force placement targeting: empty hexes, never all_aoe. DB currently
      // ships target_id=8 (all_aoe), which would resolve as a whole-board cast.
      const raw = { ...(row.stats ?? {}) }
      delete raw.shape
      delete raw.radius
      const num = (value: unknown, fallback: number) => {
        const n = typeof value === 'number' ? value : Number(value)
        return Number.isFinite(n) ? n : fallback
      }
      return {
        ...row,
        target_id: allSingle,
        ability_type_id: row.ability_type_id ?? utilityType,
        stats: {
          ...raw,
          // Placement: whole-board empty hexes. Explosion radius is separate.
          targets_empty_hexes: true,
          ground_effect_id: 2,
          flat_dmg_flat_stat: num(raw.flat_dmg_flat_stat, 3),
          radius_stat_div: num(raw.radius_stat_div, 10),
          chance_pct_flat_stat: num(raw.chance_pct_flat_stat, 3),
          inflicts_condition: num(raw.inflicts_condition, 2),
          resist_stat:
            typeof raw.resist_stat === 'string' ? raw.resist_stat : 'resistance',
          // Always enemy-only for blast + trigger (DB may omit the flag).
          friendly_takes_dmg: false,
        },
      }
    }
    return row
  })
    .map(applyS75AbilityNormalization)
    .map(applyS712StickyBattleDuration)
}

/**
 * BR S7-12: sticky-for-battle lifecycle marker for tooltip `[duration]`.
 * `duration: null` → "for the battle". No combat change — duration already omitted
 * on these abilities means permanent until battle end.
 */
function applyS712StickyBattleDuration(row: AbilityRow): AbilityRow {
  const stickyIds = new Set([3, 18, 34, 40, 51, 69, 76, 84, 86, 90])
  const stickyNames = new Set([
    'sap strength',
    'bless',
    'mutation',
    'mass slow',
    'expose',
    'critical chance',
    'last stand',
    'execute',
    'critical attacks',
    'slow',
  ])
  const lower = row.name.trim().toLowerCase()
  if (!stickyIds.has(row.id) && !stickyNames.has(lower)) {
    return row
  }
  const stats: Record<string, unknown> = { ...(row.stats ?? {}) }
  // Prefer duration_stat_div when present (round-scaled); do not clobber it.
  if (Object.prototype.hasOwnProperty.call(stats, 'duration_stat_div')) {
    return row
  }
  stats.duration = null
  return { ...row, stats }
}

/**
 * BR S7-5: normalize condition chance / resist patterns on listed hero abilities.
 * Final pass so older fillDesignedAbilities blocks cannot leave resist_stat or
 * chance_pct_flat_stat on rows that must not have them.
 */
function applyS75AbilityNormalization(row: AbilityRow): AbilityRow {
  const id = row.id
  const name = row.name.trim().toLowerCase()
  const stats: Record<string, unknown> = { ...(row.stats ?? {}) }

  const stripResistAndLegacyChance = () => {
    delete stats.resist_stat
    delete stats.no_stat_threshold
    delete stats.chance_pct_flat_stat
  }

  // Condition-is-the-point: 100%, resistable.
  if (id === 59 || name === 'confuse') {
    stats.chance_pct = 100
    stats.resist_stat = 'resistance'
    stats.duration = 1
    stats.inflicts_condition = 3
    return { ...row, stats }
  }
  if (id === 95 || name === 'fear') {
    stripResistAndLegacyChance()
    stats.chance_pct = 100
    stats.resist_stat = 'resistance'
    stats.duration = 1
    stats.inflicts_condition = 1
    return { ...row, stats }
  }

  // Condition-as-side-effect: tier flat %, NOT resistable.
  if (id === 26 || name === 'mind spike') {
    stripResistAndLegacyChance()
    stats.chance_pct = 25
    stats.duration = 1
    stats.inflicts_condition = 4
    return { ...row, stats }
  }
  // Mass Silence: Rod exception (then standing rule) — AOE total-action-denial
  // conditions are resistable even as the ability's primary side effect.
  if (id === 27 || name === 'mass silence') {
    delete stats.chance_pct_flat_stat
    delete stats.no_stat_threshold
    stats.chance_pct = 25
    stats.resist_stat = 'resistance'
    stats.duration = 1
    stats.inflicts_condition = 4
    return { ...row, stats }
  }
  // Blizzard / Earthquake: damage always lands; riding Slow/Stun is resistable.
  if (id === 14 || name === 'blizzard') {
    delete stats.chance_pct_flat_stat
    delete stats.no_stat_threshold
    stats.chance_pct = 33
    stats.resist_stat = 'resistance'
    stats.duration = 1
    stats.inflicts_condition = 12
    return { ...row, stats }
  }
  if (id === 61 || name === 'explosive trap') {
    stripResistAndLegacyChance()
    stats.chance_pct = 33
    stats.duration = 1
    stats.inflicts_condition = 2
    return { ...row, stats }
  }
  if (id === 15 || name === 'earthquake') {
    delete stats.chance_pct_flat_stat
    delete stats.no_stat_threshold
    stats.chance_pct = 50
    stats.resist_stat = 'resistance'
    stats.duration = 1
    stats.inflicts_condition = 2
    return { ...row, stats }
  }
  if (id === 79 || name === 'shield slam') {
    stripResistAndLegacyChance()
    stats.chance_pct = 50
    stats.duration = 1
    stats.inflicts_condition = 2
    return { ...row, stats }
  }

  // Knockback — 100%, not resistable (not a condition).
  if (id === 42 || name === 'wind shear') {
    delete stats.resist_stat
    stats.chance_pct = 100
    return { ...row, stats }
  }

  return row
}

function asGroundEffects(rows: unknown): GroundEffectRow[] {
  if (!Array.isArray(rows)) {
    return []
  }
  return rows
    .map((row) => {
      const rec = row as Record<string, unknown>
      const id = asInt(rec.id)
      const name = typeof rec.name === 'string' ? rec.name.trim() : ''
      const description =
        typeof rec.description === 'string' ? rec.description.trim() : null
      const image =
        typeof rec.image_path === 'string' ? rec.image_path.trim() : ''
      const rules = asJsonObject(rec.display_rules)
      const layerRaw =
        typeof rules?.layer === 'string' ? rules.layer.trim().toLowerCase() : ''
      const display_rules: GroundEffectDisplayRules | null =
        layerRaw === 'above_units' || layerRaw === 'below_units'
          ? { layer: layerRaw }
          : null
      return {
        id,
        name,
        description: description || null,
        mechanic: asJsonObject(rec.mechanic),
        hidden: asBoolFlag(rec.hidden),
        image_path: image || null,
        display_rules,
      }
    })
    .filter((row) => row.id > 0 && row.name.length > 0)
}

function asAbilityResources(rows: unknown): AbilityResourceRow[] {
  if (!Array.isArray(rows)) {
    return []
  }
  return rows
    .map((row) => {
      const rec = row as Record<string, unknown>
      const value =
        typeof rec.value === 'string'
          ? rec.value.trim()
          : typeof rec.name === 'string'
            ? rec.name.trim()
            : ''
      return { id: asInt(rec.id), value }
    })
    .filter((row) => row.id > 0 && row.value.length > 0)
    .sort((a, b) => a.id - b.id)
}

function asAbilityCooldowns(rows: unknown): AbilityCooldownRow[] {
  if (!Array.isArray(rows)) {
    return []
  }
  return rows
    .map((row) => {
      const rec = row as Record<string, unknown>
      const value =
        typeof rec.value === 'string'
          ? rec.value.trim()
          : typeof rec.name === 'string'
            ? rec.name.trim()
            : ''
      const description =
        typeof rec.description === 'string' ? rec.description.trim() : ''
      return { id: asInt(rec.id), value, description }
    })
    .filter((row) => row.id >= 0 && row.value.length > 0)
    .sort((a, b) => a.id - b.id)
}

function asConditions(rows: unknown): ConditionRow[] {
  if (!Array.isArray(rows)) {
    return []
  }
  return rows
    .map((row) => {
      const rec = row as Record<string, unknown>
      const value =
        typeof rec.value === 'string'
          ? rec.value.trim()
          : typeof rec.name === 'string'
            ? rec.name.trim()
            : ''
      const isBuff =
        rec.is_buff === true ||
        rec.is_buff === 1 ||
        String(rec.is_buff ?? '').trim() === '1'
      const iconRaw = rec.icon
      const icon =
        iconRaw == null
          ? null
          : typeof iconRaw === 'string'
            ? iconRaw.trim() || null
            : null
      return {
        id: asInt(rec.id),
        value,
        ...(isBuff ? { is_buff: true } : {}),
        ...(icon != null ? { icon } : { icon: null }),
      }
    })
    .filter((row) => row.id > 0 && row.value.length > 0)
    .sort((a, b) => a.id - b.id)
}

/**
 * Icon line icon field: absent → null (Up/Down fallback), "none" → no slot,
 * else Icon_* basename.
 */
export function catalogIconLineIconKey(
  raw: unknown,
): string | null | 'none' {
  if (raw == null || typeof raw !== 'string' || !raw.trim()) {
    return null
  }
  const trimmed = raw.trim()
  if (trimmed.toLowerCase() === 'none') {
    return 'none'
  }
  return trimmed
}

export function conditionIconLineKey(
  catalog: ReferenceCatalog | null | undefined,
  conditionId: number,
): string | null | 'none' {
  const row = catalog?.condition.find((entry) => entry.id === conditionId)
  return catalogIconLineIconKey(row?.icon)
}

export function conditionIcon(
  catalog: ReferenceCatalog | null | undefined,
  conditionId: number,
): string | null {
  const key = conditionIconLineKey(catalog, conditionId)
  return key === 'none' || key == null ? null : key
}

export function abilityStatsIconLineKey(
  catalog: ReferenceCatalog | null | undefined,
  abilityId: number,
): string | null | 'none' {
  const row = catalog?.ability.find((entry) => entry.id === abilityId)
  const stats = row?.stats
  if (!stats || typeof stats !== 'object') {
    return null
  }
  return catalogIconLineIconKey(stats.icon)
}

/** Basename for a custom icon; absent/none → null. */
export function abilityStatsIcon(
  catalog: ReferenceCatalog | null | undefined,
  abilityId: number,
): string | null {
  const key = abilityStatsIconLineKey(catalog, abilityId)
  return key === 'none' || key == null ? null : key
}

function asNamedValues(rows: unknown): { id: number; value: string }[] {
  if (!Array.isArray(rows)) {
    return []
  }
  return rows
    .map((row) => {
      const rec = row as Record<string, unknown>
      const value =
        typeof rec.value === 'string'
          ? rec.value.trim()
          : typeof rec.name === 'string'
            ? rec.name.trim()
            : ''
      return { id: asInt(rec.id), value }
    })
    .filter((row) => row.id > 0 && row.value.length > 0)
    .sort((a, b) => a.id - b.id)
}

function asAbilityLevels(rows: unknown): AbilityLevelRow[] {
  if (!Array.isArray(rows)) {
    return []
  }
  return rows
    .map((row) => {
      const raw = row as { id?: unknown; value?: unknown; name?: unknown }
      const value =
        typeof raw.value === 'string'
          ? raw.value.trim()
          : typeof raw.name === 'string'
            ? raw.name.trim()
            : ''
      return { id: asInt(raw.id), value }
    })
    .filter((row) => row.id > 0 && row.value.length > 0)
}

function asHeroDisciplines(rows: unknown): HeroDisciplineRow[] {
  if (!Array.isArray(rows)) {
    return []
  }
  return rows
    .map((row) => {
      const raw = row as Partial<HeroDisciplineRow>
      return {
        hero_id: asInt(raw.hero_id),
        discipline_id: asInt(raw.discipline_id),
      }
    })
    .filter((row) => row.hero_id > 0 && row.discipline_id > 0)
}

function asIntIds(value: unknown): number[] {
  if (!Array.isArray(value)) {
    // Single id (legacy) — treat as a one-element list.
    if (value != null && value !== '') {
      const n = typeof value === 'number' ? value : Number(value)
      if (Number.isInteger(n) && n > 0) {
        return [n]
      }
    }
    return []
  }
  const ids: number[] = []
  for (const entry of value) {
    const n = typeof entry === 'number' ? entry : Number(entry)
    if (Number.isInteger(n) && n > 0) {
      ids.push(n)
    }
  }
  return ids
}

function asJsonObject(value: unknown): Record<string, unknown> | null {
  if (value == null) {
    return null
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) {
      return null
    }
    try {
      return asJsonObject(JSON.parse(trimmed))
    } catch {
      return null
    }
  }
  if (typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  return value as Record<string, unknown>
}

function asUnitRetaliation(value: unknown): UnitRetaliation {
  const rec = asJsonObject(value)
  if (!rec) {
    return { ...DEFAULT_UNIT_RETALIATION }
  }
  const dmgRaw = rec.dmg_pct
  let dmgPct: UnitRetaliation['dmgPct'] = 'default'
  if (typeof dmgRaw === 'string' && dmgRaw.trim().toLowerCase() === 'max') {
    dmgPct = 'max'
  } else if (dmgRaw != null && dmgRaw !== '') {
    const n = Number(dmgRaw)
    if (Number.isFinite(n)) {
      dmgPct = Math.min(100, Math.max(0, n))
    }
  }
  const timesRaw = rec.times
  let times: number | 'unlimited' = DEFAULT_UNIT_RETALIATION.times
  if (
    typeof timesRaw === 'string' &&
    timesRaw.trim().toLowerCase() === 'unlimited'
  ) {
    times = 'unlimited'
  } else if (timesRaw != null && timesRaw !== '') {
    const n = Number(timesRaw)
    if (Number.isFinite(n)) {
      times = Math.max(0, Math.floor(n))
    }
  }
  const shapeRaw =
    typeof rec.shape === 'string' ? rec.shape.trim().toLowerCase() : ''
  const shape =
    shapeRaw.length > 0 && ATTACK_SHAPES.has(shapeRaw)
      ? (shapeRaw as AttackShapeKind)
      : undefined
  const radiusRaw = Number(rec.radius)
  const radius =
    shape != null && Number.isFinite(radiusRaw) && radiusRaw >= 1
      ? Math.floor(radiusRaw)
      : shape != null
        ? 1
        : undefined
  const jumpsRaw = Number(rec.jumps)
  const jumps =
    shape != null && Number.isFinite(jumpsRaw) && jumpsRaw >= 1
      ? Math.floor(jumpsRaw)
      : undefined
  const falloffRaw = Number(rec.falloff)
  const falloff =
    shape != null && Number.isFinite(falloffRaw) && falloffRaw >= 0
      ? Math.min(100, falloffRaw)
      : undefined
  return {
    dmgPct,
    times,
    preemptive: rec.preemptive === true,
    ...(shape != null ? { shape, radius: radius ?? 1 } : {}),
    ...(jumps != null ? { jumps } : {}),
    ...(falloff != null ? { falloff } : {}),
    ...(rec.teleports_attacker === true
      ? {
          teleportsAttacker: true,
          teleportChancePct: (() => {
            const n = Number(rec.teleport_chance_pct)
            return Number.isFinite(n) && n > 0
              ? Math.min(100, Math.floor(n))
              : 50
          })(),
          resistStat: asResistStat(rec.resist_stat),
        }
      : {}),
  }
}

const ATTACK_SHAPES = new Set<string>([
  'single',
  'cleave',
  'aoe',
  'pulse',
  'chain',
  'beam',
  'charge_line',
  'multi',
  'rain',
  'breath',
  'spiral',
])

const warnedAttackShapeValues = new Set<string>()

function asAttackShape(raw: string): AttackShapeKind {
  if (raw === 'screen') {
    return 'rain'
  }
  if (ATTACK_SHAPES.has(raw)) {
    return raw as AttackShapeKind
  }
  if (raw.length > 0 && !warnedAttackShapeValues.has(raw)) {
    warnedAttackShapeValues.add(raw)
    logConfigOnce(
      `abilities:shape:${raw}`,
      `[abilities] unknown shape "${raw}" — using "${DEFAULT_UNIT_ABILITIES.shape}".`,
    )
  }
  return DEFAULT_UNIT_ABILITIES.shape
}

export function parseAttackShape(raw: string): AttackShapeKind {
  return asAttackShape(raw.trim().toLowerCase())
}

function asShapeInt(value: unknown, fallback: number): number {
  const n = Number(value)
  if (!Number.isFinite(n) || n < 1) {
    return fallback
  }
  return Math.floor(n)
}

function asAutoTarget(value: unknown): AutoTargetKind | null {
  const text = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (
    text === 'random_wall_segment' ||
    text === 'random_enemy' ||
    text === 'random_enemy_los' ||
    text === 'most_injured_ally'
  ) {
    return text
  }
  return null
}

function abilitiesConfigPresent(value: unknown): boolean {
  const rec = asJsonObject(value)
  if (!rec) {
    return false
  }
  return Object.keys(rec).length > 0
}

const warnedStatShredTarget = new Set<string>()

function parseStatShredTarget(raw: unknown): StatShredTarget | null {
  if (typeof raw === 'string') {
    const text = raw.trim().toLowerCase()
    if (text === 'dmg' || text === 'damage') {
      const key = String(raw ?? '')
      if (!warnedStatShredTarget.has(key)) {
        warnedStatShredTarget.add(key)
        logConfigOnce(
          `stat_shred:dmg`,
          `[stat_shred] target_stat "dmg" is removed; use "phys_dmg" or "magic_dmg"`,
        )
      }
      return null
    }
    if (
      text === 'phys_dmg' ||
      text === 'magic_dmg' ||
      text === 'max_hp' ||
      text === 'crit' ||
      text === 'random'
    ) {
      return text as StatShredTarget
    }
  }
  const id = Number(raw)
  if (id === 1) {
    return 'speed'
  }
  if (id === 4) {
    return 'defense'
  }
  if (id === 5) {
    return 'resistance'
  }
  const key = String(raw ?? '')
  if (!warnedStatShredTarget.has(key)) {
    warnedStatShredTarget.add(key)
    logConfigOnce(
      `stat_shred:${key}`,
      `[stat_shred] unknown target_stat ${JSON.stringify(raw)} (use 1 Speed, 4 Defense, 5 Resistance, phys_dmg, magic_dmg, max_hp, or crit); ignored`,
    )
  }
  return null
}

function asHeroStatMult(value: unknown): HeroStatMultConfig | null {
  const rec = asJsonObject(value)
  if (!rec) {
    return null
  }
  const heroStatId = asOptionalId(rec.hero_stat)
  const mult = Number(rec.mult)
  if (heroStatId == null || !Number.isFinite(mult) || mult <= 0) {
    return null
  }
  return { heroStatId, mult }
}

function asAreaAllyHeal(value: unknown): AreaAllyHealConfig | null {
  const base = asHeroStatMult(value)
  if (!base) {
    return null
  }
  const rec = asJsonObject(value)
  if (!rec || rec.ally_tag_id == null) {
    return { ...base, allyTagId: null }
  }
  const allyTagId = asOptionalId(rec.ally_tag_id)
  if (allyTagId == null) {
    return null
  }
  return { ...base, allyTagId }
}

function asExtraTurnChance(value: unknown): ExtraTurnChanceConfig | null {
  const rec = asJsonObject(value)
  if (!rec) {
    return null
  }
  const heroStatId = asOptionalId(rec.hero_stat)
  const mult = Number(rec.mult)
  const maxChain = Number(rec.max_chain)
  if (
    heroStatId == null ||
    !Number.isFinite(mult) ||
    mult <= 0 ||
    !Number.isFinite(maxChain) ||
    maxChain < 1
  ) {
    return null
  }
  return { heroStatId, mult, maxChain: Math.floor(maxChain) }
}

function asUnitStatShred(value: unknown): UnitStatShredConfig | null {
  const rec = asJsonObject(value)
  if (!rec) {
    return null
  }
  const targetStat = parseStatShredTarget(rec.target_stat)
  if (!targetStat) {
    return null
  }
  const heroStatId = asOptionalId(rec.hero_stat)
  const mult = Number(rec.mult)
  if (heroStatId == null || !Number.isFinite(mult) || mult <= 0) {
    return null
  }
  return { targetStat, heroStatId, mult }
}

function asUnitAllyBuff(value: unknown): UnitAllyBuffConfig | null {
  const base = asUnitStatShred(value)
  if (!base) {
    return null
  }
  const rec = asJsonObject(value)
  const targetRaw =
    typeof rec?.target === 'string' ? rec.target.trim().toLowerCase() : ''
  if (targetRaw !== 'random_ally' && targetRaw !== 'adjacent_allies') {
    return null
  }
  const minGain = Number(rec?.min_gain)
  if (!Number.isFinite(minGain) || minGain < 0) {
    return null
  }
  return {
    ...base,
    minGain: Math.floor(minGain),
    target: targetRaw as 'random_ally' | 'adjacent_allies',
  }
}

function asExtraShots(value: unknown): ExtraShotsConfig | null {
  const rec = asJsonObject(value)
  if (!rec) {
    return null
  }
  const count = Number(rec.count)
  const dmgPct = Number(rec.dmg_pct)
  if (
    !Number.isFinite(count) ||
    count <= 0 ||
    !Number.isFinite(dmgPct) ||
    dmgPct <= 0
  ) {
    return null
  }
  return {
    count: Math.floor(count),
    dmgPct: Math.floor(dmgPct),
  }
}

/** Retired `unit.abilities` JSON keys — stripped at load, no dev warning. */
const UNIT_COMBAT_ABILITIES_RETIRED_KEYS = new Set(['auto_split_on_turn'])

function stripRetiredUnitCombatAbilities(value: unknown): unknown {
  const rec = asJsonObject(value)
  if (!rec) {
    return value
  }
  let touched = false
  const next = { ...rec }
  for (const key of UNIT_COMBAT_ABILITIES_RETIRED_KEYS) {
    if (key in next) {
      delete next[key]
      touched = true
    }
  }
  return touched ? next : value
}

function asUnitCombatAbilities(value: unknown): UnitCombatAbilities {
  const rec = asJsonObject(stripRetiredUnitCombatAbilities(value))
  const shapeRaw =
    typeof rec?.shape === 'string' ? rec.shape.trim().toLowerCase() : ''
  const falloffRaw = rec?.falloff
  const falloffNum = Number(falloffRaw)
  const chanceRaw = Number(rec?.chance_pct)
  return {
    no_enemy_retaliation:
      rec?.no_enemy_retaliation === true || rec?.ignores_retaliation === true,
    shape: asAttackShape(shapeRaw),
    radius: asShapeInt(rec?.radius, DEFAULT_UNIT_ABILITIES.radius),
    jumps: asShapeInt(rec?.jumps, DEFAULT_UNIT_ABILITIES.jumps),
    falloff:
      Number.isFinite(falloffNum) && falloffNum >= 0
        ? Math.min(100, falloffNum)
        : DEFAULT_UNIT_ABILITIES.falloff,
    targets: asShapeInt(rec?.targets, DEFAULT_UNIT_ABILITIES.targets),
    rows: asShapeInt(rec?.rows, DEFAULT_UNIT_ABILITIES.rows),
    autoTarget: asAutoTarget(rec?.auto_target) ?? asAutoTarget(rec?.target),
    skipIfNone: rec?.skip_if_none === true,
    inflictsCondition: asOptionalId(rec?.inflicts_condition),
    resistStat: asResistStat(rec?.resist_stat),
    conditionDuration: asShapeInt(
      rec?.debuff_duration ?? rec?.duration,
      DEFAULT_UNIT_ABILITIES.conditionDuration,
    ),
    breaksOnDamage: rec?.breaks_on_damage === true,
    breakChancePctStat: (() => {
      const n = Number(rec?.break_chance_pct_stat)
      return Number.isFinite(n) && n > 0 ? n : null
    })(),
    killOnOverflow: rec?.kill_on_overflow === true,
    chancePct:
      Number.isFinite(chanceRaw) && chanceRaw > 0
        ? Math.min(100, Math.floor(chanceRaw))
        : null,
    extraAttackOnAttackOnly: rec?.extra_attack_on_attack_only === true,
    speedDebuffPct: (() => {
      const n = Number(rec?.speed_debuff_pct)
      return Number.isFinite(n) && n > 0 ? Math.min(100, Math.floor(n)) : null
    })(),
    leavesGroundEffectOnMove: rec?.leaves_ground_effect_on_move === true,
    leavesGroundEffectOnAttack: rec?.leaves_ground_effect_on_attack === true,
    leavesGroundEffectOnRetaliate:
      rec?.leaves_ground_effect_on_retaliate === true,
    groundEffectId: asOptionalId(rec?.ground_effect_id),
    immuneToFire: rec?.immune_to_fire === true,
    immuneToLightning: rec?.immune_to_lightning === true,
    immuneToNature: rec?.immune_to_nature === true,
    fullPath: rec?.full_path === true,
    canTargetAllyIfTag: asOptionalId(rec?.can_target_ally_if_tag),
    healOnAllyTarget: rec?.heal_on_ally_target === true,
    healAmtPerUnit: (() => {
      const n = Number(rec?.heal_amt_per_unit)
      return Number.isFinite(n) && n > 0 ? Math.floor(n) : null
    })(),
    healFormula: (() => {
      const raw = rec?.heal_formula
      const obj =
        raw != null && typeof raw === 'object' && !Array.isArray(raw)
          ? (raw as Record<string, unknown>)
          : null
      if (!obj) {
        return null
      }
      const heroStatId = asOptionalId(obj.hero_stat)
      const div = Number(obj.div)
      if (heroStatId == null || !Number.isFinite(div) || div <= 0) {
        return null
      }
      return { heroStatId, div }
    })(),
    healRevive: rec?.heal_revive === true,
    killChainPulse: rec?.kill_chain_pulse === true,
    killAbsorbChancePct: (() => {
      const n = Number(rec?.kill_absorb_chance_pct)
      return Number.isFinite(n) && n > 0 ? Math.min(100, Math.floor(n)) : null
    })(),
    killAbsorbTagsRequired: asIntIds(rec?.kill_absorb_tags_required),
    killAbsorbRequiresTier: (() => {
      const n = Number(rec?.kill_absorb_requires_tier)
      return Number.isFinite(n) && n > 0 ? Math.floor(n) : null
    })(),
    killAbsorbTrigger:
      typeof rec?.kill_absorb_trigger === 'string' &&
      rec.kill_absorb_trigger.trim().toLowerCase() === 'per_attack'
        ? 'per_attack'
        : null,
    growsQtyOnKill: (() => {
      const n = Number(rec?.grows_qty_on_kill)
      return Number.isFinite(n) && n > 0 ? Math.floor(n) : null
    })(),
    dmgIncreasePerHex: (() => {
      const n = Number(rec?.dmg_increase_per_hex)
      return Number.isFinite(n) && n > 0 ? Math.floor(n) : null
    })(),
    chargeDmgEscalation: rec?.charge_dmg_escalation === true,
    escalationChancePctStat: (() => {
      const n = Number(rec?.escalation_chance_pct_stat)
      return Number.isFinite(n) && n > 0 ? n : null
    })(),
    escalationMult: (() => {
      const n = Number(rec?.escalation_mult)
      return Number.isFinite(n) && n > 0 ? n : null
    })(),
    escalationMinIncrease: (() => {
      const n = Number(rec?.escalation_min_increase)
      return Number.isFinite(n) && n > 0 ? Math.floor(n) : null
    })(),
    speedDebuffFlatStatDiv: (() => {
      const n = Number(rec?.speed_debuff_flat_stat_div)
      return Number.isFinite(n) && n > 0 ? n : null
    })(),
    bonusDmgTags: asIntIds(rec?.bonus_dmg_tag),
    bonusDmgMult: (() => {
      const n = Number(rec?.bonus_dmg_mult)
      return Number.isFinite(n) && n > 0 ? n : null
    })(),
    aiTreatAsThreat: rec?.ai_treat_as_threat === true,
    immuneToMagicDmg: rec?.immune_to_magic_dmg === true,
    blinkMovement: rec?.blink_movement === true,
    requiresLos: rec?.requires_los === true,
    respectsHexSize: rec?.respects_hex_size === true,
    speedSwapIfTargetFaster: rec?.speed_swap_if_target_faster === true,
    speedSwapDuration: asShapeInt(
      rec?.speed_swap_duration,
      DEFAULT_UNIT_ABILITIES.speedSwapDuration,
    ),
    healMostInjuredOnKill: rec?.heal_most_injured_on_kill === true,
    healFull: rec?.heal_full === true,
    extraTurnOnKill: rec?.extra_turn_on_kill === true,
    chancePctFlatStat: (() => {
      const n = Number(rec?.chance_pct_flat_stat)
      return Number.isFinite(n) && n > 0 ? n : null
    })(),
    chanceHalvesEachAttempt: rec?.chance_halves_each_attempt === true,
    grantsSecondAttack:
      rec?.grants_second_attack === true ||
      rec?.grants_second_attack_pct === true ||
      Number(rec?.grants_second_attack) === 1,
    dualAttack: rec?.dual_attack === true,
    secondAttackDmgType: (() => {
      const raw =
        typeof rec?.second_attack_dmg_type === 'string'
          ? rec.second_attack_dmg_type.trim().toLowerCase()
          : ''
      if (raw === 'physical') {
        return 'Physical'
      }
      if (raw === 'magic') {
        return 'Magic'
      }
      return null
    })(),
    secondAttackMinDmg: (() => {
      const n = Number(rec?.second_attack_min_dmg)
      return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null
    })(),
    secondAttackMaxDmg: (() => {
      const n = Number(rec?.second_attack_max_dmg)
      return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null
    })(),
    retaliateOnceAfterBoth: rec?.retaliate_once_after_both === true,
    auraRadius: (() => {
      const n = Number(rec?.aura_radius)
      return Number.isFinite(n) && n >= 1 ? Math.floor(n) : null
    })(),
    auraCountsAlliesAsExtraQty: rec?.aura_counts_allies_as_extra_qty === true,
    absorbTerrainIds: asIdList(rec?.absorb_terrain_ids),
    terrainGrowthTerrainTypeId: asOptionalId(
      rec?.terrain_growth_terrain_type_id,
    ),
    terrainGrowthAmount: (() => {
      const n = Number(rec?.terrain_growth_amount)
      return Number.isFinite(n) && n > 0 ? Math.floor(n) : null
    })(),
    fizzleTerrainIds: asIdList(rec?.fizzle_terrain_ids),
    clearsGroundEffectId: asOptionalId(rec?.clears_ground_effect_id),
    chancePctIntelStat: (() => {
      const n = Number(rec?.chance_pct_intel_stat)
      return Number.isFinite(n) && n > 0 ? n : null
    })(),
    scatterGroundEffectOnMoveStop:
      rec?.scatter_ground_effect_on_move_stop === true,
    spiralChanceDecayPct: (() => {
      const n = Number(rec?.spiral_chance_decay_pct)
      return Number.isFinite(n) && n > 0 ? Math.floor(n) : null
    })(),
    selfRezOnWipe: rec?.self_rez_on_wipe === true,
    selfRezChanceStatDiv: (() => {
      const n = Number(rec?.self_rez_chance_stat_div)
      return Number.isFinite(n) && n > 0 ? Math.floor(n) : null
    })(),
    selfRezCapPct: (() => {
      const n = Number(rec?.self_rez_cap_pct)
      return Number.isFinite(n) && n > 0 ? Math.min(100, Math.floor(n)) : null
    })(),
    selfRezBasedOnKillsThisRound:
      rec?.self_rez_based_on_kills_this_round === true,
    statShred: asUnitStatShred(rec?.stat_shred),
    selfBuff: asUnitStatShred(rec?.self_buff),
    allyBuff: asUnitAllyBuff(rec?.ally_buff),
    areaAllyHeal: asAreaAllyHeal(rec?.area_ally_heal),
    extraShots: asExtraShots(rec?.extra_shots),
    extraTurnChance: asExtraTurnChance(rec?.extra_turn_chance),
    siegeBonusPhys: asHeroStatMult(rec?.siege_bonus_phys),
    summonOnKillUnitId: asOptionalId(rec?.summon_on_kill_unit_id),
    summonOnKillStat: asOptionalId(rec?.summon_on_kill_stat),
    summonOnKillStatDiv: (() => {
      const n = Number(rec?.summon_on_kill_stat_div)
      return Number.isFinite(n) && n > 0 ? Math.floor(n) : null
    })(),
    pullTarget: rec?.pull_target === true,
    placesTrap: rec?.places_trap === true,
    trapGroundEffectId: asOptionalId(rec?.trap_ground_effect_id),
    trapRadius: (() => {
      const n = Number(rec?.trap_radius)
      return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0
    })(),
    trapFuseRounds: (() => {
      const n = Number(rec?.trap_fuse_rounds)
      return Number.isFinite(n) && n > 0 ? Math.floor(n) : null
    })(),
    regenPct: (() => {
      const n = Number(rec?.regen_pct)
      return Number.isFinite(n) && n > 0 ? Math.min(100, Math.floor(n)) : null
    })(),
    vanishOnMoveNoAttack: rec?.vanish_on_move_no_attack === true,
    retreatAfterAttack: rec?.retreat_after_attack === true,
    silenceBlocksMagicAttackOnly:
      rec?.silence_blocks_magic_attack_only !== false,
    groundEffectChancePct: (() => {
      const ge = Number(rec?.ground_effect_chance_pct)
      if (Number.isFinite(ge) && ge > 0) {
        return Math.min(100, Math.floor(ge))
      }
      return null
    })(),
  }
}

function asResistStat(value: unknown): 'resistance' | 'defense' | null {
  const text = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (text === 'resistance' || text === 'defense') {
    return text
  }
  return null
}

function asPayload(value: unknown): Record<string, unknown> | null {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  return value as Record<string, unknown>
}

function asDifficulties(rows: unknown): DifficultyRow[] {
  if (!Array.isArray(rows)) {
    return []
  }
  return rows
    .map((row) => {
      const raw = row as Partial<DifficultyRow>
      const name = typeof raw.name === 'string' ? raw.name.trim() : ''
      return {
        id: asInt(raw.id),
        name,
        payload: asPayload(raw.payload),
      }
    })
    .filter((row) => row.id > 0 && row.name.length > 0)
    .sort((a, b) => a.id - b.id)
}

function asPlayerColors(rows: unknown): PlayerColorRow[] {
  if (!Array.isArray(rows)) {
    return []
  }
  return rows
    .map((row) => {
      const rec = row as Record<string, unknown>
      const name = typeof rec.name === 'string' ? rec.name.trim() : ''
      const hex =
        typeof rec.hex_value === 'string'
          ? rec.hex_value.trim()
          : typeof rec.hexValue === 'string'
            ? rec.hexValue.trim()
            : ''
      return {
        id: asInt(rec.id),
        name,
        hex_value: hex,
      }
    })
    .filter((row) => row.id > 0 && row.hex_value.length > 0)
    .sort((a, b) => a.id - b.id)
}

function parseCssHex(value: string): number | null {
  const trimmed = value.trim().replace(/^#/, '')
  if (/^[0-9a-fA-F]{6}$/.test(trimmed)) {
    return Number.parseInt(trimmed, 16)
  }
  if (/^[0-9a-fA-F]{3}$/.test(trimmed)) {
    const r = trimmed[0]
    const g = trimmed[1]
    const b = trimmed[2]
    return Number.parseInt(`${r}${r}${g}${g}${b}${b}`, 16)
  }
  return null
}

/** Pixi fill for an owned token, or null if unowned/neutral. */
export function ownerTint(playerId: string | null | undefined): number | null {
  if (!playerId) {
    return null
  }
  const slot = slotFromPlayerId(playerId)
  if (slot == null) {
    return null
  }
  const row = getCachedCatalog()?.player_color?.find((color) => color.id === slot)
  if (!row) {
    return null
  }
  return parseCssHex(row.hex_value)
}

export async function fetchCatalog(): Promise<ReferenceCatalog> {
  const response = await fetch('/api/reference/catalog')
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`)
  }
  const payload = (await response.json()) as Partial<ReferenceCatalog>
  const resource = asResources(payload.resource)
  applyResourceCatalog(resource)
  const building = (Array.isArray(payload.building) ? payload.building : []).map(
    (row) => {
      const raw = row as Record<string, unknown>
      const growthNum = Number(raw.growth)
      const name = typeof raw.name === 'string' ? raw.name.trim() : ''
      return {
        id: asInt(raw.id),
        name,
        town_id: asInt(raw.town_id),
        class_id:
          raw.class_id == null || raw.class_id === ''
            ? null
            : asInt(raw.class_id),
        cost: asCost(raw.cost as CostMap | null),
        effect_type:
          typeof raw.effect_type === 'string' ? raw.effect_type.trim() : '',
        payload:
          raw.payload != null &&
          typeof raw.payload === 'object' &&
          !Array.isArray(raw.payload)
            ? (raw.payload as Record<string, unknown>)
            : null,
        destroy_cost: asCost(raw.destroy_cost as CostMap | null),
        slot_num:
          raw.slot_num == null || raw.slot_num === ''
            ? null
            : asInt(raw.slot_num),
        image_path:
          typeof raw.image_path === 'string' && raw.image_path.trim()
            ? raw.image_path.trim()
            : null,
        growth: Number.isFinite(growthNum) ? growthNum : null,
        level: catalogLevel(raw.level),
        requires: asRequires(raw.requires),
      } satisfies BuildingRow
    },
  ).filter((row) => row.id > 0 && row.name.length > 0)
  let unit: UnitRow[] = (Array.isArray(payload.unit) ? payload.unit : []).map((row) => {
    const extra = row as {
      footprint?: unknown
      hex_size?: unknown
      speed?: unknown
      stationary?: unknown
      move_type_id?: unknown
      health?: unknown
      defense?: unknown
      resistance?: unknown
      dmg_type?: unknown
      min_dmg?: unknown
      max_dmg?: unknown
      min_range?: unknown
      max_range?: unknown
      retaliation?: unknown
      abilities?: unknown
      tags?: unknown
      blocks_los?: unknown
      class_id?: unknown
      tier?: unknown
      town_id?: unknown
      projectile_id?: unknown
      move_sec_per_hex?: unknown
      idle_fps?: unknown
      idle_loop?: unknown
      sprite_scale_pct?: unknown
      charge_loop_frames?: unknown
      move_loop_frames?: unknown
      attack_strike_pct?: unknown
      appear_style?: unknown
      appear_effect?: unknown
    }
    const image = typeof row.image_path === 'string' ? row.image_path.trim() : ''
    const footprint = parseFootprintCode(
      extra.footprint ?? extra.hex_size ?? '1x1',
    )
    const moveRaw = extra.move_type_id
    const moveId =
      moveRaw == null || moveRaw === '' ? null : asInt(moveRaw)
    const dmgType =
      typeof extra.dmg_type === 'string' ? extra.dmg_type.trim() : ''
    const maxRangeRaw = extra.max_range
    const townRaw = extra.town_id
    const townId =
      townRaw == null || townRaw === '' ? null : asInt(townRaw)
    const projectileRaw = extra.projectile_id
    const projectileId =
      projectileRaw == null || projectileRaw === ''
        ? null
        : asInt(projectileRaw)
    const moveSecRaw = extra.move_sec_per_hex
    const moveSecPerHex = (() => {
      if (moveSecRaw == null || moveSecRaw === '') {
        return null
      }
      const n = Number(moveSecRaw)
      return Number.isFinite(n) && n > 0 ? n : null
    })()
    const idleFpsRaw = extra.idle_fps
    const idleFps = (() => {
      if (idleFpsRaw == null || idleFpsRaw === '') {
        return null
      }
      const n = Number(idleFpsRaw)
      return Number.isFinite(n) && n > 0 ? n : null
    })()
    const spriteScaleRaw = extra.sprite_scale_pct
    const spriteScalePct = (() => {
      if (spriteScaleRaw == null || spriteScaleRaw === '') {
        return null
      }
      const n = Number(spriteScaleRaw)
      return Number.isFinite(n) && n > 0 ? n : null
    })()
    const parseLoopFrames = (raw: unknown): readonly [number, number] | null => {
      if (raw == null) {
        return null
      }
      if (!Array.isArray(raw) || raw.length < 2) {
        return null
      }
      const a = Number(raw[0])
      const b = Number(raw[1])
      if (!Number.isFinite(a) || !Number.isFinite(b)) {
        return null
      }
      const loopStart = Math.floor(a)
      const loopEnd = Math.floor(b)
      if (loopStart < 0 || loopEnd < loopStart) {
        return null
      }
      return [loopStart, loopEnd] as const
    }
    const chargeLoopFrames = parseLoopFrames(extra.charge_loop_frames)
    const moveLoopFrames = parseLoopFrames(extra.move_loop_frames)
    const attackStrikePct = (() => {
      const raw = extra.attack_strike_pct
      if (raw == null || raw === '') {
        return null
      }
      const n = Number(raw)
      if (!Number.isFinite(n)) {
        return null
      }
      return Math.min(100, Math.max(0, n))
    })()
    return {
      ...row,
      cost: asCost(row.cost),
      image_path: image || null,
      footprint,
      speed:
        extra.speed == null || extra.speed === ''
          ? null
          : asInt(extra.speed),
      stationary: asBoolFlag(extra.stationary),
      move_type_id: moveId != null && moveId > 0 ? moveId : null,
      health: asInt(extra.health),
      defense: Math.max(0, asInt(extra.defense)),
      resistance: Math.max(0, asInt(extra.resistance)),
      dmg_type: dmgType.length > 0 ? dmgType : null,
      min_dmg: asInt(extra.min_dmg),
      max_dmg: asInt(extra.max_dmg),
      min_range: asInt(extra.min_range),
      max_range:
        maxRangeRaw == null || maxRangeRaw === '' ? 1 : asInt(maxRangeRaw),
      retaliation: asUnitRetaliation(extra.retaliation),
      abilities: asUnitCombatAbilities(extra.abilities),
      tags: asIntIds(extra.tags),
      has_abilities: abilitiesConfigPresent(extra.abilities),
      abilities_shape_in_data: (() => {
        const rec = asJsonObject(extra.abilities)
        return typeof rec?.shape === 'string' && rec.shape.trim() !== ''
      })(),
      blocks_los: asBoolFlag(extra.blocks_los),
      town_id: townId != null && townId > 0 ? townId : null,
      class_id: extra.class_id == null || extra.class_id === '' ? null : asInt(extra.class_id),
      tier: extra.tier == null || extra.tier === '' ? null : asInt(extra.tier),
      upgrade_cost: asCost(
        (row as { upgrade_cost?: CostMap | Record<string, number> | null })
          .upgrade_cost,
      ),
      level: catalogLevel((row as { level?: unknown }).level),
      projectile_id:
        projectileId != null && projectileId > 0 ? projectileId : null,
      move_sec_per_hex: moveSecPerHex,
      idle_fps: idleFps,
      idle_loop: asBoolFlag(extra.idle_loop),
      sprite_scale_pct: spriteScalePct,
      charge_loop_frames: chargeLoopFrames,
      move_loop_frames: moveLoopFrames,
      attack_strike_pct: attackStrikePct,
      appear_style: (() => {
        const raw =
          typeof extra.appear_style === 'string'
            ? extra.appear_style.trim().toLowerCase()
            : ''
        if (raw === 'rise' || raw === 'rain') {
          return raw
        }
        return null
      })(),
      appear_effect: (() => {
        const raw =
          typeof extra.appear_effect === 'string'
            ? extra.appear_effect.trim()
            : ''
        return raw.length > 0 ? raw : null
      })(),
    }
  })
  const projectile: ProjectileRow[] = (
    Array.isArray((payload as { projectile?: unknown }).projectile)
      ? (payload as { projectile: unknown[] }).projectile
      : []
  )
    .map((row) => {
      const rec = row as Record<string, unknown>
      const name = String(rec.name ?? '').trim()
      return {
        id: asInt(rec.id),
        name,
        scale_pct: asInt(rec.scale_pct),
        impact_scale_pct: (() => {
          if (rec.impact_scale_pct == null || rec.impact_scale_pct === '') {
            return null
          }
          const n = Number(rec.impact_scale_pct)
          return Number.isFinite(n) ? n : null
        })(),
        start_offset_pct: Number(rec.start_offset_pct) || 0,
        end_offset_pct: Number(rec.end_offset_pct) || 0,
        height_pct: Number(rec.height_pct) || 0,
        motion: String(rec.motion ?? 'none').trim() || 'none',
        kind: String(rec.kind ?? 'flight').trim() || 'flight',
        hit_pct: (() => {
          const raw = Number(rec.hit_pct)
          return Number.isFinite(raw) ? Math.max(0, Math.min(100, raw)) : 50
        })(),
        impact_effect:
          typeof rec.impact_effect === 'string' && rec.impact_effect.trim()
            ? rec.impact_effect.trim()
            : null,
      } satisfies ProjectileRow
    })
    .filter((row) => row.id > 0 && row.name.length > 0)
  const catalog: ReferenceCatalog = {
    building,
    unit,
    hero_type: asHeroTypes(payload.hero_type),
    hero_pool: asHeroPool(payload.hero_pool),
    resource,
    town: asTownRows(payload.town),
    town_layout: asTownLayout(payload.town_layout),
    market: asMarket(payload.market),
    ability: asAbilities(payload.ability),
    ability_resource: asAbilityResources(
      (payload as { ability_resource?: unknown }).ability_resource,
    ),
    ability_cooldown: asAbilityCooldowns(
      (payload as { ability_cooldown?: unknown }).ability_cooldown,
    ),
    ability_target: asNamedValues(
      (payload as { ability_target?: unknown }).ability_target,
    ),
    ability_type: asNamedValues(
      (payload as { ability_type?: unknown }).ability_type,
    ),
    unit_tag: asNamedValues(
      (payload as { unit_tag?: unknown }).unit_tag,
    ),
    condition: (() => {
      const rows = asConditions(
        (payload as { condition?: unknown }).condition,
      )
      // BR S7-4: Slow (id 12) — keep a local label if Rod's SQL hasn't landed yet.
      if (!rows.some((row) => row.id === 12 || row.value.toLowerCase() === 'slow')) {
        return [
          ...rows,
          { id: 12, value: 'Slow' },
        ].sort((a, b) => a.id - b.id)
      }
      return rows
    })(),
    discipline: asNamed(payload.discipline),
    ability_level: asAbilityLevels(payload.ability_level),
    hero_discipline: asHeroDisciplines(payload.hero_discipline),
    difficulty: asDifficulties(payload.difficulty),
    player_color: asPlayerColors(payload.player_color),
    move_type: asMoveTypes(payload.move_type),
    terrain: asHexTerrains((payload as { terrain?: unknown }).terrain),
    prop: asProps((payload as { prop?: unknown }).prop),
    feature_type: asFeatureTypes(
      (payload as { feature_type?: unknown }).feature_type,
    ),
    feature: asFeatures((payload as { feature?: unknown }).feature),
    sign_text: asSignText((payload as { sign_text?: unknown }).sign_text),
    quest_text: asQuestText((payload as { quest_text?: unknown }).quest_text),
    stat: asStatRows((payload as { stat?: unknown }).stat),
    class_type: Array.isArray((payload as { class_type?: unknown }).class_type)
      ? (
          (payload as { class_type: unknown[] }).class_type as Record<
            string,
            unknown
          >[]
        )
          .map((rec) => ({
            id: asInt(rec.id),
            name: String(rec.name ?? '').trim(),
          }))
          .filter((row) => row.id > 0 && row.name.length > 0)
      : [],
    rarity: asRarities((payload as { rarity?: unknown }).rarity),
    item_kind: Array.isArray((payload as { item_kind?: unknown }).item_kind)
      ? (
          (payload as { item_kind: unknown[] }).item_kind as Record<
            string,
            unknown
          >[]
        ).map((rec) => ({
          id: Math.floor(Number(rec.id) || 0),
          name: String(rec.name ?? ''),
        }))
      : [],
    item_type: asItemTypes((payload as { item_type?: unknown }).item_type),
    item: asItemTemplates((payload as { item?: unknown }).item),
    item_adj: asItemAdjs((payload as { item_adj?: unknown }).item_adj),
    app_config: asAppConfig(
      (payload as { app_config?: unknown }).app_config,
    ),
    anim_config: asAppConfig(
      (payload as { anim_config?: unknown }).anim_config,
    ),
    keybind: asKeybind((payload as { keybind?: unknown }).keybind),
    map_config: asJsonConfig(
      (payload as { map_config?: unknown }).map_config,
    ),
    combat_config: asJsonConfig(
      (payload as { combat_config?: unknown }).combat_config,
    ),
    ai_config: asJsonConfig(
      (payload as { ai_config?: unknown }).ai_config,
    ),
    ai_arch: asAiArch((payload as { ai_arch?: unknown }).ai_arch),
    ai_arch_weight: asAiArchWeight(
      (payload as { ai_arch_weight?: unknown }).ai_arch_weight,
    ),
    levels: asLevels((payload as { levels?: unknown }).levels),
    hero_levels: asHeroLevels((payload as { hero_levels?: unknown }).hero_levels),
    ground_effect: asGroundEffects(
      (payload as { ground_effect?: unknown }).ground_effect,
    ),
    event: asEvents((payload as { event?: unknown }).event),
    battle_hit_reaction: (() => {
      const parsed = parseBattleHitReactions(
        (payload as { battle_hit_reaction?: unknown }).battle_hit_reaction,
      )
      battleHitReactionLoadStatus = parsed.status
      if (!parsed.status.ok) {
        logConfigOnce('battle_hit_reaction:load', parsed.status.message)
      }
      return parsed.rows
    })(),
    projectile,
  }
  enrichCatalogUnits(catalog)
  if (catalog.event.length === 0) {
    logConfigOnce(
      'catalog:event_missing',
      '[event] Reference data has no valid event rows — weekly events disabled.',
    )
  }
  auditItemSlotTypes(catalog)
  const upgradePairingIssues = auditUpgradePairing(catalog)
  if (upgradePairingIssues.length > 0) {
    logConfigOnce(
      'catalog:upgrade_pairing',
      `[catalog] upgrade pairing issues (${upgradePairingIssues.length}): see Dev copy debug for details`,
    )
    for (const issue of upgradePairingIssues) {
      logConfigOnce(
        `catalog:upgrade_pairing:${issue.unitId}:${issue.kind}`,
        `[catalog] unit ${issue.unitId} ${issue.unitName}: ${issue.kind}${issue.matchIds.length > 0 ? ` (matches: ${issue.matchIds.join(', ')})` : ''}`,
      )
    }
  }
  catalog.ability = fillDesignedAbilities(
    catalog.ability,
    catalog.ability_target,
    catalog.ability_type,
  ).map((row) => ({
    ...row,
    stats: normalizeAbilityStatFlags(row.stats),
  }))
  rebuildGameDifficultyCatalog(catalog)
  emitCatalog()
  return catalog
}

let cachedCatalog: ReferenceCatalog | null = null
let baselineCatalog: ReferenceCatalog | null = null
let activeDifficultyId: number | null = null
let activeGameCatalog: ReferenceCatalog | null = null
const catalogListeners = new Set<() => void>()

const DIFFICULTY_OVERRIDE_SECTIONS = new Set([
  'map_config',
  'ai_config',
  'combat_config',
  'app_config',
])

function replaceJsonConfigKey(
  rows: JsonConfigRow[],
  key: string,
  value: unknown,
): JsonConfigRow[] {
  const trimmed = key.trim()
  if (!trimmed) {
    return rows
  }
  let found = false
  const next = rows.map((row) => {
    if (row.key !== trimmed) {
      return row
    }
    found = true
    return { ...row, value }
  })
  if (!found) {
    return [...next, { key: trimmed, value, description: null }]
  }
  return next
}

function applyDifficultyOverrides(
  catalog: ReferenceCatalog,
  difficultyId: number,
): ReferenceCatalog {
  const row =
    catalog.difficulty.find((entry) => entry.id === difficultyId) ??
    catalog.difficulty.find(
      (entry) => entry.name.trim().toLowerCase() === 'normal',
    )
  const overrides = row?.payload?.overrides
  if (
    overrides == null ||
    typeof overrides !== 'object' ||
    Array.isArray(overrides)
  ) {
    return catalog
  }
  const sections = overrides as Record<string, Record<string, unknown>>
  let next: ReferenceCatalog = { ...catalog }
  for (const section of DIFFICULTY_OVERRIDE_SECTIONS) {
    const keys = sections[section]
    if (keys == null || typeof keys !== 'object' || Array.isArray(keys)) {
      continue
    }
    const current = catalog[section as keyof ReferenceCatalog]
    if (!Array.isArray(current)) {
      continue
    }
    let rows = current as JsonConfigRow[]
    for (const [key, value] of Object.entries(keys)) {
      rows = replaceJsonConfigKey(rows, key, value)
    }
    next = { ...next, [section]: rows }
  }
  return next
}

export function rebuildGameDifficultyCatalog(catalog: ReferenceCatalog): void {
  baselineCatalog = catalog
  if (activeDifficultyId != null && activeDifficultyId > 0) {
    activeGameCatalog = applyDifficultyOverrides(catalog, activeDifficultyId)
    cachedCatalog = activeGameCatalog
    return
  }
  activeGameCatalog = null
  cachedCatalog = catalog
}

export function setGameDifficultyCatalog(difficultyId: number | null): void {
  activeDifficultyId =
    difficultyId != null && difficultyId > 0 ? Math.floor(difficultyId) : null
  if (baselineCatalog) {
    rebuildGameDifficultyCatalog(baselineCatalog)
    emitCatalog()
  }
}

export function getBaselineCatalog(): ReferenceCatalog | null {
  return baselineCatalog ?? cachedCatalog
}

export function difficultyName(
  catalog: ReferenceCatalog | null | undefined,
  difficultyId: number,
): string {
  const row = catalog?.difficulty.find((entry) => entry.id === difficultyId)
  return row?.name?.trim() || 'Normal'
}

function emitCatalog(): void {
  for (const listener of catalogListeners) {
    listener()
  }
}

export function subscribeCatalog(listener: () => void): () => void {
  catalogListeners.add(listener)
  return () => {
    catalogListeners.delete(listener)
  }
}

export function getCachedCatalog(): ReferenceCatalog | null {
  return cachedCatalog
}

export async function reloadReferenceData(): Promise<DataStatus> {
  const response = await fetch('/api/system/reload-reference-data', {
    method: 'POST',
  })
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`)
  }
  const payload = (await response.json()) as DataStatus
  return {
    ok: payload.ok,
    tables: Array.isArray(payload.tables) ? payload.tables : [],
  }
}

/** Re-read Postgres into Spring, then refresh the frontend catalog. */
export async function refreshCatalogFromDb(): Promise<ReferenceCatalog> {
  await reloadReferenceData()
  return fetchCatalog()
}

export function buildingGrowth(building: BuildingRow | null): number {
  if (!building) {
    return 0
  }
  if (typeof building.growth === 'number' && Number.isFinite(building.growth) && building.growth > 0) {
    return Math.floor(building.growth)
  }
  const weekly = building.payload?.weekly_growth
  if (typeof weekly === 'number' && Number.isFinite(weekly) && weekly > 0) {
    return Math.floor(weekly)
  }
  return 0
}

function asPositiveInt(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
  if (!Number.isFinite(n) || n <= 0) {
    return null
  }
  return Math.floor(n)
}

export type ProduceGrant = { resourceId: number; qty: number }

/**
 * Weekly resource grants from `payload.produces` (Halls gold, Resource
 * Generators, etc.). Empty when payload is missing or malformed.
 */
export function buildingProduces(building: BuildingRow | null): ProduceGrant[] {
  const raw = building?.payload?.produces
  if (!Array.isArray(raw)) {
    return []
  }
  const grants: ProduceGrant[] = []
  for (const entry of raw) {
    if (entry == null || typeof entry !== 'object' || Array.isArray(entry)) {
      continue
    }
    const rec = entry as Record<string, unknown>
    const resourceId = asPositiveInt(rec.resource_id)
    const qty = asPositiveInt(rec.qty)
    if (resourceId == null || qty == null) {
      continue
    }
    grants.push({ resourceId, qty })
  }
  return grants
}

export function buildingHasProduces(building: BuildingRow | null): boolean {
  return buildingProduces(building).length > 0
}

/** Per-creature recruit cost (`unit.cost` JSONB, resource-id keys — same as `building.cost`). */
export function unitCost(unit: UnitRow | null): CostMap {
  return unit ? asCost(unit.cost) : {}
}

export function unitUpgradeCost(unit: UnitRow | null): CostMap {
  return unit ? asCost(unit.upgrade_cost) : {}
}

/** Catalog upgraded dwelling row (`level` 2). */
export function isAdvancedUnit(
  _catalog: ReferenceCatalog | null | undefined,
  unit: UnitRow | { level?: number } | null | undefined,
): boolean {
  return unit != null && unitDwellingLevel(unit) === 2
}

/** Level-2 partner: same `town_id`, `tier`, `class_id`, `level` 2. */
export function advancedUnitFor(
  catalog: ReferenceCatalog | null | undefined,
  unit: UnitRow | null | undefined,
): UnitRow | null {
  if (!catalog || !unit || unitDwellingLevel(unit) !== 1) {
    return null
  }
  const matches = advancedUnitsFor(catalog, unit)
  return matches.length === 1 ? matches[0] : null
}

export { auditUpgradePairing, type UpgradePairingIssue } from './unitUpgrade'

/** Battlefield footprint shape for this unit. Null/missing → `1x1`. */
export function unitFootprint(
  unit: UnitRow | null | undefined,
): import('../combat/footprint').FootprintCode {
  return parseFootprintCode(unit?.footprint ?? '1x1')
}

/** @deprecated Prefer unitFootprint — returns hex count for legacy callers. */
/** Per-unit battle/world draw scale (this row only; NULL → 100). */
export function unitSpriteScalePct(unit: UnitRow | null | undefined): number {
  const raw = unit?.sprite_scale_pct
  if (raw == null) {
    return 100
  }
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : 100
}

export function unitHexFootprint(unit: UnitRow | null | undefined): number {
  const code = unitFootprint(unit)
  if (code === '1x1') return 1
  if (code === '1x2') return 2
  if (code === '2x1') return 2
  if (code === '2x2') return 3
  if (code === '3x2') return 5
  if (code === '3x3') return 8
  return 1
}

export function unitRetaliation(
  unit: UnitRow | null | undefined,
  catalog?: ReferenceCatalog | null,
): Omit<UnitRetaliation, 'dmgPct'> & { dmgPct: number | 'max' } {
  const spec = unit?.retaliation ?? DEFAULT_UNIT_RETALIATION
  const dmgPct =
    spec.dmgPct === 'default'
      ? retaliationDefaultDmgPct(catalog)
      : spec.dmgPct
  return { ...spec, dmgPct }
}

export function unitBlocksEnemyRetaliation(
  unit: UnitRow | null | undefined,
): boolean {
  return unit?.abilities?.no_enemy_retaliation === true
}

export function unitAttackShape(
  unit: UnitRow | null | undefined,
): UnitCombatAbilities {
  const raw = unit?.abilities
  if (!raw) {
    return DEFAULT_UNIT_ABILITIES
  }
  return {
    ...DEFAULT_UNIT_ABILITIES,
    ...raw,
    shape: raw.shape ?? DEFAULT_UNIT_ABILITIES.shape,
  }
}

export function unitAutoTarget(
  unit: UnitRow | null | undefined,
  catalog?: ReferenceCatalog | null,
): AutoTargetKind | null {
  const fromAbilities = unitAttackShape(unit).autoTarget
  if (fromAbilities) {
    return fromAbilities
  }
  const cat = catalog ?? getCachedCatalog()
  if (cat && unit) {
    if (unitHasNamedTag(cat, unit, TAG_AUTO_TARGET_RANDOM_WALL)) {
      return 'random_wall_segment'
    }
    if (unitHasNamedTag(cat, unit, TAG_AUTO_TARGET_RANDOM_ENEMY)) {
      return 'random_enemy'
    }
  }
  return null
}

export function conditionName(
  catalog: ReferenceCatalog,
  conditionId: number,
): string {
  const row = catalog.condition.find((entry) => entry.id === conditionId)
  const label = row?.value?.trim() ?? ''
  return label.length > 0 ? label : `condition ${conditionId}`
}

export function conditionIsBuff(
  catalog: ReferenceCatalog,
  conditionId: number,
): boolean {
  const row = catalog.condition.find((entry) => entry.id === conditionId)
  return row?.is_buff === true
}

export function shapeIsUntargeted(shape: AttackShapeKind): boolean {
  return shape === 'rain' || shape === 'multi'
}

export function shapePulsesOnMove(shape: AttackShapeKind): boolean {
  return shape === 'pulse'
}

/** Remaining charges to grant at round start. Infinity = unlimited. */
export function retaliationCharges(
  unit: UnitRow | null | undefined,
): number {
  const times = unitRetaliation(unit).times
  return times === 'unlimited' ? Number.POSITIVE_INFINITY : times
}

export function scaleCost(cost: CostMap, qty: number): CostMap {
  const scaled: CostMap = {}
  for (const [key, amount] of Object.entries(cost)) {
    scaled[Number(key)] = amount * qty
  }
  return scaled
}

export function maxAffordableQty(
  wallet: { [id: number]: { stockpile: number } },
  cost: CostMap,
  cap: number,
): number {
  if (cap <= 0) {
    return 0
  }
  let max = cap
  for (const [key, amount] of Object.entries(cost)) {
    if (amount <= 0) {
      continue
    }
    const have = wallet[Number(key)]?.stockpile ?? 0
    max = Math.min(max, Math.floor(have / amount))
  }
  return Math.max(0, Math.floor(max))
}

export const TOWN_LAYOUT_SLOT_COUNT = 16

export function isArmySlot(slotId: number): boolean {
  return slotId >= 11 && slotId <= 16
}

export function isTavernBuilding(building: BuildingRow): boolean {
  return buildingInSlot(building, BUILDING_SLOT_TAVERN)
}

export function isMarketplaceBuilding(building: BuildingRow): boolean {
  return buildingInSlot(building, BUILDING_SLOT_MARKETPLACE)
}

/** Town / Village Hall — `gold_income` effect. */
export function isHallBuilding(building: BuildingRow): boolean {
  return building.effect_type.trim().toLowerCase() === 'gold_income'
}

export function isLibraryBuilding(building: BuildingRow): boolean {
  return buildingInSlot(building, BUILDING_SLOT_LIBRARY)
}

/** Catalog row that only pads an otherwise-empty slot (`effect_type` = `empty_slot`). */
export function isEmptyPlaceholder(building: BuildingRow): boolean {
  return building.effect_type.trim().toLowerCase() === 'empty_slot'
}

export function isHangerBuilding(building: BuildingRow): boolean {
  return buildingInSlot(building, BUILDING_SLOT_HANGER)
}

export function isTownUniqueSlotBuilding(building: BuildingRow): boolean {
  return buildingInSlot(building, BUILDING_SLOT_TOWN_UNIQUE)
}

export function isEmptyPlaceholderSlot(
  catalog: ReferenceCatalog,
  slotId: number,
  townTypeId: number,
): boolean {
  const rows = buildingsInSlot(catalog, slotId, townTypeId)
  const real = rows.filter((row) => !isEmptyPlaceholder(row))
  return real.length === 0 && rows.some(isEmptyPlaceholder)
}

export function townLayoutFor(
  catalog: ReferenceCatalog,
  townTypeId: number,
): TownLayoutRow[] {
  return catalog.town_layout
    .filter((row) => row.town_type_id === townTypeId)
    .slice()
    .sort((a, b) => a.slot - b.slot)
}

export function townLayoutError(
  catalog: ReferenceCatalog,
  townTypeId: number,
): string | null {
  const rows = townLayoutFor(catalog, townTypeId)
  if (rows.length === 0) {
    return `town_layout — 0 rows for town_type_id ${townTypeId}`
  }
  if (rows.length !== TOWN_LAYOUT_SLOT_COUNT) {
    return `town_layout — expected ${TOWN_LAYOUT_SLOT_COUNT} slots, got ${rows.length}`
  }
  return null
}

export function armyTier(slotId: number): number {
  return slotId - 10
}

export function buildingCost(building: BuildingRow): CostMap {
  return asCost(building.cost)
}

/** Construction cost; if the building row has none, use that dwelling's unit cost. */
export function constructionCost(
  catalog: ReferenceCatalog,
  building: BuildingRow,
): CostMap {
  const listed = buildingCost(building)
  if (Object.keys(listed).length > 0) {
    return listed
  }
  return unitCost(unitForBuilding(catalog, building.id))
}

export function hasPrerequisite(
  building: BuildingRow,
  builtIds: ReadonlySet<number>,
): boolean {
  const clauses = building.requires
  if (clauses == null || clauses.length === 0) {
    return true
  }
  return clauses.every((clause) => requireClausePasses(clause, builtIds))
}

function requireClausePasses(
  clause: RequireClause,
  builtIds: ReadonlySet<number>,
): boolean {
  if ('all' in clause) {
    return clause.all.every((id) => builtIds.has(id))
  }
  return clause.any.some((id) => builtIds.has(id))
}

export function isBuildRoot(building: BuildingRow): boolean {
  return building.level === 1
}

function prerequisiteBuildingName(
  catalog: ReferenceCatalog,
  id: number,
): string {
  const pre = buildingById(catalog, id)
  const name = pre?.name?.trim()
  return name && name.length > 0 ? name : `building #${id}`
}

/** One line per unmet requires group (all / any), naming live building rows. */
export function formatUnmetRequires(
  catalog: ReferenceCatalog,
  building: BuildingRow,
  builtIds: ReadonlySet<number>,
): string {
  const parts: string[] = []
  for (const clause of building.requires ?? []) {
    if (requireClausePasses(clause, builtIds)) {
      continue
    }
    if ('all' in clause) {
      const missing = clause.all
        .filter((id) => !builtIds.has(id))
        .map((id) => prerequisiteBuildingName(catalog, id))
      if (missing.length === 1) {
        parts.push(`Requires: ${missing[0]}`)
      } else if (missing.length > 1) {
        parts.push(`Requires: ${missing.join(', ')}`)
      }
      continue
    }
    const names = clause.any.map((id) => prerequisiteBuildingName(catalog, id))
    if (names.length === 1) {
      parts.push(`Requires: ${names[0]}`)
    } else if (names.length > 1) {
      parts.push(`Requires one of: ${names.join(', ')}`)
    }
  }
  return parts.length > 0
    ? parts.join(' ')
    : 'Build the required prerequisite first.'
}

export function armyBuildOptions(
  catalog: ReferenceCatalog,
  slotId: number,
  townTypeId: number,
  builtIds: ReadonlySet<number>,
): BuildingRow[] {
  return armyOptions(catalog, slotId, townTypeId).filter(
    (row) => isBuildRoot(row) && hasPrerequisite(row, builtIds),
  )
}

/** Locked army roots with name + unmet requires (for empty-slot panel / hover). */
export function lockedArmyPrerequisiteLines(
  catalog: ReferenceCatalog,
  slotId: number,
  townTypeId: number,
  builtIds: ReadonlySet<number>,
): string[] {
  const locked = armyOptions(catalog, slotId, townTypeId).filter(
    (row) => isBuildRoot(row) && !hasPrerequisite(row, builtIds),
  )
  if (locked.length === 0) {
    return ['Build the required prerequisite first.']
  }
  const lines: string[] = []
  for (const row of locked) {
    const unitName = unitForBuilding(catalog, row.id)?.name?.trim()
    lines.push(`Build ${row.name}${unitName ? ` (${unitName})` : ''}`)
    lines.push(formatUnmetRequires(catalog, row, builtIds))
  }
  return lines
}

export function missingArmyPrerequisiteLine(
  catalog: ReferenceCatalog,
  slotId: number,
  townTypeId: number,
  builtIds: ReadonlySet<number>,
): string {
  return lockedArmyPrerequisiteLines(
    catalog,
    slotId,
    townTypeId,
    builtIds,
  ).join(' ')
}

export function missingGenericPrerequisiteLine(
  catalog: ReferenceCatalog,
  building: BuildingRow,
  builtIds: ReadonlySet<number>,
): string {
  return formatUnmetRequires(catalog, building, builtIds)
}

/** Hover/preview text for an empty town slot (same info as the Build panel). */
export function emptySlotPreviewLines(
  catalog: ReferenceCatalog,
  slotId: number,
  townTypeId: number,
  builtIds: ReadonlySet<number>,
  costOf: (building: BuildingRow) => CostMap = (building) =>
    constructionCost(catalog, building),
): string[] {
  if (isUndesignedSlot(catalog, slotId, townTypeId)) {
    return ['Not yet designed']
  }
  if (isEmptyPlaceholderSlot(catalog, slotId, townTypeId)) {
    return ['Nothing built here yet.']
  }
  if (isArmySlot(slotId)) {
    const options = armyBuildOptions(catalog, slotId, townTypeId, builtIds)
    if (options.length === 0) {
      return lockedArmyPrerequisiteLines(
        catalog,
        slotId,
        townTypeId,
        builtIds,
      )
    }
    const lines: string[] = []
    for (const building of options) {
      const unitName = unitForBuilding(catalog, building.id)?.name?.trim()
      lines.push(
        `Build ${building.name}${unitName ? ` (${unitName})` : ''}`,
      )
      const effect = effectLine(building)
      if (effect) {
        lines.push(effect)
      }
      lines.push(`Cost: ${formatCost(costOf(building))}`)
    }
    return lines
  }
  const root = genericRoot(genericSlotBuildings(catalog, slotId, townTypeId))
  if (!root) {
    return ['No building defined for this slot.']
  }
  if (!hasPrerequisite(root, builtIds)) {
    return [missingGenericPrerequisiteLine(catalog, root, builtIds)]
  }
  const lines = [`Build ${root.name}`]
  const effect = effectLine(root)
  if (effect) {
    lines.push(effect)
  }
  lines.push(`Cost: ${formatCost(costOf(root))}`)
  return lines
}

/** Destroy cost from the building row only — no app-config / hardcoded fallback. */
export function destroyCostOf(building: BuildingRow): CostMap {
  return asCost(building.destroy_cost)
}

export function formatCost(cost: CostMap): string {
  const parts: string[] = []
  const seen = new Set<number>()
  for (const resource of RESOURCES) {
    const amount = cost[resource.id]
    if (amount) {
      seen.add(resource.id)
      parts.push(`${formatAmount(amount)} ${resource.name}`)
    }
  }
  for (const [key, amount] of Object.entries(cost)) {
    const id = Number(key)
    if (amount && !seen.has(id)) {
      const resource = resourceById(id)
      parts.push(`${formatAmount(amount)} ${resource?.name ?? `#${key}`}`)
    }
  }
  return parts.length > 0 ? parts.join(', ') : 'Free'
}

export function effectLine(building: BuildingRow): string {
  const display = building.payload?.display
  return typeof display === 'string' ? display : ''
}

export function difficultyDisplay(row: DifficultyRow | null | undefined): string {
  const display = row?.payload?.display
  return typeof display === 'string' ? display : ''
}

export function heroTypeName(
  catalog: ReferenceCatalog,
  classId: number | null,
): string {
  if (classId == null) {
    return ''
  }
  return catalog.hero_type.find((row) => row.id === classId)?.name ?? ''
}

/** The two hero classes that belong to this town type. */
export function tavernClassIds(
  catalog: ReferenceCatalog,
  townTypeId: number,
): number[] {
  if (!isTownEnabled(catalog, townTypeId)) {
    return []
  }
  return catalog.hero_type
    .filter(
      (row) =>
        row.town_id === townTypeId && isHeroTypeOffered(catalog, row.id),
    )
    .map((row) => row.id)
}

/** Tavern hire roster: unused names are applied by the caller. */
export function tavernHirePool(
  catalog: ReferenceCatalog,
  townTypeId: number,
): HeroPoolRow[] {
  const classIds = new Set(tavernClassIds(catalog, townTypeId))
  return catalog.hero_pool.filter((row) => classIds.has(row.class_id))
}

function emptyHeroStats(): HeroStats {
  const n = dummyHeroStat(getCachedCatalog())
  return {
    speed: n,
    stamina: n,
    strength: n,
    intel: n,
    defense: n,
    resist: n,
    crit_pct: n,
    crit_amt: n,
  }
}

export function heroTypeBaseStats(
  row: HeroTypeRow | null | undefined,
): HeroStats {
  if (!row) {
    return emptyHeroStats()
  }
  return {
    speed: row.speed,
    stamina: row.stamina,
    strength: row.strength,
    intel: row.intel,
    defense: row.defense,
    resist: row.resist,
    crit_pct: row.crit_pct,
    crit_amt: row.crit_amt,
  }
}

/** Base hero_type stats plus hero_levels.stat_bumps up through current_level. */
export function heroEffectiveStats(
  catalog: ReferenceCatalog,
  classId: number | null,
  currentLevel: number,
  itemBonus?: Partial<HeroStats>,
): HeroStats {
  const type =
    classId != null
      ? catalog.hero_type.find((row) => row.id === classId)
      : undefined
  const stats = heroTypeBaseStats(type)
  if (classId == null) {
    return mergeHeroStats(stats, itemBonus ?? {})
  }
  const cap = Math.max(1, Math.floor(currentLevel))
  for (const row of catalog.hero_levels) {
    if (row.hero_type_id !== classId || row.level_id > cap) {
      continue
    }
    for (const key of HERO_STAT_KEYS) {
      const bump = row.stat_bumps[key]
      if (typeof bump === 'number' && Number.isFinite(bump)) {
        stats[key] += bump
      }
    }
  }
  return mergeHeroStats(stats, itemBonus ?? {})
}

/** Base + level bumps + equipped item stat bonuses (not backpack). */
export function heroEffectiveStatsForHero(
  catalog: ReferenceCatalog,
  hero: Hero | null | undefined,
): HeroStats {
  if (!hero) {
    return emptyHeroStats()
  }
  const bonus = equippedItemBonuses(catalog, hero).hero
  return heroEffectiveStats(
    catalog,
    hero.class_id,
    hero.current_level ?? 1,
    bonus,
  )
}

export function heroEquippedRegenBonus(
  catalog: ReferenceCatalog,
  hero: Hero | null | undefined,
): { manaRegen: number; energyRegen: number } {
  if (!hero) {
    return { manaRegen: 0, energyRegen: 0 }
  }
  const part = equippedItemBonuses(catalog, hero)
  return { manaRegen: part.manaRegen, energyRegen: part.energyRegen }
}

/**
 * Cumulative XP needed to advance out of `levelId` into the next level
 * (`levels.xp` where id = the level being left). Null if that row is missing.
 */
export function xpToReachLevel(
  catalog: ReferenceCatalog,
  levelId: number,
): number | null {
  const row = catalog.levels.find((entry) => entry.id === levelId)
  if (!row) {
    return null
  }
  return row.xp
}

export function formatHeroLevelLine(
  catalog: ReferenceCatalog | null,
  name: string,
  currentLevel: number,
  currentXp: number,
): string {
  const level = Math.max(1, Math.floor(currentLevel))
  const xp = Math.max(0, Math.floor(currentXp))
  const maxLevel = catalog
    ? catalog.levels.reduce((max, row) => (row.id > max ? row.id : max), 0)
    : 0
  // Threshold to leave current level; omit at max (no next level).
  const nextXp =
    catalog && level < maxLevel ? xpToReachLevel(catalog, level) : null
  if (nextXp == null) {
    return `${name} - Lvl ${level} - XP ${xp}`
  }
  return `${name} - Lvl ${level} - XP ${xp}/${nextXp}`
}

/** World-map daily movement: hero speed × this (app_config hero_steps_per_speed). */
export const DEFAULT_HERO_STEPS_PER_SPEED = 10

/** Flat daily steps when New Game Speed = 100 Steps. */
export const FLAT_HERO_MOVEMENT_STEPS = 100

/**
 * World-map movement budget (steps per day).
 * - {@code flat_100}: every hero gets {@link FLAT_HERO_MOVEMENT_STEPS}
 * - default / {@code hero_speed}: hero speed × {@code hero_steps_per_speed}
 */
export function heroMovementPoints(
  catalog?: ReferenceCatalog | null,
  hero?:
    | { class_id: number | null; current_level?: number }
    | null,
  moveMode?: string | null,
): number {
  if (moveMode === 'flat_100') {
    return FLAT_HERO_MOVEMENT_STEPS
  }
  const stepsPer = Math.max(
    1,
    Math.floor(
      appConfigNumber(catalog, 'hero_steps_per_speed', DEFAULT_HERO_STEPS_PER_SPEED),
    ),
  )
  if (!catalog) {
    return Math.max(1, 10 * stepsPer)
  }
  const level = Math.max(1, Math.floor(hero?.current_level ?? 1))
  const speed =
    hero && 'equipment' in hero
      ? heroEffectiveStatsForHero(catalog, hero as Hero).speed
      : heroEffectiveStats(catalog, hero?.class_id ?? null, level).speed
  return Math.max(1, Math.floor(Math.max(0, speed) * stepsPer))
}

export function abilityMult(
  catalog: ReferenceCatalog | null | undefined,
): number {
  return Math.max(0, Math.floor(appConfigNumber(catalog, 'ability_mult', 4)))
}

export function regenPure(
  catalog: ReferenceCatalog | null | undefined,
): number {
  return Math.max(0, Math.floor(appConfigNumber(catalog, 'regen_pure', 4)))
}

export function regenHybrid(
  catalog: ReferenceCatalog | null | undefined,
): number {
  return Math.max(0, Math.floor(appConfigNumber(catalog, 'regen_hybrid', 2)))
}

export function minRangePenaltyMult(
  catalog: ReferenceCatalog | null | undefined,
): number {
  return Math.max(0, appConfigNumber(catalog, 'min_range_penalty_mult', 0.5))
}

export function wallDamageMult(
  catalog: ReferenceCatalog | null | undefined,
): number {
  return Math.max(0, appConfigNumber(catalog, 'wall_damage_mult', 0.5))
}

export function retaliationDefaultDmgMult(
  catalog: ReferenceCatalog | null | undefined,
): number {
  return Math.max(0, appConfigNumber(catalog, 'retaliation_default_dmg_mult', 0.5))
}

function retaliationDefaultDmgPct(
  catalog: ReferenceCatalog | null | undefined,
): number {
  return Math.min(
    100,
    Math.max(0, Math.round(retaliationDefaultDmgMult(catalog) * 100)),
  )
}

/**
 * Starting stockpile from difficulty payload (`start_resources` or
 * `player_start_resources`, plus `ai_start_resources`). Missing resource → 0.
 */
export function startingStockpileFor(
  catalog: ReferenceCatalog | null | undefined,
  resource: { id: number; name: string },
  difficultyId?: number | null,
  forAi = false,
): number {
  const id =
    difficultyId != null && difficultyId > 0
      ? difficultyId
      : Math.trunc(mapCfgNumber(catalog, 'new_difficulty', null, 2))
  const row =
    catalog?.difficulty.find((entry) => entry.id === id) ??
    catalog?.difficulty.find(
      (entry) => entry.name.trim().toLowerCase() === 'normal',
    ) ??
    null
  const payload = row?.payload
  const startKey = forAi ? 'ai_start_resources' : 'start_resources'
  const payloadObj =
    payload != null && typeof payload === 'object' && !Array.isArray(payload)
      ? (payload as Record<string, unknown>)
      : null
  const start = payloadObj
    ? payloadObj[startKey] ??
      (forAi
        ? undefined
        : payloadObj.start_resources ?? payloadObj.player_start_resources)
    : undefined
  if (start == null || typeof start !== 'object' || Array.isArray(start)) {
    return 0
  }
  const map = start as Record<string, unknown>
  const byId = map[String(resource.id)] ?? map[resource.id as unknown as string]
  if (byId != null) {
    const n = Number(byId)
    return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0
  }
  const want = resource.name.trim().toLowerCase()
  for (const [key, amount] of Object.entries(map)) {
    if (key.trim().toLowerCase() === want) {
      const n = Number(amount)
      return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0
    }
  }
  return 0
}

/** Whole units per week from an owned mine of this resource (`payload.weekly_node`). */
export function resourceWeeklyNode(
  catalog: ReferenceCatalog | null | undefined,
  resourceId: number,
): number {
  const row =
    catalog?.resource.find((entry) => entry.id === resourceId) ?? null
  return Math.max(0, row?.payload?.weekly_node ?? 0)
}

/** Daily fractional mine accrual rate: weekly_node / 7. */
export function resourceDailyMineRate(
  catalog: ReferenceCatalog | null | undefined,
  resourceId: number,
): number {
  return resourceWeeklyNode(catalog, resourceId) / 7
}

export function hireHeroGoldCost(
  catalog: ReferenceCatalog | null | undefined,
): CostMap {
  return {
    [GOLD_RESOURCE_ID]: Math.max(
      0,
      Math.floor(appConfigNumber(catalog, 'hire_hero_cost', 1000)),
    ),
  }
}

export function libraryGoldCost(
  catalog: ReferenceCatalog | null | undefined,
  levelId: number,
): number {
  const key =
    levelId === 1
      ? 'library_cost_1'
      : levelId === 2
        ? 'library_cost_2'
        : levelId === 3
          ? 'library_cost_3'
          : null
  const fallback = levelId === 1 ? 500 : levelId === 2 ? 1000 : levelId === 3 ? 2000 : 0
  if (!key) {
    return 0
  }
  return Math.max(0, Math.floor(appConfigNumber(catalog, key, fallback)))
}

export function visionRange(
  catalog: ReferenceCatalog | null | undefined,
): number {
  return Math.max(0, Math.floor(mapCfgNumber(catalog, 'vision_range', null, 6)))
}

export function heroInteractCost(
  catalog: ReferenceCatalog | null | undefined,
): number {
  return Math.max(0, appConfigNumber(catalog, 'hero_interact_cost', 0.25))
}

export function dummyHeroStat(
  catalog: ReferenceCatalog | null | undefined,
): number {
  return Math.max(0, Math.floor(appConfigNumber(catalog, 'dummy_hero_stat', 10)))
}

/**
 * STR/INT/etc. for combat formulas. When no commanding Hero is present
 * (world mobs, hero-less sides), every stat is app_config.dummy_hero_stat.
 */
export function commandingHeroStats(
  catalog: ReferenceCatalog | null | undefined,
  hero:
    | Pick<Hero, 'class_id' | 'current_level' | 'equipment' | 'backpack'>
    | null
    | undefined,
): HeroStats {
  if (!catalog || !hero) {
    const n = dummyHeroStat(catalog)
    return {
      speed: n,
      stamina: n,
      strength: n,
      intel: n,
      defense: n,
      resist: n,
      crit_pct: n,
      crit_amt: n,
    }
  }
  if (hero.equipment) {
    return heroEffectiveStatsForHero(catalog, hero as Hero)
  }
  return heroEffectiveStats(
    catalog,
    hero.class_id,
    hero.current_level ?? 1,
  )
}

export function dummyArmyQty(
  catalog: ReferenceCatalog | null | undefined,
): number {
  return Math.max(0, Math.floor(appConfigNumber(catalog, 'dummy_army_qty', 16)))
}

/** Starting / missing-save Mana and Energy. Energy = strength × ability_mult; Mana = intel × ability_mult. */
export function heroResourcePools(
  catalog: ReferenceCatalog | null | undefined,
  hero:
    | Hero
    | { class_id: number | null; current_level?: number; equipment?: Hero['equipment']; backpack?: Hero['backpack'] }
    | null
    | undefined,
): { current_mana: number; current_energy: number } {
  const stats =
    catalog && hero
      ? hero.equipment
        ? heroEffectiveStatsForHero(catalog, hero as Hero)
        : heroEffectiveStats(catalog, hero.class_id, hero.current_level ?? 1)
      : emptyHeroStats()
  const mult = abilityMult(catalog)
  return {
    current_energy: Math.max(0, stats.strength * mult),
    current_mana: Math.max(0, stats.intel * mult),
  }
}

function buildingsInSlot(
  catalog: ReferenceCatalog,
  slotId: number,
  townTypeId: number,
): BuildingRow[] {
  return catalog.building.filter(
    (row) => row.town_id === townTypeId && row.slot_num === slotId,
  )
}

export function undesignedBuilding(
  catalog: ReferenceCatalog,
  slotId: number,
  townTypeId: number,
): BuildingRow | null {
  return (
    buildingsInSlot(catalog, slotId, townTypeId).find(
      (row) => row.effect_type === 'TBD',
    ) ?? null
  )
}

/** Every town slot has a real building after the S8 layout; kept for call-site compatibility. */
export function isUndesignedSlot(
  _catalog: ReferenceCatalog,
  _slotId: number,
  _townTypeId: number,
): boolean {
  return false
}

export function isMarketplaceSlot(
  catalog: ReferenceCatalog,
  slotId: number,
  townTypeId: number,
): boolean {
  return buildingsInSlot(catalog, slotId, townTypeId).some(isMarketplaceBuilding)
}

export function isLibrarySlot(
  catalog: ReferenceCatalog,
  slotId: number,
  townTypeId: number,
): boolean {
  return buildingsInSlot(catalog, slotId, townTypeId).some(isLibraryBuilding)
}

export function armyOptions(
  catalog: ReferenceCatalog,
  slotId: number,
  townTypeId: number,
): BuildingRow[] {
  return buildingsInSlot(catalog, slotId, townTypeId).filter((row) => {
    if (isEmptyPlaceholder(row)) {
      return false
    }
    // Necropolis sets building.class_id; Grove (and similar) leave it null and
    // link the unit via unit.bldg_id instead.
    if (row.class_id != null) {
      return true
    }
    return unitForBuilding(catalog, row.id) != null
  })
}

/** Town hero classes in roster order (sort_order, then id). */
export function townArmyClassIdsOrdered(
  catalog: ReferenceCatalog,
  townTypeId: number,
): number[] {
  if (!isTownEnabled(catalog, townTypeId)) {
    return []
  }
  return catalog.hero_type
    .filter(
      (row) =>
        row.town_id === townTypeId && isHeroTypeOffered(catalog, row.id),
    )
    .sort((a, b) => a.sort_order - b.sort_order || a.id - b.id)
    .map((row) => row.id)
}

/** Level-1 army dwelling root for a hero class in an army slot. */
export function armyDwellingRootForClass(
  catalog: ReferenceCatalog,
  slotId: number,
  townTypeId: number,
  classId: number,
): BuildingRow | null {
  const roots = armyOptions(catalog, slotId, townTypeId).filter(isBuildRoot)
  return (
    roots.find((row) => armyBranchKey(catalog, row) === classId) ?? null
  )
}

export function genericSlotBuildings(
  catalog: ReferenceCatalog,
  slotId: number,
  townTypeId: number,
): BuildingRow[] {
  return buildingsInSlot(catalog, slotId, townTypeId)
    .filter((row) => row.class_id == null && !isEmptyPlaceholder(row))
    .sort((a, b) => a.id - b.id)
}

export function genericRoot(buildings: BuildingRow[]): BuildingRow | null {
  if (buildings.length === 0) {
    return null
  }
  const roots = buildings.filter(isBuildRoot)
  return (roots[0] ?? null)
}

/** Branch key for dwelling upgrades: building.class_id, else unit.class_id. */
function armyBranchKey(
  catalog: ReferenceCatalog,
  building: BuildingRow,
): number | null {
  if (building.class_id != null && building.class_id > 0) {
    return building.class_id
  }
  const unit = unitForBuilding(catalog, building.id)
  return unit?.class_id != null && unit.class_id > 0 ? unit.class_id : null
}

export function nextInChain(
  current: BuildingRow,
  catalog: ReferenceCatalog,
  slotId: number,
  townTypeId: number,
): BuildingRow | null {
  const group = isArmySlot(slotId)
    ? armyOptions(catalog, slotId, townTypeId)
    : genericSlotBuildings(catalog, slotId, townTypeId)
  const want = current.level + 1
  const currentKey = armyBranchKey(catalog, current)
  const byBranch = group.find((row) => {
    if (row.level !== want) {
      return false
    }
    if (currentKey != null) {
      return armyBranchKey(catalog, row) === currentKey
    }
    return row.class_id === current.class_id
  })
  if (byBranch) {
    return byBranch
  }
  // Grove-style: Advanced X lists Basic X in requires.all when class_id is null.
  return (
    group.find(
      (row) =>
        row.level === want &&
        (row.requires ?? []).some(
          (clause) => 'all' in clause && clause.all.includes(current.id),
        ),
    ) ?? null
  )
}

export function buildingById(
  catalog: ReferenceCatalog,
  id: number | null,
): BuildingRow | null {
  if (id == null) {
    return null
  }
  return catalog.building.find((row) => row.id === id) ?? null
}

export function unitForBuilding(
  catalog: ReferenceCatalog,
  buildingId: number | null,
): UnitRow | null {
  if (buildingId == null) {
    return null
  }
  return catalog.unit.find((row) => row.bldg_id === buildingId) ?? null
}

export function unitById(
  catalog: ReferenceCatalog | null | undefined,
  id: number | null | undefined,
): UnitRow | null {
  if (!catalog || id == null) {
    return null
  }
  return catalog.unit.find((row) => row.id === id) ?? null
}

/** Faction town name for unit stills/sheets (`unit.town_id`). */
export function townNameForUnit(
  catalog: ReferenceCatalog | null | undefined,
  unit: UnitRow | null | undefined,
): string | null {
  const townId = unit?.town_id
  if (!catalog || townId == null || townId <= 0) {
    return null
  }
  return catalog.town.find((entry) => entry.id === townId)?.name?.trim() ?? null
}

function warnUnitArtTownMissing(
  unit: UnitRow,
  reason: 'missing_town_id' | 'unknown_town_id',
): void {
  const key = `unit_art_town:${unit.id}`
  const townId = unit.town_id
  const detail =
    reason === 'missing_town_id'
      ? 'town_id missing or ≤ 0'
      : `town_id=${townId} not in catalog.town`
  const message = `[Dev] Unit art: id=${unit.id} "${unit.name}" — ${detail}; no assets/units/ folder.`
  logConfigOnce(key, message)
  appendBattleAnimCombatLog(message)
}

/**
 * Folder under `assets/units/` for this unit's art (matches battle sheets).
 * Requires valid `unit.town_id`; otherwise logs once per unit id and returns null.
 */
export function unitArtTownFolder(
  catalog: ReferenceCatalog | null | undefined,
  unit: UnitRow | null | undefined,
): string | null {
  if (!catalog || !unit) {
    return null
  }
  const townId = unit.town_id
  if (townId == null || townId <= 0) {
    warnUnitArtTownMissing(unit, 'missing_town_id')
    return null
  }
  const name = catalog.town.find((entry) => entry.id === townId)?.name?.trim()
  if (!name) {
    warnUnitArtTownMissing(unit, 'unknown_town_id')
    return null
  }
  return name
}

/** Case-insensitive exact name match; optional town filter when names collide. */
export function unitByName(
  catalog: ReferenceCatalog | null | undefined,
  name: string,
  townId?: number | null,
): UnitRow | null {
  if (!catalog) {
    return null
  }
  const want = name.trim().toLowerCase()
  if (!want) {
    return null
  }
  const matches = catalog.unit.filter(
    (row) => row.name.trim().toLowerCase() === want,
  )
  if (matches.length === 0) {
    return null
  }
  if (townId != null && townId > 0) {
    const inTown = matches.find((row) => row.town_id === townId)
    if (inTown) {
      return inTown
    }
  }
  return matches[0] ?? null
}

export function unitIdByName(
  catalog: ReferenceCatalog | null | undefined,
  name: string,
  townId?: number | null,
): number | null {
  return unitByName(catalog, name, townId)?.id ?? null
}

/** Hero class this unit belongs to — unit.class_id, else the dwelling's class. */
export function unitClassId(
  catalog: ReferenceCatalog,
  unit: UnitRow | null | undefined,
): number | null {
  if (!unit) {
    return null
  }
  if (unit.class_id != null && unit.class_id > 0) {
    return unit.class_id
  }
  const building = buildingById(catalog, unit.bldg_id)
  return building?.class_id != null && building.class_id > 0
    ? building.class_id
    : null
}

export function unitEffectiveTier(
  catalog: ReferenceCatalog,
  unit: UnitRow,
): number {
  return unitCreatureTier(catalog, unit)
}

function unitCreatureTier(
  catalog: ReferenceCatalog,
  unit: UnitRow,
): number {
  if (unit.tier != null && unit.tier > 0) {
    return unit.tier
  }
  // unit.tier is canonical; slot is only a last resort when the row is missing.
  const building = buildingById(catalog, unit.bldg_id)
  if (building?.slot_num != null && isArmySlot(building.slot_num)) {
    return armyTier(building.slot_num)
  }
  return 99
}

/**
 * Rank-th base (non-Advanced) unit of a hero class branch.
 * rank 1 = lowest-tier, rank 2 = next tier of that same class.
 */
export function classBranchBaseUnit(
  catalog: ReferenceCatalog,
  classId: number | null | undefined,
  rank: number,
): UnitRow | null {
  if (classId == null || classId <= 0 || rank < 1) {
    return null
  }
  const byTier = new Map<number, UnitRow>()
  for (const unit of catalog.unit) {
    if (isAdvancedUnit(catalog, unit) || unitClassId(catalog, unit) !== classId) {
      continue
    }
    const tier = unitCreatureTier(catalog, unit)
    const existing = byTier.get(tier)
    if (!existing || unit.id < existing.id) {
      byTier.set(tier, unit)
    }
  }
  const ranked = [...byTier.entries()]
    .sort((a, b) => a[0] - b[0] || a[1].id - b[1].id)
    .map((entry) => entry[1])
  return ranked[rank - 1] ?? null
}

export { unitHasTag } from './unitTags'

export function unitsWithTag(
  catalog: ReferenceCatalog,
  tagId: number,
): UnitRow[] {
  return catalog.unit.filter((row) => unitHasTag(row, tagId))
}

export function unitIsStationary(
  unit: UnitRow | null | undefined,
): boolean {
  return unit?.stationary === true
}

/** Null speed never acts — not the same as speed 0. */
export function unitTakesTurns(unit: UnitRow | null | undefined): boolean {
  return unit != null && unit.speed != null
}

function jsonConfigRaw(
  rows: JsonConfigRow[] | undefined,
  key: string,
): unknown {
  return rows?.find((row) => row.key === key)?.value
}

function asFiniteNumber(raw: unknown): number | null {
  if (typeof raw === 'boolean') {
    return raw ? 1 : 0
  }
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null
  }
  if (typeof raw === 'string' && raw.trim()) {
    const n = Number(raw.trim())
    return Number.isFinite(n) ? n : null
  }
  return null
}

/**
 * Size-aware `map_config` lookup: if value is an object keyed by size name,
 * return that entry; otherwise return the plain value.
 */
export function mapCfg(
  catalog: ReferenceCatalog | null | undefined,
  key: string,
  sizeName?: string | null,
): unknown {
  const value = jsonConfigRaw(catalog?.map_config, key)
  if (
    value == null ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    sizeName == null ||
    !String(sizeName).trim()
  ) {
    return value
  }
  const want = String(sizeName).trim().toLowerCase()
  const map = value as Record<string, unknown>
  for (const [entryKey, entryValue] of Object.entries(map)) {
    if (entryKey.trim().toLowerCase() === want) {
      return entryValue
    }
  }
  return value
}

export function mapCfgNumber(
  catalog: ReferenceCatalog | null | undefined,
  key: string,
  sizeName: string | null | undefined,
  fallback: number,
): number {
  const n = asFiniteNumber(mapCfg(catalog, key, sizeName))
  return n != null ? n : fallback
}

export function mapCfgFlag(
  catalog: ReferenceCatalog | null | undefined,
  key: string,
  sizeName: string | null | undefined,
  fallback = false,
): boolean {
  const raw = mapCfg(catalog, key, sizeName)
  if (raw == null || raw === '') {
    return fallback
  }
  if (typeof raw === 'boolean') {
    return raw
  }
  const text = String(raw).trim().toLowerCase()
  if (text === '1' || text === 'true' || text === 't' || text === 'yes' || text === 'on') {
    return true
  }
  if (text === '0' || text === 'false' || text === 'f' || text === 'no' || text === 'off') {
    return false
  }
  const n = Number(raw)
  if (Number.isFinite(n)) {
    return n !== 0
  }
  return fallback
}

/** Round(normalCount × size_scale) for a map_config count key. */
export function scaledMapCount(
  catalog: ReferenceCatalog | null | undefined,
  key: string,
  sizeName: string | null | undefined,
  fallbackNormal = 0,
): number {
  const name = sizeName?.trim() || defaultSizeName(catalog)
  const normal = mapCfgNumber(catalog, key, name, fallbackNormal)
  const scale = sizeScale(catalog, name)
  return Math.max(0, Math.round(normal * scale))
}

export function sizeNames(
  catalog?: ReferenceCatalog | null,
): string[] {
  const raw = jsonConfigRaw(catalog?.map_config, 'sizes')
  const out: string[] = []
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (entry == null) {
        continue
      }
      const name = String(entry).trim().toLowerCase()
      if (name) {
        out.push(name)
      }
    }
  }
  return out.length > 0 ? out : ['normal', 'large', 'giant']
}

export function sizeDims(
  catalog?: ReferenceCatalog | null,
): Record<string, number> {
  const raw = jsonConfigRaw(catalog?.map_config, 'size_dims')
  const out: Record<string, number> = {}
  if (raw != null && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      const n = asFiniteNumber(value)
      if (n != null && n > 0) {
        out[key.trim().toLowerCase()] = Math.floor(n)
      }
    }
  }
  if (Object.keys(out).length === 0) {
    return { normal: 72, large: 144, giant: 216 }
  }
  return out
}

export function sizeScale(
  catalog: ReferenceCatalog | null | undefined,
  sizeName: string | null | undefined,
): number {
  const name = sizeName?.trim() || defaultSizeName(catalog)
  const n = asFiniteNumber(mapCfg(catalog, 'size_scale', name))
  return n != null && n > 0 ? n : 1
}

export function sizeDim(
  catalog: ReferenceCatalog | null | undefined,
  sizeName: string | null | undefined,
): number {
  const name = (sizeName?.trim() || defaultSizeName(catalog)).toLowerCase()
  const dims = sizeDims(catalog)
  if (dims[name] != null && dims[name]! > 0) {
    return dims[name]!
  }
  if (name === 'large') {
    return 144
  }
  if (name === 'giant') {
    return 216
  }
  return 72
}

export function defaultSizeName(
  catalog?: ReferenceCatalog | null,
): string {
  const raw = jsonConfigRaw(catalog?.map_config, 'new_size')
  if (typeof raw === 'string' && raw.trim()) {
    return raw.trim().toLowerCase()
  }
  const names = sizeNames(catalog)
  return names[0] ?? 'normal'
}

/** Resolve size name from stored WxH (or fall back to map_size / default). */
export function sizeNameFromDims(
  catalog: ReferenceCatalog | null | undefined,
  width?: number | null,
  height?: number | null,
  mapSize?: string | null,
): string {
  if (width != null && width > 0) {
    const dim = height != null && height > 0 ? Math.min(width, height) : width
    for (const [name, value] of Object.entries(sizeDims(catalog))) {
      if (value === dim || value === width) {
        return name
      }
    }
  }
  if (mapSize && mapSize.trim()) {
    const want = mapSize.trim().toLowerCase()
    const names = sizeNames(catalog)
    const match = names.find((name) => name === want)
    if (match) {
      return match
    }
  }
  return defaultSizeName(catalog)
}

export function playersMin(
  catalog: ReferenceCatalog | null | undefined,
  sizeName: string | null | undefined,
): number {
  const name = sizeName?.trim() || defaultSizeName(catalog)
  return Math.max(1, Math.floor(mapCfgNumber(catalog, 'players_min', name, 1)))
}

export function playersMax(
  catalog: ReferenceCatalog | null | undefined,
  sizeName: string | null | undefined,
): number {
  const name = sizeName?.trim() || defaultSizeName(catalog)
  const min = playersMin(catalog, name)
  return Math.max(min, Math.floor(mapCfgNumber(catalog, 'players_max', name, 6)))
}

/** Slot index (1-based) → hero_type id from `map_config.new_heroes`; missing → null (Random). */
export function newHeroTypeId(
  catalog: ReferenceCatalog | null | undefined,
  slotIndex1Based: number,
): number | null {
  const raw = jsonConfigRaw(catalog?.map_config, 'new_heroes')
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) {
    return null
  }
  const map = raw as Record<string, unknown>
  const entry = map[String(slotIndex1Based)] ?? map[slotIndex1Based as unknown as string]
  const id = Math.trunc(Number(entry))
  return id > 0 ? id : null
}

export function signTokenRadius(
  catalog: ReferenceCatalog | null | undefined,
): number {
  return Math.max(1, Math.floor(mapCfgNumber(catalog, 'sign_token_radius', null, 12)))
}

export function questFeatureMult(
  catalog: ReferenceCatalog | null | undefined,
): number {
  return Math.max(1, Math.floor(mapCfgNumber(catalog, 'quest_feature_mult', null, 8)))
}

export function aiCfgNumber(
  catalog: ReferenceCatalog | null | undefined,
  key: string,
  fallback: number,
): number {
  const n = asFiniteNumber(jsonConfigRaw(catalog?.ai_config, key))
  return n != null ? n : fallback
}

export function aiCfgRaw(
  catalog: ReferenceCatalog | null | undefined,
  key: string,
): unknown {
  return jsonConfigRaw(catalog?.ai_config, key)
}

export function appConfigNumber(
  catalog: ReferenceCatalog | null | undefined,
  key: string,
  fallback: number,
): number {
  const raw = catalog?.app_config.find((row) => row.key === key)?.value
  const n = raw == null || raw === '' ? NaN : Number(raw)
  return Number.isFinite(n) ? n : fallback
}

export function combatConfigNumber(
  catalog: ReferenceCatalog | null | undefined,
  key: string,
  fallback: number,
): number {
  const n = asFiniteNumber(jsonConfigRaw(catalog?.combat_config, key))
  return n != null ? n : fallback
}

/** `combat_config.aim_center_pct` ÷ 100. Null when missing (warn once; no in-code default). */
export function combatAimCenterFrac(
  catalog: ReferenceCatalog | null | undefined,
): number | null {
  const key = 'aim_center_pct'
  const n = asFiniteNumber(jsonConfigRaw(catalog?.combat_config, key))
  if (n != null) {
    return Math.max(0, Math.min(100, n)) / 100
  }
  const message = `[combat_config] ${key} missing — reload reference data; pointer uses center-only until set`
  logConfigOnce(`combat_config:${key}`, message)
  appendBattleAnimCombatLog(message)
  return null
}

/** Roll a percent from a scalar or `{ min, max }` combat_config entry. */
export function combatConfigRollPercent(
  catalog: ReferenceCatalog | null | undefined,
  key: string,
  fallback: number,
  random: () => number,
): number {
  const raw = jsonConfigRaw(catalog?.combat_config, key)
  if (raw != null && typeof raw === 'object' && !Array.isArray(raw)) {
    const rec = raw as Record<string, unknown>
    const min = asFiniteNumber(rec.min) ?? asFiniteNumber(rec.lo)
    const max = asFiniteNumber(rec.max) ?? asFiniteNumber(rec.hi)
    if (min != null && max != null) {
      const lo = Math.min(min, max)
      const hi = Math.max(min, max)
      return lo + random() * (hi - lo)
    }
  }
  return combatConfigNumber(catalog, key, fallback)
}

/** Map View overview hex width in px (`app_config.map_view_hex_px`). */
export function mapViewHexPx(
  catalog: ReferenceCatalog | null | undefined,
): number {
  return Math.max(4, Math.floor(appConfigNumber(catalog, 'map_view_hex_px', 10)))
}

/** Map View wall overlay fill (`app_config.map_view_wall_color`). */
export function mapViewWallColor(
  catalog: ReferenceCatalog | null | undefined,
): number {
  const raw = catalog?.app_config.find((row) => row.key === 'map_view_wall_color')
    ?.value
  const text =
    typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : '#2B2B2B'
  return parseCssHex(text) ?? 0x2b2b2b
}

/** Hexes per day while airborne (`app_config.flight_speed`). */
export function flightSpeed(
  catalog: ReferenceCatalog | null | undefined,
): number {
  return Math.max(1, Math.floor(appConfigNumber(catalog, 'flight_speed', 15)))
}

/** Gold charged per hex of straight-line flight at launch. */
export function flightCostPerHex(
  catalog: ReferenceCatalog | null | undefined,
): number {
  return Math.max(
    0,
    Math.floor(appConfigNumber(catalog, 'flight_cost_per_hex', 50)),
  )
}

/**
 * Flat movement cost on `hasRoad` hexes (`map_config.road_move_cost`).
 * Default 0.75 — cheaper than common open terrain (Grass/Dirt = 1.0).
 */
export function roadMoveCost(
  catalog: ReferenceCatalog | null | undefined,
): number {
  return Math.max(0.01, mapCfgNumber(catalog, 'road_move_cost', null, 0.75))
}

/**
 * Straight-line hex span treated as "more than 1 day's walk" for AI empire
 * spread (Hanger build boost / flight usefulness).
 *
 * Derived from daily MP ÷ typical terrain move_cost (excludes dump-cost 99).
 * Catalog plains-scale costs are often ~1; raw days then exceed map size, so
 * the result is clamped to a usable band around {@link flightSpeed}.
 */
export function empireSpreadHexThreshold(
  catalog: ReferenceCatalog | null | undefined,
): number {
  const dumpCost = 99
  const costs = (catalog?.terrain ?? [])
    .map((row) => row.move_cost)
    .filter(
      (c): c is number =>
        c != null && Number.isFinite(c) && c > 0 && c < dumpCost,
    )
    .sort((a, b) => a - b)
  // Prefer cheaper (common open) terrain; fallback 100 if catalog empty/odd.
  const typical =
    costs.length > 0 ? costs[Math.floor(costs.length * 0.25)]! : 100
  const dailyMp = heroMovementPoints(catalog)
  const raw = Math.floor(dailyMp / Math.max(typical, 1e-9))
  const flightDay = flightSpeed(catalog)
  // At least one flight-day of hexes; cap so tiny maps still get a signal.
  return Math.max(flightDay, Math.min(raw, Math.max(flightDay * 3, 24)))
}

/** True when app_config value is 1 / true / "1". */
export function appConfigFlag(
  catalog: ReferenceCatalog | null | undefined,
  key: string,
  fallback = false,
): boolean {
  const raw = catalog?.app_config.find((row) => row.key === key)?.value
  if (raw == null || raw === '') {
    return fallback
  }
  if (typeof raw === 'boolean') {
    return raw
  }
  const text = String(raw).trim().toLowerCase()
  if (text === '1' || text === 'true' || text === 't' || text === 'yes') {
    return true
  }
  if (text === '0' || text === 'false' || text === 'f' || text === 'no') {
    return false
  }
  const n = Number(raw)
  if (Number.isFinite(n)) {
    return n !== 0
  }
  return fallback
}

/** Show world-map hex outline strokes (`map_config.show_hexes`). */
export function mapShowHexesWorld(
  catalog: ReferenceCatalog | null | undefined,
): boolean {
  return mapCfgFlag(catalog, 'show_hexes', null, false)
}

/** Show battle hex outline strokes (app_config map_show_hexes_battle). */
export function mapShowHexesBattle(
  catalog: ReferenceCatalog | null | undefined,
): boolean {
  return appConfigFlag(catalog, 'map_show_hexes_battle', true)
}

/**
 * World hex radius sampled for battle prop dressing
 * (`app_config.battle_prop_sample_radius`, default 2).
 */
export function battlePropSampleRadiusConfig(
  catalog: ReferenceCatalog | null | undefined,
): number {
  return Math.max(
    0,
    Math.floor(appConfigNumber(catalog, 'battle_prop_sample_radius', 2)),
  )
}

/**
 * Scales world-sampled prop density onto the battlefield
 * (`app_config.battle_prop_density_multiplier`, default 0.33).
 */
export function battlePropDensityMultiplier(
  catalog: ReferenceCatalog | null | undefined,
): number {
  return Math.max(
    0,
    appConfigNumber(catalog, 'battle_prop_density_multiplier', 0.33),
  )
}

/** BR: terrain.image_path textures vs terrain.color flat fills (`map_config.use_images`). */
export function mapUseTerrainImages(
  catalog: ReferenceCatalog | null | undefined,
): boolean {
  return mapCfgFlag(catalog, 'use_images', null, true)
}

export function hexTerrainByName(
  catalog: ReferenceCatalog | null | undefined,
  name: string | null | undefined,
): TerrainRow | null {
  if (!catalog || !name) {
    return null
  }
  const trimmed = name.trim()
  return (
    catalog.terrain.find((row) => row.name === trimmed) ??
    catalog.terrain.find(
      (row) =>
        row.name.replaceAll('_', ' ').toLowerCase() ===
        trimmed.replaceAll('_', ' ').toLowerCase(),
    ) ??
    null
  )
}

export function hexTerrainById(
  catalog: ReferenceCatalog | null | undefined,
  id: number | null | undefined,
): TerrainRow | null {
  if (!catalog || id == null || id <= 0) {
    return null
  }
  return catalog.terrain.find((row) => row.id === id) ?? null
}

/**
 * Buffer terrain required between two chunk terrains, if either row declares one.
 * Returns null when blank (normal 1-hex border) or on conflicting declarations.
 */
export function requiredBufferBetween(
  catalog: ReferenceCatalog | null | undefined,
  a: TerrainRow | null | undefined,
  b: TerrainRow | null | undefined,
): TerrainRow | null {
  if (!catalog || !a || !b || a.id === b.id) {
    return null
  }
  const fromA = a.required_buffer[b.id]
  const fromB = b.required_buffer[a.id]
  if (fromA != null && fromB != null && fromA !== fromB) {
    // Asymmetric matrix entry — do not invent a buffer.
    return null
  }
  const bufferId = fromA ?? fromB
  if (bufferId == null || bufferId <= 0) {
    return null
  }
  return hexTerrainById(catalog, bufferId)
}

/** Dev toggle: always show full enemy inspect stats (independent of Expose). */
export function debugSeeEnemyStats(
  catalog: ReferenceCatalog | null | undefined,
): boolean {
  return appConfigNumber(catalog, 'debug_see_enemy_stats', 0) !== 0
}

/**
 * Post-turn battle log popup seconds.
 * 0 = skip popup; 99 = stay open until dismissed (no auto-advance).
 */
export function combatLogTimerSeconds(
  catalog: ReferenceCatalog | null | undefined,
): number {
  return Math.max(0, Math.floor(appConfigNumber(catalog, 'combat_log_timer', 2)))
}

/**
 * Post-combat results popup seconds.
 * 0 = skip popup; 99 = stay open until dismissed (no auto-advance).
 */
export function combatEndTimerSeconds(
  catalog: ReferenceCatalog | null | undefined,
): number {
  return Math.max(
    0,
    Math.floor(appConfigNumber(catalog, 'combat_end_timer', 99)),
  )
}

/** Catalog convention: always enterable, dumps remaining MP. Not a literal cost. */
export const DUMP_REMAINING_MOVE_COST = 99
