import { Cache, Texture, type Application, type Container } from 'pixi.js'
import { battleUnitSheetCacheSize } from './battleUnitSheet'
import { groundEffectSheetCacheSize } from './groundEffectArt'
import { coverEffectSheetCacheSize } from './battleCoverSwap'
import { dieFallbackEffectCacheSize } from './battleDieFallbackEffect'
import { heroMountBattleArtCacheSize } from './heroMountBattleSheet'
import { iconLineUiIconCacheSize } from './iconLineUiIcons'
import { iconLineRegistrySize } from './iconLineRegistry'
import { coverRuntimeCount } from './coverRuntimeRegistry'
import { coverDevSetSizes } from './coverDevTrace'
import { battlePaintOrderCacheSizes } from './battleStackPaintOrder'
import type { CombatBattle } from './battle'
import type { CombatVanishPaintController } from './combatVanishPaint'

/** BR S13-93 temporary idle-battle counters. Remove with the fix brief. */

let frozen = false
let leakCounters = false
const leakCounterListeners = new Set<() => void>()

let pixiApp: Application | null = null
let tickerHeld = false

type FctCounts = { lines: number; dom: number; columns: number }
let fctCounts: () => FctCounts = () => ({ lines: 0, dom: 0, columns: 0 })

const rafLive = new Set<number>()
let rafInstalled = false
let origRaf: typeof window.requestAnimationFrame | null = null
let origCancel: typeof window.cancelAnimationFrame | null = null

export function battleAnimFrozen(): boolean {
  return frozen
}

export function setBattleAnimFrozen(next: boolean): void {
  frozen = next
}

export function battleLeakCountersEnabled(): boolean {
  return leakCounters
}

export function setBattleLeakCountersEnabled(next: boolean): void {
  leakCounters = next
  for (const listener of leakCounterListeners) {
    listener()
  }
}

export function subscribeBattleLeakCounters(listener: () => void): () => void {
  leakCounterListeners.add(listener)
  return () => {
    leakCounterListeners.delete(listener)
  }
}

export function setBattleLeakPixiApp(app: Application | null): void {
  pixiApp = app
  if (!app) {
    tickerHeld = false
  }
}

export function bindBattleLeakFct(reader: (() => FctCounts) | null): void {
  fctCounts = reader ?? (() => ({ lines: 0, dom: 0, columns: 0 }))
}

/** Hold the Pixi ticker while frozen; return true when this frame should skip paint. */
export function battleLeakFrameFrozen(): boolean {
  if (!frozen) {
    if (tickerHeld && pixiApp) {
      pixiApp.ticker.start()
      tickerHeld = false
    }
    return false
  }
  if (pixiApp && !tickerHeld) {
    pixiApp.ticker.stop()
    tickerHeld = true
  }
  return true
}

export function installBattleLeakRafCounter(): () => void {
  if (rafInstalled) {
    return () => {}
  }
  rafInstalled = true
  origRaf = window.requestAnimationFrame.bind(window)
  origCancel = window.cancelAnimationFrame.bind(window)
  window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
    const id = origRaf!((time) => {
      rafLive.delete(id)
      cb(time)
    })
    rafLive.add(id)
    return id
  }) as typeof window.requestAnimationFrame
  window.cancelAnimationFrame = ((id: number) => {
    rafLive.delete(id)
    origCancel!(id)
  }) as typeof window.cancelAnimationFrame
  return () => {
    if (origRaf) {
      window.requestAnimationFrame = origRaf
    }
    if (origCancel) {
      window.cancelAnimationFrame = origCancel
    }
    rafLive.clear()
    rafInstalled = false
    origRaf = null
    origCancel = null
  }
}

function countPixi(node: Container | null | undefined): number {
  if (!node) {
    return 0
  }
  let n = 1
  const kids = node.children
  for (let i = 0; i < kids.length; i += 1) {
    n += countPixi(kids[i] as Container)
  }
  return n
}

function pixiCacheCounts(): { entries: number; textures: number } {
  const cache = (Cache as unknown as { _cache?: Map<unknown, unknown> })._cache
  if (!cache) {
    return { entries: 0, textures: 0 }
  }
  let textures = 0
  for (const value of cache.values()) {
    if (value instanceof Texture) {
      textures += 1
    }
  }
  return { entries: cache.size, textures }
}

function mb(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1)
}

export function formatBattleLeakSample(opts: {
  battle: CombatBattle | null
  transcriptLines: number
  battleLogLines: number
  visuals: number
  vanish: CombatVanishPaintController | null
}): string {
  const heap = (
    performance as Performance & { memory?: { usedJSHeapSize: number } }
  ).memory
  const heapMb = heap ? mb(heap.usedJSHeapSize) : 'n/a'
  const dom = document.getElementsByTagName('*').length
  const imgs = document.images.length
  const canvases = document.querySelectorAll('canvas').length
  const pixi = pixiApp ? countPixi(pixiApp.stage) : 0
  const tick = pixiApp ? pixiApp.ticker.count : 0
  const tex = pixiCacheCounts()
  const sheets = {
    unit: battleUnitSheetCacheSize(),
    ge: groundEffectSheetCacheSize(),
    cover: coverEffectSheetCacheSize(),
    die: dieFallbackEffectCacheSize(),
    mount: heroMountBattleArtCacheSize(),
    icons: iconLineUiIconCacheSize(),
  }
  const fct = fctCounts()
  const paint = battlePaintOrderCacheSizes()
  const coverDev = coverDevSetSizes()
  const icons = iconLineRegistrySize()
  const vanish = opts.vanish?.leakMapSizes() ?? {
    factor: 0,
    transition: 0,
    lastTarget: 0,
  }
  const battle = opts.battle
  const roundLog = battle?.roundLog?.length ?? 0
  const bundles = battle?.roundDisplayBundles?.length ?? 0
  return [
    '[Leak]',
    `heap=${heapMb}MB`,
    `dom=${dom}`,
    `pixi=${pixi}`,
    `tex=${tex.textures}/${tex.entries}`,
    `sheets=u${sheets.unit}/g${sheets.ge}/c${sheets.cover}/d${sheets.die}/m${sheets.mount}/i${sheets.icons}`,
    `img=${imgs}`,
    `cvs=${canvases}`,
    `tick=${tick}`,
    `raf=${rafLive.size}`,
    `tr=${opts.transcriptLines}`,
    `blog=${opts.battleLogLines}`,
    `rlog=${roundLog}`,
    `bundles=${bundles}`,
    `ge=${battle?.groundEffects.length ?? 0}`,
    `tombs=${battle?.tombstones.length ?? 0}`,
    `cover=${coverRuntimeCount()}`,
    `coverKeys=${coverDev.live}`,
    `fct=${fct.lines}/${fct.dom}/${fct.columns}`,
    `paint=${paint.living}/${paint.mixed}/${paint.corpse}`,
    `vanish=${vanish.factor}/${vanish.transition}/${vanish.lastTarget}`,
    `icons=${icons.stacks}/${icons.keys}`,
    `vis=${opts.visuals}`,
    `freeze=${frozen ? 1 : 0}`,
  ].join(' ')
}
