import { Assets, Spritesheet, type Texture } from 'pixi.js'
import {
  isOptionalAssetNotFound,
  optionalImageUrlReachable,
} from '../assets/devAssetResponse'
import type { ProjectileRow, ReferenceCatalog } from '../town/catalog'
import { unitById } from '../town/catalog'
import { basicPartnerForAdvanced } from '../town/unitUpgrade'
import { appendBattleAnimCombatLog } from './battleAnimLogBridge'
import type { BattleUnitFrame } from './battleUnitSheet'
import {
  actionOriginFootprintHex,
  closestHexOnTargetFootprint,
} from './actionOrigin'
import type { Axial } from '../hex/hero'
import type { CombatStack } from './battle'
import { stackArtBoxFoot, stackArtBox } from './combatStackArtBox'
import type { BattleAnimSettings } from './battleAnimConfig'
import { combatStackFootprint } from './movement'
import type { BattleUnitSheetSet } from './battleUnitSheet'
import type { StackBattleVisual } from './combatUnitAnimVisual'
import { unitDrawnBox } from './unitDrawnBox'

export const PROJECTILE_ASSET_DIR = '/assets/projectiles'

export type BattleProjectileArt = {
  row: ProjectileRow
  staticUrl: string
  loop: boolean
  restHeight: number
  frames: BattleUnitFrame[] | null
  atlasUrl: string
  animFps?: number
}

export type BattleImpactEffectArt = {
  name: string
  restHeight: number
  frames: BattleUnitFrame[]
  atlasUrl: string
  durationMs: (fps: number) => number
  /** PNG-only spell/battle art (no sheet json) — hold + fade, not frame advance. */
  spellFxStill?: boolean
}

const projectileArtById = new Map<number, BattleProjectileArt | null>()
const projectileInflight = new Map<number, Promise<BattleProjectileArt | null>>()
const impactArtByName = new Map<string, BattleImpactEffectArt | null>()
const impactInflight = new Map<string, Promise<BattleImpactEffectArt | null>>()
const warnedMotion = new Set<string>()
const warnedMissingProjectileRow = new Set<string>()
const warnedProjectileArt = new Set<string>()

function warnMissingProjectileRow(unit: import('../town/catalog').UnitRow, projectileId: number): void {
  const key = `${unit.id}:${projectileId}`
  if (warnedMissingProjectileRow.has(key)) {
    return
  }
  warnedMissingProjectileRow.add(key)
  appendBattleAnimCombatLog(
    `[Dev] ${unit.name}: projectile_id ${projectileId} has no row in catalog.projectile (reload Reference Data).`,
  )
}

export function warnProjectileArtUnavailable(
  unitName: string,
  projectileName: string,
  url: string,
): void {
  const key = `${unitName}:${projectileName}:${url}`
  if (warnedProjectileArt.has(key)) {
    return
  }
  warnedProjectileArt.add(key)
  appendBattleAnimCombatLog(
    `[Dev] ${unitName}: projectile '${projectileName}' could not load (${url}).`,
  )
}

type RawFrame = {
  frame?: { x?: number; y?: number; w?: number; h?: number }
  anchor?: { x?: number; y?: number }
}

function readAnchor(raw: RawFrame): { x: number; y: number } {
  const ax = Number(raw.anchor?.x)
  const ay = Number(raw.anchor?.y)
  return {
    x: Number.isFinite(ax) ? ax : 0.5,
    y: Number.isFinite(ay) ? ay : 1,
  }
}

function frameFromTexture(
  tex: Texture,
  raw: RawFrame | undefined,
  atlasUrl: string,
  atlasW: number,
  atlasH: number,
): BattleUnitFrame {
  const anchor = raw ? readAnchor(raw) : { x: 0.5, y: 1 }
  const fr = raw?.frame
  return {
    texture: tex,
    w: tex.width,
    h: tex.height,
    anchorX: anchor.x,
    anchorY: anchor.y,
    atlasUrl,
    atlasW,
    atlasH,
    rect: {
      x: Number(fr?.x) || 0,
      y: Number(fr?.y) || 0,
      w: Number(fr?.w) || tex.width,
      h: Number(fr?.h) || tex.height,
    },
  }
}

