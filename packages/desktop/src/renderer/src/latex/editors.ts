import type { Muya } from '@muyajs/core'
import type CodeMirror from 'codemirror'
import { inFormula, type Options, type Snapshot } from './completion'
import { bindCompletion } from './controller'

export interface View extends Snapshot {
  inTableCell?: boolean
  math: () => boolean
  coords: () => Pick<DOMRect, 'left' | 'top' | 'bottom'> | null
  replace: (start: number, end: number, insert: string, caret: number) => void
  move: (caret: number) => void
}

export function bindMuya(muya: Muya) {
  const read = (): View | null => {
    if (!muya.canMutate || muya.editor.isComposing || !muya.domNode.contains(document.activeElement)) return null
    const selection = muya.editor.selection.getTextSelection()
    if (!selection?.isCollapsed) return null
    const { block, offset: caret } = selection.anchor
    const { text } = block
    return {
      owner: block, text, caret,
      inTableCell: block.blockName === 'table.cell.content',
      math() {
        if (block.blockName === 'codeblock.content') {
          return !!block.domNode?.closest('.mu-math-block')
        }
        if (block.blockName === 'language-input') return false
        const start = text.lastIndexOf('\n', caret - 1) + 1
        return inFormula(text.slice(start, caret), muya.options)
      },
      coords() {
        const selected = window.getSelection()
        if (!selected?.rangeCount) return null
        const rect = selected.getRangeAt(0).getBoundingClientRect()
        return rect.height ? rect : block.domNode?.getBoundingClientRect() ?? null
      },
      replace(start, end, insert, pos) {
        muya.flush()
        muya.transact(() => {
          block.text = text.slice(0, start) + insert + text.slice(end)
          block.setCursor(pos, pos, true)
        })
      },
      move(pos) {
        block.setCursor(pos, pos, true)
      }
    }
  }
  return bindCompletion(muya.domNode, read)
}

export function bindSource(cm: CodeMirror.Editor, options: () => Options) {
  const read = (): View | null => {
    if (!cm.hasFocus() || cm.somethingSelected() || cm.listSelections().length !== 1 || cm.getOption('readOnly')) return null
    const pos = cm.getCursor()
    const { line, ch: caret } = pos
    const owner = cm.getLineHandle(line)
    if (!owner) return null
    const text = cm.getLine(line)
    return {
      owner, text, caret,
      math() {
        const token = cm.getTokenAt(pos, true)
        // The outer GFM mode owns code fences even while the multiplexer
        // momentarily highlights a dollar expression inside one of them.
        if (token.state?.outer?.base?.code) return false
        if (token.type?.includes('math-block')) return true
        return inFormula(text.slice(0, caret), options())
      },
      coords: () => cm.cursorCoords(pos, 'window'),
      replace(start, end, insert, target) {
        cm.operation(() => {
          cm.replaceRange(insert, { line, ch: start }, { line, ch: end }, 'latex-completion')
          cm.setCursor({ line, ch: target })
        })
      },
      move: ch => cm.setCursor({ line, ch })
    }
  }
  const controller = bindCompletion(cm.getWrapperElement(), read)
  const change = (_instance: CodeMirror.Editor, change: CodeMirror.EditorChange) => {
    if (change.origin === '+input' || change.origin === '+delete') controller.input()
    else if (change.origin !== 'latex-completion') controller.reset()
  }
  cm.on('change', change)
  return {
    reset: controller.reset,
    destroy() {
      cm.off('change', change)
      controller.destroy()
    }
  }
}
