import { prepareFixedFight, type FixedFightKind } from '../session/fixedFight'
import { fetchSave, isGameSession } from '../session/saves'
import type { GameSession } from '../session/types'
import { getSession, setSession } from '../session/store'
import { refreshCatalogFromDb } from '../town/catalog'
import { clearBattleFreezeTrace, readBattleFreezeTrace } from '../combat/battleFreezeTrace'
import type { DevTurnStartHazardVariant } from './devTurnStartHazardTest'

export type DevBattleReproCombat = {
  attackerHeroId: string
  defenderHeroId?: string
  defenderMobId?: string
  navalLayout?: import('../combat/naval').NavalLayoutKind
}

export type InstallDevBattleReproOpts = {
  startCombat: (fight: DevBattleReproCombat) => void
  onLoaded: () => void
}

export function installDevBattleRepro(opts: InstallDevBattleReproOpts): void {
  if (!import.meta.env.DEV) {
    return
  }
  const api = {
    async loadSave(saveId: number) {
      clearBattleFreezeTrace()
      const detail = await fetchSave(saveId)
      if (!isGameSession(detail.gameState)) {
        throw new Error('Save corrupt')
      }
      try {
        await refreshCatalogFromDb()
      } catch {
        // load save anyway
      }
      setSession(detail.gameState)
      opts.onLoaded()
      return detail.name
    },
    startFixedFight(kind: FixedFightKind) {
      clearBattleFreezeTrace()
      const result = prepareFixedFight(getSession(), kind)
      if ('error' in result) {
        throw new Error(result.error)
      }
      setSession(result.session)
      opts.startCombat({
        attackerHeroId: result.heroId,
        defenderHeroId: result.defenderHeroId ?? undefined,
        defenderMobId: result.mobId ?? undefined,
        navalLayout: result.navalLayout,
      })
      return result.notice
    },
    async loadSaveAndFightYourself(saveId: number) {
      const name = await api.loadSave(saveId)
      const notice = api.startFixedFight('fight_yourself')
      return { name, notice }
    },
    startHolyWrathFight() {
      return api.startFixedFight('holy_wrath')
    },
    readFreezeTrace: readBattleFreezeTrace,
    clearFreezeTrace: clearBattleFreezeTrace,
    getSession: () => getSession() as GameSession,
    /** DEV: open combat summary over current battle (overlay cleanup test). */
    forceBattleSummary() {
      window.dispatchEvent(new CustomEvent('heroes-dev-force-battle-summary'))
    },
    /** DEV: same path as clicking a valid hero-cast target (finishHeroCast). */
    castHeroAbility(abilityId: number, targetStackId: string) {
      window.dispatchEvent(
        new CustomEvent('heroes-dev-cast-hero-ability', {
          detail: { abilityId, targetStackId },
        }),
      )
    },
    /** Same handler as battlefield pointerdown (hex-click cast path). */
    hexClick(q: number, r: number) {
      window.dispatchEvent(
        new CustomEvent('heroes-dev-hex-click', {
          detail: { q, r },
        }),
      )
    },
    /** DEV: Fire/Storm under active stack, 1 HP — re-runs turn-start hazards. */
    seedTurnStartHazard(variant: DevTurnStartHazardVariant) {
      window.dispatchEvent(
        new CustomEvent('heroes-dev-turn-start-hazard', {
          detail: { variant },
        }),
      )
    },
    peekStacks() {
      const w = window as unknown as {
        __heroesPeekStacks?: () => import('../combat/battle').CombatStack[]
      }
      return w.__heroesPeekStacks?.() ?? []
    },
  }
  ;(window as unknown as { __heroesBattleRepro: typeof api }).__heroesBattleRepro =
    api
}