/** Cover runtime dedupe keys (not combat-log tracing). */

const liveCoverKeys = new Set<string>()

export function coverRuntimeAlreadyLive(stackId: string, step: string): boolean {
  return liveCoverKeys.has(`${stackId}:${step}`)
}

export function noteCoverRuntimeStarted(stackId: string, step: string): void {
  liveCoverKeys.add(`${stackId}:${step}`)
}

export function noteCoverRuntimeEnded(stackId: string, step: string): void {
  liveCoverKeys.delete(`${stackId}:${step}`)
}

export function clearCoverRuntimeKeys(): void {
  liveCoverKeys.clear()
}

/** BR S13-93 temporary. */
export function coverDevSetSizes(): { live: number } {
  return { live: liveCoverKeys.size }
}