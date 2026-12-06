import type { ReferenceCatalog } from '../town/catalog'
import { unitById } from '../town/catalog'
import type { CombatBattle } from './battle'
import {
  latestDisappearEndMs,
  scheduleMidBattleDisappears,
  type ScheduledMidBattleDisappear,
} from './battleDisappear'
import type { MidBattleLeaveFieldSlot } from './battleLeaveField'
import { battleAnimSettings } from './battleAnimConfig'
import type { BattleUnitSheetSet } from './battleUnitSheet'
import { preloadBattleUnitSheetsForBattle } from './battleUnitSheet'

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms)
  })
}

export type MidBattleDisappearPaint = {
  scheduled: ScheduledMidBattleDisappear[]
  startedMs: number
}

/** Display-only Disappear step before stacks leave battle state. */
export async function runMidBattleDisappearPresentation(opts: {
  catalog: ReferenceCatalog
  battle: CombatBattle
  slots: MidBattleLeaveFieldSlot[]
  originMs: number
  sheets: Map<number, BattleUnitSheetSet | null>
  hexPx: number
  setPaint: (paint: MidBattleDisappearPaint | null) => void
  isCancelled: () => boolean
}): Promise<void> {
  const { catalog, slots, originMs, setPaint, isCancelled } = opts
  if (slots.length === 0) {
    return
  }
  const unitIds = [...new Set(slots.map((row) => row.unitId))]
  let sheets = opts.sheets
  const missing = unitIds.filter((id) => !sheets.has(id))
  if (missing.length > 0) {
    const loaded = await preloadBattleUnitSheetsForBattle(
      catalog,
      missing,
      (id) => unitById(catalog, id),
    )
    sheets = new Map(sheets)
    for (const [id, set] of loaded) {
      sheets.set(id, set)
    }
  }
  const settings = battleAnimSettings(catalog)
  const scheduled = scheduleMidBattleDisappears(
    catalog,
    settings,
    slots,
    originMs,
    sheets,
  )
  const sessionEndMs = latestDisappearEndMs(scheduled)
  if (sessionEndMs <= originMs) {
    return
  }
  setPaint({ scheduled, startedMs: originMs })
  while (!isCancelled()) {
    const now = performance.now()
    if (now >= sessionEndMs) {
      break
    }
    await sleepMs(16)
  }
  setPaint(null)
}