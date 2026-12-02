/** Chromium's HTML fragment can include unhighlighted DOM. Both formats use the visible selection instead. */
export function copyAskSelection(event: ClipboardEvent, root: HTMLElement) {
  const document = root.ownerDocument, selection = document.getSelection()
  if (event.defaultPrevented || !event.clipboardData || !selection || selection.isCollapsed
    || !root.contains(selection.anchorNode) || !root.contains(selection.focusNode)
    || document.activeElement?.matches('input, textarea, [contenteditable="true"]')) return
  const text = selection.toString()
  if (!text) return
  const html = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  event.clipboardData.setData('text/plain', text)
  event.clipboardData.setData('text/html', `<div style="white-space:pre-wrap">${html}</div>`)
  event.preventDefault()
}
