import { positiveAnimConfig } from '../config/animConfig'
import type { ReferenceCatalog } from '../town/catalog'
import { logConfigOnce } from '../session/configLog'

const DEFAULT_BATTLE_TIP_FONT_PX = 12

export function battleTipFontPx(catalog: ReferenceCatalog): number {
  const px = positiveAnimConfig(catalog, 'battle_tip_font_px')
  if (px == null) {
    logConfigOnce(
      'battle-tip-font-px',
      '[anim_config] battle_tip_font_px missing or invalid — using default battle hover tip size.',
    )
    return DEFAULT_BATTLE_TIP_FONT_PX
  }
  return px
}