import { useEffect, useState } from 'react'
import type { ReferenceCatalog } from '../town/catalog'
import { CombatBattleShapeVisual } from './CombatBattleUnitArt'
import {
  groundEffectDisplayWidthPx,
  groundEffectIdleFrameIndex,
  groundEffectIdleFps,
  groundEffectPlacementFrameOffset,
  groundEffectStillUrl,
  groundEffectStem,
  loadGroundEffectIdleSheet,
  warnGroundEffectArtOnce,
} from './groundEffectArt'

/** Shared foot anchor for still and Idle-loop ground effects (layer comes from parent). */
function GroundEffectArtAnchor({ children }: { children: React.ReactNode }) {
  return (
    <div className="combat-ground-effect-anchor">
      {children}
    </div>
  )
}

function GroundEffectStillImg({
  stillUrl,
  displayW,
  stem,
  label,
}: {
  stillUrl: string
  displayW: number
  stem: string | null
  label: string
}) {
  const [broken, setBroken] = useState(false)
  useEffect(() => {
    setBroken(false)
  }, [stillUrl])
  if (broken) {
    return <CombatGroundEffectArtFallback label={label} />
  }
  return (
    <img
      className="combat-ground-effect-img"
      src={stillUrl}
      alt=""
      style={{
        display: 'block',
        width: displayW,
        height: 'auto',
      }}
      onError={() => {
        setBroken(true)
        if (stem) {
          warnGroundEffectArtOnce(stem, `missing still ${stillUrl}`)
        }
      }}
    />
  )
}

export function CombatGroundEffectArt({
  imagePath,
  label,
  hexPx,
  catalog,
  paintNowMs,
  paintSeq,
  placementId,
}: {
  imagePath: string | null
  label: string
  hexPx: number
  catalog: ReferenceCatalog | null | undefined
  paintNowMs: number
  /** Bumps every battle paint RAF so loop frames advance. */
  paintSeq: number
  placementId: string
}) {
  const stem = groundEffectStem(imagePath)
  const stillUrl = groundEffectStillUrl(imagePath)
  const [idleSheet, setIdleSheet] = useState<
    import('./battleUnitSheet').BattleUnitAnimSheet | null | undefined
  >(undefined)

  useEffect(() => {
    let cancelled = false
    if (!stem) {
      setIdleSheet(null)
      return
    }
    setIdleSheet(undefined)
    void loadGroundEffectIdleSheet(stem).then((sheet) => {
      if (!cancelled) {
        setIdleSheet(sheet)
      }
    })
    return () => {
      cancelled = true
    }
  }, [stem])

  const displayW = groundEffectDisplayWidthPx(hexPx, catalog)

  if (!imagePath || !stillUrl) {
    return null
  }

  if (idleSheet === undefined) {
    return null
  }

  if (idleSheet && idleSheet.frames.length > 0) {
    void paintSeq
    const fps = groundEffectIdleFps(idleSheet, catalog)
    const frameOffset = groundEffectPlacementFrameOffset(
      placementId,
      idleSheet.frames.length,
    )
    const idx = groundEffectIdleFrameIndex(
      idleSheet,
      fps,
      paintNowMs,
      frameOffset,
    )
    const frame = idleSheet.frames[idx] ?? idleSheet.frames[0]!
    const aspectH = frame.h * (displayW / Math.max(1, frame.w))
    return (
      <GroundEffectArtAnchor>
        <CombatBattleShapeVisual
          key={idx}
          x={0}
          y={0}
          frame={frame}
          displayWidthPx={displayW}
          displayHeightPx={aspectH}
          angleDeg={0}
          flipY={false}
          rotate={false}
          scaleUniform
        />
      </GroundEffectArtAnchor>
    )
  }

  return (
    <GroundEffectArtAnchor>
      <GroundEffectStillImg
        stillUrl={stillUrl}
        displayW={displayW}
        stem={stem}
        label={label}
      />
    </GroundEffectArtAnchor>
  )
}

export function CombatGroundEffectArtFallback({ label }: { label: string }) {
  return (
    <GroundEffectArtAnchor>
      <span className="combat-ground-effect-fallback">{label}</span>
    </GroundEffectArtAnchor>
  )
}