import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { WHISPER_LANGUAGES, pickableLanguages, spokenLanguageName, spokenOf, whisperLanguage, type Spoken } from '../src/shared/spoken'
import { loadSettings, spokenSetting, updateSettings } from '../src/main/settings'

describe('the spoken language setting', () => {
  it('is English only unless Multi-language was picked', () => {
    expect(spokenOf(undefined)).toBe('en')
    expect(spokenOf('en')).toBe('en')
    expect(spokenOf('multi')).toBe('multi')
    expect(spokenOf('klingon')).toBe('en')
    expect(spokenSetting({})).toBe('en')
    expect(spokenSetting({ spoken: 'multi' })).toBe('multi')
  })
  it('can be one other language whisper knows', () => {
    expect(spokenOf('es')).toBe('es')
    expect(spokenOf('haw')).toBe('haw')
    expect(spokenOf('es-ES')).toBe('en')
    expect(spokenSetting({ spoken: 'es' })).toBe('es')
    expect(WHISPER_LANGUAGES).toBe(99)
  })
  it('names the languages in the interface\'s language, its own first and the rest sorted, English left to English only', () => {
    expect(spokenLanguageName('es', 'es')).toBe('Español')
    expect(spokenLanguageName('de', 'es')).toBe('Alemán')
    expect(spokenLanguageName('es', 'en')).toBe('Spanish')
    const list = pickableLanguages('es')
    expect(list).toHaveLength(98)
    expect(list.map((l) => l.code)).not.toContain('en')
    expect(list[0]).toEqual({ code: 'es', name: 'Español' })
    const rest = list.slice(1).map((l) => l.name)
    expect(rest).toEqual([...rest].sort((a, b) => a.localeCompare(b, 'es')))
    // an English interface has no language of its own to put first; Norwegian and Filipino go by whisper's codes
    expect(pickableLanguages('en')[0].name).toBe('Afrikaans')
    expect(pickableLanguages('nb')[0].code).toBe('no')
    expect(pickableLanguages('fil')[0].code).toBe('tl')
    expect(pickableLanguages('pt-BR')[0].code).toBe('pt')
  })
  it('a value kept is one whisper knows, so nothing else reaches the transcriber', () => {
    const known: Spoken[] = ['en', 'multi', 'es', 'haw']
    // @ts-expect-error not a language whisper knows
    const unknown: Spoken = 'klingon'
    expect(known.map(spokenOf)).toEqual(known)
    expect(spokenOf(unknown)).toBe('en')
  })
  it('English only is the default, so only Multi-language is written down', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'yogurt-spoken-')), 'settings.json')
    updateSettings(file, { spoken: 'multi' })
    expect(loadSettings(file).spoken).toBe('multi')
    updateSettings(file, { spoken: undefined })
    expect(JSON.parse(readFileSync(file, 'utf8'))).not.toHaveProperty('spoken')
  })
  it('whisper is told English for English only, and left to detect for Multi-language', () => {
    expect(whisperLanguage('en')).toBe('en')
    expect(whisperLanguage('multi')).toBeUndefined()
    expect(whisperLanguage('es')).toBe('es')
  })
})
