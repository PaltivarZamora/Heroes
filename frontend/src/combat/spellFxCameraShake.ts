export type CameraShakeSpec = {
  startedMs: number
  sec: number
  px: number
}

/** Battlefield shake offset; amplitude eases linearly to 0 by end of sec. */
export function cameraShakeOffsetAt(
  paintNowMs: number,
  shake: CameraShakeSpec | null | undefined,
): { x: number; y: number } {
  if (!shake || shake.sec <= 0 || shake.px <= 0) {
    return { x: 0, y: 0 }
  }
  const durationMs = shake.sec * 1000
  const elapsed = paintNowMs - shake.startedMs
  if (elapsed < 0 || elapsed >= durationMs) {
    return { x: 0, y: 0 }
  }
  const envelope = 1 - elapsed / durationMs
  const amp = shake.px * envelope
  const phase = shake.startedMs * 0.001
  return {
    x: Math.sin(elapsed * 0.05 + phase) * amp,
    y: Math.cos(elapsed * 0.043 + phase * 1.3) * amp,
  }
}