export function unitProjectileRow(
  catalog: ReferenceCatalog,
  unitId: number,
): ProjectileRow | null {
  const unit = unitById(catalog, unitId)
  if (!unit) {
    return null
  }
  let projectileId = unit.projectile_id
  if (projectileId == null || projectileId <= 0) {
    const partner = basicPartnerForAdvanced(catalog, unit)
    projectileId = partner?.projectile_id ?? null
  }
  if (projectileId == null || projectileId <= 0) {
    return null
  }
  const row = catalog.projectile.find((r) => r.id === projectileId) ?? null
  if (!row) {
    warnMissingProjectileRow(unit, projectileId)
    return null
  }
  return row
}

export function noteProjectileMotion(row: ProjectileRow): void {
  const motion = row.motion?.trim() || 'none'
  if (motion === 'none' || warnedMotion.has(motion)) {
    return
  }
  warnedMotion.add(motion)
  appendBattleAnimCombatLog(
    `Projectile motion '${motion}' is not implemented yet (using slide only).`,
  )
}

type ProjectileSheetLoad =
  | {
      notFound: true
    }
  | {
      notFound?: false
      frames: BattleUnitFrame[]
      loop: boolean
      restHeight: number
      atlasUrl: string
      animFps: number
    }
  | null

async function loadSheetFrames(name: string): Promise<ProjectileSheetLoad> {
  const jsonUrl = `${PROJECTILE_ASSET_DIR}/${name}.json`
  try {
    const response = await fetch(jsonUrl)
    if (isOptionalAssetNotFound(response)) {
      return { notFound: true }
    }
    if (!response.ok) {
      return response.status === 404 ? { notFound: true } : null
    }
    const contentType = response.headers.get('content-type') ?? ''
    if (!contentType.toLowerCase().includes('json')) {
      appendBattleAnimCombatLog(
        `[Dev] Projectile sheet ${name}.json: unexpected content-type ${contentType.trim() || 'none'}`,
      )
      return null
    }
    const data = (await response.json()) as {
      frames?: Record<string, RawFrame>
      meta?: Record<string, unknown> & { image?: string }
    }
    const imageName = data.meta?.image?.trim() || `${name}.png`
    const atlasUrl = `${PROJECTILE_ASSET_DIR}/${imageName.replace(/^\/+/, '')}`
    if (!(await optionalImageUrlReachable(atlasUrl))) {
      return { notFound: true }
    }
    const atlasTexture = await Assets.load<Texture>(atlasUrl)
    if (atlasTexture.width < 1) {
      return null
    }
    const sheet = new Spritesheet(atlasTexture, data as never)
    await sheet.parse()
    const textures = sheet.textures as Record<string, Texture>
    const framesData = data.frames
    const frameNames = Object.keys(textures).sort()
    const frames: BattleUnitFrame[] = []
    for (const key of frameNames) {
      const tex = textures[key]
      if (!tex || tex.width < 1) {
        continue
      }
      frames.push(
        frameFromTexture(
          tex,
          framesData?.[key],
          atlasUrl,
          atlasTexture.width,
          atlasTexture.height,
        ),
      )
    }
    if (frames.length === 0) {
      return null
    }
    const loopRaw = data.meta?.loop
    const loop = typeof loopRaw === 'boolean' ? loopRaw : true
    const fpsRaw = Number(data.meta?.fps)
    const animFps =
      Number.isFinite(fpsRaw) && fpsRaw > 0 ? fpsRaw : 0
    const restRaw = Number(data.meta?.rest_height)
    const restHeight =
      Number.isFinite(restRaw) && restRaw > 0 ? restRaw : frames[0]!.h
    return { frames, loop, restHeight, atlasUrl, animFps }
  } catch {
    return null
  }
}

