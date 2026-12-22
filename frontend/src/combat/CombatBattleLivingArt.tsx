import { useEffect, useState, type CSSProperties } from 'react'
import type { ReferenceCatalog } from '../town/catalog'
import { unitById, unitSpriteScalePct } from '../town/catalog'
import type { Hero } from '../session/types'
import { heroPortraitUrl } from '../town/slotArt'
import type { UnitStackView } from '../town/unitStack'
import { UnitStaticArtImg } from '../town/unitStack'
import type { CombatSide } from './battle'
import type { FootprintCode } from './footprint'
import { stackArtBox } from './combatStackArtBox'
import { heroBattlePortraitArtBox } from './combatHeroMountArt'
import {
  standStaticImageBox,
  type StandPictureLayoutInfo,
} from './standPictureFoot'

export function CombatBattleStackStaticArt({
  view,
  catalog,
  drawnWidth,
  drawnHeight,
  standLayout,
}: {
  view: UnitStackView
  catalog: ReferenceCatalog
  /** Battle-scaled layout box (rest height + width cap, incl. unit sprite %). */
  drawnWidth?: number
  drawnHeight?: number
  standLayout?: StandPictureLayoutInfo | null
}) {
  const battleScaled =
    drawnWidth != null &&
    drawnHeight != null &&
    drawnWidth > 0 &&
    drawnHeight > 0
  if (battleScaled) {
    const footPlaced = standLayout != null
    const imgBox = footPlaced
      ? standStaticImageBox(drawnWidth, drawnHeight, standLayout)
      : null
    return (
      <div
        className="combat-stack-static-art combat-stack-static-art--drawn-box"
        style={{
          width: drawnWidth,
          height: drawnHeight,
          maxWidth: 'none',
          maxHeight: 'none',
          display: 'flex',
          alignItems: footPlaced ? 'stretch' : 'flex-end',
          justifyContent: footPlaced ? 'stretch' : 'center',
          position: footPlaced ? 'relative' : undefined,
        }}
      >
        <UnitStaticArtImg
          filename={view.filename}
          townName={view.townName}
          catalog={catalog}
          unitId={view.unitId}
          preferFilename={view.preferFilename}
          className="combat-stack-static-art-img-contained"
          style={
            imgBox
              ? {
                  position: 'absolute',
                  width: imgBox.width,
                  height: imgBox.height,
                  left: imgBox.left,
                  top: imgBox.top,
                  maxWidth: 'none',
                  maxHeight: 'none',
                }
              : undefined
          }
        />
      </div>
    )
  }
  const unit =
    view.unitId != null ? unitById(catalog, view.unitId) : null
  const drawScale = !unit ? 1 : unitSpriteScalePct(unit) / 100
  return (
    <div
      className="combat-stack-static-art"
      style={
        drawScale === 1
          ? undefined
          : {
              transform: `scale(${drawScale})`,
              transformOrigin: '50% 100%',
            }
      }
    >
      <UnitStaticArtImg
        filename={view.filename}
        townName={view.townName}
        catalog={catalog}
        unitId={view.unitId}
        preferFilename={view.preferFilename}
      />
    </div>
  )
}

/** Living static stack art in the sprite layer — same footprint box layout as pre-S13-77 chrome. */
export function CombatBattleFootboxedLivingArt({
  left,
  top,
  width,
  height,
  view,
  catalog,
  drawnWidth,
  drawnHeight,
  standLayout,
  motionStyle,
  paintOpacity = 1,
}: {
  left: number
  top: number
  width: number
  height: number
  view: UnitStackView
  catalog: ReferenceCatalog
  drawnWidth?: number
  drawnHeight?: number
  standLayout?: StandPictureLayoutInfo | null
  motionStyle?: CSSProperties
  paintOpacity?: number
}) {
  return (
    <div
      className="combat-battle-living-static"
      style={{
        position: 'absolute',
        left,
        top,
        width,
        height,
        display: 'flex',
        alignItems: 'flex-end',
        justifyContent: 'center',
        overflow: 'visible',
        pointerEvents: 'none',
        opacity: paintOpacity,
        ...motionStyle,
      }}
    >
      <CombatBattleStackStaticArt
        view={view}
        catalog={catalog}
        drawnWidth={drawnWidth}
        drawnHeight={drawnHeight}
        standLayout={standLayout}
      />
    </div>
  )
}

export function CombatBattleHeroPortraitArt({
  hero,
  anchor,
  hexPx,
  side,
  motionStyle,
}: {
  hero: Hero | undefined
  anchor: { x: number; y: number }
  hexPx: number
  side: CombatSide
  motionStyle?: CSSProperties
}) {
  const [missing, setMissing] = useState(false)
  const filename = hero?.image_path ?? null
  useEffect(() => {
    setMissing(false)
  }, [filename])
  const box = heroBattlePortraitArtBox(anchor, hexPx, side)
  return (
    <div
      className="combat-battle-living-static combat-battle-hero-portrait"
      style={{
        position: 'absolute',
        left: box.left,
        top: box.top,
        width: box.width,
        height: box.height,
        display: 'flex',
        alignItems: 'flex-end',
        justifyContent: 'center',
        overflow: 'visible',
        pointerEvents: 'none',
        ...motionStyle,
      }}
    >
      <div className="combat-stack-static-art">
        {!filename || missing ? (
          <span className="town-building-slot-filename unit-art-placeholder">
            {filename || 'Hero'}
          </span>
        ) : (
          <img
            className="unit-art-flippable"
            src={heroPortraitUrl(filename)}
            alt=""
            onError={() => setMissing(true)}
          />
        )}
      </div>
    </div>
  )
}

export function livingStaticArtBoxAtFoot(
  anchor: { x: number; y: number },
  hexPx: number,
  footprint: FootprintCode,
  side: CombatSide,
  footX: number,
  footY: number,
  baseFootX: number,
  baseFootY: number,
): { left: number; top: number; width: number; height: number } {
  const box = stackArtBox(anchor, hexPx, footprint, side)
  return {
    width: box.width,
    height: box.height,
    left: box.left + (footX - baseFootX),
    top: box.top + (footY - baseFootY),
  }
}