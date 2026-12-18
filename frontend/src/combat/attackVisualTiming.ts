import type { Axial } from '../hex/hero'
import { hexDistance } from '../hex/pathfinding'
import type {
  AttackShapeKind,
  ProjectileRow,
  ReferenceCatalog,
  UnitRow,
} from '../town/catalog'
import { unitAttackShape, unitById } from '../town/catalog'
import { basicPartnerForAdvanced } from '../town/unitUpgrade'
import { parseFootprint, footprintExtent } from './footprint'
import {
  actionOriginFootprintHex,
  closestHexOnTargetFootprint,
} from './actionOrigin'
import type { CombatStack } from './battle'
import { appendBattleAnimCombatLog } from './battleAnimLogBridge'
import { computeProjectileFlightStart, unitProjectileRow } from './battleProjectile'
import type { BattleAnimSettings } from './battleAnimConfig'
import type { BattleUnitSheetSet } from './battleUnitSheet'
import type { StackBattleVisual } from './combatUnitAnimVisual'
import { unitDrawnBox } from './unitDrawnBox'
const SHAPE_VISUAL_SHAPES: ReadonlySet<AttackShapeKind> = new Set([
  'breath',
  'pulse',
  'aoe',
  'cleave',
])

const warnedMismatch = new Set<string>()
const warnedChargeLineProjectile = new Set<number>()

function chargeLineProjectileId(
  catalog: ReferenceCatalog,
  unit: UnitRow,
): number | null {
  let projectileId = unit.projectile_id
  if (projectileId == null || projectileId <= 0) {
    const partner = basicPartnerForAdvanced(catalog, unit)
    projectileId = partner?.projectile_id ?? null
  }
  if (projectileId == null || projectileId <= 0) {
    return null
  }
  return projectileId
}

export function warnChargeLineProjectileIgnored(
  catalog: ReferenceCatalog,
  unit: UnitRow | null | undefined,
): void {
  if (!unit || warnedChargeLineProjectile.has(unit.id)) {
    return
  }
  const projectileId = chargeLineProjectileId(catalog, unit)
  if (projectileId == null) {
    return
  }
  warnedChargeLineProjectile.add(unit.id)
  appendBattleAnimCombatLog(
    `[Dev] ${unit.name}: projectile_id ${projectileId} ignored for charge_line (unit travels; no projectile visual).`,
  )
}

export function normalizeProjectileKind(
  row: ProjectileRow,
): 'flight' | 'shape' | 'reach' {
  const k = (row.kind ?? 'flight').trim().toLowerCase()
  if (k === 'shape') {
    return 'shape'
  }
  if (k === 'reach') {
    return 'reach'
  }
  return 'flight'
}

export function projectileRowFitsAttack(
  row: ProjectileRow,
  attackShape: AttackShapeKind,
  maxRange: number,
  unit: UnitRow | null | undefined,
): boolean {
  if (attackShape === 'charge_line') {
    return false
  }
  const kind = normalizeProjectileKind(row)
  if (kind === 'reach') {
    if ((unit?.min_range ?? 0) >= 1) {
      return false
    }
    return attackShape === 'single'
  }
  if (kind === 'shape') {
    if (!SHAPE_VISUAL_SHAPES.has(attackShape)) {
      return false
    }
    if (attackShape === 'aoe' && maxRange > 1) {
      return false
    }
    return true
  }
  if (attackShape === 'chain') {
    return true
  }
  if (attackShape === 'beam') {
    return true
  }
  if (attackShape === 'aoe' && maxRange > 1) {
    return true
  }
  const ranged = (unit?.min_range ?? 0) >= 1
  if (ranged && (attackShape === 'single' || attackShape === 'cleave')) {
    return true
  }
  if (maxRange > 1) {
    return !SHAPE_VISUAL_SHAPES.has(attackShape)
  }
  return false
}

export function warnProjectileRowMismatch(
  unit: UnitRow,
  row: ProjectileRow,
  attackShape: AttackShapeKind,
): void {
  const key = `${unit.id}:${row.id}:${row.kind}:${attackShape}`
  if (warnedMismatch.has(key)) {
    return
  }
  warnedMismatch.add(key)
  appendBattleAnimCombatLog(
    `Projectile '${row.name}' kind '${row.kind}' does not match ${unit.name} attack shape '${attackShape}' — no extra visual.`,
  )
}

/** Row after kind/shape validation; null when mismatch or missing. */
export function effectiveProjectileRow(
  catalog: ReferenceCatalog,
  unitId: number,
  attackShape: AttackShapeKind,
  maxRange: number,
): ProjectileRow | null {
  const unit = unitById(catalog, unitId)
  if (attackShape === 'charge_line') {
    warnChargeLineProjectileIgnored(catalog, unit)
    return null
  }
  const row = unitProjectileRow(catalog, unitId)
  if (!row) {
    return null
  }
  if (!projectileRowFitsAttack(row, attackShape, maxRange, unit)) {
    if (unit) {
      warnProjectileRowMismatch(unit, row, attackShape)
    }
    return null
  }
  return row
}

