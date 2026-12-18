import type { ReactNode } from 'react'
import type { IconLineEffect } from './iconLineEffects'
import { IconLineEffectSlot } from './iconLineSlot'

export type IconLineLead =
  | { kind: 'qty'; text: string }
  | { kind: 'hero-acted'; acted: boolean }

type CombatStackIconLineProps = {
  feetRowWidthPx: number
  slotPx: number
  badgeFontPx: number
  flipX: boolean
  lead: IconLineLead
  effects: IconLineEffect[]
  buffColor: string
  debuffColor: string
}

/** Badge pill drawn height — always icon_line_slot_px. */
export function iconLineBadgeDrawnHeightPx(slotPx: number): number {
  return slotPx
}

function badgeFontSizePx(slotPx: number, badgeFontPx: number): number {
  return Math.min(badgeFontPx, slotPx)
}

function measureBadgeWidthPx(
  text: string,
  slotPx: number,
  badgeFontPx: number,
): number {
  const fontPx = badgeFontSizePx(slotPx, badgeFontPx)
  const padX = 6
  const charW = fontPx * 0.62
  return Math.ceil(padX + text.length * charW)
}

export function iconLineBadgeBoxStyle(slotPx: number, badgeFontPx: number) {
  const fontPx = badgeFontSizePx(slotPx, badgeFontPx)
  return {
    height: slotPx,
    minHeight: slotPx,
    maxHeight: slotPx,
    fontSize: fontPx,
    lineHeight: 1,
    boxSizing: 'border-box' as const,
    display: 'inline-flex' as const,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    padding: '0 3px',
  }
}

/** Qty badge height; hero ✓/✕ uses the same height with a square width. */
export function iconLineSquareBadgeStyle(
  slotPx: number,
  badgeFontPx: number,
) {
  return {
    ...iconLineBadgeBoxStyle(slotPx, badgeFontPx),
    width: slotPx,
    minWidth: slotPx,
    maxWidth: slotPx,
    padding: 0,
  }
}

export function CombatStackIconLine({
  feetRowWidthPx,
  slotPx,
  badgeFontPx,
  flipX,
  lead,
  effects,
  buffColor,
  debuffColor,
}: CombatStackIconLineProps) {
  void buffColor
  void debuffColor
  const budget = Math.max(0, Math.floor(feetRowWidthPx))
  const items: ReactNode[] = []
  let used = 0

  const pushLead = () => {
    if (lead.kind === 'qty') {
      const w = measureBadgeWidthPx(lead.text, slotPx, badgeFontPx)
      if (used + w > budget) {
        return false
      }
      used += w
      items.push(
        <span
          key="qty"
          className="combat-icon-line-badge"
          style={iconLineBadgeBoxStyle(slotPx, badgeFontPx)}
        >
          {lead.text}
        </span>,
      )
      return true
    }
    return false
  }

  if (!pushLead()) {
    return (
      <div
        className="combat-icon-line"
        data-flip={flipX ? 'true' : 'false'}
        aria-hidden="true"
      />
    )
  }

  for (const row of effects) {
    if (used + slotPx > budget) {
      break
    }
    used += slotPx
    items.push(
      <IconLineEffectSlot
        key={row.iconKey}
        iconKey={row.iconKey}
        good={row.good}
        slotPx={slotPx}
        badgeFontPx={badgeFontPx}
      />,
    )
  }

  return (
    <div
      className="combat-icon-line"
      data-flip={flipX ? 'true' : 'false'}
      style={{ height: slotPx }}
      aria-hidden="true"
    >
      {items}
    </div>
  )
}

/** Hero ✓/✕ — dark square pill (qty badge chrome), glyph green / red only. */
export function CombatHeroActedMarker({
  acted,
  slotPx,
  badgeFontPx,
}: {
  acted: boolean
  slotPx: number
  badgeFontPx: number
}) {
  return (
    <span
      className={
        acted
          ? 'combat-battle-hero-acted-marker combat-icon-line-badge combat-battle-hero-acted-marker--acted'
          : 'combat-battle-hero-acted-marker combat-icon-line-badge combat-battle-hero-acted-marker--ready'
      }
      style={iconLineSquareBadgeStyle(slotPx, badgeFontPx)}
      aria-label={acted ? 'Has acted' : 'Has not acted'}
    >
      {acted ? '✕' : '✓'}
    </span>
  )
}