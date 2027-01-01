import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bindCompletion } from '@/latex/controller'
import type { View } from '@/latex/editors'

vi.mock('@/i18n', () => ({ t: (key: string) => key }))

describe('LaTeX keyboard handling', () => {
  let root: HTMLDivElement
  let view: View
  let visible: boolean
  let controller: ReturnType<typeof bindCompletion>
  let render: FrameRequestCallback | undefined

  function input(text: string, caret: number) {
    Object.assign(view, { text, caret })
    root.dispatchEvent(new Event('input'))
  }

  function press(key: string, shiftKey = false) {
    const event = new KeyboardEvent('keydown', { key, shiftKey, cancelable: true })
    root.dispatchEvent(event)
    return event.defaultPrevented
  }

  beforeEach(() => {
    root = document.createElement('div')
    document.body.append(root)
    visible = true
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      render = callback
      return 1
    })
    vi.stubGlobal('cancelAnimationFrame', () => { render = undefined })
    view = {
      owner: root,
      text: '',
      caret: 0,
      math: () => true,
      coords: () => ({ left: 10, top: 10, bottom: 30 }),
      replace(from, to, insert, pos) {
        view.text = view.text.slice(0, from) + insert + view.text.slice(to)
        view.caret = pos
      },
      move(pos) { view.caret = pos }
    }
    controller = bindCompletion(root, () => visible ? view : null)
  })

  afterEach(() => {
    controller.destroy()
    root.remove()
    vi.unstubAllGlobals()
  })

  it('accepts a prefix before paint and survives a temporary loss of the DOM range', () => {
    input('\\fr', 3)
    expect(press('Tab')).toBe(true)
    expect(view.text).toBe('\\frac{}{}')
    expect(view.caret).toBe(6)
    input('\\frac{x}{}', 7)
    visible = false
    render?.(0)
    visible = true
    expect(press('Tab')).toBe(true)
    expect(view.caret).toBe(9)
    expect(press('Tab', true)).toBe(true)
    expect(view.caret).toBe(7)
    expect(press('Escape')).toBe(true)
    expect(press('Tab')).toBe(false)
  })

  it('uses the final caret at Tab time, including after a nested command', () => {
    input('\\fr', 3)
    press('Tab')
    input('\\frac{\\sq}{}', 9)
    press('Tab')
    expect(view.text).toBe('\\frac{\\sqrt{}}{}')
    input('\\frac{\\sqrt{x}}{}', 0)
    render?.(0)
    view.caret = 13
    expect(press('Tab')).toBe(true)
    expect(view.caret).toBe(14)
    expect(press('Tab')).toBe(true)
    expect(view.caret).toBe(16)
    expect(press('Tab')).toBe(true)
    expect(view.caret).toBe(17)
    expect(press('Tab')).toBe(false)
  })

  it('leaves both Tab directions to the table until a suggestion is accepted', () => {
    view.inTableCell = true
    const navigate = vi.fn()
    root.addEventListener('keydown', navigate)
    input('$\\fr$', 4)
    expect(press('Tab')).toBe(false)
    expect(render).toBeUndefined()
    expect(view.text).toBe('$\\fr$')
    input('$\\fr$', 4)
    render?.(0)
    expect(press('Tab', true)).toBe(false)
    expect(navigate).toHaveBeenCalledTimes(2)
    expect(view.text).toBe('$\\fr$')
    expect(root.hasAttribute('aria-controls')).toBe(false)
  })

  it('shows the insert key for the current block even with an unchanged prefix', () => {
    const shortcut = () => document.querySelector('.mt-tex-popup:not([hidden]) .mt-tex-keys kbd:nth-of-type(2)')?.textContent
    input('$\\fr$', 4)
    render?.(0)
    expect(shortcut()).toBe('Tab')
    view.inTableCell = true
    input('$\\fr$', 4)
    render?.(0)
    expect(shortcut()).toBe('Enter')
    expect(press('Tab')).toBe(false)
    expect(shortcut()).toBeUndefined()
    view.inTableCell = false
    input('$\\fr$', 4)
    render?.(0)
    expect(shortcut()).toBe('Tab')
    expect(press('Tab')).toBe(true)
  })

  it('uses Enter in a cell and gives Shift+Tab back to the table on Escape', () => {
    view.inTableCell = true
    input('$\\fr$', 4)
    expect(press('Enter')).toBe(true)
    expect(view.text).toBe('$\\frac{}{}$')
    expect(view.caret).toBe(7)
    input('$\\frac{x}{}$', 8)
    expect(press('Tab')).toBe(true)
    expect(view.caret).toBe(10)
    expect(press('Tab', true)).toBe(true)
    expect(view.caret).toBe(8)
    expect(press('Escape')).toBe(true)
    expect(press('Tab', true)).toBe(false)
    expect(press('Tab')).toBe(false)
  })

  it('navigates active fields before accepting a nested suggestion in a table', () => {
    view.inTableCell = true
    input('$\\fr$', 4)
    press('Enter')
    input('$\\frac{\\sq}{}$', 10)
    render?.(0)
    expect(press('Tab')).toBe(true)
    expect(view.text).toBe('$\\frac{\\sq}{}$')
    expect(view.caret).toBe(12)
    expect(press('Tab')).toBe(true)
    expect(view.caret).toBe(13)
    expect(press('Tab')).toBe(false)
  })

  it('leaves Tab alone outside math, in another block, or during composition', () => {
    view.math = () => false
    input('\\fr', 3)
    expect(press('Tab')).toBe(false)
    view.math = () => true
    input('\\fr', 3)
    press('Tab')
    view.owner = {}
    expect(press('Tab')).toBe(false)
    root.dispatchEvent(new Event('compositionstart'))
    input('\\fr', 3)
    expect(press('Tab')).toBe(false)
    expect(view.text).toBe('\\fr')
  })
})
