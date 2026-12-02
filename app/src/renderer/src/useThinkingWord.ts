import { useEffect, useRef, useState } from 'react'
import { STEP_EVERY_MS, thinkingWords } from '../../shared/agentAskStep'
import { t } from '../../shared/i18n'

export function useThinkingWord(run: string | number, active: boolean) {
  const [word, setWord] = useState('Thinking…')
  const next = useRef(thinkingWords())
  useEffect(() => { next.current = thinkingWords(); setWord('Thinking…') }, [run])
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => setWord(next.current()), STEP_EVERY_MS)
    return () => clearInterval(timer)
  }, [run, active])
  return t(word)
}
