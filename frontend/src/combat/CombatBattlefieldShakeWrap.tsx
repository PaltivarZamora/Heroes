import type { MutableRefObject, ReactNode } from 'react'
import { cameraShakeOffsetAt, type CameraShakeSpec } from './spellFxCameraShake'
import { useBattlePaintNow } from './useBattlePaintNow'

/** Shakes DOM battlefield paint (units, effects, flashes); not UI chrome. */
export function CombatBattlefieldShakeWrap({
  shakeRef,
  children,
}: {
  shakeRef: MutableRefObject<CameraShakeSpec | null>
  children: ReactNode
}) {
  const paintNowMs = useBattlePaintNow()
  const { x, y } = cameraShakeOffsetAt(paintNowMs, shakeRef.current)
  if (x === 0 && y === 0) {
    return <>{children}</>
  }
  return (
    <div
      className="combat-battlefield-shake"
      style={{
        position: 'absolute',
        inset: 0,
        transform: `translate(${x}px, ${y}px)`,
        pointerEvents: 'none',
      }}
    >
      <div style={{ position: 'absolute', inset: 0, pointerEvents: 'auto' }}>
        {children}
      </div>
    </div>
  )
}