import type { CombatStack } from './battle'
import { isHeroStack } from './battle'
import { flipBattleUnitForSide } from './battleUnitSheet'
import { flipHeroMountBattleForSide } from './combatHeroMountArt'
import type { StackBattleVisual } from './combatUnitAnimVisual'

export function resolveStackIconLineFlipX(
  stack: CombatStack,
  visual: StackBattleVisual | undefined,
): boolean {
  if (visual?.flipX != null) {
    return visual.flipX
  }
  if (isHeroStack(stack)) {
    return flipHeroMountBattleForSide(stack.side)
  }
  return flipBattleUnitForSide(stack.side)
}