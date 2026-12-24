import type CodeMirror from 'codemirror'

export function moveLines(cm: CodeMirror.Editor, direction: 'up' | 'down'): void {
  const ranges = cm.listSelections()
  if (cm.isReadOnly() || ranges.length !== 1) return

  const range = ranges[0]
  const first = range.from().line
  const end = range.to()
  const last = end.line - (!range.empty() && end.ch === 0 ? 1 : 0)
  const up = direction === 'up'
  // A final newline produces an empty CodeMirror line outside the document body.
  const limit = cm.lastLine() - (cm.getLine(cm.lastLine()) === '' ? 1 : 0)
  if (last > limit || (up ? first === cm.firstLine() : last === limit)) return

  const before = up ? first - 1 : first
  const after = up ? last : last + 1
  const from = { line: before, ch: 0 }
  const to = { line: after, ch: cm.getLine(after).length }
  const selected = cm.getRange({ line: first, ch: 0 }, { line: last, ch: cm.getLine(last).length }, '\n')
  const replacement = up
    ? [selected, cm.getLine(before)]
    : [cm.getLine(after), selected]

  const shift = (pos: CodeMirror.Position) => ({
    line: pos.line + (up ? -1 : 1),
    ch: pos.ch
  })
  cm.operation(() => {
    cm.replaceRange(replacement.join('\n'), from, to, 'moveLine')
    cm.setSelection(shift(range.anchor), shift(range.head), { scroll: true })
  })
}
