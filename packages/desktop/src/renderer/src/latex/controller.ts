import { commandAt, expand, Snippet, type Snapshot } from './completion'
import type { Command } from './catalog'
import type { View } from './editors'
import { Menu } from './menu'

const samePosition = (a: Snapshot | null, b: Snapshot | null) =>
  a && b && a.owner === b.owner && a.text === b.text && a.caret === b.caret

export function bindCompletion(root: HTMLElement, read: () => View | null) {
  const abort = new AbortController()
  const { signal } = abort
  let shown: Snapshot | null = null
  let composing = false
  let pending = false
  let frame = 0
  const stack: Snippet[] = []
  const menu = new Menu(root, accept)

  function hide() {
    cancelAnimationFrame(frame)
    pending = false
    shown = null
    menu.hide()
  }

  function reset() {
    hide()
    stack.length = 0
  }

  // A render frame can see a transient selection while the editor replaces
  // a text node. Validate and move stops only on an explicit user action.
  function sync(view: View) {
    const invalid = stack.findIndex(snippet => !snippet.accepts(view))
    if (invalid !== -1) stack.splice(invalid)
    for (const snippet of stack) snippet.sync(view.text)
  }

  function refresh() {
    pending = false
    const view = read()
    if (!view || composing) {
      hide()
      return
    }
    const prefix = commandAt(view)
    if (!prefix || !view.math()) {
      hide()
      return
    }
    const rect = view.coords()
    if (!rect || rect.bottom < 0 || rect.top > window.innerHeight) {
      hide()
      return
    }
    shown = view
    menu.show(prefix.query, rect, view.inTableCell ? 'Enter' : 'Tab')
  }

  function input() {
    if (composing) return
    pending = true
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(refresh)
  }

  function accept(item: Command) {
    const view = read()
    const prefix = view && commandAt(view)
    if (!view || !prefix || !samePosition(shown, view) || !view.math()) {
      reset()
      return
    }
    sync(view)
    const edit = expand(item, prefix, view.text)
    const text = view.text.slice(0, edit.start) + edit.insert + view.text.slice(edit.end)
    hide()
    view.replace(edit.start, edit.end, edit.insert, edit.caret)
    for (const snippet of stack) snippet.sync(text)
    if (edit.fields.length) stack.push(new Snippet(view.owner, text, edit.fields, edit.exit))
  }

  function take(event: KeyboardEvent) {
    event.preventDefault()
    event.stopImmediatePropagation()
  }

  function keydown(event: KeyboardEvent) {
    if (composing || event.isComposing || event.keyCode === 229 || event.defaultPrevented) return
    const key = event.key
    if (event.altKey || event.metaKey || event.ctrlKey) {
      if (!['Control', 'Meta', 'Alt', 'Shift'].includes(key)) reset()
      return
    }
    if (key === 'Escape' && pending) {
      cancelAnimationFrame(frame)
      refresh()
    }
    if (key === 'Escape' && (menu.visible || stack.length)) {
      take(event)
      reset()
      return
    }
    if (key === 'Tab' || key === 'Enter' || key === 'ArrowUp' || key === 'ArrowDown') {
      // Fast typists can reach Tab before the frame that opens the popup.
      if (pending) {
        cancelAnimationFrame(frame)
        refresh()
      }
      const view = read()
      if (menu.visible && !samePosition(shown, view)) hide()
      // In a table, only active snippet fields take precedence over Muya's cell navigation.
      const tableTab = key === 'Tab' && view?.inTableCell
      if (menu.visible && !event.shiftKey && !tableTab) {
        take(event)
        if (key === 'ArrowUp' || key === 'ArrowDown') menu.step(key === 'ArrowUp' ? -1 : 1)
        else accept(menu.selected)
        return
      }
      if (key === 'Tab' && view && stack.length) {
        sync(view)
        const snippet = stack.at(-1)
        if (snippet) {
          take(event)
          hide()
          if (!event.shiftKey && snippet.last) stack.pop()
          view.move(snippet.move(event.shiftKey))
          return
        }
      }
      reset()
    } else if (['ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'].includes(key)) {
      hide()
    }
  }

  root.addEventListener('keydown', keydown, { capture: true, signal })
  root.addEventListener('input', input, { signal })
  root.addEventListener('compositionstart', () => {
    composing = true
    hide()
  }, { capture: true, signal })
  root.addEventListener('compositionend', () => {
    composing = false
    input()
  }, { signal })
  root.addEventListener('focusout', () => { composing = false; reset() }, { signal })
  root.addEventListener('pointerdown', reset, { capture: true, signal })
  window.addEventListener('blur', reset, { signal })
  window.addEventListener('resize', hide, { signal })
  window.addEventListener('scroll', () => {
    if (menu.visible && !pending) hide()
  }, { capture: true, signal, passive: true })
  return {
    input,
    reset,
    destroy() {
      abort.abort()
      reset()
      menu.destroy()
    }
  }
}
