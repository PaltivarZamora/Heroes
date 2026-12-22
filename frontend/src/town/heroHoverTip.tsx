import type { ReactNode } from 'react'
import type { GameSession, Hero } from '../session/types'
import type { ReferenceCatalog } from './catalog'
import { heroEffectiveStatsForHero, heroTypeName } from './catalog'
import {
  formatHeroStatDisplayValue,
  statNameForHeroColumn,
} from './statCatalog'
import { heroPassiveDisplay, heroPassiveLiveLines } from './heroPassiveDisplay'
import { classDisciplines } from './libraryRules'
import {
  disciplineResourceId,
  poolCurrent,
  poolMax,
  resourceLabel,
} from '../combat/heroCast'
import { capitalizeTooltipEffectText } from '../combat/tooltipEffectText'
import { battleTipFontPx } from '../combat/battleTipConfig'

function heroStatRow(label: string, value: string): ReactNode {
  return (
    <div
      key={label}
      className="combat-stack-hover-row combat-battle-hover-stat-row"
    >
      <span className="combat-battle-hover-label">{label}</span>
      <span className="combat-battle-hover-value">{value}</span>
    </div>
  )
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

export function heroPoolSegments(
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

function heroStatPairRow(
  catalog: ReferenceCatalog,
  labelA: Parameters<typeof statNameForHeroColumn>[1],
  labelB: Parameters<typeof statNameForHeroColumn>[1],
  valueA: number,
  valueB: number,
): ReactNode {
  const label = `${statNameForHeroColumn(catalog, labelA)} / ${statNameForHeroColumn(catalog, labelB)}`
  return heroStatRow(
    label,
    `${formatHeroStatDisplayValue(labelA, valueA)} / ${formatHeroStatDisplayValue(labelB, valueB)}`,
  )
}

/** Hero tooltip body — battle layout; optional session adds live passive lines at end. */
export function HeroHoverTipBody({
  catalog,
  hero,
  session,
}: {
  catalog: ReferenceCatalog
  hero: Hero
  session?: GameSession | null
}): ReactNode {
  const className = heroTypeName(catalog, hero.class_id) || '—'
  const level = hero.current_level ?? 1
  const stats = heroEffectiveStatsForHero(catalog, hero)
  const pools = heroPoolSegments(catalog, hero)
  const passive = heroPassiveDisplay(catalog, hero)
  const live =
    session != null
      ? heroPassiveLiveLines(catalog, hero, session).map(capitalizeTooltipEffectText)
      : []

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
      {heroStatPairRow(catalog, 'speed', 'stamina', stats.speed, stats.stamina)}
      {heroStatPairRow(
        catalog,
        'strength',
        'intel',
        stats.strength,
        stats.intel,
      )}
      {heroStatPairRow(
        catalog,
        'defense',
        'resist',
        stats.defense,
        stats.resist,
      )}
      {heroStatPairRow(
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
      {live.map((line, index) => (
        <div key={`${index}:${line}`} className="combat-battle-hover-passive">
          {line}
        </div>
      ))}
    </div>
  )
}

/** Rich hero tooltip for sidebar / town (matches battle unit-tip pattern). */
export function sessionHeroHoverTipBody(
  catalog: ReferenceCatalog,
  hero: Hero,
  session?: GameSession | null,
): ReactNode {
  const fontPx = battleTipFontPx(catalog)
  return (
    <div style={{ fontSize: fontPx, lineHeight: 1.35 }}>
      <HeroHoverTipBody catalog={catalog} hero={hero} session={session} />
    </div>
  )
}

export function countHeroHoverTipLines(
  catalog: ReferenceCatalog,
  hero: Hero,
  session?: GameSession | null,
): { lines: number; hasDivider: boolean; passive: string } {
  const pools = heroPoolSegments(catalog, hero)
  const passive = heroPassiveDisplay(catalog, hero)
  const liveCount =
    session != null ? heroPassiveLiveLines(catalog, hero, session).length : 0
  const lines = 1 + (pools ? 1 : 0) + 4 + liveCount
  return {
    lines,
    hasDivider: Boolean(passive),
    passive,
  }
}