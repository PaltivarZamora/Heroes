import { positiveAnimConfig } from '../config/animConfig'
import type { ReferenceCatalog } from '../town/catalog'
import { logConfigOnce } from '../session/configLog'

export type IconLineLayout = {
  slotPx: number
  badgeFontPx: number
}

export function iconLineLayout(catalog: ReferenceCatalog): IconLineLayout | null {
  const slotPx = positiveAnimConfig(catalog, 'icon_line_slot_px')
  const badgeFontPx = positiveAnimConfig(catalog, 'icon_line_badge_font_px')
  if (slotPx == null || badgeFontPx == null) {
    logConfigOnce(
      'icon-line-config',
      '[anim_config] icon_line_slot_px and/or icon_line_badge_font_px missing or invalid — icon line effect slots disabled.',
    )
    return null
  }
  return { slotPx, badgeFontPx }
}