import { memo, type MutableRefObject, type ReactNode } from 'react'
import { useBattlePaintNow } from './useBattlePaintNow'

export type BattlePaintRenderRef = MutableRefObject<
  (paintNowMs: number) => ReactNode
>

/** ~60 Hz via paint clock only; parent re-renders refresh children through renderRef. */
export const BattlePaintFrame = memo(function BattlePaintFrame({
  renderRef,
  overlaySuppressKey,
}: {
  renderRef: BattlePaintRenderRef
  /** Bust memo when battle overlays must drop immediately (summary / battle end). */
  overlaySuppressKey: string
}) {
  const paintNowMs = useBattlePaintNow()
  void overlaySuppressKey
  return renderRef.current(paintNowMs)
})