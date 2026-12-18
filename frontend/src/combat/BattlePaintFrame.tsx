import type { ReactNode } from 'react'
import { useBattlePaintNow } from './useBattlePaintNow'

/** Re-renders only this subtree on the battle RAF clock (~60 Hz). */
export function BattlePaintFrame({
  children,
}: {
  children: (paintNowMs: number) => ReactNode
}) {
  const paintNowMs = useBattlePaintNow()
  return children(paintNowMs)
}