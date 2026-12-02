import { useEffect, useMemo, useState } from 'react'
import { AnswerReveal, answerWordCount, completeAnswerMarkdown } from '../../shared/answerReveal'
import { agentCitationDoc as citationDoc } from '../../shared/citations'
import type { LibrarySource } from '../../shared/types'
import { useReducedMotion } from './motion'

export function useAnswerReveal(text: string, live: boolean, done: boolean, sources: LibrarySource[]) {
  const reduced = useReducedMotion()
  const md = live && !reduced ? completeAnswerMarkdown(text) : text
  const total = useMemo(() => answerWordCount(citationDoc(md, sources, live, false)), [md, sources, live])
  const [reveal] = useState(() => new AnswerReveal(live ? 0 : total))
  const [, redraw] = useState(0)
  useEffect(() => {
    reveal.update(md, total, live, done, reduced, performance.now()); redraw(n => n + 1)
    let timer: ReturnType<typeof setTimeout>
    const tick = () => {
      reveal.tick(performance.now()); redraw(n => n + 1)
      if (reveal.pending) timer = setTimeout(tick, Math.max(0, reveal.nextAt - performance.now()))
    }
    if (reveal.pending) timer = setTimeout(tick, Math.max(0, reveal.nextAt - performance.now()))
    return () => clearTimeout(timer)
  }, [reveal, md, total, live, done, reduced])
  const immediate = reduced || !live && !done
  return { md, limit: immediate ? total : reveal.shown, pending: !immediate && reveal.shown < total, animate: !immediate && reveal.animate }
}
