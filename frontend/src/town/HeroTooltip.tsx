import type { ReactNode } from 'react'
import type { Hero, GameSession } from '../session/types'
import type { ReferenceCatalog } from './catalog'
import { AbilityTip } from './AbilityTip'
import { sessionHeroHoverTipBody } from './heroHoverTip'

export function HeroTooltip({
  catalog,
  hero,
  session,
  children,
  className,
  placement,
}: {
  catalog: ReferenceCatalog
  hero: Hero
  session?: GameSession | null
  children: ReactNode
  className?: string
  placement?: 'default' | 'beside-right' | 'beside-left' | 'portal-right' | 'portal-left'
}) {
  return (
    <AbilityTip
      className={className}
      placement={placement}
      description={sessionHeroHoverTipBody(catalog, hero, session)}
      rich
    >
      {children}
    </AbilityTip>
  )
}

export { sessionHeroHoverTipBody } from './heroHoverTip'