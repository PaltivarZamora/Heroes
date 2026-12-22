export type CombatVisibleFieldRect = {
  left: number
  top: number
  right: number
  bottom: number
}

/** Visible battle field rect in field px (scale-to-fit, centered in combat-body). */
export function combatVisibleFieldRect(
  bodyClientWidth: number,
  bodyClientHeight: number,
  fieldWidth: number,
  fieldHeight: number,
  fieldScale: number,
): CombatVisibleFieldRect {
  if (
    bodyClientWidth <= 0 ||
    bodyClientHeight <= 0 ||
    fieldWidth <= 0 ||
    fieldHeight <= 0 ||
    fieldScale <= 0
  ) {
    return { left: 0, top: 0, right: fieldWidth, bottom: fieldHeight }
  }
  const visibleW = bodyClientWidth / fieldScale
  const visibleH = bodyClientHeight / fieldScale
  const left = Math.max(0, (fieldWidth - visibleW) / 2)
  const top = Math.max(0, (fieldHeight - visibleH) / 2)
  return {
    left,
    top,
    right: left + Math.min(fieldWidth, visibleW),
    bottom: top + Math.min(fieldHeight, visibleH),
  }
}

/** Top Y in field px of the visible battle view (scale-to-fit, centered in combat-body). */
export function combatVisibleFieldTopY(
  bodyClientHeight: number,
  fieldHeight: number,
  fieldScale: number,
): number {
  return combatVisibleFieldRect(1, bodyClientHeight, 1, fieldHeight, fieldScale)
    .top
}