// Offsets in both editors are UTF-16. Motions always stop on grapheme boundaries.
export interface Point<T> {
  block: T
  text: string
  offset: number
}

export interface View<T> {
  root: HTMLElement
  current(): Point<T> | null
  collapsed(): boolean
  adjacent(p: Point<T>, down: boolean): Point<T> | null
  edge(last: boolean): Point<T> | null
  select(p: Point<T>, anchor?: Point<T>): void
  before(a: Point<T>, b: Point<T>): boolean
  selected(): string
  displayLine(p: Point<T>, amount: number): Point<T>
  replace(p: Point<T>, from: number, to: number, text: string, cursor: number): void
  deleteLine(p: Point<T>): boolean
  openLine(p: Point<T>, below: boolean, text: string): boolean
  history(redo: boolean): void
  lock(value: boolean): void
  pass(event: KeyboardEvent): boolean
}

const segments = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
export const start = <T>(p: Point<T>) => p.offset && p.text.lastIndexOf('\n', p.offset - 1) + 1
export const end = <T>(p: Point<T>) => {
  const n = p.text.indexOf('\n', p.offset)
  return n < 0 ? p.text.length : n
}
export const first = <T>(p: Point<T>) => start(p) + Math.max(0, p.text.slice(start(p), end(p)).search(/\S/))
export const prev = <T>(p: Point<T>) => p.offset === start(p) ? p.offset : segments.segment(p.text).containing(p.offset - 1)?.index ?? 0
export const next = <T>(p: Point<T>) => {
  if (p.offset === end(p)) return p.offset
  const part = segments.segment(p.text).containing(p.offset)
  return part ? part.index + part.segment.length : p.offset
}
export const normal = <T>(p: Point<T>) => {
  p.offset = p.offset === end(p) ? prev(p) : segments.segment(p.text).containing(p.offset)?.index ?? p.offset
  return p
}

function line<T>(view: View<T>, p: Point<T>, down: boolean): Point<T> | null {
  const offset = down ? end(p) + 1 : start(p) - 1
  if (offset < 0 || offset > p.text.length) return view.adjacent(p, down)
  return { ...p, offset }
}

// A word is a run of letters/numbers/underscores or a run of punctuation.
// Classify the grapheme as a whole, including any combining marks and ZWJs.
export function wordRange<T>(p: Point<T>) {
  const chars = segments.segment(p.text)
  const kind = (s: string) => /^\s/u.test(s) ? 0 : /^[\p{L}\p{N}_]/u.test(s) ? 1 : 2
  let from = p.offset
  let to = next(p)
  const type = kind(chars.containing(from)?.segment ?? ' ')
  const left = start(p)
  const right = end(p)
  while (from > left) {
    const part = chars.containing(from - 1)
    if (!part || kind(part.segment) !== type) break
    from = part.index
  }
  while (to < right) {
    const part = chars.containing(to)
    if (!part || kind(part.segment) !== type) break
    to += part.segment.length
  }
  return { from, to, space: !type }
}

function word<T>(view: View<T>, point: Point<T>, cmd: 'w' | 'b' | 'e'): Point<T> {
  const down = cmd !== 'b'
  let p = { ...point }
  if (down) {
    const { to, space } = wordRange(p)
    if (cmd === 'e' && !space && next(p) < to) return { ...p, offset: prev({ ...p, offset: to }) }
    p.offset = to
  }
  for (;;) {
    if (p.offset === (down ? end(p) : start(p))) {
      const target = line(view, p, down)
      if (!target) return normal(p)
      p = target
      if (start(p) === end(p)) continue
    }
    if (!down) p.offset = prev(p)
    const { from, to, space } = wordRange(p)
    if (!space) {
      p.offset = cmd === 'e' ? prev({ ...p, offset: to }) : from
      return p
    }
    p.offset = down ? to : from
  }
}

export function graphemeColumn<T>(p: Point<T>) {
  return Array.from(segments.segment(p.text.slice(start(p), p.offset)), part => part.index).length
}

export function move<T>(
  view: View<T>, p: Point<T>, cmd: string, count: number, numbered: boolean, column: number | null
): Point<T> | null {
  switch (cmd) {
    case 'w': case 'b': case 'e':
      for (let i = 0; i < count; i++) {
        const target = word(view, p, cmd)
        if (target.block === p.block && target.offset === p.offset) break
        p = target
      }
      break
    case 'gj': case 'gk':
      p = normal(view.displayLine(p, cmd === 'gj' ? count : -count))
      break
    case 'h': case 'l':
      for (let i = 0; i < count; i++) {
        const offset = cmd === 'h' ? prev(p) : next(p)
        if (offset === p.offset || offset === end(p)) break
        p.offset = offset
      }
      break
    case 'j': case 'k': {
      for (let i = 0; i < count; i++) {
        const target = line(view, p, cmd === 'j')
        if (!target) break
        p = target
      }
      const from = start(p)
      p.offset = end(p)
      let index = 0
      for (const part of segments.segment(p.text.slice(from, p.offset))) {
        if (index++ === column) {
          p.offset = from + part.index
          break
        }
      }
      normal(p)
      break
    }
    case '0': p.offset = start(p); break
    case '^': p.offset = first(p); break
    case '$':
      p.offset = end(p)
      normal(p)
      break
    case 'gg': case 'G':
      p = view.edge(cmd === 'G' && !numbered) ?? p
      for (let i = 1; i < count; i++) {
        const target = line(view, p, true)
        if (!target) break
        p = target
      }
      p.offset = first(p)
      break
    default: return null
  }
  return p
}
