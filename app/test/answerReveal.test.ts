import { expect, it } from 'vitest'
import { AnswerReveal, ANSWER_WORD_MS, answerWordCount, completeAnswerMarkdown, revealAnswerDoc } from '../src/shared/answerReveal'
import { agentCitationDoc as citationDoc } from '../src/shared/citations'

it.each(['**bold words', '_italic words', '[guide](https://example.test', '`two words', '```js\ntwo words'])('holds incomplete Markdown %s', tail => {
  expect(completeAnswerMarkdown('Read this. ' + tail)).toBe('Read this. ')
})
it.each(['**bold words** ', '_italic words_ ', '[guide](https://example.test) ', '`two words` ', '```js\ntwo words\n```\n'])('releases balanced Markdown %s', tail => {
  expect(completeAnswerMarkdown('Read this. ' + tail)).toBe('Read this. ' + tail)
})
it('waits for the last plain word, respects escaped punctuation and internal underscores', () => {
  expect(completeAnswerMarkdown('A partial wor')).toBe('A partial ')
  expect(completeAnswerMarkdown('A snake_case value.')).toBe('A snake_case value.')
  expect(completeAnswerMarkdown('A \\*literal\\* word.')).toBe('A \\*literal\\* word.')
})
it('counts text words but treats inline code and fenced code as whole elements', () => {
  const doc = citationDoc('Two **bold words** and `two code words`.\n\n```js\nconst x = 1\n```\n\nLast paragraph.', [], false, false)
  // Code punctuation is a separate text node, just as text-node whitespace splitting specifies.
  expect(answerWordCount(doc)).toBe(9)
  const partial = revealAnswerDoc(doc, 5)
  expect(JSON.stringify(partial)).toContain('two code words')
  expect(JSON.stringify(partial)).not.toContain('const x')
  expect(JSON.stringify(revealAnswerDoc(doc, 7))).toContain('const x = 1')
  expect(JSON.stringify(revealAnswerDoc(doc, 7))).not.toContain('Last paragraph')
})
it('releases one word every 75ms and keeps buffered validated answers moving after completion', () => {
  const r = new AnswerReveal()
  r.update('', 0, true, false, false, 0)
  r.update('One two three.', 3, false, true, false, 100)
  expect(ANSWER_WORD_MS).toBe(75); expect(r.shown).toBe(0)
  r.tick(174); expect(r.shown).toBe(0)
  r.tick(175); expect(r.shown).toBe(1)
  r.tick(250); expect(r.shown).toBe(2)
  r.tick(325); expect(r.shown).toBe(3); expect(r.pending).toBe(false)
})
it('incoming chunks do not restart the word cadence, and stream end flushes held syntax', () => {
  const r = new AnswerReveal()
  r.update('One ', 1, true, false, false, 0)
  r.update('One two ', 2, true, false, false, 50)
  r.tick(75); expect(r.shown).toBe(1)
  r.update('One two **unfinished', 3, false, true, false, 80)
  expect(r.shown).toBe(3); expect(r.pending).toBe(false)
})
it.each(['saved', 'stop', 'failure', 'reduced'])('shows %s answers in full immediately', kind => {
  const r = new AnswerReveal()
  if (kind !== 'saved') r.update('', 0, true, false, false, 0)
  r.update('All words now.', 3, kind === 'reduced', kind === 'saved', kind === 'reduced', 1)
  expect(r.shown).toBe(3); expect(r.animate).toBe(false); expect(r.pending).toBe(false)
})
it('leaves citation-looking text inside code untouched', () => {
  const doc = citationDoc('`[1]`\n\n```\n[1]\n```', [], false, false)
  expect(JSON.stringify(doc).match(/\[1\]/g)).toHaveLength(2)
})
