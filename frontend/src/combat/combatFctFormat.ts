import type { FctLine, FctLineKind } from './combatDisplayEvent'

const MINUS = '\u2212'

const FCT_LINE_ORDER: FctLineKind[] = [
  'kill',
  'revive',
  'damage',
  'heal',
  'growth',
  'condition_good',
  'condition_bad',
  'buff',
  'debuff',
  'resisted',
  'immune',
]

function fctLineSortKey(kind: FctLineKind): number {
  const idx = FCT_LINE_ORDER.indexOf(kind)
  return idx >= 0 ? idx : FCT_LINE_ORDER.length
}

/** Top-to-bottom within one popup: kills/revives, then dmg/heal/growth, then conditions/stats. */
export function orderFctLines(lines: FctLine[]): FctLine[] {
  return [...lines].sort(
    (a, b) => fctLineSortKey(a.kind) - fctLineSortKey(b.kind),
  )
}

export function formatFctLineText(line: FctLine): string {
  switch (line.kind) {
    case 'kill':
      return String(line.count)
    case 'revive':
      return String(line.count)
    case 'damage':
      return `${MINUS}${line.amount}`
    case 'heal':
      return `+${line.amount}`
    case 'growth':
      return `+${line.amount}`
    case 'condition_good':
    case 'condition_bad':
      return `* ${line.label}`
    case 'buff':
    case 'debuff': {
      if (line.tagOnly === true) {
        return `* ${line.statLabel}`
      }
      const sign = line.delta >= 0 ? '+' : MINUS
      const mag = Math.abs(line.delta)
      const suffix = line.asPercent ? '%' : ''
      return `* ${line.statLabel} ${sign}${mag}${suffix}`
    }
    case 'resisted':
      return `X ${line.label}`
    case 'immune':
      return 'Immune'
    default:
      return ''
  }
}

export function fctLineUsesSkull(line: FctLine): boolean {
  return line.kind === 'kill'
}

export function fctLineUsesCross(line: FctLine): boolean {
  return line.kind === 'revive'
}