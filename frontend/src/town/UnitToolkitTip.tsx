import type { ReactNode } from 'react'
import type { ReferenceCatalog } from './catalog'
import { sessionUnitHoverContent } from '../combat/inspect'
import { UnitHoverTipBody } from '../combat/battleHoverTip'
import { battleTipFontPx } from '../combat/battleTipConfig'
import { AbilityTip } from './AbilityTip'

/** Rich tooltip body for army / recruit unit stacks (matches battle layout). */
export function sessionUnitHoverTipBody(
  catalog: ReferenceCatalog,
  unitId: number,
  qty: number,
): ReactNode {
  const content = sessionUnitHoverContent(catalog, unitId, qty)
  const fontPx = battleTipFontPx(catalog)
  return (
    <div style={{ fontSize: fontPx, lineHeight: 1.35 }}>
      <UnitHoverTipBody content={content} />
    </div>
  )
}

export function SessionUnitHoverTip({
  catalog,
  unitId,
  qty,
  children,
  className,
  placement,
}: {
  catalog: ReferenceCatalog
  unitId: number
  qty: number
  children: ReactNode
  className?: string
  placement?: 'default' | 'beside-right' | 'beside-left' | 'portal-right' | 'portal-left'
}) {
  return (
    <AbilityTip
      className={className}
      placement={placement}
      description={sessionUnitHoverTipBody(catalog, unitId, qty)}
      rich
    >
      {children}
    </AbilityTip>
  )
}