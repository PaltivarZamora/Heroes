import { appendBattleAnimCombatLog } from './battleAnimLogBridge'
import { traceBattleFreeze } from './battleFreezeTrace'

export function logBattleOpenPhase(message: string): void {
  appendBattleAnimCombatLog(`[Dev] battle-open: ${message}`)
  traceBattleFreeze(`open: ${message}`)
}

export async function battleOpenPhase<T>(
  label: string,
  work: () => Promise<T>,
): Promise<T> {
  const t0 = performance.now()
  logBattleOpenPhase(`${label} start`)
  try {
    const result = await work()
    logBattleOpenPhase(
      `${label} done ${Math.round(performance.now() - t0)}ms`,
    )
    return result
  } catch (err) {
    const detail =
      err instanceof Error ? err.message : String(err ?? 'unknown')
    logBattleOpenPhase(
      `${label} error ${Math.round(performance.now() - t0)}ms — ${detail}`,
    )
    throw err
  }
}