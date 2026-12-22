import { useEffect, useRef } from 'react'
import type { ReferenceCatalog } from '../town/catalog'
import type { CombatStack, CombatTombstone } from './battle'
import type { CombatDisplayEvent } from './combatDisplayEvent'
import { flattenBundleBadgeUpdates } from './combatDisplayEvent'
import type { HitDisplayBundle } from './combatDisplayEvent'
import type { CombatFctConfig } from './combatFctConfig'
import { combatFctConfig } from './combatFctConfig'
import {
  formatFctLineText,
  fctLineUsesCross,
  fctLineUsesSkull,
  orderFctLines,
} from './combatFctFormat'
import {
  fctAnchorForStack,
  resolveCombatStackForFctPlacement,
} from './combatFctPlacement'
import type { FctLine } from './combatDisplayEvent'

type ActiveLine = {
  id: number
  stackId: string
  text: string
  color: string
  icon: 'skull' | 'cross' | null
  iconColor: string
  anchorX: number
  anchorY: number
  justify: 'left' | 'right'
  bornMs: number
}

export type CombatFctSink = {
  emitBundle: (
    bundle: HitDisplayBundle,
    stacks: CombatStack[],
    tombstones?: CombatTombstone[],
    beforeStacks?: Map<string, CombatStack>,
  ) => void
  emitEvents: (
    events: CombatDisplayEvent[],
    stacks: CombatStack[],
    tombstones?: CombatTombstone[],
    beforeStacks?: Map<string, CombatStack>,
  ) => void
  clear: () => void
  _registerContainer?: (el: HTMLDivElement | null) => void
  _tick?: (nowMs: number) => void
  /** BR S13-93 temporary. */
  _leakCounts?: () => { lines: number; dom: number; columns: number }
}

type ColumnState = {
  lines: ActiveLine[]
  /** Accumulated upward drift (px); increases over time so lines rise. */
  risePx: number
}

function lineHeightPx(fontPx: number): number {
  return Math.round(fontPx * 1.15)
}

function filterLines(
  lines: FctLine[],
  config: CombatFctConfig,
): { text: string; color: string; icon: 'skull' | 'cross' | null }[] {
  const out: { text: string; color: string; icon: 'skull' | 'cross' | null }[] =
    []
  for (const line of lines) {
    const type = config.types[line.kind]
    if (!type?.enabled) {
      continue
    }
    const text = formatFctLineText(line)
    if (!text) {
      continue
    }
    out.push({
      text,
      color: type.color,
      icon: fctLineUsesSkull(line)
        ? 'skull'
        : fctLineUsesCross(line)
          ? 'cross'
          : null,
    })
  }
  return out
}

