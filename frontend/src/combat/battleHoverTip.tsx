import type { CSSProperties, ReactNode } from 'react'
import type { Hero } from '../session/types'
import type { ReferenceCatalog } from '../town/catalog'
import {
  heroEffectiveStatsForHero,
  heroTypeName,
} from '../town/catalog'
import { statNameForHeroColumn } from '../town/statCatalog'
import { heroPassiveDisplay } from '../town/heroPassiveDisplay'
import { classDisciplines } from '../town/libraryRules'
import {
  disciplineResourceId,
  poolCurrent,
  poolMax,
  resourceLabel,
} from './heroCast'
import {
  unitBattleHoverContent,
} from './inspect'
import { stackEffectToneGood } from './iconLineEffects'
import type { CombatBattle, CombatSide, CombatStack } from './battle'
import type { CombatHeroes } from './attack'

const LINE_HEIGHT = 1.35
const PADDING_Y = 12
const ROW_PAD = 2
const DIVIDER_EXTRA = 9

export type BattleTipEffectColors = {
  good: string
  bad: string
}

function statRow(
  label: string,
  value: string,
): ReactNode {
  return (
    <div key={label} className="combat-stack-hover-row combat-battle-hover-stat-row">
      <span className="combat-battle-hover-label">{label}</span>
      <span className="combat-battle-hover-value">{value}</span>
    </div>
  )
}

function effectDetailRight(value: string): string {
  const trimmed = value.trim()
  if (trimmed.startsWith('(') && trimmed.endsWith(')')) {
    return trimmed.slice(1, -1).trim()
  }
  return trimmed
}

function titleCaseWords(text: string): string {
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ')
}

function heroResourceIds(
  catalog: ReferenceCatalog,
  hero: Hero,
): number[] {
  const ids = new Set<number>()
  for (const row of classDisciplines(catalog, hero.class_id ?? -1)) {
    ids.add(disciplineResourceId(catalog, row.id))
  }
  return [...ids].sort((a, b) => a - b)
}

function heroPoolSegments(
  catalog: ReferenceCatalog,
  hero: Hero,
): string {
  const ids = heroResourceIds(catalog, hero)
  return ids
    .map((resourceId) => {
      const label = resourceLabel(catalog, resourceId)
      const current = poolCurrent(hero, resourceId)
      const max = poolMax(catalog, hero, resourceId)
      return `${label} ${current} / ${max}`
    })
    .join('   ')
}

function statPairRow(
  catalog: ReferenceCatalog,
  labelA: Parameters<typeof statNameForHeroColumn>[1],
  labelB: Parameters<typeof statNameForHeroColumn>[1],
  valueA: number,
  valueB: number,
): ReactNode {
  const label = `${statNameForHeroColumn(catalog, labelA)} / ${statNameForHeroColumn(catalog, labelB)}`
  return statRow(label, `${valueA} / ${valueB}`)
}

function battleHoverEffectRows(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  effects: { label: string; value: string }[],
  effectColors: BattleTipEffectColors,
): ReactNode {
  if (effects.length === 0) {
    return null
  }
  return (
    <>
      <hr className="combat-battle-hover-divider" aria-hidden="true" />
      {effects.map((row) => {
        const good = stackEffectToneGood(stack, catalog, row.label)
        const style: CSSProperties = {
          color: good ? effectColors.good : effectColors.bad,
        }
        const detail = effectDetailRight(row.value)
        return (
          <div
            key={`${row.label}:${row.value}`}
            className="combat-stack-hover-row combat-battle-hover-effect-row"
            style={style}
          >
            <span className="combat-battle-hover-effect-label">
              {titleCaseWords(row.label)}
            </span>
            {detail ? (
              <span className="combat-battle-hover-value">{detail}</span>
            ) : null}
          </div>
        )
      })}
    </>
  )
}

export function estimateBattleHoverTipHeightPx(
  fontPx: number,
  lineCount: number,
  hasDivider = false,
  extraWrapLines = 0,
): number {
  const rowH = fontPx * LINE_HEIGHT + ROW_PAD
  const wrapH = extraWrapLines * fontPx * LINE_HEIGHT
  return (
    PADDING_Y +
    lineCount * rowH +
    (hasDivider ? DIVIDER_EXTRA : 0) +
    wrapH
  )
}