export async function loadBattleProjectileArt(
  row: ProjectileRow,
): Promise<BattleProjectileArt | null> {
  const cached = projectileArtById.get(row.id)
  if (cached !== undefined) {
    return cached
  }
  const inflight = projectileInflight.get(row.id)
  if (inflight) {
    return inflight
  }
  const promise = (async (): Promise<BattleProjectileArt | null> => {
    noteProjectileMotion(row)
    const pngUrl = `${PROJECTILE_ASSET_DIR}/${row.name}.png`
    const kind = (row.kind ?? 'flight').trim().toLowerCase()
    const sheet = await loadSheetFrames(row.name)
    const jsonMissing =
      sheet != null && 'notFound' in sheet && sheet.notFound === true
    if (kind === 'shape') {
      if (jsonMissing || !sheet || !('frames' in sheet) || sheet.frames.length === 0) {
        appendBattleAnimCombatLog(
          `Shape projectile '${row.name}' requires ${row.name}.json animation.`,
        )
        projectileArtById.set(row.id, null)
        return null
      }
      const shapeArt: BattleProjectileArt = {
        row,
        staticUrl: pngUrl,
        loop: false,
        restHeight: sheet.restHeight,
        frames: sheet.frames,
        atlasUrl: sheet.atlasUrl,
        animFps: sheet.animFps > 0 ? sheet.animFps : undefined,
      }
      projectileArtById.set(row.id, shapeArt)
      return shapeArt
    }
    if (kind === 'reach') {
      if (jsonMissing || !sheet || !('frames' in sheet) || sheet.frames.length === 0) {
        appendBattleAnimCombatLog(
          `[Dev] Reach projectile '${row.name}' requires ${row.name}.json animation.`,
        )
        projectileArtById.set(row.id, null)
        return null
      }
      const reachArt: BattleProjectileArt = {
        row,
        staticUrl: pngUrl,
        loop: false,
        restHeight: sheet.restHeight,
        frames: sheet.frames,
        atlasUrl: sheet.atlasUrl,
        animFps: sheet.animFps > 0 ? sheet.animFps : undefined,
      }
      projectileArtById.set(row.id, reachArt)
      return reachArt
    }
    if (sheet && 'frames' in sheet) {
      const art: BattleProjectileArt = {
        row,
        staticUrl: pngUrl,
        loop: sheet.loop,
        restHeight: sheet.restHeight,
        frames: sheet.frames,
        atlasUrl: sheet.atlasUrl,
      }
      projectileArtById.set(row.id, art)
      return art
    }
    if (!(await optionalImageUrlReachable(pngUrl))) {
      projectileArtById.set(row.id, null)
      return null
    }
    try {
      const tex = await Assets.load<Texture>(pngUrl)
      if (tex.width < 1) {
        appendBattleAnimCombatLog(
          `[Dev] Projectile '${row.name}': ${row.name}.png loaded but has no drawable pixels.`,
        )
        warnProjectileArtUnavailable(
          `projectile_id ${row.id}`,
          row.name,
          pngUrl,
        )
        projectileArtById.set(row.id, null)
        return null
      }
      const art: BattleProjectileArt = {
        row,
        staticUrl: pngUrl,
        loop: false,
        restHeight: tex.height,
        frames: null,
        atlasUrl: pngUrl,
      }
      projectileArtById.set(row.id, art)
      return art
    } catch {
      appendBattleAnimCombatLog(
        `[Dev] Projectile '${row.name}': failed to decode ${row.name}.png (unit projectile_id ${row.id}).`,
      )
      projectileArtById.set(row.id, null)
      return null
    }
  })()
  projectileInflight.set(row.id, promise)
  try {
    return await promise
  } finally {
    projectileInflight.delete(row.id)
  }
}

export async function loadBattleImpactEffectArt(
  effectName: string,
): Promise<BattleImpactEffectArt | null> {
  const key = effectName.trim()
  if (!key) {
    return null
  }
  const cached = impactArtByName.get(key)
  if (cached !== undefined) {
    return cached
  }
  const inflight = impactInflight.get(key)
  if (inflight) {
    return inflight
  }
  const promise = (async (): Promise<BattleImpactEffectArt | null> => {
    const sheet = await loadSheetFrames(key)
    if (sheet && 'notFound' in sheet && sheet.notFound) {
      impactArtByName.set(key, null)
      return null
    }
    if (!sheet || !('frames' in sheet) || sheet.frames.length === 0) {
      appendBattleAnimCombatLog(`Impact effect missing: ${key}.png + .json`)
      impactArtByName.set(key, null)
      return null
    }
    const art: BattleImpactEffectArt = {
      name: key,
      restHeight: sheet.restHeight,
      frames: sheet.frames,
      atlasUrl: sheet.atlasUrl,
      durationMs: (fps) =>
        (sheet.frames.length / Math.max(1, fps)) * 1000,
    }
    impactArtByName.set(key, art)
    return art
  })()
  impactInflight.set(key, promise)
  try {
    return await promise
  } finally {
    impactInflight.delete(key)
  }
}

