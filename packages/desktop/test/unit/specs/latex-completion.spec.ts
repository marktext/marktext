import { describe, it, expect } from 'vitest'
import katex from 'katex'
import { commands, suggest } from '@/latex/catalog'
import { commandAt, expand, inFormula, Snippet } from '@/latex/completion'

const syntax = {
  texMathDollars: true, texMathGfm: false,
  texMathSingleBackslash: false, texMathDoubleBackslash: false
}
const owner = {}
const doc = (text: string, caret = text.length) => ({ owner, text, caret })

describe('formula context in a Markdown leaf', () => {
  it.each([
    ['$\\fr', true], ['$$\\a', true], ['文本 $x$ 再写 $\\fr', true],
    ['\\fr', false], ['\\$\\fr', false], ['价格 $ 20 \\fr', false],
    ['$x$ \\fr', false], ['$$x$$ \\fr', false], ['\x60$\\fr', false],
    ['\x60$x\x60 \\fr', false], ['\x60x\x60 $\\fr', true],
    ['$a\\$+\\s', true]
  ] as const)('detects %s', (line, ok) => {
    expect(inFormula(line, syntax)).toBe(ok)
  })

  it('respects the user’s delimiter settings', () => {
    expect(inFormula('$\\fr', { ...syntax, texMathDollars: false })).toBe(false)
    expect(inFormula('\\(\\fr', syntax)).toBe(false)
    expect(inFormula('\\(\\fr', { ...syntax, texMathSingleBackslash: true })).toBe(true)
    expect(inFormula('\\\\[\\fr', { ...syntax, texMathDoubleBackslash: true })).toBe(true)
    expect(inFormula('$\x60\\fr', { ...syntax, texMathGfm: true })).toBe(true)
  })

  it('distinguishes a LaTeX row break from a command', () => {
    expect(commandAt(doc('a\\\\'))).toBeUndefined()
    expect(commandAt(doc('a\\\\\\al'))?.query).toBe('al')
    expect(commandAt(doc('$\\frac{'))).toBeUndefined()
    expect(commandAt(doc('a \\begin{bm'))?.query).toBe('begin{bm')
  })
})

describe('command suggestions', () => {
  it('provides renderable previews and distinct names', () => {
    expect(new Set(commands.map(entry => entry.name)).size).toBe(commands.length)
    for (const entry of commands) {
      expect(() => katex.renderToString(entry.sample, { throwOnError: true, trust: false }), entry.name).not.toThrow()
      const start = entry.name === 'right' ? '\\left(x' : ''
      const value = start + entry.template.replaceAll('@', 'x')
      expect(() => katex.renderToString(value, { throwOnError: true, trust: false }), entry.name).not.toThrow()
    }
  })

  it('ranks typed case and exact names first', () => {
    expect(suggest('fr')[0].name).toBe('frac')
    expect(suggest('sq')[0].name).toBe('sqrt')
    expect(suggest('Si')[0].name).toBe('Sigma')
    expect(suggest('in')[0].name).toBe('in')
    expect(suggest('zzzz')).toEqual([])
  })

  it('does not duplicate existing arguments', () => {
    const edit = expand(suggest('fr')[0], { start: 1, end: 4, query: 'fr' }, '$\\fr{x}{y}$')
    expect(edit.insert).toBe('\\frac')
    expect(edit.fields).toEqual([])
  })

  it('keeps the following text intact, including UTF-16 offsets', () => {
    const source = '📚 $\\fr+z$'
    const prefix = commandAt(doc(source, 7))
    if (!prefix) throw new Error('Expected a command')
    const edit = expand(suggest('fr')[0], prefix, source)
    expect(edit.fields).toEqual([10, 12])
    expect(source.slice(0, edit.start) + edit.insert + source.slice(edit.end)).toBe('📚 $\\frac{}{}+z$')
  })

  it('navigates both ways and exits, with edits in each field', () => {
    const field = new Snippet(owner, '\\frac{}{}', [6, 8], 9)
    expect(field.accepts(doc('\\frac{a}{}', 7))).toBe(true)
    field.sync('\\frac{a}{}')
    expect(field.move(false)).toBe(9)
    field.sync('\\frac{a}{bc}')
    expect(field.move(true)).toBe(7)
    expect(field.move(false)).toBe(11)
    expect(field.move(false)).toBe(12)
  })

  it('drops stale tab stops after switching cells, moving outside, or undo', () => {
    const field = new Snippet(owner, '\\frac{}{}', [6, 8], 9)
    expect(field.accepts(doc('\\frac{}{}', 8))).toBe(false)
    expect(field.accepts({ ...doc('\\frac{}{}', 6), owner: {} })).toBe(false)
    expect(field.accepts(doc('\\fr'))).toBe(false)
  })
})
