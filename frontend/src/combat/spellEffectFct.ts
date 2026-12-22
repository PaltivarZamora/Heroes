import type { AbilityRow, ReferenceCatalog } from '../town/catalog'
import { conditionIsBuff, conditionName } from '../town/catalog'
import type { CombatSide, CombatStack } from './battle'
import { stackCombatSpeed } from './battle'
import { layerFieldValue } from './combatStatLayer'
import {
  combatDisplayEvent,
  fctDamageLine,
  fctHealLine,
  fctImmuneLine,
  fctKillLine,
  fctReviveLine,
  type FctLine,
  type HitDisplayBundle,
} from './combatDisplayEvent'
import { orderFctLines } from './combatFctFormat'
import { statLabelForFct } from './combatFctStatLabel'
import { applySpellEffectSourceTags } from './spellEffectSourceTags'
export type SpellTargetEffectMeta = {
  damage: number
  kills: number
  damageAttempted: boolean
  missed: boolean
  parried: boolean
  fortifyNegated: boolean
  healed: number
  revived: number
  resisted: FctLine[]
  /** Elemental immunity (stats.element) — no damage, grey Immune FCT. */
  elementImmune: boolean
  /** Heal/revive effect targeted this stack (may show +0 if no HP/qty gained). */
  healAttempted: boolean
  reviveAttempted: boolean
}

export type SpellDisplaySnapshot = {
  qty: number
  topHealth: number
  conditions: Record<number, number> | undefined
  speed: number | null
  defense: number
  resistance: number
  minDmg: number
  maxDmg: number
  oneOffJson: string
  timedDamagePct: number
  defensePct: number
  resistancePct: number
}

export function spellOneOffPayload(stack: CombatStack): Record<string, unknown> {
  const pick = {
    outputMods: stack.outputMods,
    mitigationPct: stack.mitigationPct,
    speedMod: stack.speedMod,
    speedBoost: stack.speedBoost,
    speedUses: stack.speedUses,
    speedLock: stack.speedLock,
    maxDmgMult: stack.maxDmgMult,
    minDmgMult: stack.minDmgMult,
    dmgMultRoundsLeft: stack.dmgMultRoundsLeft,
    defenseSet: stack.defenseSet,
    defenseSetRoundsLeft: stack.defenseSetRoundsLeft,
    resistanceSet: stack.resistanceSet,
    resistanceSetRoundsLeft: stack.resistanceSetRoundsLeft,
    defensePct: stack.defensePct,
    defenseFloor: stack.defenseFloor,
    defenseDiv: stack.defenseDiv,
    defenseMult: stack.defenseMult,
    defenseBonus: stack.defenseBonus,
    timedDamagePct: stack.timedDamagePct,
    resistancePct: stack.resistancePct,
    resistanceMult: stack.resistanceMult,
    resistanceBonus: stack.resistanceBonus,
    critPctBonus: stack.critPctBonus,
    critAmtBonus: stack.critAmtBonus,
    minCritBonusDmg: stack.minCritBonusDmg,
    chargeRush: stack.chargeRush,
    ignoreMinRangePenalty: stack.ignoreMinRangePenalty,
    parryPhysicalUses: stack.parryPhysicalUses,
    barragePct: stack.barragePct,
    barrageUsesLeft: stack.barrageUsesLeft,
    markHitsLeft: stack.markHitsLeft,
    preventsCriticalRoundsLeft: stack.preventsCriticalRoundsLeft,
    immunityHitsLeft: stack.immunityHitsLeft,
    doubleTapUsesLeft: stack.doubleTapUsesLeft,
    preemptiveStrikeUsesLeft: stack.preemptiveStrikeUsesLeft,
    battleCryRetaliation: stack.battleCryRetaliation,
    deflect: stack.deflect,
    spellReflect: stack.spellReflect,
    ignoreTargetArmor: stack.ignoreTargetArmor,
    ignoreTargetArmorPhysicalOnly: stack.ignoreTargetArmorPhysicalOnly,
    ignoreTargetArmorRoundsLeft: stack.ignoreTargetArmorRoundsLeft,
    reflect: stack.reflect,
    fervor: stack.fervor,
    killOnOverflow: stack.killOnOverflow,
    guardianAngel: stack.guardianAngel,
    ignoresSublethal: stack.ignoresSublethal,
    lastStand: stack.lastStand,
    debuffImmunityRoundsLeft: stack.debuffImmunityRoundsLeft,
    conditionImmunityUsesLeft: stack.conditionImmunityUsesLeft,
    extraTurnThisRound: stack.extraTurnThisRound,
    exposed: stack.exposed,
    vampiricStrike: stack.vampiricStrike,
    disarm: stack.disarm,
    evasion: stack.evasion,
    statBuff: stack.statBuff,
    statShred: stack.statShred,
    statFlat: stack.statFlat,
  }
  return pick
}

