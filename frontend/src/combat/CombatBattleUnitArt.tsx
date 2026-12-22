import type { CSSProperties } from 'react'
import type { StackArtBox } from './combatStackArtBox'
import type { BattleUnitFrame } from './battleUnitSheet'

/** Layout box for a battle sprite anchored at the foot (matches CombatBattleUnitArt). */
export function combatBattleSpriteDrawnBox(
  footX: number,
  footY: number,
  frame: Pick<BattleUnitFrame, 'w' | 'h' | 'anchorX' | 'anchorY'>,
  scale: number,
): StackArtBox {
  const frameW = frame.w * scale
  const frameH = frame.h * scale
  return {
    width: frameW,
    height: frameH,
    left: footX - frame.anchorX * frameW,
    top: footY - frame.anchorY * frameH,
  }
}

function borrowGlowCssFilter(glow: { color: string; px: number }): string {
  const px = Math.max(0.5, glow.px)
  const c = glow.color
  return `drop-shadow(0 0 ${px}px ${c}) drop-shadow(0 0 ${px * 0.55}px ${c})`
}

export function CombatBattleUnitArt({
  frame,
  scale,
  footX,
  footY,
  flipX,
  motionTransform,
  transformOrigin,
  screenSpaceMotion,
  borrowGlow,
  paintOpacity = 1,
}: {
  frame: BattleUnitFrame
  scale: number
  footX: number
  footY: number
  flipX: boolean
  motionTransform?: string
  transformOrigin?: string
  /** Motion applied after facing flip (screen-space knockback, lift, tilt). */
  screenSpaceMotion?: boolean
  borrowGlow?: { color: string; px: number } | null
  paintOpacity?: number
}) {
  const frameW = frame.w * scale
  const frameH = frame.h * scale
  const left = footX - frame.anchorX * frameW
  const top = footY - frame.anchorY * frameH
  const bgW = frame.atlasW * scale
  const bgH = frame.atlasH * scale
  const bgX = -frame.rect.x * scale
  const bgY = -frame.rect.y * scale
  const footOrigin = `${frame.anchorX * 100}% ${frame.anchorY * 100}%`
  const glowFilter = borrowGlow ? borrowGlowCssFilter(borrowGlow) : undefined
  const spriteStyle = {
    width: frameW,
    height: frameH,
    pointerEvents: 'none' as const,
    transform: flipX ? 'scaleX(-1)' : undefined,
    transformOrigin: footOrigin,
    backgroundImage: `url(${frame.atlasUrl})`,
    backgroundRepeat: 'no-repeat' as const,
    backgroundSize: `${bgW}px ${bgH}px`,
    backgroundPosition: `${bgX}px ${bgY}px`,
    imageRendering: 'pixelated' as const,
    filter: glowFilter,
  }
  if (screenSpaceMotion && motionTransform) {
    return (
      <div
        className="combat-battle-unit-sprite combat-battle-unit-sprite-screen-motion"
        style={{
          position: 'absolute',
          width: frameW,
          height: frameH,
          left,
          top,
          pointerEvents: 'none',
          opacity: paintOpacity,
          transform: motionTransform,
          transformOrigin: transformOrigin ?? footOrigin,
        }}
      >
        <div className="combat-battle-unit-sprite" style={spriteStyle} />
      </div>
    )
  }
  const parts: string[] = []
  if (flipX) {
    parts.push('scaleX(-1)')
  }
  if (motionTransform) {
    parts.push(motionTransform)
  }
  return (
    <div
      className="combat-battle-unit-sprite"
      style={{
        position: 'absolute',
        width: frameW,
        height: frameH,
        left,
        top,
        pointerEvents: 'none',
        opacity: paintOpacity,
        transform: parts.length > 0 ? parts.join(' ') : undefined,
        transformOrigin: transformOrigin ?? footOrigin,
        backgroundImage: spriteStyle.backgroundImage,
        backgroundRepeat: spriteStyle.backgroundRepeat,
        backgroundSize: spriteStyle.backgroundSize,
        backgroundPosition: spriteStyle.backgroundPosition,
        imageRendering: spriteStyle.imageRendering,
        filter: glowFilter,
      }}
    />
  )
}

export function spellFxBlendStyle(
  blend?: import('./combatUnitAnimVisual').SpellFxBlendMode,
): CSSProperties {
  if (blend === 'additive') {
    return { mixBlendMode: 'plus-lighter' }
  }
  return {}
}

