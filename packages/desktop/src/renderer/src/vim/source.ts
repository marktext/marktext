import type CodeMirror from 'codemirror'
import type { Point, View } from './session'

const position = (p: Point<number>) => ({ line: p.block, ch: p.offset })

export function sourceView(cm: CodeMirror.Editor): View<number> {
  const root = cm.getWrapperElement()
  const input = cm.getInputField()
  const point = (block: number, offset: number) => ({ block, offset, text: cm.getLine(block) })
  const readOnly = cm.getOption('readOnly')
  return {
    root,
    current() {
      if (cm.listSelections().length !== 1) return null
      const { line, ch } = cm.getCursor()
      return point(line, ch)
    },
    adjacent(p, down) {
      const index = p.block + (down ? 1 : -1)
      if (index < cm.firstLine() || index > cm.lastLine()) return null
      return point(index, down ? 0 : cm.getLine(index).length)
    },
    edge(last) {
      return point(last ? cm.lastLine() : cm.firstLine(), 0)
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
    lock(value) {
      cm.setOption('readOnly', value || readOnly)
      root.classList.toggle('vim-source-normal', value)
    },
    pass: event => event.target !== input
  }
}