export async function preloadProjectileArtForUnits(
  catalog: ReferenceCatalog,
  unitIds: number[],
): Promise<Map<number, BattleProjectileArt | null>> {
  const out = new Map<number, BattleProjectileArt | null>()
  const rowIds = new Set<number>()
  for (const id of unitIds) {
    const row = unitProjectileRow(catalog, id)
    if (row) {
      rowIds.add(row.id)
    }
  }
  await Promise.all(
    [...rowIds].map(async (pid) => {
      const row = catalog.projectile.find((r) => r.id === pid)
      if (!row) {
        return
      }
      const art = await loadBattleProjectileArt(row)
      out.set(pid, art)
    }),
  )
  return out
}

type HexAnchor = { q: number; r: number; x: number; y: number }

function hexCenter(
  anchors: HexAnchor[],
  q: number,
  r: number,
): { x: number; y: number } | null {
  return anchors.find((row) => row.q === q && row.r === r) ?? null
}

function isFlightProjectileKind(row: ProjectileRow | null | undefined): boolean {
  if (!row) {
    return true
  }
  const k = (row.kind ?? 'flight').trim().toLowerCase()
  return k === 'flight'
}

/** Target mid-body Y from the stack's drawn battle picture box. */
export function combatTargetMidBodyY(
  target: CombatStack,
  catalog: ReferenceCatalog,
  anchors: HexAnchor[],
  hexPx: number,
  footOffsetPct: number,
  settings: BattleAnimSettings,
  unitSheets: Map<number, BattleUnitSheetSet | null>,
  polymorphBattleSheet?: BattleUnitSheetSet | null,
  visual?: StackBattleVisual,
  nowMs?: number,
): number {
  const anchor = anchors.find(
    (row) => row.q === target.q && row.r === target.r,
  )
  if (!anchor) {
    return 0
  }
  return unitDrawnBox({
    stack: target,
    anchor,
    catalog,
    hexPx,
    footOffsetPct,
    settings,
    unitSheets,
    polymorphBattleSheet,
    visual,
    nowMs,
  }).midBodyY
}

type FlightShotOpts = {
  striker: CombatStack
  target: CombatStack
  catalog: ReferenceCatalog
  anchors: HexAnchor[]
  hexPx: number
  footOffsetPct: number
  wedgeZone?: number | null
  /** Player/AI commit aim; omit → closest footprint hex on target. */
  aimHex?: Axial
  unitSheets: Map<number, BattleUnitSheetSet | null>
  polymorphBattleSheet?: BattleUnitSheetSet | null
  stackVisuals?: Record<string, StackBattleVisual>
  paintNowMs?: number
}

type FlightShotGeometry = {
  originCenter: { x: number; y: number }
  targetCenter: { x: number; y: number }
  ux: number
  uy: number
  strikerFootY: number
  targetFootY: number
  half: number
}

function buildFlightShotGeometry(
  opts: FlightShotOpts,
): FlightShotGeometry | null {
  const stand = { q: opts.striker.q, r: opts.striker.r }
  const aimHex =
    opts.aimHex ??
    closestHexOnTargetFootprint(opts.striker, opts.target, opts.catalog)
  const originHex = actionOriginFootprintHex(
    stand,
    opts.striker,
    opts.catalog,
    aimHex,
    opts.wedgeZone,
  )
  const originCenter = hexCenter(opts.anchors, originHex.q, originHex.r)
  const targetCenter = hexCenter(opts.anchors, aimHex.q, aimHex.r)
  if (!originCenter || !targetCenter) {
    return null
  }
  const strikerAnchor = opts.anchors.find(
    (row) => row.q === opts.striker.q && row.r === opts.striker.r,
  )
  const targetAnchor = opts.anchors.find(
    (row) => row.q === opts.target.q && row.r === opts.target.r,
  )
  const strikerFoot = strikerAnchor
    ? stackArtBoxFoot(
        stackArtBox(
          strikerAnchor,
          opts.hexPx,
          combatStackFootprint(opts.striker, opts.catalog),
          opts.striker.side,
        ),
        opts.hexPx,
        opts.footOffsetPct,
      )
    : null
  const targetFoot = targetAnchor
    ? stackArtBoxFoot(
        stackArtBox(
          targetAnchor,
          opts.hexPx,
          combatStackFootprint(opts.target, opts.catalog),
          opts.target.side,
        ),
        opts.hexPx,
        opts.footOffsetPct,
      )
    : null
  const dx = targetCenter.x - originCenter.x
  const dy = targetCenter.y - originCenter.y
  const len = Math.hypot(dx, dy) || 1
  return {
    originCenter,
    targetCenter,
    ux: dx / len,
    uy: dy / len,
    strikerFootY: strikerFoot?.footY ?? originCenter.y,
    targetFootY: targetFoot?.footY ?? targetCenter.y,
    half: opts.hexPx / 2,
  }
}