export function snapshotSpellDisplayStack(
  stack: CombatStack,
  catalog: ReferenceCatalog,
): SpellDisplaySnapshot {
  return {
    qty: stack.qty,
    topHealth: stack.topHealth,
    conditions: stack.conditions ? { ...stack.conditions } : undefined,
    speed: stackCombatSpeed(stack, catalog),
    defense: layerFieldValue(stack, catalog, 'defense'),
    resistance: layerFieldValue(stack, catalog, 'resistance'),
    minDmg: layerFieldValue(stack, catalog, 'minDmg'),
    maxDmg: layerFieldValue(stack, catalog, 'maxDmg'),
    oneOffJson: JSON.stringify(spellOneOffPayload(stack)),
    timedDamagePct: stack.timedDamagePct?.pct ?? 0,
    defensePct: stack.defensePct ?? 0,
    resistancePct: stack.resistancePct ?? 0,
  }
}

function lineKindForTarget(
  casterSide: CombatSide,
  targetSide: CombatSide,
): 'buff' | 'debuff' {
  return targetSide === casterSide ? 'buff' : 'debuff'
}

function statDeltaLine(
  casterSide: CombatSide,
  targetSide: CombatSide,
  catalog: ReferenceCatalog,
  statKey: string,
  before: number,
  after: number,
  asPercent = false,
): FctLine | null {
  const delta = after - before
  if (delta === 0) {
    return null
  }
  const kind = lineKindForTarget(casterSide, targetSide)
  return {
    kind,
    statLabel: statLabelForFct(catalog, statKey),
    delta,
    asPercent,
  }
}

function tagLine(
  casterSide: CombatSide,
  targetSide: CombatSide,
  label: string,
): FctLine {
  return {
    kind: lineKindForTarget(casterSide, targetSide),
    statLabel: label,
    delta: 0,
    tagOnly: true,
  }
}

export function fctResistedAbilityLine(abilityName: string): FctLine {
  return { kind: 'resisted', label: abilityName }
}

function conditionGainedLines(
  catalog: ReferenceCatalog,
  before: Record<number, number> | undefined,
  after: Record<number, number> | undefined,
): FctLine[] {
  const lines: FctLine[] = []
  const ids = new Set([
    ...Object.keys(before ?? {}).map((k) => Number(k)),
    ...Object.keys(after ?? {}).map((k) => Number(k)),
  ])
  for (const id of ids) {
    const prev = before?.[id] ?? 0
    const next = after?.[id] ?? 0
    if (next <= 0 || next <= prev) {
      continue
    }
    const buff = conditionIsBuff(catalog, id)
    lines.push(
      buff
        ? { kind: 'condition_good', label: conditionName(catalog, id) }
        : { kind: 'condition_bad', label: conditionName(catalog, id) },
    )
  }
  return lines
}

function percentFieldLines(
  catalog: ReferenceCatalog,
  casterSide: CombatSide,
  targetSide: CombatSide,
  before: SpellDisplaySnapshot,
  after: SpellDisplaySnapshot,
): FctLine[] {
  const lines: FctLine[] = []
  const pairs: [string, number, number][] = [
    ['damage', before.timedDamagePct, after.timedDamagePct],
    ['defense', before.defensePct, after.defensePct],
    ['resistance', before.resistancePct, after.resistancePct],
  ]
  for (const [key, b, a] of pairs) {
    const line = statDeltaLine(casterSide, targetSide, catalog, key, b, a, true)
    if (line) {
      lines.push(line)
    }
  }
  return lines
}

export function spellEffectFctLines(
  catalog: ReferenceCatalog,
  casterSide: CombatSide,
  targetSide: CombatSide,
  ability: AbilityRow,
  before: SpellDisplaySnapshot,
  after: CombatStack,
  meta: SpellTargetEffectMeta,
): FctLine[] {
  const lines: FctLine[] = []
  if (meta.kills > 0) {
    const k = fctKillLine(meta.kills)
    if (k) {
      lines.push(k)
    }
  }
  if (meta.revived > 0) {
    const r = fctReviveLine(meta.revived)
    if (r) {
      lines.push(r)
    }
  }
  if (meta.elementImmune) {
    lines.push(fctImmuneLine())
  } else if (meta.damageAttempted && !meta.missed && !meta.parried) {
    lines.push(fctDamageLine(meta.fortifyNegated ? 0 : meta.damage))
  }
  if (meta.healed > 0) {
    const h = fctHealLine(meta.healed)
    if (h) {
      lines.push(h)
    }
  } else if (
    (meta.healAttempted || meta.reviveAttempted) &&
    meta.healed === 0 &&
    meta.revived === 0
  ) {
    const h = fctHealLine(0)
    if (h) {
      lines.push(h)
    }
  }
  const afterSnap = snapshotSpellDisplayStack(after, catalog)
  lines.push(
    ...conditionGainedLines(catalog, before.conditions, after.conditions),
  )
  const statKeys = [
    ['speed', before.speed, afterSnap.speed],
    ['defense', before.defense, afterSnap.defense],
    ['resistance', before.resistance, afterSnap.resistance],
    ['minDmg', before.minDmg, afterSnap.minDmg],
    ['maxDmg', before.maxDmg, afterSnap.maxDmg],
  ] as const
  let statChanged = false
  for (const [key, b, a] of statKeys) {
    if (b == null || a == null) {
      continue
    }
    const line = statDeltaLine(
      casterSide,
      targetSide,
      catalog,
      key,
      b,
      a,
      false,
    )
    if (line) {
      statChanged = true
      lines.push(line)
    }
  }
  const pctLines = percentFieldLines(
    catalog,
    casterSide,
    targetSide,
    before,
    afterSnap,
  )
  if (pctLines.length > 0) {
    statChanged = true
    lines.push(...pctLines)
  }
  const oneOffChanged = before.oneOffJson !== afterSnap.oneOffJson
  if (oneOffChanged && !statChanged) {
    lines.push(tagLine(casterSide, targetSide, ability.name))
  }
  if (meta.resisted.length > 0) {
    lines.push(...meta.resisted)
  }
  return orderFctLines(lines)
}

