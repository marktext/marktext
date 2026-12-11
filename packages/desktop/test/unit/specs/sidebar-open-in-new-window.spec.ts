import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

const { send, popup } = vi.hoisted(() => {
  const send = vi.fn()
  const popup = vi.fn()
  const w = globalThis as unknown as { window?: Record<string, unknown> }
  w.window ??= {}
  w.window.marktext = { env: { windowId: 1 } }
  w.window.path = {
    sep: '/',
    normalize: (p: string) => p,
    basename: (p: string) => p.split('/').pop() ?? p,
    dirname: (p: string) => p.split('/').slice(0, -1).join('/') || '/'
  }
  w.window.electron = {
    ipcRenderer: { send, on: () => {}, invoke: vi.fn() },
    clipboard: { writeText: vi.fn() }
  }
  return { send, popup }
})

vi.mock('@/contextMenu/popupMenu', () => ({ popupContextMenu: popup }))
vi.mock('@/services/notification', () => ({
  default: { notify: vi.fn(), name: 'notify' }
}))

import bus from '@/bus'
import { useProjectStore } from '@/store/project'
import { showContextMenu } from '@/contextMenu/sideBar'
import type { ContextMenuItem } from '@/contextMenu/popupMenu'

const position = { clientX: 1, clientY: 2 }

const lastMenuItems = (): ContextMenuItem[] =>
  (popup.mock.lastCall?.[0] ?? []) as ContextMenuItem[]

describe('sidebar file "Open in New Window"', () => {
  beforeEach(() => {
    bus.off('SIDEBAR::open-in-new-window')
    send.mockClear()
    popup.mockClear()
  })

  it('offers the action for files only', () => {
    showContextMenu(position, false, true)
    expect(lastMenuItems().map((item) => item.label)).toContain('Open in New Window')

    showContextMenu(position, false, false)
    expect(lastMenuItems().map((item) => item.label)).not.toContain('Open in New Window')
  })

  it('keeps Paste disabled state without shifting menu indices', () => {
    showContextMenu(position, false, true)
    const paste = lastMenuItems().find((item) => item.label === 'Paste')
    expect(paste?.enabled).toBe(false)
  })

  it('emits the sidebar action when the menu item is clicked', () => {
    const listener = vi.fn()
    bus.on('SIDEBAR::open-in-new-window', listener)

    showContextMenu(position, false, true)
    lastMenuItems()
      .find((item) => item.label === 'Open in New Window')
      ?.click?.()

    expect(listener).toHaveBeenCalledOnce()
    bus.off('SIDEBAR::open-in-new-window', listener)
  })

  describe('project store listener', () => {
    beforeEach(() => {
      setActivePinia(createPinia())
      useProjectStore().LISTEN_FOR_SIDEBAR_CONTEXT_MENU()
    })

    it('opens the right-clicked markdown file in a new window', () => {
      const store = useProjectStore()
      store.CHANGE_ACTIVE_ITEM({
        pathname: '/project/docs/notes.md',
        isFile: true,
        isDirectory: false,
        isMarkdown: true
      })

      bus.emit('SIDEBAR::open-in-new-window')

      expect(send).toHaveBeenCalledExactlyOnceWith(
        'mt::open-file-in-new-window',
        '/project/docs/notes.md'
      )
    })

    it('ignores folders and non-markdown files', () => {
      const store = useProjectStore()

      store.CHANGE_ACTIVE_ITEM({
        pathname: '/project/docs',
        isFile: false,
        isDirectory: true,
        isMarkdown: false
      })
      bus.emit('SIDEBAR::open-in-new-window')

      store.CHANGE_ACTIVE_ITEM({
        pathname: '/project/docs/notes.txt',
        isFile: true,
        isDirectory: false,
        isMarkdown: false
      })
      bus.emit('SIDEBAR::open-in-new-window')

      expect(send).not.toHaveBeenCalled()
    })
  })
})
