import { effectsVolume, loadSoundFile, playSoundOnce } from '../audio/soundPlayer'
import {
  playExclusiveLoop,
  stopExclusiveLoop,
  type SoundHandle,
} from '../audio/soundPlayer'

const cached = new Map<string, string | null>()
const warned = new Set<string>()

async function spellSoundUrl(fileName: string | null | undefined): Promise<string | null> {
  const bare = (fileName ?? '').trim()
  if (!bare) {
    return null
  }
  const key = bare.toLowerCase()
  if (cached.has(key)) {
    return cached.get(key) ?? null
  }
  const url = await loadSoundFile(bare)
  cached.set(key, url)
  if (!url && !warned.has(key)) {
    warned.add(key)
  }
  return url
}

export async function playSpellFxSoundOnce(
  fileName: string | null | undefined,
): Promise<SoundHandle | null> {
  const url = await spellSoundUrl(fileName)
  if (!url) {
    return null
  }
  return playSoundOnce(url, effectsVolume())
}

export async function beginSpellFxTravelLoop(
  fileName: string | null | undefined,
): Promise<boolean> {
  const url = await spellSoundUrl(fileName)
  if (!url) {
    return false
  }
  const handle = await playExclusiveLoop(url, effectsVolume())
  return handle != null
}

export function endSpellFxTravelLoop(fadeMs = 120): void {
  stopExclusiveLoop(fadeMs)
}