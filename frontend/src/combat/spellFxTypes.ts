export type SpellFxStepKind =
  | 'glow'
  | 'effect'
  | 'ground'
  | 'flight'
  | 'bolt'
  | 'shake'

export type SpellFxFrom = 'hero' | 'sky' | 'enemies_hit'

export type SpellFxWhen = 'cast' | 'trigger' | 'tick'

export type SpellFxTargetSet =
  | 'targets'
  | 'enemies_hit'
  | 'friends_healed'
  | 'healed'
  | 'revived'
  | 'saved'
  | 'summoned'
  | 'placed'
  | 'cleared'
  | 'aim'
  | 'aim_points'
  | 'hero'
  | 'moved_from'
  | 'moved_to'
  | 'trap_hex'

export type SpellFxStep = {
  kind: SpellFxStepKind
  art?: string
  on?: SpellFxTargetSet
  to?: SpellFxTargetSet
  from?: SpellFxFrom
  color?: string
  tint?: 'multiply'
  impact?: string
  when?: SpellFxWhen
  only?: 'condition_applied'
  scale_pct?: number
  stagger_sec?: number
  behind?: boolean
  chain?: boolean
  chain_shrink_pct?: number
  low?: boolean
  reveal_ground?: 'trail'
  sec?: number
  px?: number
}

export type SpellFxSounds = {
  cast?: string | null
  travel?: string | null
  impact?: string | null
}

export type AbilityFx = {
  cue?: string
  cue_color?: string
  steps?: SpellFxStep[]
  sounds?: SpellFxSounds
}

export type SpellFxTargetSnapshot = {
  targets: string[]
  /** One stack id per damage hit, in resolve order (duplicates allowed). */
  damage_hits: string[]
  enemies_hit: string[]
  friends_healed: string[]
  healed: string[]
  revived: string[]
  saved: string[]
  summoned: string[]
  placed: Array<{ q: number; r: number }>
  cleared: Array<{ q: number; r: number }>
  /** Occupancy key → removed blocker stack id (Gift of Gaia rings). */
  cleared_stack_at: Record<string, string>
  aim: { q: number; r: number }
  aim_points: Array<{ q: number; r: number }>
  hero: { q: number; r: number }
  moved_from: Array<{ stackId: string; q: number; r: number }>
  moved_to: Array<{ stackId: string; q: number; r: number }>
  trap_hex: Array<{ q: number; r: number }>
  condition_applied: string[]
}