export function CombatBattleProjectile({
  x,
  y,
  angleDeg,
  displayHeightPx,
  displayWidthPx,
  staticUrl,
  sheetFrame,
  flipY,
  blend,
  spellFx,
}: {
  x: number
  y: number
  angleDeg: number
  displayHeightPx: number
  displayWidthPx?: number
  staticUrl: string | null
  sheetFrame: BattleUnitFrame | null
  flipY: boolean
  blend?: import('./combatUnitAnimVisual').SpellFxBlendMode
  tint?: string
  spellFx?: boolean
}) {
  const flipParts: string[] = ['translate(-50%, -50%)', `rotate(${angleDeg}deg)`]
  if (flipY) {
    flipParts.push('scaleY(-1)')
  }
  const transform = flipParts.join(' ')
  if (sheetFrame) {
    const frameW =
      displayWidthPx ??
      sheetFrame.w * (displayHeightPx / Math.max(1, sheetFrame.h))
    const frameH = displayHeightPx
    const sx = frameW / Math.max(1, sheetFrame.w)
    const sy = frameH / Math.max(1, sheetFrame.h)
    const bgW = sheetFrame.atlasW * sx
    const bgH = sheetFrame.atlasH * sy
    const bgX = -sheetFrame.rect.x * sx
    const bgY = -sheetFrame.rect.y * sy
    const spellFxCenterPin = spellFx === true
    const left = spellFxCenterPin ? x - frameW / 2 : x - sheetFrame.anchorX * frameW
    const top = spellFxCenterPin ? y - frameH / 2 : y - sheetFrame.anchorY * frameH
    const projectileTransform = spellFxCenterPin
      ? `rotate(${angleDeg}deg)`
      : transform
    const transformOrigin = spellFxCenterPin
      ? 'center center'
      : `${sheetFrame.anchorX * 100}% ${sheetFrame.anchorY * 100}%`
    return (
      <div
        className="combat-battle-projectile-img"
        style={{
          position: 'absolute',
          left,
          top,
          width: frameW,
          height: frameH,
          transform: projectileTransform,
          transformOrigin,
          pointerEvents: 'none',
          backgroundImage: `url(${sheetFrame.atlasUrl})`,
          backgroundRepeat: 'no-repeat',
          backgroundSize: `${bgW}px ${bgH}px`,
          backgroundPosition: `${bgX}px ${bgY}px`,
          imageRendering: 'pixelated',
          ...spellFxBlendStyle(blend),
        }}
      />
    )
  }
  if (staticUrl) {
    return (
      <img
        className="combat-battle-projectile-img"
        src={staticUrl}
        alt=""
        style={{
          position: 'absolute',
          left: x,
          top: y,
          height: displayHeightPx,
          width: displayWidthPx ?? 'auto',
          transform,
          transformOrigin: 'center center',
          pointerEvents: 'none',
          imageRendering: 'pixelated',
          ...spellFxBlendStyle(blend),
        }}
      />
    )
  }
  if (spellFx) {
    return null
  }
  const streakLen = Math.max(displayHeightPx * 1.2, 24)
  return (
    <div
      className="combat-battle-projectile-streak"
      style={{
        position: 'absolute',
        left: x,
        top: y,
        width: streakLen,
        height: 4,
        transform,
        transformOrigin: 'center center',
        background:
          'linear-gradient(90deg, transparent, rgba(255, 220, 120, 0.95), transparent)',
        pointerEvents: 'none',
      }}
    />
  )
}

export function CombatBattleShapeVisual({
  x,
  y,
  frame,
  displayWidthPx,
  displayHeightPx,
  angleDeg,
  flipY,
  rotate,
  scaleUniform = true,
  pinAnchorX,
  pinAnchorY,
}: {
  x: number
  y: number
  frame: BattleUnitFrame
  displayWidthPx: number
  displayHeightPx: number
  angleDeg: number
  flipY: boolean
  rotate: boolean
  scaleUniform?: boolean
  pinAnchorX?: number
  pinAnchorY?: number
}) {
  const scaleX = displayWidthPx / Math.max(1, frame.w)
  const scaleY = displayHeightPx / Math.max(1, frame.h)
  const uniformScale = Math.min(scaleX, scaleY)
  const sx = scaleUniform ? uniformScale : scaleX
  const sy = scaleUniform ? uniformScale : scaleY
  const frameW = frame.w * sx
  const frameH = frame.h * sy
  const ax = pinAnchorX ?? frame.anchorX
  const ay = pinAnchorY ?? frame.anchorY
  const left = x - ax * frameW
  const top = y - ay * frameH
  const bgW = frame.atlasW * sx
  const bgH = frame.atlasH * sy
  const bgX = -frame.rect.x * sx
  const bgY = -frame.rect.y * sy
  const flipParts: string[] = []
  if (rotate) {
    flipParts.push(`rotate(${angleDeg}deg)`)
  }
  if (flipY) {
    flipParts.push('scaleY(-1)')
  }
  return (
    <div
      className="combat-battle-shape-fx"
      style={{
        position: 'absolute',
        left,
        top,
        width: frameW,
        height: frameH,
        ...(flipParts.length > 0
          ? {
              transform: flipParts.join(' '),
              transformOrigin: `${ax * 100}% ${ay * 100}%`,
            }
          : {}),
        pointerEvents: 'none',
        backgroundImage: `url(${frame.atlasUrl})`,
        backgroundRepeat: 'no-repeat',
        backgroundSize: `${bgW}px ${bgH}px`,
        backgroundPosition: `${bgX}px ${bgY}px`,
        imageRendering: 'pixelated',
      }}
    />
  )
}

