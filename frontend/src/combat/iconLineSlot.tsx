import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { iconLineBadgeBoxStyle } from './CombatStackIconLine'
import {
  iconLineIconDrawPct,
  iconLineUiIconUrl,
  warnIconLineUiIconMissing,
} from './iconLineUiIcons'

const missingIcon = new Set<string>()

function iconFailed(iconKey: string): boolean {
  return missingIcon.has(iconKey)
}

/** Dark pill effect slot with centred UI icon (or two-letter fallback). */
export function IconLineEffectSlot({
  iconKey,
  good,
  slotPx,
  badgeFontPx,
}: {
  iconKey: string
  good: boolean
  slotPx: number
  badgeFontPx: number
}): ReactNode {
  const [broken, setBroken] = useState(() => iconFailed(iconKey))
  useEffect(() => {
    setBroken(iconFailed(iconKey))
  }, [iconKey])
  const url = iconLineUiIconUrl(iconKey)
  const drawPx = slotPx * iconLineIconDrawPct()
  const useFallback = broken
  void good
  const letters = iconKey.trim().slice(0, 2).toUpperCase() || '?'
  const boxStyle: CSSProperties = {
    ...iconLineBadgeBoxStyle(slotPx, badgeFontPx),
    width: slotPx,
    minWidth: slotPx,
    maxWidth: slotPx,
    padding: 0,
    position: 'relative',
    overflow: 'hidden',
  }
  return (
    <span className="combat-icon-line-badge combat-icon-line-effect-slot">
      <span className="combat-icon-line-effect-slot-inner" style={boxStyle}>
        {useFallback ? (
          <span
            className="combat-icon-line-effect-fallback"
            style={{ fontSize: Math.max(7, Math.floor(slotPx * 0.5)) }}
          >
            {letters}
          </span>
        ) : (
          <img
            className="combat-icon-line-effect-icon"
            src={url}
            alt=""
            draggable={false}
            style={{ width: drawPx, height: drawPx }}
            onError={() => {
              if (!missingIcon.has(iconKey)) {
                missingIcon.add(iconKey)
                warnIconLineUiIconMissing(iconKey)
              }
              setBroken(true)
            }}
          />
        )}
      </span>
    </span>
  )
}

/** @deprecated use IconLineEffectSlot */
export function drawIconLineEffectSlot(
  iconKey: string,
  _good: boolean,
  slotPx: number,
  badgeFontPx: number,
): {
  className: string
  style: CSSProperties
  text: string
} {
  void _good
  return {
    className: 'combat-icon-line-effect-slot-legacy',
    style: iconLineBadgeBoxStyle(slotPx, badgeFontPx),
    text: iconKey,
  }
}