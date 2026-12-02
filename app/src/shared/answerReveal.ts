import type { PMNode } from './markdown'

export const ANSWER_WORD_MS = 75

/** Hold incomplete Markdown syntax, rather than turning its punctuation into visible answer text. */
export function completeAnswerMarkdown(text: string): string {
  const marks: Array<{ token: string; at: number }> = []
  for (let i = 0; i < text.length;) {
    if (text[i] === '\\') { i += 2; continue }
    const rest = text.slice(i)
    const fence = /^(?:`{3,}|~{3,})/.exec(rest)
    if (fence && /(?:^|\n)[ \t]*$/.test(text.slice(0, i))) {
      const end = new RegExp('(?:^|\\n)[ \\t]*' + fence[0] + '[ \\t]*(?=\\n|$)', 'g')
      end.lastIndex = i + fence[0].length
      const close = end.exec(text)
      if (!close) return text.slice(0, Math.min(i, marks[0]?.at ?? i))
      i = close.index + close[0].length; continue
    }
    if (text[i] === '`') {
      const token = /^`+/.exec(rest)![0]
      const end = new RegExp('(?<!`)' + token + '(?!`)', 'g'); end.lastIndex = i + token.length
      const close = end.exec(text)
      if (!close) return text.slice(0, Math.min(i, marks[0]?.at ?? i))
      i = close.index + token.length; continue
    }
    if (text[i] === '[') {
      let end = i + 1
      while (end < text.length && (text[end] !== ']' || text[end - 1] === '\\')) end++
      if (end === text.length || end === text.length - 1 && !/^\[[\d,\s]+\]$/.test(text.slice(i))) return text.slice(0, Math.min(i, marks[0]?.at ?? i))
      if (text[end + 1] === '(') {
        let depth = 1, to = end + 2
        for (; to < text.length && depth; to++) {
          if (text[to] === '\\') { to++; continue }
          if (text[to] === '(') depth++
          if (text[to] === ')') depth--
        }
        if (depth) return text.slice(0, Math.min(i, marks[0]?.at ?? i))
        i = to; continue
      }
    }
    if (text[i] === '*' || text[i] === '_') {
      const top = marks.at(-1)
      if (top && rest.startsWith(top.token) && !/\s/.test(text[i - 1] ?? ' ')) { marks.pop(); i += top.token.length; continue }
      const token = rest.startsWith('**') ? '**' : rest.startsWith('__') ? '__' : rest[0]
      const insideWord = token[0] === '_' && /[\p{L}\p{N}]/u.test(text[i - 1] ?? '')
      if (!insideWord && !/\s/.test(text[i + token.length] ?? '') && !(!text[i + token.length] && token.length === 1)) marks.push({ token, at: i })
      i += token.length; continue
    }
    i++
  }
  if (marks.length) return text.slice(0, marks[0].at)
  // The last plain word may still be arriving, even when the formatting is balanced.
  return /[\p{L}\p{N}]$/u.test(text) ? text.replace(/\S+$/, '') : text
}

const atomic = (node: PMNode) => node.type === 'codeBlock' || node.marks?.some(mark => mark.type === 'code')
export function answerWordCount(node: PMNode): number {
  if (atomic(node)) return 1
  if (node.type === 'text') return node.text?.match(/\S+/g)?.length ?? 0
  return node.content?.reduce((sum, child) => sum + answerWordCount(child), 0) ?? 0
}

/** Prune the parsed document so future paragraphs/list bullets do not occupy space. */
export function revealAnswerDoc(doc: PMNode, limit: number): PMNode {
  let left = limit
  const visit = (node: PMNode): PMNode | undefined => {
    if (atomic(node)) return left-- > 0 ? node : undefined
    if (node.type === 'text') {
      const text = node.text ?? '', words = [...text.matchAll(/\S+/g)]
      if (!words.length) return left > 0 ? node : undefined
      if (left <= 0) return undefined
      const take = Math.min(left, words.length); left -= take
      return take === words.length ? node : { ...node, text: text.slice(0, words[take].index) }
    }
    if (!node.content) return node
    const content = node.content.flatMap(child => { const shown = visit(child); return shown ? [shown] : [] })
    return content.length ? { ...node, content } : undefined
  }
  return visit(doc) ?? { type: 'doc', content: [] }
}

export class AnswerReveal {
  shown: number
  nextAt = 0
  private total = 0
  private text = ''
  private live = false
  private wasLive = false
  private releasedLive = false
  animate = false
  constructor(shown = 0) { this.shown = shown }
  get pending() { return this.shown < this.total }
  update(text: string, total: number, live: boolean, done: boolean, reduced: boolean, now: number) {
    if (!text.startsWith(this.text)) { this.shown = 0; this.releasedLive = false; this.nextAt = now + ANSWER_WORD_MS }
    const idle = !this.pending
    this.wasLive ||= live
    this.animate = this.wasLive && (live || done) && !reduced
    this.text = text; this.total = total; this.live = live
    if (!this.animate || !live && this.releasedLive) this.shown = total
    else if (idle && this.pending) this.nextAt = now + ANSWER_WORD_MS
  }
  tick(now: number) {
    if (!this.pending || now < this.nextAt) return
    const count = 1 + Math.floor((now - this.nextAt) / ANSWER_WORD_MS)
    this.shown = Math.min(this.total, this.shown + count)
    this.nextAt += count * ANSWER_WORD_MS
    if (this.live) this.releasedLive = true
  }
}
