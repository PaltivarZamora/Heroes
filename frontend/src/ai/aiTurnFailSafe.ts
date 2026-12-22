import { appendBattleAnimCombatLog } from '../combat/battleAnimLogBridge'

/** Wall clock for a single AI unit turn (decide + cast presentation + move). */
export const AI_TURN_FAILSAFE_MS = 10_000

export function armAiStackTurnFailSafe(
  stackId: string,
  recover: () => void,
): () => void {
  const timer = window.setTimeout(() => {
    logAiTurnFailSafe(
      'timeout',
      `stack ${stackId} exceeded ${AI_TURN_FAILSAFE_MS}ms; forcing recovery`,
    )
    recover()
  }, AI_TURN_FAILSAFE_MS)
  return () => window.clearTimeout(timer)
}

export function logAiTurnFailSafe(phase: string, detail: string): void {
  appendBattleAnimCombatLog(`[Dev] AI turn fail-safe (${phase}): ${detail}`)
}

export function formatFailSafeError(err: unknown): string {
  if (err instanceof Error) {
    return err.message || err.name
  }
  return String(err)
}