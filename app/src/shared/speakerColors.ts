import { AUDIO_SPEAKER } from './audioUpload'
import { FOLDER_COLORS } from './folderAppearance'
import { micVoice } from './micVoice'

export const SPEAKER_COLORS = Object.keys(FOLDER_COLORS).filter(color => color !== 'default')

/** Append newly named speakers without renumbering names already shown. */
export function speakerOrder(previous: readonly string[], names: readonly (string | null)[]): string[] {
  return [...new Set([...previous, ...names.filter((name): name is string => !!name?.trim() && name !== AUDIO_SPEAKER)])]
}

export function speakerColor(track: string, name: string | null | undefined, order: readonly string[]): number | undefined {
  // the other side's names, and the voices told apart in a room on the mic
  const index = (track === 'them' || micVoice({ track, speaker: name })) && name && name !== AUDIO_SPEAKER ? order.indexOf(name) : -1
  return index < 0 ? undefined : index % SPEAKER_COLORS.length
}
