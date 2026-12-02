import { spring } from 'motion'
import { motion } from './motion'

const advanceEase = spring({ keyframes: [0, 1], duration: motion.surface, bounce: 0 }).toString().replace(/^[\d.]+ms /, '')

/** The incoming card covers the outgoing text instead of blending two readable layers. */
export function advanceAnnouncement(front: HTMLElement, reveal: HTMLElement | null, incoming: HTMLElement | null, edges: HTMLElement[], reduced: boolean) {
  const animations: Animation[] = []
  const play = (el: HTMLElement, frames: Keyframe[], duration: number) => {
    const animation = el.animate(frames, { duration, easing: !reduced && duration === motion.surface ? advanceEase : motion.ease, fill: 'forwards' })
    animations.push(animation)
  }
  play(front, reduced ? [{ opacity: 1 }, { opacity: 0 }] : [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(12px)' }], motion.base)
  if (reveal && incoming) {
    const step = parseFloat(getComputedStyle(front).getPropertyValue('--announcement-step'))
    // The reveal travels across the next card's own height, including plain and compact cards.
    reveal.parentElement!.style.height = incoming.querySelector<HTMLElement>('.announcement-card')!.offsetHeight + 'px'
    if (reduced) play(reveal, [{ opacity: 0 }, { opacity: 1 }], motion.surface)
    else {
      play(reveal.parentElement!, [{ transform: 'scaleX(.94)' }, { transform: 'scaleX(1)' }], motion.surface)
      // Counter-translation clips the advancing card without vertically scaling its text.
      play(reveal, [{ transform: 'translateY(-100%)' }, { transform: 'translateY(0)' }], motion.surface)
      play(incoming, [{ transform: `translateY(calc(100% - ${step}px))` }, { transform: 'translateY(0)' }], motion.surface)
    }
  }
  for (const edge of edges) {
    const step = parseFloat(getComputedStyle(front).getPropertyValue('--announcement-step'))
    play(edge, reduced ? [{ opacity: .72 }, { opacity: 0 }] : [
      { opacity: .72, transform: `translateY(${-step}px) scaleX(.94)` }, { opacity: 0, transform: 'translateY(0) scaleX(1)' },
    ], motion.surface)
  }
  return { finished: Promise.all(animations.map(animation => animation.finished)), cancel: () => animations.forEach(animation => animation.cancel()) }
}
