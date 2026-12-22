import { Assets, type Texture } from 'pixi.js'
import { optionalImageUrlReachable } from '../assets/devAssetResponse'
import type { ReferenceCatalog, UnitRow } from '../town/catalog'
import { unitById } from '../town/catalog'
import { basicPartnerForAdvanced } from '../town/unitUpgrade'
import {
  battleUnitTownDir,
  type BattleUnitFrame,
  type BattleUnitSheetSet,
  moveSheetStandFootAnchor,
  type StandPictureFootFraction,
  unitBattleSpriteStem,
  unitBattleTownFolder,
} from './battleUnitSheet'
import type { StackArtBox } from './combatStackArtBox'
import { combatBattleSpriteDrawnBox } from './CombatBattleUnitArt'

export type StandPictureLayoutInfo = StandPictureFootFraction & {
  standWidth: number
  standHeight: number
  /** Move sheet rest_height when present (battle scale reference). */
  restHeight: number
}

function unitHasIdleSheet(set: BattleUnitSheetSet | null | undefined): boolean {
  return Boolean(set?.sheets.Idle)
}

const layoutByUnitId = new Map<number, StandPictureLayoutInfo | null>()
const layoutInflight = new Map<number, Promise<StandPictureLayoutInfo | null>>()

type RawFrame = {
  anchor?: { x?: number; y?: number }
}

function readFootFromMoveJson(data: {
  frames?: Record<string, RawFrame>
  meta?: { foot?: { x?: number; y?: number }; rest_height?: number }
}): StandPictureFootFraction | null {
  const metaFoot = data.meta?.foot
  const mx = Number(metaFoot?.x)
  const my = Number(metaFoot?.y)
  if (Number.isFinite(mx) && Number.isFinite(my)) {
    return { anchorX: mx, anchorY: my }
  }
  const frameNames = Object.keys(data.frames ?? {})
  const standKey = frameNames.find((name) => name.endsWith('_Move_Stand'))
  const raw = standKey ? data.frames?.[standKey] : undefined
  const ax = Number(raw?.anchor?.x)
  const ay = Number(raw?.anchor?.y)
  if (Number.isFinite(ax) && Number.isFinite(ay)) {
    return { anchorX: ax, anchorY: ay }
  }
  return null
}

export function battleUnitStandPictureFootAnchor(
  set: BattleUnitSheetSet | null | undefined,
): StandPictureFootFraction | null {
  if (!set || unitHasIdleSheet(set)) {
    return null
  }
  const move = set.sheets.Move
  if (!move) {
    return null
  }
  return moveSheetStandFootAnchor(move)
}

async function loadStandPngSize(
  dir: string,
  stem: string,
): Promise<{ w: number; h: number } | null> {
  const url = `${dir}/${stem}_Stand.png`
  try {
    if (!(await optionalImageUrlReachable(url))) {
      return null
    }
    const tex = await Assets.load<Texture>(url)
    if (tex.width < 1 || tex.height < 1) {
      return null
    }
    return { w: tex.width, h: tex.height }
  } catch {
    return null
  }
}

async function loadMoveFootLayout(
  dir: string,
  stem: string,
): Promise<StandPictureLayoutInfo | null> {
  const jsonUrl = `${dir}/${stem}_Move.json`
  let foot: StandPictureFootFraction | null = null
  let restHeight = 0
  try {
    const response = await fetch(jsonUrl)
    if (response.ok) {
      const data = (await response.json()) as {
        frames?: Record<string, RawFrame>
        meta?: { foot?: { x?: number; y?: number }; rest_height?: number }
      }
      foot = readFootFromMoveJson(data)
      const rh = Number(data.meta?.rest_height)
      if (Number.isFinite(rh) && rh > 0) {
        restHeight = rh
      }
    }
  } catch {
    /* optional */
  }
  if (!foot) {
    return null
  }
  const size = await loadStandPngSize(dir, stem)
  if (!size) {
    return null
  }
  return {
    anchorX: foot.anchorX,
    anchorY: foot.anchorY,
    standWidth: size.w,
    standHeight: size.h,
    restHeight: restHeight > 0 ? restHeight : size.h,
  }
}

