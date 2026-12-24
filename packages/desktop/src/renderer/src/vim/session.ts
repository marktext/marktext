import {
  type Point, type View, end, first, graphemeColumn, move, next, normal, prev, start, wordRange
} from './motions'

export function attachVim<T>(view: View<T>, status: (s: string) => void, save: () => void) {
  const { root } = view
  let register: { text: string; linewise: boolean } | null = null
  let insert = false
  let prefix = ''
  let column: number | null = null
  let visual: { anchor: Point<T>; head: Point<T>; linewise: boolean } | null = null
  const show = () => {
    const label = insert ? 'INSERT' : visual ? (visual.linewise ? 'VISUAL LINE' : 'VISUAL') : 'NORMAL'
    status((label + ' ' + prefix).trim())
  }
  const reset = () => {
    visual = null
    prefix = ''
    column = null
    show()
  }
  const changeMode = (value: boolean) => {
    insert = value
    view.lock(!insert)
    reset()
  }

  function keydown(event: KeyboardEvent) {
    const { key } = event
    if (event.isComposing || event.altKey || event.metaKey || view.pass(event)) return
    const redo = event.ctrlKey && !event.shiftKey && key === 'r'
    if (event.ctrlKey && !redo) return
    if (insert && key !== 'Escape') return
    if (key.length > 1 && !['Escape', 'Enter', 'Backspace', 'Delete', 'Tab'].includes(key)) {
      if (key !== 'Shift') reset()
      return
    }
    const current = view.current()
    if (!current) return
    let p: Point<T> = visual ? { ...visual.head } : current
    event.preventDefault()
    event.stopImmediatePropagation()
    if (redo) {
      reset()
      view.history(true)
      return
    }
    if (key === 'Escape') {
      if (insert) p.offset = prev(p)
      changeMode(false)
      view.select(normal(p))
      return
    }
    if (/^\d*(?:[dc]\d*)?$/.test(prefix) && (/^[1-9]$/.test(key) || (key === '0' && /\d$/.test(prefix)))) {
      if (!/\d{4}$/.test(prefix)) prefix += key
      show()
      return
    }
    // Discard unsupported edits like 2dd and d2d as a unit. A leftover d would
    // turn the next w motion into a deletion.
    const cmd = prefix.replace(/\d+/g, '') + key
    if (cmd === 'g' || (!visual && ['d', 'c', 'ci', ':', ':w'].includes(cmd))) {
      prefix += key
      show()
      return
    }
    const count = parseInt(prefix) || 1
    const numbered = /\d/.test(prefix)
    prefix = ''
    show()
    normal(p)
    column = cmd === 'j' || cmd === 'k' ? column ?? graphemeColumn(p) : null
    if (!visual && !numbered && view.collapsed()) {
      switch (cmd) {
        case ':wEnter':
          save()
          return
        case 'u':
          view.history(false)
          return
        case 'o': case 'O':
          if (view.openLine(p, cmd === 'o', '')) changeMode(true)
          return
        case 'dd':
          if (view.deleteLine(p)) register = { text: p.text.slice(start(p), end(p)), linewise: true }
          return
        case 'x': case 'dw': case 'ciw': {
          if (p.offset === end(p)) return
          let from = p.offset
          let to = next(p)
          if (cmd !== 'x') {
            const range = wordRange(p)
            to = range.to
            if (cmd === 'ciw') from = range.from
            else if (to < end(p) && /\s/.test(p.text[to])) to = wordRange({ ...p, offset: to }).to
          }
          register = { text: p.text.slice(from, to), linewise: false }
          const cursor = cmd !== 'ciw' && to === end(p) ? prev({ ...p, offset: from }) : from
          view.replace(p, from, to, '', cursor)
          if (cmd === 'ciw') changeMode(true)
          return
        }
        case 'p': {
          if (!register) return
          if (register.linewise) {
            view.openLine(p, true, register.text)
          } else {
            const at = next(p)
            const text = register.text
            const cursor = prev({ ...p, text, offset: text.length })
            view.replace(p, at, at, text, at + cursor)
          }
          return
        }
      }
    }
    switch (cmd) {
      case 'v': case 'V':
        if (visual?.linewise === (cmd === 'V')) {
          reset()
        } else {
          visual = { anchor: visual?.anchor ?? { ...p }, head: p, linewise: cmd === 'V' }
          show()
        }
        break
      case 'y':
        if (!visual) return
        register = { text: view.selected(), linewise: visual.linewise }
        void window.electron.clipboard.writeText(register.text)
        if (view.before(visual.anchor, p)) p = visual.anchor
        if (visual.linewise) p.offset = start(p)
        reset()
        break
      case 'i': case 'I': case 'a': case 'A':
        if (visual) return
        if (cmd === 'I') p.offset = first(p)
        if (cmd === 'a') p.offset = next(p)
        if (cmd === 'A') p.offset = end(p)
        changeMode(true)
        break
      default: {
        const target = move(view, p, cmd, count, numbered, column)
        if (!target) return
        p = target
      }
    }
    if (visual) {
      visual.head = p
      const anchor = { ...visual.anchor }
      const head = { ...p }
      const [left, right] = view.before(head, anchor) ? [head, anchor] : [anchor, head]
      if (visual.linewise) left.offset = start(left)
      right.offset = visual.linewise ? end(right) : next(right)
      view.select(head, anchor)
    } else {
      view.select(p)
    }
  }

  changeMode(false)
  root.addEventListener('keydown', keydown, true)
  root.addEventListener('mousedown', reset, true)
  root.addEventListener('focusout', reset)
  window.addEventListener('blur', reset)
  return () => {
    root.removeEventListener('keydown', keydown, true)
    root.removeEventListener('mousedown', reset, true)
    root.removeEventListener('focusout', reset)
    window.removeEventListener('blur', reset)
    view.lock(false)
    status('')
  }
}
