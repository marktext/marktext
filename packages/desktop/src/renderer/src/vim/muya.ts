import { SelectionType, type Muya } from '@muyajs/core'
import { type Point, type View, start, end } from './motions'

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

export function muyaView(muya: Muya, pause: (paused: boolean) => void): View<Content> {
  const root = muya.domNode

  // A read-only editing host suppresses Chromium's native caret and IME writes.
  // Keep the indicator outside Muya's document and selection model.
  function updateCaret() {
    const focus = muya.editor.selection.getTextSelection()?.focus
    const active = !focus || supported(focus.block)
    pause(!active)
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
    collapsed: () => !!muya.editor.selection.getTextSelection()?.isCollapsed,
    adjacent({ block }, down) {
      return find(down ? block.nextContentInContext(true) : block.previousContentInContext(true), down)
    },
    edge(last) {
      const page = muya.editor.scrollPage
      if (!page) return null
      return find(last ? page.lastContentInDescendant() : page.firstContentInDescendant(), !last)
    },
    before(a, b) {
      if (a.block === b.block) return a.offset < b.offset
      const left = a.block.domNode
      const right = b.block.domNode
      return !!(left && right && (left.compareDocumentPosition(right) & Node.DOCUMENT_POSITION_FOLLOWING))
    },
    selected: () => window.getSelection()?.toString() ?? '',
    displayLine(p, amount) {
      p.block.setCursor(p.offset, p.offset, true)
      const selection = window.getSelection()
      for (let i = 0; i < Math.abs(amount); i++) {
        if (!selection) break
        const { focusNode, focusOffset } = selection
        selection.modify('move', amount > 0 ? 'forward' : 'backward', 'line')
        if (selection.focusNode === focusNode && selection.focusOffset === focusOffset) break
      }
      return this.current() ?? p
    },
    select({ block, offset }, anchor) {
      if (anchor) {
        muya.setSelection({
          kind: SelectionType.TEXT,
          anchor: { path: anchor.block.path, offset: anchor.offset },
          focus: { path: block.path, offset }
        })
      } else {
        block.setCursor(offset, offset, true)
      }
      const selection = window.getSelection()
      if (selection?.rangeCount) {
        const rect = selection.getRangeAt(0).getBoundingClientRect()
        const bounds = root.getBoundingClientRect()
        if (rect.top < bounds.top) root.scrollTop += rect.top - bounds.top
        if (rect.bottom > bounds.bottom) root.scrollTop += rect.bottom - bounds.bottom
      }
    },
    replace({ block, text: original }, from, to, text, cursor) {
      muya.transact(() => {
        block.text = original.slice(0, from) + text + original.slice(to)
        block.setCursor(cursor, cursor, true)
      })
    },
    deleteLine(p) {
      const { block, text } = p
      if (text.includes('\n') || block.blockName === 'codeblock.content') {
        const from = start(p)
        const to = end(p)
        if (to < text.length) this.replace(p, from, to + 1, '', from)
        else if (from) this.replace(p, from - 1, to, '', start({ ...p, offset: from - 1 }))
        else this.replace(p, 0, to, '', 0)
        return true
      }
      // deleteParagraph removes the outermost block, including any nested list.
      if (block.blockName !== 'paragraph.content' || block.parent !== block.outMostBlock) return false
      // Muya normally selects the previous paragraph. Consecutive dd commands
      // should continue forward and only move back at the end of the document.
      const next = this.adjacent(p, true)
      muya.transact(() => {
        muya.editor.activeContentBlock = block
        muya.deleteParagraph()
        if (next) this.select(next)
      })
      return true
    },
    openLine(p, below, text) {
      if (p.block.blockName === 'codeblock.content' || p.text.includes('\n')) {
        const at = below ? end(p) : start(p)
        this.replace(p, at, at, below ? '\n' + text : text + '\n', below ? at + 1 : at)
      } else {
        if (p.block.parent !== p.block.outMostBlock) return false
        muya.editor.activeContentBlock = p.block
        muya.insertParagraph(below ? 'after' : 'before', text)
      }
      return true
    },
    history: redo => redo ? muya.redo() : muya.undo(),
    lock(value) {
      if (value) {
        document.addEventListener('selectionchange', updateCaret)
        window.addEventListener('resize', updateCaret)
        updateCaret()
      } else {
        document.removeEventListener('selectionchange', updateCaret)
        window.removeEventListener('resize', updateCaret)
        pause(false)
        root.classList.remove('vim-normal')
        for (const name of ['x', 'y', 'height']) root.style.removeProperty('--vim-' + name)
      }
    },
    pass(event) {
      return muya.isReadOnly || muya.editor.isComposing || muya.ui.handleContentKeydown(event) ||
        (event.target instanceof Element && !!event.target.closest('input,textarea,select'))
    }
  }
}
