import type { Command } from './catalog'
import { suggest } from './catalog'
import { t } from '@/i18n'
import './menu.css'

type Anchor = Pick<DOMRect, 'left' | 'top' | 'bottom'>

function element(tag: string, cls: string, text = '') {
  const el = document.createElement(tag)
  el.className = cls
  el.textContent = text
  return el
}

let sequence = 0

export class Menu {
  private readonly panel = element('div', 'mt-tex-popup')
  private readonly list = element('div', 'mt-tex-list')
  private readonly keys = element('div', 'mt-tex-keys')
  private readonly insertKey = element('kbd', '')
  private readonly status = element('span', 'mt-tex-status')
  private rows: Command[] = []
  private index = 0
  private first = 0
  private capacity = 6
  private query: string | null = null
  private readonly id = 'mt-tex-options-' + ++sequence

  constructor(private root: HTMLElement, accept: (item: Command) => void) {
    this.panel.hidden = true
    this.panel.dir = 'ltr'
    this.list.id = this.id
    this.list.setAttribute('role', 'listbox')
    this.panel.append(this.list, this.keys)
    document.body.append(this.panel)
    this.panel.addEventListener('mousedown', event => {
      event.preventDefault()
      if (event.button !== 0) return
      const row = event.target instanceof Element && event.target.closest<HTMLElement>('[data-option]')
      if (row) accept(this.rows[Number(row.dataset.option)])
    })
    this.panel.addEventListener('wheel', event => {
      event.preventDefault()
      if (!event.deltaY) return
      this.step(event.deltaY > 0 ? 1 : -1, false)
    }, { passive: false })
  }

  get selected() {
    return this.rows[this.index]
  }

  get visible() {
    return !this.panel.hidden
  }

  show(query: string, rect: Anchor, insertKey: 'Tab' | 'Enter') {
    const available = Math.max(window.innerHeight - rect.bottom, rect.top)
    const capacity = Math.min(6, Math.max(1, Math.floor((available - 60) / 36)))
    if (query !== this.query || capacity !== this.capacity) {
      this.capacity = capacity
      this.query = query
      this.rows = suggest(query)
      if (!this.rows.length) {
        this.hide()
        return
      }
      this.index = this.first = 0
      this.render()
    }
    this.insertKey.textContent = insertKey
    if (!this.visible) {
      this.list.setAttribute('aria-label', t('mathCompletion.label'))
      this.keys.replaceChildren(
        element('kbd', '', '↑↓'), element('span', '', t('mathCompletion.select')),
        this.insertKey, element('span', '', t('mathCompletion.insert')),
        element('kbd', '', 'Esc'), element('span', '', t('mathCompletion.close')),
        this.status
      )
    }
    this.panel.hidden = false
    const { offsetWidth: w, offsetHeight: h } = this.panel
    const below = window.innerHeight - rect.bottom
    const top = below >= h + 14 || below > rect.top ? rect.bottom + 7 : rect.top - h - 7
    this.panel.style.left = Math.max(6, Math.min(rect.left - 9, window.innerWidth - w - 8)) + 'px'
    this.panel.style.top = Math.max(6, Math.min(top, window.innerHeight - h - 6)) + 'px'
    this.root.setAttribute('aria-controls', this.id)
  }

  step(by: number, wrap = true) {
    const n = this.rows.length
    const next = this.index + by
    this.index = wrap ? (next + n) % n : Math.max(0, Math.min(next, n - 1))
    this.first = Math.max(0, Math.min(this.index, Math.max(this.first, this.index - this.capacity + 1)))
    this.render()
  }

  private render() {
    const fragment = document.createDocumentFragment()
    const previews: [HTMLElement, string][] = []
    for (let i = this.first; i < Math.min(this.first + this.capacity, this.rows.length); i++) {
      const entry = this.rows[i]
      const row = element('div', 'mt-tex-row')
      row.id = this.id + '-' + i
      row.dataset.option = String(i)
      row.setAttribute('role', 'option')
      row.setAttribute('aria-selected', String(i === this.index))
      const preview = element('span', 'mt-tex-symbol')
      preview.setAttribute('aria-hidden', 'true')
      previews.push([preview, entry.sample])
      const cmd = element('span', 'mt-tex-command', '\\' + entry.name)
      const prefix = '\\' + entry.name
      const args = entry.template.startsWith(prefix) && !entry.template.includes('\\begin{')
        ? entry.template.slice(prefix.length).replaceAll('@', '□')
        : ''
      row.append(preview, cmd, element('span', 'mt-tex-hint', args))
      fragment.append(row)
    }
    this.list.replaceChildren(fragment)
    this.status.textContent = (this.index + 1) + ' / ' + this.rows.length
    this.root.setAttribute('aria-activedescendant', this.id + '-' + this.index)
    // Samples are fixed catalog strings. Never typeset the user's document here.
    void import('katex').then(({ default: katex }) => {
      for (const [target, sample] of previews) {
        if (target.isConnected) {
          katex.render(sample, target, { throwOnError: false, trust: false, output: 'html' })
        }
      }
    }).catch(() => { /* Textual commands remain usable without thumbnails. */ })
  }

  hide() {
    if (this.visible) {
      this.root.removeAttribute('aria-controls')
      this.root.removeAttribute('aria-activedescendant')
    }
    this.panel.hidden = true
    this.query = null
    this.rows = []
  }

  destroy() {
    this.hide()
    this.panel.remove()
  }
}
