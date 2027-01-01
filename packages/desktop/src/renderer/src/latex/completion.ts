import type { Command } from './catalog'

export interface Options {
  texMathDollars: boolean
  texMathGfm: boolean
  texMathSingleBackslash: boolean
  texMathDoubleBackslash: boolean
}

export interface Snapshot {
  owner: object
  text: string
  caret: number
}

// An opening $ must work before its partner is typed. Count delimiters in the
// editable source, including escaped pairs, without looking at rendered KaTeX.
export function inFormula(line: string, options: Options): boolean {
  let close = ''
  let ticks = 0
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (close && line.startsWith(close, i)) {
      i += close.length - 1
      close = ''
      continue
    }
    if (!close && ch === '\x60') {
      let n = 1
      while (line[i + n] === ch) n++
      if (ticks === n) ticks = 0
      else if (!ticks) ticks = n
      i += n - 1
      continue
    }
    if (ticks) continue
    if (ch === '\\') {
      const n = line[i + 1] === '\\' ? 2 : 1
      const next = line[i + n]
      const enabled = n === 1 ? options.texMathSingleBackslash : options.texMathDoubleBackslash
      if (!close && enabled && (next === '(' || next === '[')) {
        close = '\\'.repeat(n) + (next === '(' ? ')' : ']')
        i += n
      } else {
        i++
      }
    } else if (!close && ch === '$') {
      const next = line[i + 1]
      if (next === '\x60' && options.texMathGfm) {
        close = '\x60$'
        i++
      } else if (options.texMathDollars) {
        if (next === '$') {
          close = '$$'
          i++
        } else if (!next || !/\s/.test(next)) close = '$'
      }
    }
  }
  return close !== ''
}

export interface Prefix {
  start: number
  end: number
  query: string
}

export function commandAt({ text, caret }: Snapshot): Prefix | undefined {
  const before = text.slice(Math.max(0, caret - 50), caret)
  const match = /\\((?:begin\{)?[A-Za-z]*)$/.exec(before)
  if (!match) return
  const start = caret - match[0].length
  let index = start
  while (index > 0 && text[index - 1] === '\\') index--
  if ((start - index) % 2) return
  const tail = /^[A-Za-z]+/.exec(text.slice(caret, caret + 50))?.[0] ?? ''
  return { start, end: caret + tail.length, query: match[1] }
}

export function expand(item: Command, prefix: Prefix, text: string) {
  const { start, query } = prefix
  let { end } = prefix
  // Keep existing arguments when correcting a command in place.
  if (query.startsWith('begin{') && text[end] === '}') end++
  const template = item.template.startsWith('\\' + item.name + '{') && text[end] === '{'
    ? '\\' + item.name
    : item.template
  const fields: number[] = []
  let insert = ''
  for (const c of template) {
    if (c === '@') fields.push(start + insert.length)
    else insert += c
  }
  const exit = start + insert.length
  return { start, end, insert, fields, exit, caret: fields[0] ?? exit }
}

// The cursor and all tab stops are UTF-16 offsets in one Muya leaf or one
// CodeMirror line. An edit outside the active field invalidates the session.
export class Snippet {
  private index = 0
  private spans: Array<{ from: number, to: number }>
  constructor(private owner: object, private text: string, fields: number[], private exit: number) {
    this.spans = fields.map(from => ({ from, to: from }))
  }

  accepts(view: Snapshot) {
    const { from, to } = this.spans[this.index]
    const end = to + view.text.length - this.text.length
    return this.owner === view.owner && view.caret >= from && view.caret <= end &&
      view.text.startsWith(this.text.slice(0, from)) && view.text.endsWith(this.text.slice(to))
  }

  sync(text: string) {
    const delta = text.length - this.text.length
    this.text = text
    this.spans[this.index].to += delta
    for (let i = this.index + 1; i < this.spans.length; i++) {
      this.spans[i].from += delta
      this.spans[i].to += delta
    }
    this.exit += delta
  }

  get last() {
    return this.index === this.spans.length - 1
  }

  move(back: boolean) {
    if (!back && this.last) return this.exit
    this.index = Math.max(0, this.index + (back ? -1 : 1))
    return this.spans[this.index].to
  }
}