function flightStartFromGeometry(
  geom: FlightShotGeometry,
  row: ProjectileRow,
  hexPx: number,
): { x: number; y: number } {
  const startAlong = geom.half + (row.start_offset_pct / 100) * hexPx
  const lift = (row.height_pct / 100) * hexPx
  return {
    x: geom.originCenter.x + geom.ux * startAlong,
    y: geom.strikerFootY + geom.uy * startAlong - lift,
  }
}

/** Flight and breath/cleave shape overlays share this mouth anchor. */
export function computeProjectileFlightStart(
  opts: FlightShotOpts & { row: ProjectileRow },
): { x: number; y: number } | null {
  const geom = buildFlightShotGeometry(opts)
  if (!geom) {
    return null
  }
  return flightStartFromGeometry(geom, opts.row, opts.hexPx)
}

export function computeProjectileFlightEndpoints(
  opts: FlightShotOpts & { row: ProjectileRow; settings: BattleAnimSettings },
): {
  fromX: number
  fromY: number
  toX: number
  toY: number
} | null {
  const geom = buildFlightShotGeometry(opts)
  if (!geom) {
    return null
  }
  const start = flightStartFromGeometry(geom, opts.row, opts.hexPx)
  const toY = combatTargetMidBodyY(
    opts.target,
    opts.catalog,
    opts.anchors,
    opts.hexPx,
    opts.footOffsetPct,
    opts.settings,
    opts.unitSheets,
    opts.polymorphBattleSheet,
    opts.stackVisuals?.[opts.target.id],
    opts.paintNowMs,
  )
  const targetAnchor = opts.anchors.find(
    (row) => row.q === opts.target.q && row.r === opts.target.r,
  )
  const drawn =
    targetAnchor != null
      ? unitDrawnBox({
          stack: opts.target,
          anchor: targetAnchor,
          catalog: opts.catalog,
          hexPx: opts.hexPx,
          footOffsetPct: opts.footOffsetPct,
          settings: opts.settings,
          unitSheets: opts.unitSheets,
          polymorphBattleSheet: opts.polymorphBattleSheet,
          visual: opts.stackVisuals?.[opts.target.id],
          nowMs: opts.paintNowMs,
        })
      : null
  const toX =
    opts.aimHex != null
      ? geom.targetCenter.x
      : (drawn?.footX ?? geom.targetCenter.x)
  return {
    fromX: start.x,
    fromY: start.y,
    toX,
    toY,
  }
}

/** Beam / line flight to the resolved path end hex (not the aim target footprint). */
export function computeProjectileFlightToHex(opts: {
  striker: CombatStack
  endHex: Axial
  catalog: ReferenceCatalog
  anchors: HexAnchor[]
  hexPx: number
  footOffsetPct: number
  row?: ProjectileRow | null
  aimHex?: Axial
  wedgeZone?: number | null
}): { fromX: number; fromY: number; toX: number; toY: number } | null {
  const aimForOrigin = opts.aimHex ?? opts.endHex
  const stand = { q: opts.striker.q, r: opts.striker.r }
  const originHex = actionOriginFootprintHex(
    stand,
    opts.striker,
    opts.catalog,
    aimForOrigin,
    opts.wedgeZone,
  )
  const originCenter = hexCenter(opts.anchors, originHex.q, originHex.r)
  const endCenter = hexCenter(opts.anchors, opts.endHex.q, opts.endHex.r)
  if (!originCenter || !endCenter) {
    return null
  }
  const strikerAnchor = opts.anchors.find(
    (row) => row.q === opts.striker.q && row.r === opts.striker.r,
  )
  const strikerFoot = strikerAnchor
    ? stackArtBoxFoot(
        stackArtBox(
          strikerAnchor,
          opts.hexPx,
          combatStackFootprint(opts.striker, opts.catalog),
          opts.striker.side,
        ),
        opts.hexPx,
        opts.footOffsetPct,
      )
    : null
  const dx = endCenter.x - originCenter.x
  const dy = endCenter.y - originCenter.y
  const len = Math.hypot(dx, dy) || 1
  const ux = dx / len
  const uy = dy / len
  const half = opts.hexPx / 2
  const row = opts.row
  const startAlong =
    row != null ? half + (row.start_offset_pct / 100) * opts.hexPx : 0
  const lift = row != null ? (row.height_pct / 100) * opts.hexPx : 0
  const fromFootY = strikerFoot?.footY ?? originCenter.y
  const fromX = originCenter.x + ux * startAlong
  const fromY = fromFootY + uy * startAlong - lift
  if (row != null && isFlightProjectileKind(row)) {
    const endAnchor = opts.anchors.find(
      (anchor) => anchor.q === opts.endHex.q && anchor.r === opts.endHex.r,
    )
    const toY =
      endAnchor != null
        ? (() => {
            const box = stackArtBox(
              endAnchor,
              opts.hexPx,
              '1x1',
              'atk',
            )
            return box.top + box.height * 0.45
          })()
        : endCenter.y
    return { fromX, fromY, toX: endCenter.x, toY }
  }
  const endAlong =
    row != null ? half - (row.end_offset_pct / 100) * opts.hexPx : 0
  const toX = endCenter.x - ux * endAlong
  const toY = endCenter.y - uy * endAlong - lift
  return { fromX, fromY, toX, toY }
}

