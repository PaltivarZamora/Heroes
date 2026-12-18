import type { CombatStack } from './battle'
import type { HitDisplayBundle } from './combatDisplayEvent'
import type { CombatFctSink } from './CombatFctLayer'
import { bundlesWithLines } from './combatDisplayBuilders'

/** Single entry for FCT popups + badge sync (works with FCT disabled — badges only). */
export function emitCombatDisplay(
  sink: CombatFctSink | null | undefined,
  stacks: CombatStack[],
  bundles: HitDisplayBundle | HitDisplayBundle[] | null | undefined,
): void {
  if (!sink || bundles == null) {
    return
  }
  const list = bundlesWithLines(
    Array.isArray(bundles) ? bundles : [bundles],
  )
  for (const bundle of list) {
    sink.emitBundle(bundle, stacks)
  }
}