function impactFrameLayoutSize(frame: BattleUnitFrame): {
  w: number
  h: number
} {
  const h = frame.rect.h > 0 ? frame.rect.h : frame.h
  const w = frame.rect.w > 0 ? frame.rect.w : frame.w
  return { w, h }
}

export function CombatBattleSpellBolt({
  fromX,
  fromY,
  toX,
  toY,
  frame,
  thicknessPx,
  startedMs,
  holdMs,
  fadeMs,
  nowMs,
  blend,
}: {
  fromX: number
  fromY: number
  toX: number
  toY: number
  frame: BattleUnitFrame
  thicknessPx: number
  startedMs: number
  holdMs: number
  fadeMs: number
  nowMs: number
  blend?: import('./combatUnitAnimVisual').SpellFxBlendMode
  tint?: string
}) {
  const elapsed = nowMs - startedMs
  const holdEnd = holdMs
  let opacity = 1
  if (elapsed > holdEnd) {
    const fadeT = Math.min(1, (elapsed - holdEnd) / Math.max(1, fadeMs))
    opacity = 1 - fadeT
  }
  if (opacity <= 0) {
    return null
  }
  const dx = toX - fromX
  const dy = toY - fromY
  const rawLen = Math.hypot(dx, dy)
  const len = Math.max(rawLen, thicknessPx)
  const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI
  const scaleX = len / Math.max(1, frame.w)
  const scaleY = thicknessPx / Math.max(1, frame.h)
  const left = fromX
  const top = fromY - thicknessPx / 2
  const bgW = frame.atlasW * scaleX
  const bgH = frame.atlasH * scaleY
  const bgX = -frame.rect.x * scaleX
  const bgY = -frame.rect.y * scaleY
  return (
    <div
      className="combat-battle-spell-bolt"
      style={{
        position: 'absolute',
        left,
        top,
        width: len,
        height: thicknessPx,
        transform: `rotate(${angleDeg}deg)`,
        transformOrigin: '0% 50%',
        opacity,
        pointerEvents: 'none',
        overflow: 'visible',
        ...spellFxBlendStyle(blend),
      }}
    >
      <div
        style={{
          width: '100%',
          height: '100%',
          backgroundImage: `url(${frame.atlasUrl})`,
          backgroundRepeat: 'no-repeat',
          backgroundSize: `${bgW}px ${bgH}px`,
          backgroundPosition: `${bgX}px ${bgY}px`,
          imageRendering: 'pixelated',
        }}
      />
    </div>
  )
}

export function CombatBattleImpactEffect({
  x,
  y,
  frame,
  displayHeightPx,
  blend,
  paintOpacity = 1,
}: {
  x: number
  y: number
  frame: BattleUnitFrame
  displayHeightPx: number
  blend?: import('./combatUnitAnimVisual').SpellFxBlendMode
  tint?: string
  paintOpacity?: number
}) {
  const layout = impactFrameLayoutSize(frame)
  const scale = displayHeightPx / layout.h
  const frameW = layout.w * scale
  const frameH = displayHeightPx
  const left = x - frame.anchorX * frameW
  const top = y - frame.anchorY * frameH
  const bgW = frame.atlasW * scale
  const bgH = frame.atlasH * scale
  const bgX = -frame.rect.x * scale
  const bgY = -frame.rect.y * scale
  return (
    <div
      className="combat-battle-impact-fx"
      style={{
        position: 'absolute',
        left,
        top,
        width: frameW,
        height: frameH,
        pointerEvents: 'none',
        backgroundImage: `url(${frame.atlasUrl})`,
        backgroundRepeat: 'no-repeat',
        backgroundSize: `${bgW}px ${bgH}px`,
        backgroundPosition: `${bgX}px ${bgY}px`,
        imageRendering: 'pixelated',
        opacity: paintOpacity,
        ...spellFxBlendStyle(blend),
      }}
    />
  )
}
