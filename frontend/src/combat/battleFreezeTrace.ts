const TRACE_KEY = 'heroes-battle-freeze-trace'
const TRACE_MAX_LINES = 500

export function clearBattleFreezeTrace(): void {
  try {
    sessionStorage.removeItem(TRACE_KEY)
  } catch {
    // ignore quota / privacy mode
  }
}

export function readBattleFreezeTrace(): string {
  try {
    return sessionStorage.getItem(TRACE_KEY) ?? ''
  } catch {
    return ''
  }
}

/** Survives tab lock — used for battle-open phase steps only (via logBattleOpenPhase). */
export function traceBattleFreeze(step: string): void {
  const line = `${Date.now()}\t${performance.now().toFixed(2)}\t${step}`
  try {
    const prev = sessionStorage.getItem(TRACE_KEY)
    const lines = prev ? prev.split('\n') : []
    lines.push(line)
    while (lines.length > TRACE_MAX_LINES) {
      lines.shift()
    }
    sessionStorage.setItem(TRACE_KEY, lines.join('\n'))
  } catch {
    // ignore
  }
}