export function estimateHeroBattleHoverPassiveWrapLines(
  fontPx: number,
  passive: string,
  tipWidthPx: number,
): number {
  if (!passive.trim()) {
    return 0
  }
  const prefix = 'Passive: '
  const approxCharPx = fontPx * 0.55
  const charsPerLine = Math.max(
    24,
    Math.floor((tipWidthPx - 16) / approxCharPx),
  )
  const total = prefix.length + passive.length
  return Math.max(1, Math.ceil(total / charsPerLine))
}

export function UnitBattleHoverTipBody({
  stack,
  catalog,
  viewerSide,
  battle,
  heroes,
  effectColors,
}: {
  stack: CombatStack
  catalog: ReferenceCatalog
  viewerSide?: CombatSide | null
  battle?: CombatBattle
  heroes?: CombatHeroes
  effectColors: BattleTipEffectColors
}): ReactNode {
  const content = unitBattleHoverContent(
    stack,
    catalog,
    viewerSide,
    battle,
    heroes,
  )

  if (content.scoutLimited) {
    return (
      <div className="combat-battle-hover-tip-inner">
        <div className="combat-battle-hover-title">{content.title}</div>
        {statRow('Qty', content.qty)}
        <div className="combat-battle-hover-scout">
          Cast Expose to reveal stats
        </div>
        {battleHoverEffectRows(
          stack,
          catalog,
          content.effects,
          effectColors,
        )}
      </div>
    )
  }

  return (
    <div className="combat-battle-hover-tip-inner">
      <div className="combat-battle-hover-title">{content.title}</div>
      {statRow('Qty', content.qty)}
      {statRow('Top HP', content.topHp)}
      {statRow('Speed', content.speed)}
      {statRow('Dmg', content.dmg)}
      {statRow('Defense / Resistance', content.defRes)}
      {battleHoverEffectRows(
        stack,
        catalog,
        content.effects,
        effectColors,
      )}
    </div>
  )
}

export function countUnitBattleHoverTipLines(
  stack: CombatStack,
  catalog: ReferenceCatalog,
  viewerSide?: CombatSide | null,
  battle?: CombatBattle,
  heroes?: CombatHeroes,
): { lines: number; hasDivider: boolean } {
  const content = unitBattleHoverContent(
    stack,
    catalog,
    viewerSide,
    battle,
    heroes,
  )
  if (content.scoutLimited) {
    return {
      lines: 3 + content.effects.length,
      hasDivider: content.effects.length > 0,
    }
  }
  return {
    lines: 6 + content.effects.length,
    hasDivider: content.effects.length > 0,
  }
}

export function HeroBattleHoverTipBody({
  catalog,
  hero,
  effectColors: _effectColors,
}: {
  catalog: ReferenceCatalog
  hero: Hero
  effectColors: BattleTipEffectColors
}): ReactNode {
  void _effectColors
  const className = heroTypeName(catalog, hero.class_id) || '—'
  const level = hero.current_level ?? 1
  const stats = heroEffectiveStatsForHero(catalog, hero)
  const pools = heroPoolSegments(catalog, hero)
  const passive = heroPassiveDisplay(catalog, hero)

  return (
    <div className="combat-battle-hover-tip-inner">
      <div className="combat-battle-hover-title">
        {`${hero.name}   ${className}   Level ${level}`}
      </div>
      {pools ? (
        <div className="combat-stack-hover-row combat-battle-hover-stat-row combat-battle-hover-pools">
          <span className="combat-battle-hover-pools-text">{pools}</span>
        </div>
      ) : null}
      {statPairRow(catalog, 'speed', 'stamina', stats.speed, stats.stamina)}
      {statPairRow(catalog, 'strength', 'intel', stats.strength, stats.intel)}
      {statPairRow(catalog, 'defense', 'resist', stats.defense, stats.resist)}
      {statPairRow(
        catalog,
        'crit_pct',
        'crit_amt',
        stats.crit_pct,
        stats.crit_amt,
      )}
      {passive ? (
        <>
          <hr className="combat-battle-hover-divider" aria-hidden="true" />
          <div className="combat-battle-hover-passive">
            {`Passive: ${passive}`}
          </div>
        </>
      ) : null}
    </div>
  )
}

export function countHeroBattleHoverTipLines(
  catalog: ReferenceCatalog,
  hero: Hero,
): { lines: number; hasDivider: boolean; passive: string } {
  const pools = heroPoolSegments(catalog, hero)
  const passive = heroPassiveDisplay(catalog, hero)
  const lines = 1 + (pools ? 1 : 0) + 4
  return {
    lines,
    hasDivider: Boolean(passive),
    passive,
  }
}