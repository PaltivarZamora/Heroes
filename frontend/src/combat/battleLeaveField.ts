import type { CombatBattle } from './battle'

/** Presentation + resolve: unit removed without death (e.g. Unstable Rift dissipate). */
export type MidBattleLeaveFieldSlot = {
  kind: 'battle_leave_field'
  stackId: string
  unitId: number
  q: number
  r: number
}

export function midBattleLeaveFieldSlot(
  stackId: string,
  unitId: number,
  q: number,
  r: number,
): MidBattleLeaveFieldSlot {
  return { kind: 'battle_leave_field', stackId, unitId, q, r }
}

/**
 * After a successful unit attack: spend one scheduled rift shot.
 * Returns a leave slot when the last shot was fired (stack stays until presentation).
 */
export function applyRiftShotAfterOffensiveAttack(
  battle: CombatBattle,
  attackerId: string,
): { battle: CombatBattle; leave?: MidBattleLeaveFieldSlot } {
  const attacker = battle.stacks.find((row) => row.id === attackerId)
  if (
    !attacker ||
    attacker.qty <= 0 ||
    attacker.silenceShotsLeft == null ||
    attacker.silenceShotsLeft <= 0
  ) {
    return { battle }
  }
  const left = attacker.silenceShotsLeft - 1
  if (left > 0) {
    return {
      battle: {
        ...battle,
        stacks: battle.stacks.map((row) =>
          row.id === attackerId ? { ...row, silenceShotsLeft: left } : row,
        ),
      },
    }
  }
  return {
    battle: {
      ...battle,
      stacks: battle.stacks.map((row) =>
        row.id === attackerId ? { ...row, silenceShotsLeft: 0 } : row,
      ),
    },
    leave: midBattleLeaveFieldSlot(
      attacker.id,
      attacker.unitId,
      attacker.q,
      attacker.r,
    ),
  }
}

/** Remove a living stack without wipe/tombstone/death bookkeeping. */
export function removeStackLeavesField(
  battle: CombatBattle,
  stackId: string,
): CombatBattle {
  if (!battle.stacks.some((row) => row.id === stackId && row.qty > 0)) {
    return battle
  }
  const stacks = battle.stacks.filter((row) => row.id !== stackId)
  const removedIdx = battle.order.indexOf(stackId)
  const order = battle.order.filter((id) => id !== stackId)
  let activeIndex = battle.activeIndex
  if (removedIdx >= 0 && removedIdx < activeIndex) {
    activeIndex = Math.max(0, activeIndex - 1)
  } else if (activeIndex >= order.length) {
    activeIndex = Math.max(0, order.length - 1)
  }
  return { ...battle, stacks, order, activeIndex }
}