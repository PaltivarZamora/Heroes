import type { ReferenceCatalog } from '../town/catalog'

const FALLBACK: Record<string, string> = {
  speed: 'Speed',
  defense: 'Defense',
  resistance: 'Resistance',
  minDmg: 'Min damage',
  maxDmg: 'Max damage',
  maxHp: 'Health',
  crit: 'Crit',
  phys_dmg: 'Physical damage',
  magic_dmg: 'Magic damage',
}

export function statLabelForFct(
  catalog: ReferenceCatalog,
  statKey: string,
): string {
  const row = catalog.stat.find(
    (entry) =>
      entry.key === statKey ||
      entry.name?.toLowerCase() === statKey.toLowerCase(),
  )
  if (row?.name?.trim()) {
    return row.name.trim()
  }
  return FALLBACK[statKey] ?? statKey
}