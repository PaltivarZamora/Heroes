import { Assets, Spritesheet, type Texture } from 'pixi.js'
import {
  isOptionalAssetNotFound,
  optionalImageUrlReachable,
} from '../assets/devAssetResponse'
import type { AbilityRow, ReferenceCatalog } from '../town/catalog'
import { appendBattleAnimCombatLog } from './battleAnimLogBridge'
import { logBattleOpenPhase } from './battleOpenTiming'
import type { BattleUnitFrame } from './battleUnitSheet'
import type { BattleImpactEffectArt } from './battleProjectile'
import type { AbilityFx } from './spellFxTypes'
import type { CombatHeroes } from './attack'
import type { Hero } from '../session/types'

const EFFECTS_DIR = '/assets/effects'
const PROJECTILES_DIR = '/assets/projectiles'

const spellFxArtByStem = new Map<string, BattleImpactEffectArt | null>()
const spellFxArtInflight = new Map<string, Promise<BattleImpactEffectArt | null>>()
const spellFxArtLoadAttempts = new Map<string, string[]>()
const spellFxArtRetriedAfterNull = new Set<string>()
const warnedStep = new Set<string>()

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

async function loadSheetFromDir(
  dir: string,
  name: string,
): Promise<
  | { notFound: true }
  | {
      frames: BattleUnitFrame[]
      restHeight: number
      atlasUrl: string
      animFps: number
      loop: boolean
    }
  | null
> {
  const jsonUrl = `${dir}/${name}.json`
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
      return null
    }
    const data = (await response.json()) as {
      frames?: Record<string, RawFrame>
      meta?: Record<string, unknown> & { image?: string; fps?: number; loop?: boolean }
    }
    const imageName = data.meta?.image?.trim() || `${name}.png`
    const atlasUrl = `${dir}/${imageName.replace(/^\/+/, '')}`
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
    const fpsRaw = Number(data.meta?.fps)
    const animFps = Number.isFinite(fpsRaw) && fpsRaw > 0 ? fpsRaw : 0
    const restRaw = Number(data.meta?.rest_height)
    const restHeight =
      Number.isFinite(restRaw) && restRaw > 0 ? restRaw : frames[0]!.h
    const loopRaw = data.meta?.loop
    const loop = typeof loopRaw === 'boolean' ? loopRaw : false
    return { frames, restHeight, atlasUrl, animFps, loop }
  } catch {
    return null
  }
}

async function probeJsonUrl(jsonUrl: string): Promise<string> {
  try {
    const response = await fetch(jsonUrl)
    if (isOptionalAssetNotFound(response)) {
      return '404'
    }
    if (!response.ok) {
      return `HTTP ${response.status}`
    }
    const contentType = response.headers.get('content-type') ?? ''
    if (!contentType.toLowerCase().includes('json')) {
      return 'not json'
    }
    return 'ok'
  } catch {
    return 'fetch failed'
  }
}

async function loadStillFromDir(
  dir: string,
  name: string,
  pngStatus?: { url: string; label: string },
): Promise<BattleImpactEffectArt | null> {
  const pngUrl = `${dir}/${name}.png`
  const reachable = await optionalImageUrlReachable(pngUrl)
  if (pngStatus) {
    pngStatus.url = pngUrl
    pngStatus.label = reachable ? 'reachable' : '404'
  }
  if (!reachable) {
    return null
  }
  try {
    const tex = await Assets.load<Texture>(pngUrl)
    if (tex.width < 1) {
      if (pngStatus) {
        pngStatus.label = 'empty texture'
      }
      return null
    }
    if (pngStatus) {
      pngStatus.label = 'ok'
    }
    const frame = frameFromTexture(tex, undefined, pngUrl, tex.width, tex.height)
    return {
      name,
      restHeight: tex.height,
      frames: [frame],
      atlasUrl: pngUrl,
      durationMs: () => 0,
      spellFxStill: true,
    }
  } catch {
    if (pngStatus) {
      pngStatus.label = 'load failed'
    }
    return null
  }
}

/** Permanent combat-log detail when spell FX art failed to load. */
export function spellFxArtMissingLogLine(stem: string): string {
  const key = stem.trim()
  const attempts = spellFxArtLoadAttempts.get(key) ?? []
  const cached =
    spellFxArtByStem.has(key) && spellFxArtByStem.get(key) === null
      ? ', cache: cached failure'
      : ''
  if (attempts.length === 0) {
    return `art missing — no paths probed${cached}`
  }
  return `art missing — tried ${attempts.join(', ')}${cached}`
}