export function computeReachEffectPlacement(opts: {
  striker: CombatStack
  target: CombatStack
  catalog: ReferenceCatalog
  anchors: HexAnchor[]
  hexPx: number
  footOffsetPct: number
  row: ProjectileRow
  frameWidth: number
  frameHeight: number
  aimHex?: Axial
  wedgeZone?: number | null
}): {
  x: number
  y: number
  displayWidthPx: number
  displayHeightPx: number
  angleDeg: number
  flipY: boolean
  rotate: boolean
  impactX: number
  impactY: number
  pinAnchorX: number
  pinAnchorY: number
} | null {
  const stand = { q: opts.striker.q, r: opts.striker.r }
  const aimHex =
    opts.aimHex ??
    closestHexOnTargetFootprint(opts.striker, opts.target, opts.catalog)
  const originHex = actionOriginFootprintHex(
    stand,
    opts.striker,
    opts.catalog,
    aimHex,
    opts.wedgeZone,
  )
  const originCenter = hexCenter(opts.anchors, originHex.q, originHex.r)
  const targetCenter = hexCenter(opts.anchors, aimHex.q, aimHex.r)
  if (!originCenter || !targetCenter) {
    return null
  }
  const targetAnchor = opts.anchors.find(
    (row) => row.q === aimHex.q && row.r === aimHex.r,
  )
  const targetFoot = targetAnchor
    ? stackArtBoxFoot(
        stackArtBox(
          targetAnchor,
          opts.hexPx,
          combatStackFootprint(opts.target, opts.catalog),
          opts.target.side,
        ),
        opts.hexPx,
        opts.footOffsetPct,
      )
    : null
  const dx = targetCenter.x - originCenter.x
  const dy = targetCenter.y - originCenter.y
  const len = Math.hypot(dx, dy) || 1
  const ux = dx / len
  const uy = dy / len
  const half = opts.hexPx / 2
  const endAlong = half - (opts.row.end_offset_pct / 100) * opts.hexPx
  const lift = (opts.row.height_pct / 100) * opts.hexPx
  const toFootY = targetFoot?.footY ?? targetCenter.y
  const toX = targetCenter.x - ux * endAlong
  const toY = toFootY - uy * endAlong - lift
  const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI
  const displayHeightPx = projectileDisplayHeightPx(
    opts.hexPx,
    opts.row.scale_pct ?? 100,
    opts.frameHeight,
  )
  const uniformScale =
    opts.frameHeight > 0 ? displayHeightPx / opts.frameHeight : 1
  const displayWidthPx = opts.frameWidth * uniformScale
  return {
    x: toX,
    y: toY,
    displayWidthPx,
    displayHeightPx,
    angleDeg,
    flipY: dx < 0,
    rotate: true,
    impactX: toX,
    impactY: toY,
    pinAnchorX: 1,
    pinAnchorY: 0.5,
  }
}

export function projectileDisplayHeightPx(
  hexPx: number,
  scalePct: number,
  _frameHeight: number,
): number {
  const targetH = (scalePct / 100) * hexPx
  return Math.max(4, targetH)
}

export function projectileDisplayWidthPx(
  displayHeightPx: number,
  frameWidth: number,
  frameHeight: number,
): number {
  if (frameHeight <= 0) {
    return displayHeightPx
  }
  return displayHeightPx * (frameWidth / frameHeight)
}
