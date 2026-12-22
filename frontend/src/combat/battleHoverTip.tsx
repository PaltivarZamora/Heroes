import type { CSSProperties, ReactNode } from 'react'
import type { Hero } from '../session/types'
import type { ReferenceCatalog } from '../town/catalog'
import { countHeroHoverTipLines, HeroHoverTipBody } from '../town/heroHoverTip'
import {
  unitBattleHoverContent,
  type UnitHoverTipContent,
} from './inspect'
import { capitalizeTooltipEffectText } from './tooltipEffectText'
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
              {capitalizeTooltipEffectText(row.label)}
            </span>
            {detail ? (
              <span className="combat-battle-hover-value">
                {capitalizeTooltipEffectText(detail)}
              </span>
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

export function UnitHoverTipBody({
  content,
  stack,
  catalog,
  effectColors,
}: {
  content: UnitHoverTipContent
  stack?: CombatStack
  catalog?: ReferenceCatalog
  effectColors?: BattleTipEffectColors
}): ReactNode {
  const effects =
    stack != null && catalog != null && effectColors != null
      ? battleHoverEffectRows(
          stack,
          catalog,
          content.effects,
          effectColors,
        )
      : null

  if (content.scoutLimited) {
    return (
      <div className="combat-battle-hover-tip-inner">
        <div className="combat-battle-hover-title">{content.title}</div>
        {statRow('Qty', content.qty)}
        <div className="combat-battle-hover-scout">
          Cast Expose to reveal stats
        </div>
        {effects}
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
      {content.move ? statRow('Move', content.move) : null}
      {effects}
    </div>
  )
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
  return (
    <UnitHoverTipBody
      content={content}
      stack={stack}
      catalog={catalog}
      effectColors={effectColors}
    />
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
  const statLines = 6 + (content.move ? 1 : 0)
  return {
    lines: statLines + content.effects.length,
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
  return <HeroHoverTipBody catalog={catalog} hero={hero} />
}

export function countHeroBattleHoverTipLines(
  catalog: ReferenceCatalog,
  hero: Hero,
): { lines: number; hasDivider: boolean; passive: string } {
  return countHeroHoverTipLines(catalog, hero)
}