import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

vi.hoisted(() => {
  const w = globalThis as unknown as {
    window?: {
      path?: { sep: string; dirname: (p: string) => string }
      fileUtils?: { isSamePathSync: (a: string, b: string) => boolean }
      electron?: { ipcRenderer: { send: (...a: unknown[]) => void; on: Mock } }
    }
  }
  w.window ??= {}
  w.window.path ??= { sep: '/', dirname: (p: string) => p }
  w.window.fileUtils ??= { isSamePathSync: (a, b) => a === b }
  w.window.electron ??= { ipcRenderer: { send: () => {}, on: vi.fn() } }
})

vi.mock('@/services/notification', () => ({
  default: { notify: vi.fn(), name: 'notify' }
}))
vi.mock('@/store/checkpoint', () => ({ scheduleWindowCheckpoint: vi.fn() }))

import bus from '@/bus'
import { useEditorStore } from '@/store/editor'
import { usePreferencesStore } from '@/store/preferences'

describe('useEditorStore LISTEN_FOR_FILE_CHANGE — a file changed on disk', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    ;(window.electron.ipcRenderer.on as Mock).mockReset()
  })

  const makeTab = (store: ReturnType<typeof useEditorStore>, isSaved = true) => {
    const tab = {
      id: 'tab-1',
      filename: 'a.md',
      pathname: '/x/a.md',
      markdown: 'hello',
      encoding: { encoding: 'utf8', isBom: false },
      lineEnding: 'lf',
      trimTrailingNewline: 2,
      lastSavedMarkdown: 'hello' as string | undefined,
      isSaved,
      scrollTop: 120,
      notifications: [],
      history: { stack: [], index: -1 }
    }
    store.tabs = [tab] as unknown as typeof store.tabs
    store.tabIdToIndex = { 'tab-1': 0 }
    return tab
  }

  const captureHandler = () => {
    const onMock = window.electron.ipcRenderer.on as Mock
    const call = onMock.mock.calls.find((c) => c[0] === 'mt::update-file')!
    return call[1] as (e: unknown, payload: unknown) => void
  }

  const fire = (handler: ReturnType<typeof captureHandler>, markdown: string) =>
    handler(null, {
      type: 'change',
      change: {
        pathname: '/x/a.md',
        data: {
          markdown,
          filename: 'a.md',
          encoding: 'utf8',
          lineEnding: 'lf',
          adjustLineEndingOnSave: false,
          trimTrailingNewline: 2,
          isMixedLineEndings: false
        }
      }
    })

  it.each([
    ['mt::set-line-ending', 'crlf'],
    ['mt::set-file-encoding', 'utf16le'],
    ['mt::set-final-newline', 1]
  ] as const)('keeps local edits when a disk change follows %s before the checkpoint', (event, value) => {
    const store = useEditorStore()
    const tab = makeTab(store, false)
    tab.markdown = 'local edits'
    store.currentFile = store.tabs[0]
    store.LISTEN_FOR_FILE_CHANGE()
    store.LISTEN_FOR_SET_LINE_ENDING()
    store.LISTEN_FOR_SET_ENCODING()
    store.LISTEN_FOR_SET_FINAL_NEWLINE()
    const notify = vi.spyOn(store, 'pushTabNotification')

    try {
      bus.emit(event, value)
      expect(tab.isSaved).toBe(false)
      fire(captureHandler(), 'external edit')
      expect(tab.markdown).toBe('local edits')
      expect(store.currentFile?.diskConflict).toBe(true)
      expect(notify).toHaveBeenCalledWith(expect.objectContaining({ showConfirm: true }))
    } finally {
      bus.off('mt::set-line-ending')
      bus.off('mt::set-file-encoding')
      bus.off('mt::set-final-newline')
    }
  })

  it('marks a format change on a clean file as unsaved but ignores the current format', () => {
    const store = useEditorStore()
    const tab = makeTab(store)
    store.currentFile = store.tabs[0]
    store.SET_LINE_ENDING('lf')
    expect(tab.isSaved).toBe(true)
    store.SET_LINE_ENDING('crlf')
    expect(tab.isSaved).toBe(false)
  })

  // #1861: a watcher 'change' event fires even when only the file's mtime
  // changed (e.g. a git checkout that left the content byte-identical).
  it('ignores a change whose content matches the tab', () => {
    const store = useEditorStore()
    const tab = makeTab(store)
    const notifySpy = vi.spyOn(store, 'pushTabNotification').mockImplementation(() => {})
    store.LISTEN_FOR_FILE_CHANGE()

    fire(captureHandler(), 'hello')

    expect(notifySpy).not.toHaveBeenCalled()
    expect(tab.isSaved).toBe(true)
  })

  // #3652: MarkText as a preview window beside another editor. Reloading a tab
  // the user never touched discards nothing, so it must not depend on autoSave,
  // which writes in the opposite direction and would overwrite the other editor.
  it('reloads a tab without unsaved edits silently, with autoSave off', () => {
    const store = useEditorStore()
    usePreferencesStore().autoSave = false
    const tab = makeTab(store)
    const notifySpy = vi.spyOn(store, 'pushTabNotification').mockImplementation(() => {})
    store.LISTEN_FOR_FILE_CHANGE()

    fire(captureHandler(), 'hello world')

    expect(tab.markdown).toBe('hello world')
    expect(tab.isSaved).toBe(true)
    expect(notifySpy).not.toHaveBeenCalled()
  })

  it('asks first when the tab has unsaved edits', () => {
    const store = useEditorStore()
    const tab = makeTab(store, false)
    const notifySpy = vi.spyOn(store, 'pushTabNotification').mockImplementation(() => {})
    store.LISTEN_FOR_FILE_CHANGE()

    fire(captureHandler(), 'hello world')

    expect(tab.markdown).toBe('hello')
    expect(notifySpy).toHaveBeenCalledTimes(1)
  })

  it('keeps later edits when disk repeats the last saved content', () => {
    const store = useEditorStore()
    usePreferencesStore().autoSave = true
    const tab = makeTab(store, false)
    tab.markdown = 'hello with later edits'
    const notifySpy = vi.spyOn(store, 'pushTabNotification').mockImplementation(() => {})
    const reloadSpy = vi.spyOn(store, 'loadChange')
    store.LISTEN_FOR_FILE_CHANGE()

    fire(captureHandler(), 'hello')

    expect(tab.markdown).toBe('hello with later edits')
    expect(tab.isSaved).toBe(false)
    expect(notifySpy).not.toHaveBeenCalled()
    expect(reloadSpy).not.toHaveBeenCalled()
  })

  it('recognizes an empty saved file without discarding later text', () => {
    const store = useEditorStore()
    const tab = makeTab(store, false)
    tab.lastSavedMarkdown = ''
    const notifySpy = vi.spyOn(store, 'pushTabNotification').mockImplementation(() => {})
    store.LISTEN_FOR_FILE_CHANGE()

    fire(captureHandler(), '')

    expect(tab.markdown).toBe('hello')
    expect(tab.isSaved).toBe(false)
    expect(notifySpy).not.toHaveBeenCalled()
  })

  it('does not guess the saved content of a recovered dirty buffer', () => {
    const store = useEditorStore()
    const tab = makeTab(store, false)
    tab.lastSavedMarkdown = undefined
    const notifySpy = vi.spyOn(store, 'pushTabNotification').mockImplementation(() => {})
    store.LISTEN_FOR_FILE_CHANGE()

    fire(captureHandler(), 'older disk content')

    expect(tab.markdown).toBe('hello')
    expect(notifySpy).toHaveBeenCalledTimes(1)
  })

  it('uses an accepted disk reload as the baseline for later events', () => {
    const store = useEditorStore()
    const tab = makeTab(store)
    const notifySpy = vi.spyOn(store, 'pushTabNotification').mockImplementation(() => {})
    store.LISTEN_FOR_FILE_CHANGE()
    const handler = captureHandler()
    fire(handler, 'new disk version')
    tab.markdown = 'new disk version plus edits'
    tab.isSaved = false

    fire(handler, 'new disk version')

    expect(tab.markdown).toBe('new disk version plus edits')
    expect(tab.isSaved).toBe(false)
    expect(notifySpy).not.toHaveBeenCalled()
  })

  it('updates the disk baseline when external content matches current edits', () => {
    const store = useEditorStore()
    const tab = makeTab(store, false)
    tab.markdown = 'matching external content'
    const notifySpy = vi.spyOn(store, 'pushTabNotification').mockImplementation(() => {})
    store.LISTEN_FOR_FILE_CHANGE()
    const handler = captureHandler()

    fire(handler, 'matching external content')
    expect(notifySpy).not.toHaveBeenCalled()
    expect(tab.lastSavedMarkdown).toBe('matching external content')
    tab.markdown = 'more unsaved edits'

    fire(handler, 'hello')

    expect(tab.markdown).toBe('more unsaved edits')
    expect(tab.isSaved).toBe(false)
    expect(notifySpy).toHaveBeenCalledTimes(1)
  })

  it('still asks when the tab has unsaved edits and autoSave is on', () => {
    const store = useEditorStore()
    usePreferencesStore().autoSave = true
    const tab = makeTab(store, false)
    const notifySpy = vi.spyOn(store, 'pushTabNotification').mockImplementation(() => {})
    store.LISTEN_FOR_FILE_CHANGE()

    fire(captureHandler(), 'hello world')

    expect(tab.markdown).toBe('hello')
    expect(notifySpy).toHaveBeenCalledTimes(1)
  })
})
