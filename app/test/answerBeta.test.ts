import { expect, it, vi, afterEach } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AnswerText } from '../src/renderer/src/components/AnswerText'

afterEach(() => vi.unstubAllGlobals())
it('keeps main word rendering by default and uses the approved reveal only for Beta answers', () => {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) })
  const props = { md: 'Read `two words` and **the guide**.', live: true, sources: [], onSource() {} }
  const classic = renderToStaticMarkup(createElement(AnswerText, props))
  expect(classic).toContain('class="fw"')
  expect(classic).not.toContain('answer-word')
  const enhanced = renderToStaticMarkup(createElement(AnswerText, { ...props, wordLimit: Infinity }))
  expect(enhanced).toContain('class="answer-word"')
  expect(enhanced).not.toContain('class="fw"')
})
