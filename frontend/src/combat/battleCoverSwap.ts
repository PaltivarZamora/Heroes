import { Assets, Spritesheet, type Texture } from 'pixi.js'
import {
  isOptionalAssetNotFound,
  optionalImageUrlReachable,
} from '../assets/devAssetResponse'
import { loadSoundFile, playSoundOnce } from '../audio/soundPlayer'
import type { ReferenceCatalog } from '../town/catalog'
import type { BattleUnitFrame } from './battleUnitSheet'
import {
  coverFadePct,
  coverGrowPct,
  coverSizePct,
  type CoverConfigPair,
} from './battleCoverSwapConfig'
import type { DieFallbackFxSchedule } from './battleDieFallbackEffect'
import {
  buildCoverPaintPair,
  type CoverPaintPair,
} from './coverStackPaint'
import type { CombatStack } from './battle'
import { appendBattleAnimCombatLog } from './battleAnimLogBridge'
import {
  dieFallbackFxFrame,
  dieFallbackFxOpacity,
} from './battleDieFallbackEffect'
import type { BattleAnimSettings } from './battleAnimConfig'

export const COVER_EFFECT_DIR = '/assets/effects'
const SOUND_DIR = '/assets/sounds'

export type CoverBox = { x: number; y: number; w: number; h: number }

export type CoverEffectSheet = {
  name: string
  fps: number
  cover: CoverBox
  restHeight: number
  frames: BattleUnitFrame[]
  atlasUrl: string
}

export type CoverSwapStep =
  | 'polymorph_in'
  | 'polymorph_out'
  | 'rez'
  | 'rez_phoenix'
  | 'die'

export type CoverSwapRuntime = {
  effectName: string
  step: CoverSwapStep
  startedMs: number
  durationMs: number
  swapPct: number
  swapAtMs: number
  swapped: boolean
  growPct: number
  fadePct: number
  sizePct: number
  timing: 'sheet' | 'die'
  dieSchedule?: DieFallbackFxSchedule
  /** BR G22-3: before/after stack art while this cover runs. */
  paintPair?: CoverPaintPair
}

const sheetCache = new Map<string, CoverEffectSheet | null>()
const warnedCoverLoad = new Set<string>()

function warnCoverEffectLoadOnce(name: string, detail: string): void {
  const key = `${name}:${detail}`
  if (warnedCoverLoad.has(key)) {
    return
  }
  warnedCoverLoad.add(key)
  appendBattleAnimCombatLog(
    `[anim_config] cover effect ${name} — ${detail}`,
  )
}

/** BR S13-93 temporary. */
export function coverEffectSheetCacheSize(): number {
  return sheetCache.size
}
const sheetInflight = new Map<string, Promise<CoverEffectSheet | null>>()
const soundPlayed = new Set<string>()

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

function readCoverBox(meta: Record<string, unknown>): CoverBox {
  const cover = meta.cover as Record<string, unknown> | undefined
  const x = Number(cover?.x)
  const y = Number(cover?.y)
  const w = Number(cover?.w)
  const h = Number(cover?.h)
  if (
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    Number.isFinite(w) &&
    Number.isFinite(h) &&
    w > 0 &&
    h > 0
  ) {
    return { x, y, w, h }
  }
  return { x: 0, y: 0, w: 1, h: 1 }
}

function buildCoverSheet(
  name: string,
  textures: Record<string, Texture>,
  framesData: Record<string, RawFrame> | undefined,
  meta: Record<string, unknown>,
  atlasUrl: string,
  atlasW: number,
  atlasH: number,
): CoverEffectSheet | null {
  const frameNames = Object.keys(textures).sort()
  const frames: BattleUnitFrame[] = []
  for (const key of frameNames) {
    const tex = textures[key]
    if (!tex || tex.width < 1) {
      continue
    }
    const raw = framesData?.[key]
    const anchor = raw ? readAnchor(raw) : { x: 0.5, y: 1 }
    const fr = raw?.frame
    frames.push({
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
    })
  }
  if (frames.length === 0) {
    return null
  }
  const fpsRaw = Number(meta.fps)
  const fps =
    Number.isFinite(fpsRaw) && fpsRaw > 0 ? fpsRaw : 20
  const restRaw = Number(meta.rest_height)
  const restHeight =
    Number.isFinite(restRaw) && restRaw > 0 ? restRaw : frames[0]!.h
  return {
    name,
    fps,
    cover: readCoverBox(meta),
    restHeight,
    frames,
    atlasUrl,
  }
}