/** Closest-footprint hex distance origin → aim (same as attack commit). */
export function reachEffectOriginToAimDistance(
  striker: CombatStack,
  target: CombatStack,
  catalog: ReferenceCatalog,
): number {
  const aimHex = closestHexOnTargetFootprint(striker, target, catalog)
  const origin = actionOriginFootprintHex(
    { q: striker.q, r: striker.r },
    striker,
    catalog,
    aimHex,
  )
  return hexDistance(origin, aimHex)
}

export function usesReachVisual(
  row: ProjectileRow | null,
  unit: UnitRow | null | undefined,
  attackShape: AttackShapeKind,
): boolean {
  return (
    row != null &&
    unit != null &&
    normalizeProjectileKind(row) === 'reach' &&
    (unit.min_range ?? 0) < 1 &&
    attackShape === 'single'
  )
}

export function attackShapeAreaMaxSpan(
  unit: UnitRow,
  attackShape: AttackShapeKind,
): number {
  const spec = unitAttackShape(unit)
  const fp = footprintExtent(parseFootprint(unit.footprint))
  const body = Math.max(fp.cols, fp.rows)
  switch (attackShape) {
    case 'pulse':
      return body + Math.max(1, spec.radius ?? 1) * 2
    case 'aoe':
      return Math.max(1, spec.radius ?? 1) * 2 + 1
    case 'breath':
      return body + Math.max(1, spec.rows ?? 1) + 2
    case 'cleave':
      return body + 2
    default:
      return body
  }
}

/** Uniform scale: this unit's area ÷ Basic partner's (1 when no partner). */
export function shapeVisualPartnerScale(
  catalog: ReferenceCatalog,
  unit: UnitRow,
  attackShape: AttackShapeKind,
): number {
  const selfSpan = attackShapeAreaMaxSpan(unit, attackShape)
  const partner = basicPartnerForAdvanced(catalog, unit)
  if (!partner) {
    return 1
  }
  const partnerSpan = attackShapeAreaMaxSpan(partner, attackShape)
  return selfSpan / Math.max(1, partnerSpan)
}

export function shapeVisualBoxPx(
  catalog: ReferenceCatalog,
  unit: UnitRow,
  attackShape: AttackShapeKind,
  hexPx: number,
): { width: number; height: number } {
  const partner = basicPartnerForAdvanced(catalog, unit)
  const selfSpan = attackShapeAreaMaxSpan(unit, attackShape)
  const partnerSpan = partner
    ? attackShapeAreaMaxSpan(partner, attackShape)
    : selfSpan
  const scale = partner ? selfSpan / Math.max(1, partnerSpan) : 1
  const side = Math.max(partnerSpan, 1) * hexPx * scale
  return { width: side, height: side }
}

type HexAnchor = { q: number; r: number; x: number; y: number }

function hexCenter(
  anchors: HexAnchor[],
  q: number,
  r: number,
): { x: number; y: number } | null {
  return anchors.find((row) => row.q === q && row.r === r) ?? null
}

