import type CodeMirror from 'codemirror'
import type { Point, View } from './motions'

const position = (p: Point<number>) => ({ line: p.block, ch: p.offset })

export function sourceView(cm: CodeMirror.Editor): View<number> {
  const root = cm.getWrapperElement()
  const input = cm.getInputField()
  const point = (block: number, offset: number) => ({ block, offset, text: cm.getLine(block) })
  // A terminal newline adds an empty CodeMirror line beyond Vim's last line.
  const lastLine = () => {
    const last = cm.lastLine()
    return last > cm.firstLine() && !cm.getLine(last) ? last - 1 : last
  }
  const readOnly = cm.getOption('readOnly')
  return {
    root,
    current() {
      if (cm.listSelections().length !== 1) return null
      const { line, ch } = cm.getCursor()
      return point(line, ch)
    },
    collapsed: () => !cm.somethingSelected(),
    adjacent(p, down) {
      const index = p.block + (down ? 1 : -1)
      if (index < cm.firstLine() || index > lastLine()) return null
      return point(index, down ? 0 : cm.getLine(index).length)
    },
    edge(last) {
      return point(last ? lastLine() : cm.firstLine(), 0)
    },
    before(a, b) {
      return a.block < b.block || (a.block === b.block && a.offset < b.offset)
    },
    selected: () => cm.getSelection(),
    displayLine(p, amount) {
      const { line, ch } = cm.findPosV(position(p), amount, 'line')
      return point(line, ch)
    },
    select(p, anchor = p) {
      cm.setSelection(position(anchor), position(p), { scroll: true })
    },
    replace(p, from, to, text, cursor) {
      const at = { line: p.block, ch: from }
      const index = cm.indexFromPos(at) + cursor - from
      cm.operation(() => {
        cm.replaceRange(text, at, { line: p.block, ch: to }, 'vim')
        cm.setCursor(cm.posFromIndex(index))
      })
    },
    deleteLine({ block, text }) {
      const last = block === cm.lastLine()
      const line = last && block > cm.firstLine() ? block - 1 : block
      cm.operation(() => {
        const from = { line, ch: line === block ? 0 : cm.getLine(line).length }
        const to = last ? { line: block, ch: text.length } : { line: block + 1, ch: 0 }
        cm.replaceRange('', from, to, 'vim')
        cm.setCursor({ line: Math.min(line, lastLine()), ch: 0 })
      })
      return true
    },
    openLine(p, below, text) {
      const at = below ? p.text.length : 0
      this.replace(p, at, at, below ? '\n' + text : text + '\n', below ? at + 1 : at)
      return true
    },
    history: redo => redo ? cm.redo() : cm.undo(),
    lock(value) {
      cm.setOption('readOnly', value || readOnly)
      root.classList.toggle('vim-source-normal', value)
    },
    pass: event => event.target !== input
  }
}