export async function loadCoverEffect(
  name: string,
): Promise<CoverEffectSheet | null> {
  const key = name.toLowerCase()
  if (sheetCache.has(key)) {
    return sheetCache.get(key) ?? null
  }
  const inflight = sheetInflight.get(key)
  if (inflight) {
    return inflight
  }
  const jsonUrl = `${COVER_EFFECT_DIR}/${name}.json`
  const promise = (async (): Promise<CoverEffectSheet | null> => {
    const tried: string[] = [jsonUrl]
    try {
      const response = await fetch(jsonUrl)
      if (isOptionalAssetNotFound(response) || !response.ok) {
        sheetCache.set(key, null)
        warnCoverEffectLoadOnce(
          name,
          `json ${jsonUrl} status=${response.status}`,
        )
        return null
      }
      const contentType = response.headers.get('content-type') ?? ''
      if (!contentType.toLowerCase().includes('json')) {
        sheetCache.set(key, null)
        warnCoverEffectLoadOnce(
          name,
          `not-json content-type=${contentType} url=${jsonUrl}`,
        )
        return null
      }
      const data = (await response.json()) as {
        frames?: Record<string, RawFrame>
        meta?: Record<string, unknown> & { image?: string }
      }
      const imageName = data.meta?.image?.trim()
      const imageCandidates = [imageName, `${name}.png`].filter(
        (row): row is string => Boolean(row?.trim()),
      )
      let atlasTexture: Texture | null = null
      let imageUrl = ''
      for (const candidate of imageCandidates) {
        imageUrl = `${COVER_EFFECT_DIR}/${candidate.replace(/^\/+/, '')}`
        tried.push(imageUrl)
        if (!(await optionalImageUrlReachable(imageUrl))) {
          warnCoverEffectLoadOnce(name, `png miss ${imageUrl}`)
          continue
        }
        try {
          const tex = await Assets.load<Texture>(imageUrl)
          if (tex.width >= 1 && tex.height >= 1) {
            atlasTexture = tex
            break
          }
        } catch {
          /* try next */
        }
      }
      if (!atlasTexture) {
        sheetCache.set(key, null)
        warnCoverEffectLoadOnce(name, `no atlas (tried ${tried.join(' ')})`)
        return null
      }
      const metaSize = data.meta?.size as { w?: number; h?: number } | undefined
      const atlasW =
        Number(metaSize?.w) > 0 ? Number(metaSize?.w) : atlasTexture.width
      const atlasH =
        Number(metaSize?.h) > 0 ? Number(metaSize?.h) : atlasTexture.height
      const sheet = new Spritesheet({
        texture: atlasTexture,
        data: data as unknown as Spritesheet['data'],
        cachePrefix: `${name}/cover/`,
      })
      try {
        await sheet.parse()
      } catch (err) {
        sheetCache.set(key, null)
        warnCoverEffectLoadOnce(
          name,
          `parse failed: ${err instanceof Error ? err.message : 'error'}`,
        )
        return null
      }
      const built = buildCoverSheet(
        name,
        sheet.textures,
        data.frames,
        data.meta ?? {},
        imageUrl,
        atlasW,
        atlasH,
      )
      sheetCache.set(key, built)
      return built
    } catch (err) {
      sheetCache.set(key, null)
      warnCoverEffectLoadOnce(
        name,
        `${err instanceof Error ? err.message : 'error'} (tried ${tried.join(' ')})`,
      )
      return null
    }
  })()
  sheetInflight.set(key, promise)
  try {
    return await promise
  } finally {
    sheetInflight.delete(key)
  }
}

export function getCachedCoverEffect(
  name: string,
): CoverEffectSheet | null | undefined {
  const key = name.trim().toLowerCase()
  if (!sheetCache.has(key)) {
    return undefined
  }
  return sheetCache.get(key) ?? null
}

export async function preloadCoverEffects(
  names: string[],
): Promise<Map<string, CoverEffectSheet | null>> {
  const unique = [...new Set(names.map((n) => n.trim()).filter(Boolean))]
  const out = new Map<string, CoverEffectSheet | null>()
  await Promise.all(
    unique.map(async (name) => {
      out.set(name, await loadCoverEffect(name))
    }),
  )
  return out
}

export async function playCoverSoundOnce(effectName: string): Promise<void> {
  const file = `${SOUND_DIR}/${effectName}.mp3`
  const token = file.toLowerCase()
  if (soundPlayed.has(token)) {
    return
  }
  if (!(await loadSoundFile(file))) {
    return
  }
  soundPlayed.add(token)
  void playSoundOnce(file, 1)
}

export function resetCoverSoundCache(): void {
  soundPlayed.clear()
}

export function coverEffectDurationMs(sheet: CoverEffectSheet): number {
  return (sheet.frames.length / Math.max(1, sheet.fps)) * 1000
}

export function makeSheetCoverRuntime(
  pair: CoverConfigPair,
  step: CoverSwapStep,
  startedMs: number,
  sheet: CoverEffectSheet,
  catalog: ReferenceCatalog | null | undefined,
  stack?: CombatStack | null,
): CoverSwapRuntime {
  const durationMs = coverEffectDurationMs(sheet)
  const swapPct = pair.swapPct
  return {
    effectName: pair.effectName,
    step,
    startedMs,
    durationMs,
    swapPct,
    swapAtMs: startedMs + durationMs * (swapPct / 100),
    swapped: false,
    growPct: coverGrowPct(catalog),
    fadePct: coverFadePct(catalog),
    sizePct: coverSizePct(catalog),
    timing: 'sheet',
    paintPair: buildCoverPaintPair(step, stack ?? undefined, catalog),
  }
}