export async function loadStandPictureLayoutForUnit(
  catalog: ReferenceCatalog,
  unit: UnitRow,
): Promise<StandPictureLayoutInfo | null> {
  const cached = layoutByUnitId.get(unit.id)
  if (cached !== undefined) {
    return cached
  }
  const inflight = layoutInflight.get(unit.id)
  if (inflight) {
    return inflight
  }
  const stem = unitBattleSpriteStem(unit)
  const townFolder = unitBattleTownFolder(catalog, unit)
  if (!stem || !townFolder) {
    layoutByUnitId.set(unit.id, null)
    return null
  }
  const dir = battleUnitTownDir(townFolder)
  const promise = (async (): Promise<StandPictureLayoutInfo | null> => {
    let layout = await loadMoveFootLayout(dir, stem)
    if (!layout) {
      const partner = basicPartnerForAdvanced(catalog, unit)
      const partnerStem = partner ? unitBattleSpriteStem(partner) : null
      if (partnerStem) {
        layout = await loadMoveFootLayout(dir, partnerStem)
      }
    }
    layoutByUnitId.set(unit.id, layout)
    layoutInflight.delete(unit.id)
    return layout
  })()
  layoutInflight.set(unit.id, promise)
  return promise
}

export async function preloadStandPictureLayouts(
  catalog: ReferenceCatalog,
  unitIds: number[],
): Promise<void> {
  await Promise.all(
    unitIds.map(async (id) => {
      const unit = unitById(catalog, id)
      if (!unit) {
        layoutByUnitId.set(id, null)
        return
      }
      await loadStandPictureLayoutForUnit(catalog, unit)
    }),
  )
}

export function standPictureLayoutForUnit(
  unitId: number,
): StandPictureLayoutInfo | null | undefined {
  return layoutByUnitId.get(unitId)
}

export function standPictureLayoutFromSheetSet(
  set: BattleUnitSheetSet | null | undefined,
): StandPictureLayoutInfo | null {
  if (!set || unitHasIdleSheet(set)) {
    return null
  }
  const move = set.sheets.Move
  const frame = set.standPictureFrame
  if (!move || !frame) {
    return null
  }
  const foot = moveSheetStandFootAnchor(move)
  return {
    anchorX: foot.anchorX,
    anchorY: foot.anchorY,
    standWidth: frame.w,
    standHeight: frame.h,
    restHeight: move.restHeight > 0 ? move.restHeight : frame.h,
  }
}

export function resolveStandPictureLayout(
  unitId: number,
  unitSet: BattleUnitSheetSet | null | undefined,
): StandPictureLayoutInfo | null {
  const fromSet = standPictureLayoutFromSheetSet(unitSet)
  if (fromSet) {
    return fromSet
  }
  const cached = layoutByUnitId.get(unitId)
  return cached ?? null
}

/** Position a contained Stand.png inside a drawn box so its foot sits on the box bottom centre. */
export function standStaticImageBox(
  drawnWidth: number,
  drawnHeight: number,
  layout: StandPictureLayoutInfo,
): { width: number; height: number; left: number; top: number } {
  const scale = Math.min(
    drawnWidth / layout.standWidth,
    drawnHeight / layout.standHeight,
  )
  const w = layout.standWidth * scale
  const h = layout.standHeight * scale
  const footX = drawnWidth / 2
  const footY = drawnHeight
  return {
    width: w,
    height: h,
    left: footX - layout.anchorX * w,
    top: footY - layout.anchorY * h,
  }
}

export function standPictureDrawnSpriteBox(
  footX: number,
  footY: number,
  layout: StandPictureLayoutInfo,
  scale: number,
): StackArtBox {
  const frame: Pick<BattleUnitFrame, 'w' | 'h' | 'anchorX' | 'anchorY'> = {
    w: layout.standWidth,
    h: layout.standHeight,
    anchorX: layout.anchorX,
    anchorY: layout.anchorY,
  }
  return combatBattleSpriteDrawnBox(footX, footY, frame, scale)
}

export function resetStandPictureLayoutSessionCache(): void {
  layoutByUnitId.clear()
  layoutInflight.clear()
}