export function createCombatFctSink(opts: {
  catalog: ReferenceCatalog
  config: CombatFctConfig | null
  enabled: boolean
  anchors: { q: number; r: number; x: number; y: number }[]
  hexPx: number
  playableKeys: Set<string>
  stacksForPlacement: () => CombatStack[]
  tombsForPlacement: () => CombatTombstone[]
  onBadgeQty?: (updates: Record<string, number>) => void
  paintNowMs: () => number
}): CombatFctSink | null {
  if (!opts.config || !opts.enabled) {
    return {
      emitBundle: (bundle, _stacks) => {
        opts.onBadgeQty?.(flattenBundleBadgeUpdates(bundle))
      },
      emitEvents: (events, _stacks) => {
        const map: Record<string, number> = {}
        for (const ev of events) {
          map[ev.stackId] = ev.badgeQty
        }
        opts.onBadgeQty?.(map)
      },
      clear: () => {},
      _leakCounts: () => ({ lines: 0, dom: 0, columns: 0 }),
    }
  }
  const config = opts.config
  const columns = new Map<string, ColumnState>()
  let seq = 0
  const domLines = new Map<
    number,
    { el: HTMLDivElement; iconEl: HTMLImageElement | null }
  >()
  let container: HTMLDivElement | null = null
  let lastTickMs: number | null = null

  const ensureContainer = (): HTMLDivElement | null => {
    return container
  }

  const registerContainer = (el: HTMLDivElement | null) => {
    container = el
  }

  const pushPopup = (
    stack: CombatStack,
    event: CombatDisplayEvent,
  ) => {
    const rows = filterLines(orderFctLines(event.lines), config)
    if (rows.length === 0) {
      return
    }
    const anchor = fctAnchorForStack(
      stack,
      opts.catalog,
      opts.anchors,
      opts.hexPx,
      opts.playableKeys,
    )
    if (!anchor) {
      return
    }
    let col = columns.get(stack.id)
    if (!col) {
      col = { lines: [], risePx: 0 }
      columns.set(stack.id, col)
    }
    const born = opts.paintNowMs()
    for (const row of rows) {
      seq += 1
      col.lines.push({
        id: seq,
        stackId: stack.id,
        text: row.text,
        color: row.color,
        icon: row.icon,
        iconColor: row.color,
        anchorX: anchor.anchorX,
        anchorY: anchor.anchorY,
        justify: anchor.justify,
        bornMs: born,
      })
    }
    let trimGuard = col.lines.length
    while (
      col.lines.length > config.maxLines &&
      trimGuard > 0
    ) {
      trimGuard -= 1
      const drop = col.lines.shift()
      if (!drop) {
        break
      }
      const dom = domLines.get(drop.id)
      dom?.el.remove()
      domLines.delete(drop.id)
    }
  }

  const stackForPopup = (
    stackId: string,
    placementStacks: CombatStack[],
    tombstones: CombatTombstone[],
    beforeStacks?: Map<string, CombatStack>,
  ): CombatStack | null =>
    resolveCombatStackForFctPlacement(
      stackId,
      placementStacks,
      opts.stacksForPlacement(),
      tombstones.length > 0 ? tombstones : opts.tombsForPlacement(),
      opts.catalog,
      beforeStacks,
    )

  return {
    emitBundle: (bundle, stacks, tombstones = [], beforeStacks) => {
      opts.onBadgeQty?.(flattenBundleBadgeUpdates(bundle))
      for (const ev of bundle.events) {
        const stack = stackForPopup(
          ev.stackId,
          stacks,
          tombstones,
          beforeStacks,
        )
        if (stack) {
          pushPopup(stack, ev)
        }
      }
    },
    emitEvents: (events, stacks, tombstones = [], beforeStacks) => {
      const map: Record<string, number> = {}
      for (const ev of events) {
        map[ev.stackId] = ev.badgeQty
        const stack = stackForPopup(
          ev.stackId,
          stacks,
          tombstones,
          beforeStacks,
        )
        if (stack) {
          pushPopup(stack, ev)
        }
      }
      opts.onBadgeQty?.(map)
    },
    clear: () => {
      columns.clear()
      for (const row of domLines.values()) {
        row.el.remove()
      }
      domLines.clear()
      lastTickMs = null
    },
    _registerContainer: registerContainer,
    _leakCounts: () => {
      let lines = 0
      for (const col of columns.values()) {
        lines += col.lines.length
      }
      return { lines, dom: domLines.size, columns: columns.size }
    },
    _tick: (nowMs: number) => {
      const root = ensureContainer()
      if (!root) {
        return
      }
      if (!Number.isFinite(nowMs)) {
        return
      }
      const deltaMs =
        lastTickMs == null ? 0 : Math.max(0, nowMs - lastTickMs)
      lastTickMs = nowMs
      const risePxPerMs = (config.riseHexPerSec * opts.hexPx) / 1000
      const riseStep =
        Number.isFinite(risePxPerMs) && Number.isFinite(deltaMs)
          ? risePxPerMs * deltaMs
          : 0
      const lh = Math.max(1, lineHeightPx(config.fontPx))
      const maxRisePx = Math.max(
        1,
        (config.lifeSec + 1) * config.riseHexPerSec * opts.hexPx * 2,
      )
      for (const col of columns.values()) {
        if (col.lines.length === 0) {
          col.risePx = 0
          continue
        }
        if (riseStep > 0) {
          const next = col.risePx + riseStep
          col.risePx = Number.isFinite(next)
            ? Math.min(next, maxRisePx)
            : 0
        }
        for (let i = col.lines.length - 1; i >= 0; i -= 1) {
          const line = col.lines[i]
          if (!line) {
            col.lines.splice(i, 1)
            continue
          }
          const ageSec = (nowMs - line.bornMs) / 1000
          if (!Number.isFinite(ageSec) || ageSec > config.lifeSec) {
            const dom = domLines.get(line.id)
            dom?.el.remove()
            domLines.delete(line.id)
            col.lines.splice(i, 1)
          }
        }
        const n = col.lines.length
        if (n === 0) {
          col.risePx = 0
          continue
        }
        const risePx = Number.isFinite(col.risePx) ? col.risePx : 0
        for (let i = 0; i < n; i += 1) {
          const line = col.lines[i]
          if (!line) {
            continue
          }
          const ageSec = (nowMs - line.bornMs) / 1000
          let alpha = 1
          if (
            Number.isFinite(ageSec) &&
            config.fadeSec > 0 &&
            ageSec > config.lifeSec - config.fadeSec
          ) {
            alpha =
              (config.lifeSec - ageSec) / Math.max(0.001, config.fadeSec)
          }
          let row = domLines.get(line.id)
          let el = row?.el
          let iconEl = row?.iconEl ?? null
          if (!el || !el.isConnected) {
            if (el) {
              el.remove()
            }
            el = document.createElement('div')
            el.className = 'combat-fct-line'
            el.style.fontSize = `${config.fontPx}px`
            el.style.setProperty('--fct-outline-width', `${config.outlinePx}px`)
            el.style.setProperty('--fct-outline-color', config.outlineColor)
            if (line.icon) {
              iconEl = document.createElement('img')
              iconEl.className = 'combat-fct-line-icon'
              iconEl.alt = ''
              iconEl.src =
                line.icon === 'skull'
                  ? '/assets/ui/FCT_Skull.png'
                  : '/assets/ui/FCT_Cross.png'
              iconEl.draggable = false
              el.appendChild(iconEl)
              const span = document.createElement('span')
              span.className = 'combat-fct-line-text'
              el.appendChild(span)
            } else {
              el.classList.add('combat-fct-line-text-only')
            }
            root.appendChild(el)
            domLines.set(line.id, { el, iconEl })
          }
          const textSpan =
            line.icon != null
              ? (el.querySelector('.combat-fct-line-text') as HTMLSpanElement)
              : el
          if (textSpan) {
            textSpan.textContent = line.text
            textSpan.style.color = line.color
          }
          if (iconEl) {
            iconEl.style.width = `${config.fontPx}px`
            iconEl.style.height = `${config.fontPx}px`
          }
          const stackFromBottom = (n - 1 - i) * lh
          const topY = line.anchorY - risePx - stackFromBottom - lh
          const topSafe = Number.isFinite(topY) ? topY : line.anchorY - lh
          el.style.top = `${topSafe}px`
          if (line.justify === 'left') {
            el.style.left = `${line.anchorX}px`
            el.style.right = 'auto'
            el.style.textAlign = 'left'
          } else {
            el.style.left = 'auto'
            el.style.right = `${Math.max(0, root.clientWidth - line.anchorX)}px`
            el.style.textAlign = 'right'
          }
          el.style.opacity = String(Math.max(0, Math.min(1, alpha)))
        }
      }
    },
  }
}

type LayerProps = {
  sink: CombatFctSink | null
}

export function CombatFctLayer({ sink }: LayerProps) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current
    const s = sink as CombatFctSink & {
      _registerContainer?: (el: HTMLDivElement | null) => void
    }
    s?._registerContainer?.(el)
    return () => s?._registerContainer?.(null)
  }, [sink])
  return <div ref={ref} className="combat-fct-layer" aria-hidden="true" />
}

export function loadCombatFctConfig(
  catalog: ReferenceCatalog,
): CombatFctConfig | null {
  return combatFctConfig(catalog)
}