export function makeDieCoverRuntime(
  schedule: DieFallbackFxSchedule,
  startedMs: number,
  catalog?: ReferenceCatalog | null | undefined,
  stack?: CombatStack | null,
): CoverSwapRuntime {
  return {
    effectName: schedule.effectName,
    step: 'die',
    startedMs,
    durationMs: schedule.sequenceEndMs - schedule.fadeInStartMs,
    swapPct: 100,
    swapAtMs: schedule.diePhaseStartMs,
    swapped: false,
    growPct: 0,
    fadePct: 0,
    sizePct: 100,
    timing: 'die',
    dieSchedule: schedule,
    paintPair: buildCoverPaintPair('die', stack ?? undefined, catalog),
  }
}

export function coverSwapProgress(
  runtime: CoverSwapRuntime,
  nowMs: number,
): number {
  if (runtime.durationMs <= 0) {
    return 1
  }
  if (runtime.timing === 'die' && runtime.dieSchedule) {
    const sched = runtime.dieSchedule
    if (nowMs >= sched.sequenceEndMs) {
      return 1
    }
    if (nowMs < sched.fadeInStartMs) {
      return 0
    }
    return Math.min(
      1,
      (nowMs - sched.fadeInStartMs) / (sched.sequenceEndMs - sched.fadeInStartMs),
    )
  }
  const t = (nowMs - runtime.startedMs) / runtime.durationMs
  return Math.min(1, Math.max(0, t))
}

export function coverSwapShouldApply(
  runtime: CoverSwapRuntime,
  nowMs: number,
): boolean {
  if (runtime.swapped) {
    return true
  }
  return nowMs >= runtime.swapAtMs
}

/** Uniform scale: effect rest height = unit drawn height × cover size %. */
export function coverEffectScale(
  unitDrawnHeight: number,
  effectRestHeight: number,
  sizePct: number,
): number {
  if (effectRestHeight < 1 || unitDrawnHeight <= 0) {
    return 1
  }
  const cover = sizePct > 0 ? sizePct : 100
  return (unitDrawnHeight * (cover / 100)) / effectRestHeight
}

export type CoverPaintState = {
  frame: BattleUnitFrame | null
  opacity: number
  scale: number
  growFactor: number
  swapped: boolean
  active: boolean
}

export function paintCoverSwap(
  runtime: CoverSwapRuntime,
  sheet: CoverEffectSheet | null,
  catalog: ReferenceCatalog | null | undefined,
  settings: BattleAnimSettings,
  nowMs: number,
  unitDrawnHeight: number,
): CoverPaintState {
  const inactive: CoverPaintState = {
    frame: null,
    opacity: 0,
    scale: 1,
    growFactor: 1,
    swapped: coverSwapShouldApply(runtime, nowMs),
    active: false,
  }
  if (runtime.timing === 'die' && runtime.dieSchedule && sheet) {
    const sched = runtime.dieSchedule
    const opacity = dieFallbackFxOpacity(sched, catalog, settings, nowMs)
    if (opacity <= 0) {
      return { ...inactive, swapped: nowMs >= sched.diePhaseStartMs }
    }
    const frame = dieFallbackFxFrame(
      sheet as unknown as import('./battleDieFallbackEffect').DieFallbackEffectSheet,
      sched,
      settings,
      nowMs,
    )
    if (!frame) {
      return inactive
    }
    const scale = coverEffectScale(
      unitDrawnHeight,
      sheet.restHeight,
      coverSizePct(catalog),
    )
    return {
      frame,
      opacity,
      scale,
      growFactor: 1,
      swapped: nowMs >= sched.diePhaseStartMs,
      active: true,
    }
  }
  if (!sheet || runtime.durationMs <= 0) {
    return inactive
  }
  const progress = coverSwapProgress(runtime, nowMs)
  if (progress >= 1 && runtime.fadePct <= 0) {
    return inactive
  }
  const frameIdx = Math.min(
    sheet.frames.length - 1,
    Math.floor(progress * sheet.frames.length),
  )
  const frame = sheet.frames[frameIdx] ?? null
  if (!frame) {
    return inactive
  }
  const growEnd = runtime.growPct / 100
  let growFactor = 1
  if (growEnd > 0 && progress < growEnd) {
    growFactor = Math.max(0.05, progress / growEnd)
  }
  const fadeStart = 1 - runtime.fadePct / 100
  let opacity = 1
  if (runtime.fadePct > 0 && progress > fadeStart) {
    const span = runtime.fadePct / 100
    opacity = Math.max(0, 1 - (progress - fadeStart) / Math.max(0.001, span))
  }
  if (opacity <= 0) {
    return { ...inactive, swapped: coverSwapShouldApply(runtime, nowMs) }
  }
  const scale = coverEffectScale(
    unitDrawnHeight,
    sheet.restHeight,
    coverSizePct(catalog),
  )
  return {
    frame,
    opacity,
    scale: scale * growFactor,
    growFactor,
    swapped: coverSwapShouldApply(runtime, nowMs),
    active: true,
  }
}