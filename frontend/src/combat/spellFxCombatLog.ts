import { appendBattleAnimCombatLog } from './battleAnimLogBridge'
import type { ReferenceCatalog } from '../town/catalog'
import { combatStackDisplayName, type CombatStack } from './battle'
import {
  combatVisibleFieldRect,
  type CombatVisibleFieldRect,
} from './combatFieldViewport'

export function spellFxUnitLabel(
  catalog: ReferenceCatalog,
  stackId: string | undefined,
  stacks: CombatStack[],
): string {
  if (!stackId) {
    return 'hex'
  }
  const row = stacks.find((s) => s.id === stackId)
  if (!row) {
    return stackId
  }
  return combatStackDisplayName(catalog, row)
}

export function spellFxLogCue(spellName: string, art: string): void {
  appendBattleAnimCombatLog(`Spell fx: ${spellName} cue ${art}`)
}

export function spellFxLogStepResolved(
  spellName: string,
  stepIndex: number,
  kind: string,
  art: string,
  setName: string,
  targetCount: number,
): void {
  appendBattleAnimCombatLog(
    `Spell fx: ${spellName} step ${stepIndex} ${kind} ${art} on ${setName}: ${targetCount} targets`,
  )
}

export type SpellFxDrawReport = {
  x: number
  y: number
  widthPx: number
  heightPx: number
}

export type SpellFxVisibilityCtx = {
  overlaysPainted: boolean
  fieldWidth: number
  fieldHeight: number
  visibleFieldRect: CombatVisibleFieldRect
}

export function assessSpellFxDrawVisibility(
  draw: SpellFxDrawReport,
  ctx: SpellFxVisibilityCtx,
): { ok: true } | { ok: false; reason: string } {
  const w = draw.widthPx
  const h = draw.heightPx
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    return { ok: false, reason: 'zero or invalid drawn size' }
  }
  if (Math.min(w, h) < 8) {
    return {
      ok: false,
      reason: `drawn ${Math.round(w)}×${Math.round(h)} px (under 8 px)`,
    }
  }
  if (!ctx.overlaysPainted) {
    return { ok: false, reason: 'battlefield overlays not painted' }
  }
  const pad = Math.max(w, h) * 0.5
  const { left, top, right, bottom } = ctx.visibleFieldRect
  if (
    draw.x < left - pad ||
    draw.x > right + pad ||
    draw.y < top - pad ||
    draw.y > bottom + pad
  ) {
    return { ok: false, reason: 'off visible battle view' }
  }
  return { ok: true }
}

export function spellFxLogShown(
  spellName: string,
  art: string,
  unitLabel: string,
  durationMs: number,
  draw?: SpellFxDrawReport,
  visibility?: SpellFxVisibilityCtx,
): void {
  const sizePos =
    draw != null
      ? ` at (${Math.round(draw.x)}, ${Math.round(draw.y)}) ${Math.round(draw.widthPx)}×${Math.round(draw.heightPx)} px`
      : ''
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    appendBattleAnimCombatLog(
      `Spell fx: ${spellName} ${art} NOT VISIBLE — 0 ms on ${unitLabel}${sizePos}`,
    )
    return
  }
  if (draw && visibility) {
    const vis = assessSpellFxDrawVisibility(draw, visibility)
    if (!vis.ok) {
      appendBattleAnimCombatLog(
        `Spell fx: ${spellName} ${art} NOT VISIBLE — ${vis.reason} on ${unitLabel}, ${Math.round(durationMs)} ms${sizePos}`,
      )
      return
    }
  }
  appendBattleAnimCombatLog(
    `Spell fx: ${spellName} ${art} shown on ${unitLabel}, ${Math.round(durationMs)} ms${sizePos}`,
  )
}

export function spellFxLogEnded(
  spellName: string,
  art: string,
  unitLabel: string,
): void {
  appendBattleAnimCombatLog(
    `Spell fx: ${spellName} ${art} ended on ${unitLabel}`,
  )
}

export function spellFxLogBoltShown(
  spellName: string,
  art: string,
  fromLabel: string,
  toLabel: string,
  durationMs: number,
  draw: SpellFxDrawReport,
  visibility?: SpellFxVisibilityCtx,
): void {
  const hop = `${fromLabel} → ${toLabel}`
  const size = `${Math.round(draw.widthPx)}×${Math.round(draw.heightPx)} px`
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    appendBattleAnimCombatLog(
      `Spell fx: ${spellName} ${art} NOT VISIBLE — 0 ms ${hop}, ${size}`,
    )
    return
  }
  if (visibility) {
    const vis = assessSpellFxDrawVisibility(draw, visibility)
    if (!vis.ok) {
      appendBattleAnimCombatLog(
        `Spell fx: ${spellName} ${art} NOT VISIBLE — ${vis.reason} ${hop}, ${Math.round(durationMs)} ms, ${size}`,
      )
      return
    }
  }
  appendBattleAnimCombatLog(
    `Spell fx: ${spellName} ${art} shown ${hop}, ${Math.round(durationMs)} ms, ${size}`,
  )
}

export function spellFxLogBoltEnded(
  spellName: string,
  art: string,
  fromLabel: string,
  toLabel: string,
): void {
  appendBattleAnimCombatLog(
    `Spell fx: ${spellName} ${art} ended ${fromLabel} → ${toLabel}`,
  )
}

export function spellFxLogSkipped(
  spellName: string,
  art: string,
  unitLabel: string,
  reason: string,
): void {
  appendBattleAnimCombatLog(
    `Spell fx: ${spellName} ${art} skipped / removed early on ${unitLabel} — ${reason}`,
  )
}

export function spellFxLogSound(
  spellName: string,
  slot: string,
  file: string,
  played: boolean,
): void {
  appendBattleAnimCombatLog(
    `Spell fx: ${spellName} sound ${slot} ${file} ${played ? 'played' : 'missing'}`,
  )
}

export function scheduleSpellFxEndLog(opts: {
  spellName: string
  art: string
  unitLabel: string
  durationMs: number
  isCancelled?: () => boolean
}): void {
  const endAt = performance.now() + opts.durationMs
  void (async () => {
    const wait = Math.max(0, endAt - performance.now())
    if (wait > 0) {
      await new Promise((resolve) => setTimeout(resolve, wait))
    }
    if (opts.isCancelled?.()) {
      spellFxLogSkipped(opts.spellName, opts.art, opts.unitLabel, 'cancelled')
      return
    }
    spellFxLogEnded(opts.spellName, opts.art, opts.unitLabel)
  })()
}

export function spellFxVisibilityCtxFromField(
  overlaysPainted: boolean,
  fieldWidth: number,
  fieldHeight: number,
  bodyClientWidth: number,
  bodyClientHeight: number,
  fieldScale: number,
): SpellFxVisibilityCtx {
  return {
    overlaysPainted,
    fieldWidth,
    fieldHeight,
    visibleFieldRect: combatVisibleFieldRect(
      bodyClientWidth,
      bodyClientHeight,
      fieldWidth,
      fieldHeight,
      fieldScale,
    ),
  }
}