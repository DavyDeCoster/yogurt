import { describe, expect, it, vi } from 'vitest'
import { questionAnswerClipboard } from '../src/shared/exportNotes'
import { copyAskSelection } from '../src/renderer/src/askClipboard'

describe('Copy question and answer', () => {
  it('keeps the literal question and exports rich answers without citation markers', () => {
    const out = questionAnswerClipboard('What about [5]?\n**My words** <script>', '## Plan\n- **Ship** to Newfoundland [5].\n- *Review* [1, 2][3].')
    expect(out.text).toBe('What about [5]?\n**My words** <script>\n\nPlan\n• Ship to Newfoundland.\n• Review.')
    expect(out.html).toContain('What about [5]?\n**My words** &lt;script&gt;')
    expect(out.html).toContain('<h2>Plan</h2><ul><li><strong>Ship</strong> to Newfoundland.</li><li><em>Review</em>.</li></ul>')
    expect(out.html).not.toMatch(/<script>|\[1, 2\]|\[3\]/)
  })

  it('retains ordered lists and safe links, without exporting executable markup', () => {
    const out = questionAnswerClipboard('1. Is A < B & C?', '2. [Plan](https://example.com) [1]\n3. [Unsafe](javascript:run)')
    expect(out.text).toBe('1. Is A < B & C?\n\n2. Plan (https://example.com)\n3. Unsafe')
    expect(out.html).toContain('1. Is A &lt; B &amp; C?')
    expect(out.html).toContain('<ol start="2"><li><a href="https://example.com">Plan</a></li><li>Unsafe</li></ol>')
    expect(out.html).not.toContain('javascript:')
  })
})

describe('native Ask selection', () => {
  const rig = (text: string, inside = true, editing = false) => {
    const node = {} as Node
    const selection = { anchorNode: node, focusNode: node, isCollapsed: !text, toString: () => text } as Selection
    const root = { contains: () => inside, ownerDocument: { getSelection: () => selection, activeElement: { matches: () => editing } } } as unknown as HTMLElement
    const event = { defaultPrevented: false, clipboardData: { setData: vi.fn() }, preventDefault: vi.fn() } as unknown as ClipboardEvent
    return { root, event }
  }
  it('uses the highlighted text for both formats, never a larger DOM fragment', () => {
    const { root, event } = rig('part <two> & "three"\nnext turn')
    copyAskSelection(event, root)
    expect(event.clipboardData!.setData).toHaveBeenCalledWith('text/plain', 'part <two> & "three"\nnext turn')
    expect(event.clipboardData!.setData).toHaveBeenCalledWith('text/html', '<div style="white-space:pre-wrap">part &lt;two&gt; &amp; &quot;three&quot;\nnext turn</div>')
    expect(event.preventDefault).toHaveBeenCalledOnce()
  })
  it.each([['', true, false], ['elsewhere', false, false], ['draft', true, true]] as const)('leaves empty, external and editable selections to their own copy path (%s)', (text, inside, editing) => {
    const { root, event } = rig(text, inside, editing)
    copyAskSelection(event, root)
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(event.clipboardData!.setData).not.toHaveBeenCalled()
  })
})