export async function loadSpellFxArt(
  stem: string,
): Promise<BattleImpactEffectArt | null> {
  const key = stem.trim()
  if (!key) {
    return null
  }
  let cached = spellFxArtByStem.get(key)
  if (cached === null && !spellFxArtRetriedAfterNull.has(key)) {
    spellFxArtRetriedAfterNull.add(key)
    spellFxArtByStem.delete(key)
    cached = undefined
  }
  if (cached !== undefined) {
    if (cached === null && !spellFxArtLoadAttempts.has(key)) {
      spellFxArtLoadAttempts.set(key, ['cache: cached failure (no path log)'])
    }
    return cached
  }
  const inflight = spellFxArtInflight.get(key)
  if (inflight) {
    return inflight
  }
  const promise = (async () => {
    const attempts: string[] = []
    try {
      for (const dir of [EFFECTS_DIR, PROJECTILES_DIR]) {
        const jsonUrl = `${dir}/${key}.json`
        attempts.push(`${jsonUrl} (${await probeJsonUrl(jsonUrl)})`)
        const sheet = await loadSheetFromDir(dir, key)
        if (sheet && 'frames' in sheet) {
          const sheetFps =
            sheet.animFps > 0 ? sheet.animFps : 0
          const art: BattleImpactEffectArt & { sheetAnimFps?: number } = {
            name: key,
            restHeight: sheet.restHeight,
            frames: sheet.frames,
            atlasUrl: sheet.atlasUrl,
            sheetAnimFps: sheetFps > 0 ? sheetFps : undefined,
            durationMs: (f) =>
              sheet.loop
                ? 4000
                : (sheet.frames.length / Math.max(1, f)) * 1000,
          }
          spellFxArtByStem.set(key, art)
          spellFxArtLoadAttempts.delete(key)
          return art
        }
        const pngProbe = { url: '', label: 'pending' }
        const still = await loadStillFromDir(dir, key, pngProbe)
        attempts.push(
          `${pngProbe.url || `${dir}/${key}.png`} (${pngProbe.label})`,
        )
        if (still) {
          spellFxArtByStem.set(key, still)
          spellFxArtLoadAttempts.delete(key)
          return still
        }
      }
      spellFxArtLoadAttempts.set(key, attempts)
      spellFxArtByStem.set(key, null)
      return null
    } catch (err) {
      const detail =
        err instanceof Error ? err.message : String(err ?? 'unknown')
      attempts.push(`error (${detail})`)
      spellFxArtLoadAttempts.set(key, attempts)
      warnSpellFxStepSkipped(`load "${key}" failed (${detail})`)
      spellFxArtByStem.set(key, null)
      return null
    }
  })()
  spellFxArtInflight.set(key, promise)
  try {
    return await promise
  } finally {
    spellFxArtInflight.delete(key)
  }
}

export function warnSpellFxStepSkipped(message: string): void {
  if (warnedStep.has(message)) {
    return
  }
  warnedStep.add(message)
  appendBattleAnimCombatLog(`[Dev] Spell fx: ${message}`)
}

function collectStemsFromFx(fx: AbilityFx | null | undefined, out: Set<string>): void {
  if (!fx) {
    return
  }
  if (fx.cue?.trim()) {
    out.add(fx.cue.trim())
  }
  for (const step of fx.steps ?? []) {
    if (step.art?.trim()) {
      out.add(step.art.trim())
    }
    if (step.impact?.trim()) {
      out.add(step.impact.trim())
    }
  }
}

export function spellFxStemsForAbility(ability: AbilityRow): string[] {
  const fx = ability.fx
  if (!fx) {
    return []
  }
  const stems = new Set<string>()
  collectStemsFromFx(fx, stems)
  return [...stems]
}

export function spellFxStemsForCombatHeroes(
  catalog: ReferenceCatalog,
  combatHeroes: CombatHeroes,
): string[] {
  const stems = new Set<string>()
  const addHero = (hero: Hero | null | undefined) => {
    if (!hero) {
      return
    }
    for (const id of hero.learned_abilities ?? []) {
      const row = catalog.ability.find((a) => a.id === id)
      if (row) {
        for (const stem of spellFxStemsForAbility(row)) {
          stems.add(stem)
        }
      }
    }
  }
  addHero(combatHeroes.atk)
  addHero(combatHeroes.def)
  return [...stems]
}

/** Background-only: never block battle open; sequential to avoid Pixi load contention. */
export async function preloadSpellFxArt(stems: string[]): Promise<void> {
  const unique = [...new Set(stems.map((s) => s.trim()).filter(Boolean))]
  if (unique.length === 0) {
    return
  }
  logBattleOpenPhase(
    `spell-fx background preload ${unique.length} stem${unique.length === 1 ? '' : 's'}`,
  )
  const t0 = performance.now()
  let loaded = 0
  for (const stem of unique) {
    try {
      await loadSpellFxArt(stem)
      loaded += 1
    } catch (err) {
      const detail =
        err instanceof Error ? err.message : String(err ?? 'unknown')
      warnSpellFxStepSkipped(`background preload "${stem}" (${detail})`)
    }
  }
  logBattleOpenPhase(
    `spell-fx background preload finished ${loaded}/${unique.length} in ${Math.round(performance.now() - t0)}ms`,
  )
}
