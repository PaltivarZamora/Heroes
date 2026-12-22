import {
  animConfigHexColor,
  animConfigRaw,
  nonNegativeAnimConfig,
  positiveAnimConfig,
} from '../config/animConfig'
import type { ReferenceCatalog } from '../town/catalog'
import { logConfigOnce } from '../session/configLog'
import type { FctLineKind } from './combatDisplayEvent'

export type FctTypeConfig = {
  enabled: boolean
  color: string
}

export type CombatFctConfig = {
  fontPx: number
  outlinePx: number
  outlineColor: string
  lifeSec: number
  riseHexPerSec: number
  fadeSec: number
  maxLines: number
  types: Record<FctLineKind, FctTypeConfig>
}

const TYPE_KEYS: Record<FctLineKind, string> = {
  kill: 'fct_kill',
  revive: 'fct_revive',
  damage: 'fct_damage',
  heal: 'fct_heal',
  growth: 'fct_growth',
  condition_good: 'fct_condition_good',
  condition_bad: 'fct_condition_bad',
  debuff: 'fct_debuff',
  buff: 'fct_buff',
  resisted: 'fct_resisted',
  immune: 'fct_immune',
}

function parseTypeValue(
  catalog: ReferenceCatalog,
  key: string,
): FctTypeConfig | null {
  const raw = animConfigRaw(catalog, key)?.trim()
  if (!raw) {
    logConfigOnce(`fct-missing-${key}`, `[anim_config] ${key} missing or unreadable — FCT type off.`)
    return null
  }
  const comma = raw.indexOf(',')
  if (comma < 0) {
    logConfigOnce(`fct-bad-${key}`, `[anim_config] ${key} missing or unreadable — FCT type off.`)
    return null
  }
  const mode = raw.slice(0, comma).trim().toLowerCase()
  const colorRaw = raw.slice(comma + 1).trim()
  let hex: string | null = null
  if (/^#[0-9A-Fa-f]{6}$/.test(colorRaw)) {
    hex = colorRaw
  } else if (/^#[0-9A-Fa-f]{3}$/.test(colorRaw)) {
    const r = colorRaw[1]!
    const g = colorRaw[2]!
    const b = colorRaw[3]!
    hex = `#${r}${r}${g}${g}${b}${b}`
  }
  if (!hex) {
    logConfigOnce(`fct-color-${key}`, `[anim_config] ${key} missing or unreadable — FCT type off.`)
    return null
  }
  return { enabled: mode === 'on', color: hex }
}

export function combatFctConfig(
  catalog: ReferenceCatalog,
): CombatFctConfig | null {
  const fontPx = positiveAnimConfig(catalog, 'fct_font_px')
  const outlinePx = nonNegativeAnimConfig(catalog, 'fct_outline_px')
  const outlineColor = animConfigHexColor(catalog, 'fct_outline_color')
  const lifeSec = positiveAnimConfig(catalog, 'fct_life_sec')
  const riseHexPerSec = positiveAnimConfig(catalog, 'fct_rise_hex_per_sec')
  const fadeSec = nonNegativeAnimConfig(catalog, 'fct_fade_sec')
  const maxLines = positiveAnimConfig(catalog, 'fct_max_lines')
  if (
    fontPx == null ||
    outlinePx == null ||
    !outlineColor ||
    lifeSec == null ||
    riseHexPerSec == null ||
    fadeSec == null ||
    maxLines == null
  ) {
    logConfigOnce(
      'fct-core-missing',
      '[anim_config] FCT core keys missing or invalid — combat text disabled.',
    )
    return null
  }
  const types = {} as Record<FctLineKind, FctTypeConfig>
  for (const kind of Object.keys(TYPE_KEYS) as FctLineKind[]) {
    const parsed = parseTypeValue(catalog, TYPE_KEYS[kind]!)
    if (kind === 'immune') {
      types[kind] = parsed ?? { enabled: true, color: '#9ca3af' }
      continue
    }
    if (!parsed) {
      types[kind] = { enabled: false, color: '#ffffff' }
    } else {
      types[kind] = parsed
    }
  }
  return {
    fontPx,
    outlinePx,
    outlineColor,
    lifeSec,
    riseHexPerSec,
    fadeSec,
    maxLines,
    types,
  }
}