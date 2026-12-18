import { useSyncExternalStore } from 'react'
import {
  getBattlePaintSnapshot,
  subscribeBattlePaint,
} from './battlePaintClock'

/** Subscribes to the battle RAF clock (~60 Hz) without re-rendering ancestors. */
export function useBattlePaintNow(): number {
  return useSyncExternalStore(
    subscribeBattlePaint,
    getBattlePaintSnapshot,
    getBattlePaintSnapshot,
  )
}