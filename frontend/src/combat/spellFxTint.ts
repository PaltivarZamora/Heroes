import type { BattleUnitFrame } from './battleUnitSheet'
import type { SpellFxBlendMode } from './combatUnitAnimVisual'

export type SpellFxTintMode = 'additive' | 'multiply'

const cache = new Map<string, string>()
const inflight = new Map<string, Promise<string | null>>()

function parseHexColor(hex: string): { r: number; g: number; b: number } | null {
  const raw = hex.trim()
  if (/^#[0-9A-Fa-f]{6}$/.test(raw)) {
    return {
      r: parseInt(raw.slice(1, 3), 16),
      g: parseInt(raw.slice(3, 5), 16),
      b: parseInt(raw.slice(5, 7), 16),
    }
  }
  if (/^#[0-9A-Fa-f]{3}$/.test(raw)) {
    const r = raw[1]!
    const g = raw[2]!
    const b = raw[3]!
    return {
      r: parseInt(r + r, 16),
      g: parseInt(g + g, 16),
      b: parseInt(b + b, 16),
    }
  }
  return null
}

function frameTintKey(
  frame: BattleUnitFrame,
  color: string,
  mode: SpellFxTintMode,
): string {
  const r = frame.rect
  return `${frame.atlasUrl}|${r.x},${r.y},${r.w},${r.h}|${color}|${mode}`
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`spell fx tint load failed: ${url}`))
    img.src = url
  })
}

function tintImageData(
  data: Uint8ClampedArray,
  color: { r: number; g: number; b: number },
  mode: SpellFxTintMode,
): void {
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3]!
    if (a === 0) {
      continue
    }
    const sr = data[i]!
    const sg = data[i + 1]!
    const sb = data[i + 2]!
    if (mode === 'multiply') {
      data[i] = Math.round((sr * color.r) / 255)
      data[i + 1] = Math.round((sg * color.g) / 255)
      data[i + 2] = Math.round((sb * color.b) / 255)
    } else {
      const lum = Math.max(sr, sg, sb) / 255
      data[i] = Math.round(color.r * lum)
      data[i + 1] = Math.round(color.g * lum)
      data[i + 2] = Math.round(color.b * lum)
    }
  }
}

async function tintFramePixels(
  frame: BattleUnitFrame,
  color: string,
  mode: SpellFxTintMode,
): Promise<string | null> {
  const rgb = parseHexColor(color)
  if (!rgb) {
    return null
  }
  const key = frameTintKey(frame, color, mode)
  const cached = cache.get(key)
  if (cached) {
    return cached
  }
  const pending = inflight.get(key)
  if (pending) {
    return pending
  }
  const promise = (async () => {
    try {
      const img = await loadImage(frame.atlasUrl)
      const w = Math.max(1, frame.rect.w)
      const h = Math.max(1, frame.rect.h)
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      if (!ctx) {
        return null
      }
      ctx.drawImage(
        img,
        frame.rect.x,
        frame.rect.y,
        w,
        h,
        0,
        0,
        w,
        h,
      )
      const imageData = ctx.getImageData(0, 0, w, h)
      tintImageData(imageData.data, rgb, mode)
      ctx.putImageData(imageData, 0, 0)
      const url = canvas.toDataURL('image/png')
      cache.set(key, url)
      return url
    } catch {
      return null
    } finally {
      inflight.delete(key)
    }
  })()
  inflight.set(key, promise)
  return promise
}

function frameWithTintedUrl(
  frame: BattleUnitFrame,
  tintedUrl: string,
): BattleUnitFrame {
  const w = Math.max(1, frame.rect.w)
  const h = Math.max(1, frame.rect.h)
  return {
    ...frame,
    atlasUrl: tintedUrl,
    atlasW: w,
    atlasH: h,
    rect: { x: 0, y: 0, w, h },
  }
}

/** One cached bitmap per frame region + colour (+ mode). */
export async function tintSpellFxFrame(
  frame: BattleUnitFrame,
  color: string,
  mode: SpellFxTintMode,
): Promise<BattleUnitFrame> {
  const url = await tintFramePixels(frame, color, mode)
  if (!url) {
    return frame
  }
  return frameWithTintedUrl(frame, url)
}

export async function tintSpellFxFrames(
  frames: BattleUnitFrame[],
  color: string,
  mode: SpellFxTintMode,
): Promise<BattleUnitFrame[]> {
  if (frames.length === 0) {
    return frames
  }
  return Promise.all(frames.map((row) => tintSpellFxFrame(row, color, mode)))
}

export function spellFxTintDisplayBlend(
  hasColor: boolean,
  stepTintMultiply: boolean,
): SpellFxBlendMode {
  if (!hasColor) {
    return 'normal'
  }
  if (stepTintMultiply) {
    return 'normal'
  }
  return 'additive'
}

export function spellFxTintModeFromStep(
  stepTintMultiply: boolean,
): SpellFxTintMode {
  return stepTintMultiply ? 'multiply' : 'additive'
}