export function spellDisplayBundle(
  stack: CombatStack,
  lines: FctLine[],
): HitDisplayBundle | null {
  if (lines.length === 0) {
    return null
  }
  return {
    targetId: stack.id,
    events: [combatDisplayEvent(stack, lines)],
  }
}

function resolveSpellFctFlushAfter(
  row: {
    beforeStack: CombatStack
    meta: SpellTargetEffectMeta
  },
  after: CombatStack | null | undefined,
): CombatStack | null {
  if (after != null) {
    return after
  }
  const { meta, beforeStack } = row
  const hasEffect =
    meta.damageAttempted ||
    meta.kills > 0 ||
    meta.healed > 0 ||
    meta.revived > 0 ||
    meta.healAttempted ||
    meta.reviveAttempted ||
    meta.resisted.length > 0 ||
    meta.elementImmune
  if (!hasEffect) {
    return null
  }
  const qty = Math.max(0, beforeStack.qty - meta.kills)
  return {
    ...beforeStack,
    qty,
    topHealth: qty > 0 ? beforeStack.topHealth : 0,
  }
}

export class SpellFctSink {
  private readonly accum = new Map<
    string,
    {
      before: SpellDisplaySnapshot
      beforeStack: CombatStack
      meta: SpellTargetEffectMeta
      targetSide: CombatSide
    }
  >()

  private readonly catalog: ReferenceCatalog
  private readonly casterSide: CombatSide
  private readonly ability: AbilityRow
  private readonly push: (bundle: HitDisplayBundle) => void
  private readonly onTaggedStack?: (stackId: string, stack: CombatStack) => void

  constructor(
    catalog: ReferenceCatalog,
    casterSide: CombatSide,
    ability: AbilityRow,
    push: (bundle: HitDisplayBundle) => void,
    onTaggedStack?: (stackId: string, stack: CombatStack) => void,
  ) {
    this.catalog = catalog
    this.casterSide = casterSide
    this.ability = ability
    this.push = push
    this.onTaggedStack = onTaggedStack
  }

  emptyMeta(): SpellTargetEffectMeta {
    return {
      damage: 0,
      kills: 0,
      damageAttempted: false,
      missed: false,
      parried: false,
      fortifyNegated: false,
      healed: 0,
      revived: 0,
      resisted: [],
      elementImmune: false,
      healAttempted: false,
      reviveAttempted: false,
    }
  }

  begin(stack: CombatStack): SpellTargetEffectMeta {
    if (!this.accum.has(stack.id)) {
      this.accum.set(stack.id, {
        before: snapshotSpellDisplayStack(stack, this.catalog),
        beforeStack: { ...stack },
        meta: this.emptyMeta(),
        targetSide: stack.side,
      })
    }
    return this.accum.get(stack.id)!.meta
  }

  resist(stackId: string, line: FctLine): void {
    const row = this.accum.get(stackId)
    if (row) {
      row.meta.resisted.push(line)
    }
  }

  flush(stackId: string, after: CombatStack | null | undefined): void {
    const row = this.accum.get(stackId)
    if (!row) {
      return
    }
    const afterStack = resolveSpellFctFlushAfter(row, after)
    if (!afterStack) {
      this.accum.delete(stackId)
      return
    }
    const tagged = applySpellEffectSourceTags(
      this.catalog,
      this.ability.id,
      row.before,
      afterStack,
    )
    this.onTaggedStack?.(stackId, tagged)
    const lines = spellEffectFctLines(
      this.catalog,
      this.casterSide,
      row.targetSide,
      this.ability,
      row.before,
      tagged,
      row.meta,
    )
    const bundle = spellDisplayBundle(tagged, lines)
    if (bundle) {
      this.push(bundle)
    }
    this.accum.delete(stackId)
  }

  flushRemaining(findStack: (id: string) => CombatStack | undefined): void {
    for (const id of [...this.accum.keys()]) {
      this.flush(id, findStack(id))
    }
  }

  hasPending(stackId: string): boolean {
    return this.accum.has(stackId)
  }
}