import type { Muya } from '@muyajs/core'
import type { Point, View } from './session'

type Content = NonNullable<ReturnType<Muya['editor']['selection']['getTextSelection']>>['focus']['block']

function supported(block: Content) {
  return ['paragraph.content', 'atxheading.content', 'setextheading.content'].includes(block.blockName) ||
    (block.blockName === 'codeblock.content' && block.parent?.parent?.blockName === 'code-block')
}

function find(block: ReturnType<Content['nextContentInContext']>, down: boolean): Point<Content> | null {
  while (block) {
    if (supported(block) && block.domNode?.getClientRects().length) {
      return { block, text: block.text, offset: down ? 0 : block.text.length }
    }
    block = down ? block.nextContentInContext(true) : block.previousContentInContext(true)
  }
  return null
}

export function muyaView(muya: Muya): View<Content> {
  const root = muya.domNode

  // A read-only editing host suppresses Chromium's native caret and IME writes.
  // Keep the indicator outside Muya's document and selection model.
  function updateCaret() {
    const focus = muya.editor.selection.getTextSelection()?.focus
    const active = !focus || supported(focus.block)
    root.classList.toggle('vim-normal', active)
    const selection = window.getSelection()
    const range = selection?.rangeCount && selection.isCollapsed ? selection.getRangeAt(0) : null
    const rect = range && root.contains(range.startContainer) && range.getBoundingClientRect()
    if (!active || !rect || !rect.height) {
      root.style.removeProperty('--vim-height')
      return
    }
    const bounds = root.getBoundingClientRect()
    root.style.setProperty('--vim-x', rect.left - bounds.left + root.scrollLeft + 'px')
    root.style.setProperty('--vim-y', rect.top - bounds.top + root.scrollTop + 'px')
    root.style.setProperty('--vim-height', rect.height + 'px')
  }
  return {
    root,
    current() {
      const focus = muya.editor.selection.getTextSelection()?.focus
      if (!focus || !supported(focus.block)) return null
      return { block: focus.block, text: focus.block.text, offset: focus.offset }
    },
    adjacent({ block }, down) {
      return find(down ? block.nextContentInContext(true) : block.previousContentInContext(true), down)
    },
    edge(last) {
      const page = muya.editor.scrollPage
      if (!page) return null
      return find(last ? page.lastContentInDescendant() : page.firstContentInDescendant(), !last)
    },
    select({ block, offset }) {
      block.setCursor(offset, offset, true)
      const selection = window.getSelection()
      if (selection?.rangeCount) {
        const rect = selection.getRangeAt(0).getBoundingClientRect()
        const bounds = root.getBoundingClientRect()
        if (rect.top < bounds.top) root.scrollTop += rect.top - bounds.top
        if (rect.bottom > bounds.bottom) root.scrollTop += rect.bottom - bounds.bottom
      }
    },
    lock(value) {
      if (value) {
        document.addEventListener('selectionchange', updateCaret)
        window.addEventListener('resize', updateCaret)
        updateCaret()
      } else {
        document.removeEventListener('selectionchange', updateCaret)
        window.removeEventListener('resize', updateCaret)
        root.classList.remove('vim-normal')
        for (const name of ['x', 'y', 'height']) root.style.removeProperty('--vim-' + name)
      }
    },
    pass(event) {
      return muya.isReadOnly || muya.editor.isComposing || !!muya.ui.shownFloat.size ||
        (event.target instanceof Element && !!event.target.closest('input,textarea,select'))
    }
  }
}
