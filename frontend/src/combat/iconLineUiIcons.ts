import { appendBattleAnimCombatLog } from './battleAnimLogBridge'

/** UI icon basenames under /assets/ui/Icon_{name}.png (56px art). */
export const ICON_LINE_UI_ICON_NAMES = [
  'Up',
  'Down',
  'Stun',
  'Confuse',
  'Fear',
  'Silence',
  'Disarm',
  'Forced_Target',
  'Shield',
  'Reflect',
  'Warded',
  'Retaliate',
  'Auto_Heal',
  'Extra_Attack',
  'Execute',
  'Steady_Aim',
  'Max',
  'Min',
] as const

export type IconLineUiIconName = (typeof ICON_LINE_UI_ICON_NAMES)[number]

const warnedMissing = new Set<string>()

const loadCache = new Map<string, Promise<boolean>>()

/** BR S13-93 temporary. */
export function iconLineUiIconCacheSize(): number {
  return loadCache.size
}

export function iconLineUiIconUrl(iconKey: string): string {
  return `/assets/ui/Icon_${iconKey}.png`
}

export function warnIconLineUiIconMissing(iconKey: string): void {
  if (warnedMissing.has(iconKey)) {
    return
  }
  warnedMissing.add(iconKey)
  appendBattleAnimCombatLog(
    `[icon line] missing UI icon: ${iconLineUiIconUrl(iconKey)}`,
  )
}

/** Battle preload: one shared decode per file. Resolves true when image loaded. */
export function preloadIconLineUiIcons(): Promise<void> {
  const tasks = ICON_LINE_UI_ICON_NAMES.map((name) => {
    const url = iconLineUiIconUrl(name)
    let inflight = loadCache.get(url)
    if (!inflight) {
      inflight = new Promise<boolean>((resolve) => {
        const img = new Image()
        img.onload = () => resolve(true)
        img.onerror = () => {
          warnIconLineUiIconMissing(name)
          resolve(false)
        }
        img.src = url
      })
      loadCache.set(url, inflight)
    }
    return inflight
  })
  return Promise.all(tasks).then(() => {})
}

export function iconLineIconDrawPct(): number {
  return 0.86
}