export function shapeVisualPlacement(opts: {
  mode: 'breath' | 'cleave' | 'pulse' | 'aoe'
  striker: CombatStack
  primaryTarget: CombatStack | null
  aimHex: Axial
  catalog: ReferenceCatalog
  anchors: HexAnchor[]
  hexPx: number
  footOffsetPct: number
  settings: BattleAnimSettings
  unitSheets: Map<number, BattleUnitSheetSet | null>
  polymorphBattleSheet?: BattleUnitSheetSet | null
  stackVisual?: StackBattleVisual
  paintNowMs?: number
  projectileRow?: ProjectileRow | null
}): {
  x: number
  y: number
  angleDeg: number
  flipY: boolean
  rotate: boolean
} {
  const strikerAnchor = opts.anchors.find(
    (row) => row.q === opts.striker.q && row.r === opts.striker.r,
  )
  if (opts.mode === 'pulse' && strikerAnchor) {
    const drawn = unitDrawnBox({
      stack: opts.striker,
      anchor: strikerAnchor,
      catalog: opts.catalog,
      hexPx: opts.hexPx,
      footOffsetPct: opts.footOffsetPct,
      settings: opts.settings,
      unitSheets: opts.unitSheets,
      polymorphBattleSheet: opts.polymorphBattleSheet,
      visual: opts.stackVisual,
      nowMs: opts.paintNowMs,
    })
    return {
      x: drawn.footX,
      y: drawn.footY - drawn.height * 0.35,
      angleDeg: 0,
      flipY: false,
      rotate: false,
    }
  }
  if (opts.mode === 'aoe') {
    const c = hexCenter(opts.anchors, opts.aimHex.q, opts.aimHex.r)
    return {
      x: c?.x ?? 0,
      y: c?.y ?? 0,
      angleDeg: 0,
      flipY: false,
      rotate: false,
    }
  }
  const target = opts.primaryTarget
  const aim = target
    ? closestHexOnTargetFootprint(opts.striker, target, opts.catalog)
    : opts.aimHex
  const origin = actionOriginFootprintHex(
    { q: opts.striker.q, r: opts.striker.r },
    opts.striker,
    opts.catalog,
    aim,
  )
  const from = hexCenter(opts.anchors, origin.q, origin.r)
  const to = hexCenter(opts.anchors, aim.q, aim.r)
  if (!from || !to) {
    return { x: 0, y: 0, angleDeg: 0, flipY: false, rotate: true }
  }
  const dx = to.x - from.x
  const dy = to.y - from.y
  const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI
  let x = from.x
  let y = from.y
  if (
    (opts.mode === 'breath' || opts.mode === 'cleave') &&
    opts.primaryTarget &&
    opts.projectileRow
  ) {
    const mouth = computeProjectileFlightStart({
      striker: opts.striker,
      target: opts.primaryTarget,
      catalog: opts.catalog,
      anchors: opts.anchors,
      hexPx: opts.hexPx,
      footOffsetPct: opts.footOffsetPct,
      row: opts.projectileRow,
      unitSheets: opts.unitSheets,
      polymorphBattleSheet: opts.polymorphBattleSheet,
      stackVisuals: opts.stackVisual
        ? { [opts.striker.id]: opts.stackVisual }
        : undefined,
      paintNowMs: opts.paintNowMs,
    })
    if (mouth) {
      x = mouth.x
      y = mouth.y
    }
  }
  return {
    x,
    y,
    angleDeg,
    flipY: dx < 0,
    rotate: true,
  }
}

/** Fraction along resolved beam path (0–1) when the shot reaches a victim. */
export function beamPassProgressOnPath(
  pathHexes: Axial[],
  striker: CombatStack,
  target: CombatStack,
  catalog: ReferenceCatalog,
): number {
  if (pathHexes.length < 2) {
    return 1
  }
  const targetHex = closestHexOnTargetFootprint(striker, target, catalog)
  let bestIdx = 0
  let bestDist = Infinity
  for (let i = 0; i < pathHexes.length; i += 1) {
    const d = hexDistance(pathHexes[i]!, targetHex)
    if (d < bestDist) {
      bestDist = d
      bestIdx = i
    }
  }
  return bestIdx / Math.max(1, pathHexes.length - 1)
}

export function usesShapeVisual(
  row: ProjectileRow | null,
  attackShape: AttackShapeKind,
): boolean {
  return (
    row != null &&
    normalizeProjectileKind(row) === 'shape' &&
    SHAPE_VISUAL_SHAPES.has(attackShape)
  )
}

export function usesChainFlight(
  row: ProjectileRow | null,
  attackShape: AttackShapeKind,
): boolean {
  return (
    row != null &&
    normalizeProjectileKind(row) === 'flight' &&
    attackShape === 'chain'
  )
}

export function usesBeamLineFlight(
  row: ProjectileRow | null,
  attackShape: AttackShapeKind,
): boolean {
  return (
    row != null &&
    normalizeProjectileKind(row) === 'flight' &&
    attackShape === 'beam'
  )
}

export function usesRangedAoeFlight(
  row: ProjectileRow | null,
  attackShape: AttackShapeKind,
  maxRange: number,
): boolean {
  return (
    row != null &&
    normalizeProjectileKind(row) === 'flight' &&
    attackShape === 'aoe' &&
    maxRange > 1
  )
}

/** Flight row on a normal per-target ranged strike (Falcon, arrows, …). */
export function usesCatalogPerTargetFlight(
  row: ProjectileRow | null,
  attackShape: AttackShapeKind,
  maxRange: number,
): boolean {
  if (row == null || normalizeProjectileKind(row) !== 'flight') {
    return false
  }
  if (usesShapeVisual(row, attackShape)) {
    return false
  }
  if (usesChainFlight(row, attackShape)) {
    return false
  }
  if (usesBeamLineFlight(row, attackShape)) {
    return false
  }
  if (usesRangedAoeFlight(row, attackShape, maxRange)) {
    return false
  }
  if (usesReachVisual(row, null, attackShape)) {
    return false
  }
  return true
}

export function warnProjectileVisualModeMissing(
  unit: UnitRow,
  row: ProjectileRow,
  attackShape: AttackShapeKind,
): void {
  const key = `${unit.id}:${row.id}:${attackShape}:no-mode`
  if (warnedMismatch.has(key)) {
    return
  }
  warnedMismatch.add(key)
  appendBattleAnimCombatLog(
    `[Dev] ${unit.name}: projectile '${row.name}' matched no attack visual for shape '${attackShape}'.`,
  )
}

export { SHAPE_VISUAL_SHAPES }
