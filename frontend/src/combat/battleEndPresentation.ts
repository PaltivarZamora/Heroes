import { clearIconLineRegistry } from './iconLineRegistry'
import { resetBattleStackPaintOrderCache } from './battleStackPaintOrder'

/** Drop icon-line registry + paint-order caches (battle end / summary). */
export function clearBattleFieldOverlayChrome(): void {
  clearIconLineRegistry()
  resetBattleStackPaintOrderCache()
}