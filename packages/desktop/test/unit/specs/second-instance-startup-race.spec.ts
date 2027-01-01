// @vitest-environment node
import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type Accessor from 'main_renderer/app/accessor'
import type EditorWindow from 'main_renderer/windows/editor'

const mockState = await vi.hoisted(async() => {
  const { EventEmitter: NodeEventEmitter } = await import('node:events')
  const appEmitter = new NodeEventEmitter()
  const ipcEmitter = new NodeEventEmitter()
  const nativeThemeEmitter = new NodeEventEmitter()
  const createdEditors: Array<{
    id: number
    type: string
    sessionStateId: string
    sessionReady: Promise<void>
    browserWindow: { id: number; isDestroyed: () => boolean } | null
    projectRoots: { roots: never[] }
    openTabsFromPaths: ReturnType<typeof vi.fn>
    bringToFront: ReturnType<typeof vi.fn>
    destroy: ReturnType<typeof vi.fn>
    createWindow: ReturnType<typeof vi.fn>
  }> = []
  let nextWindowId = 1

  return {
    appEmitter,
    ipcEmitter,
    nativeThemeEmitter,
    createdEditors,
    nextId: () => nextWindowId++,
    reset() {
      appEmitter.removeAllListeners()
      ipcEmitter.removeAllListeners()
      nativeThemeEmitter.removeAllListeners()
      createdEditors.length = 0
      nextWindowId = 1
    }
  }
})

vi.mock('electron', () => ({
  app: Object.assign(mockState.appEmitter, {
    commandLine: { appendSwitch: vi.fn() },
    getAppPath: () => '/app',
    getLocale: () => 'en-US',
    getPath: () => '/tmp/marktext-test-userdata',
    setJumpList: vi.fn(),
    isReady: () => true,
    quit: vi.fn(),
    show: vi.fn(),
    focus: vi.fn()
  }),
  BrowserWindow: {
    fromWebContents: vi.fn(),
    getAllWindows: () => []
  },
  clipboard: { read: vi.fn() },
  dialog: {
    showMessageBox: vi.fn(),
    showOpenDialog: vi.fn(),
    showSaveDialog: vi.fn()
  },
  nativeTheme: Object.assign(mockState.nativeThemeEmitter, {
    themeSource: 'system',
    shouldUseDarkColors: false
  }),
  ipcMain: Object.assign(mockState.ipcEmitter, {
    handle: vi.fn(),
    removeHandler: vi.fn()
  }),
  screen: {
    getAllDisplays: () => [{ id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1080 } }],
    getPrimaryDisplay: () => ({ id: 1, workArea: { x: 0, y: 0, width: 1920, height: 1080 } })
  }
}))

vi.mock('electron-log', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))

vi.mock('main_renderer/config', () => ({
  isLinux: false,
  isOsx: false,
  isWindows: true,
  TITLE_BAR_HEIGHT: 24,
  editorWinOptions: {},
  preferencesWinOptions: {}
}))

vi.mock('main_renderer/filesystem/markdown', () => ({
  normalizeCliMarkdownPath: (pathname: string) => ({ isDir: false, path: pathname }),
  normalizeMarkdownPath: (pathname: string) => ({ isDir: false, path: pathname }),
  loadMarkdownFile: vi.fn(),
  loadCliMarkdownFile: vi.fn(),
  writeMarkdownFile: vi.fn()
}))

vi.mock('main_renderer/filesystem/trash', () => ({ confirmAndTrashItem: vi.fn() }))
vi.mock('main_renderer/keyboard', () => ({ registerKeyboardListeners: vi.fn() }))
vi.mock('main_renderer/menu/actions/theme', () => ({ selectTheme: vi.fn() }))
vi.mock('main_renderer/menu/templates', () => ({ dockMenu: {} }))
vi.mock('main_renderer/spellchecker', () => ({ default: vi.fn() }))
vi.mock('main_renderer/utils/imagePathAutoComplement', () => ({ watchers: new Map() }))
vi.mock('main_renderer/utils/internalIpc', () => ({ onInternalChannel: vi.fn() }))
vi.mock('main_renderer/i18n', () => ({ setLanguage: vi.fn(), t: (k: string) => k }))
vi.mock('main_renderer/windows/setting', () => ({ default: vi.fn() }))
vi.mock('main_renderer/windows/editor', () => ({
  default: class MockEditorWindow {
    id = mockState.nextId()
    type = 'editor'
    sessionStateId: string
    sessionReady = Promise.resolve()
    browserWindow: { id: number; isDestroyed: () => boolean } | null = null
    projectRoots = { roots: [] }
    openTabsFromPaths = vi.fn()
    bringToFront = vi.fn()
    destroy = vi.fn(() => { this.browserWindow = null })
    createWindow = vi.fn(() => {
      this.browserWindow = { id: this.id, isDestroyed: () => false }
      return this.browserWindow
    })

    constructor(_accessor: unknown, prepared?: { snapshot?: { id?: string } }) {
      this.sessionStateId = prepared?.snapshot?.id ?? `editor-${this.id}`
      mockState.createdEditors.push(this)
    }
  }
}))

import { app } from 'electron'
import App from 'main_renderer/app'
import { SessionHost } from 'main_renderer/applicationState/sessionHost'

const flushMicrotasks = async(): Promise<void> => {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

const makeWindowManager = () => {
  const windows = new Map<number, (typeof mockState.createdEditors)[number]>()
  return {
    windows,
    get windowCount() {
      return windows.size
    },
    add(win: (typeof mockState.createdEditors)[number]) {
      windows.set(win.id, win)
    },
    get(id: number) {
      return windows.get(id)
    },
    getActiveWindow() {
      return [...windows.values()].at(-1)
    },
    getActiveEditorId() {
      return [...windows.values()].at(-1)?.id ?? null
    },
    findBestWindowToOpenIn(fileList: string[]) {
      const id = [...windows.values()].at(-1)?.id ?? null
      return [{ windowId: id, fileList }]
    },
    getWindowsByType: () => [],
    closeWatcher: vi.fn(),
    withIgnoredFileDeletions: vi.fn()
  }
}

beforeEach(() => {
  mockState.reset()
  vi.clearAllMocks()
})

afterEach(() => {
  mockState.reset()
})

describe('second-instance startup serialization (#6179)', () => {
  it('merges files from a second-instance arriving before ready() into initial startup', async() => {
    const windowManager = makeWindowManager()
    let serviceReady = false
    const startMock = vi.fn(async(_paths, create) => {
      serviceReady = true
      create({ snapshot: { id: 'win-1' } })
    })
    const accessor = {
      preferences: {
        getAll: () => ({
          theme: 'light',
          followSystemTheme: false,
          openFilesInNewWindow: false
        }),
        getItem: (key: string) => {
          if (key === 'language') return 'en'
          if (key === 'openFilesInNewWindow') return false
          return undefined
        },
        setItem: vi.fn()
      },
      menu: { setActiveWindow: vi.fn() },
      windowManager,
      sessionHost: {
        start: startMock,
        hasService: () => serviceReady,
        report: vi.fn()
      }
    }

    const appInstance = new App(accessor as unknown as Accessor, { _: ['/docs/first.md'] })
    appInstance.init()

    // Second instance arrives before ready() fires.
    mockState.appEmitter.emit('second-instance', {}, ['marktext', '/docs/second.md'], '/docs', {
      argv: ['marktext', '/docs/second.md']
    })

    expect(mockState.createdEditors).toHaveLength(0)

    mockState.appEmitter.emit('ready')
    await flushMicrotasks()

    expect(startMock).toHaveBeenCalledOnce()
    const [startupPaths] = startMock.mock.calls[0]
    expect(startupPaths.map((item: { path: string }) => item.path)).toEqual([
      expect.stringContaining('second.md'),
      expect.stringContaining('first.md')
    ])
    expect(mockState.createdEditors).toHaveLength(1)
  })

  it('queues second-instance requests arriving while sessionHost.start() is still in flight', async() => {
    const windowManager = makeWindowManager()
    let serviceReady = false
    let finishStart!: () => void
    let createWindowCb!: (prepared: { snapshot: { id: string } }) => void

    const startMock = vi.fn(async(_paths, create) => {
      createWindowCb = create
      await new Promise<void>((resolve) => {
        finishStart = () => {
          serviceReady = true
          createWindowCb({ snapshot: { id: 'win-1' } })
          resolve()
        }
      })
    })

    const accessor = {
      preferences: {
        getAll: () => ({
          theme: 'light',
          followSystemTheme: false,
          openFilesInNewWindow: false
        }),
        getItem: (key: string) => {
          if (key === 'language') return 'en'
          if (key === 'openFilesInNewWindow') return false
          return undefined
        },
        setItem: vi.fn()
      },
      menu: { setActiveWindow: vi.fn() },
      windowManager,
      sessionHost: {
        start: startMock,
        hasService: () => serviceReady,
        report: vi.fn()
      }
    }

    const appInstance = new App(accessor as unknown as Accessor, { _: ['/docs/first.md'] })
    appInstance.init()
    mockState.appEmitter.emit('ready')

    // Second instance arrives while sessionHost.start() is awaiting I/O and _service is still null.
    mockState.appEmitter.emit('second-instance', {}, ['marktext', '/docs/second.md'], '/docs', {
      argv: ['marktext', '/docs/second.md']
    })

    // Must not spawn an unattached ghost window before startup completes.
    expect(mockState.createdEditors).toHaveLength(0)

    finishStart()
    await flushMicrotasks()

    expect(mockState.createdEditors).toHaveLength(1)
    const primaryEditor = mockState.createdEditors[0]
    expect(primaryEditor.openTabsFromPaths).toHaveBeenCalledWith(
      [expect.stringContaining('second.md')],
      expect.any(Object)
    )
    expect(primaryEditor.bringToFront).toHaveBeenCalledOnce()
  })
})

describe('SessionHost failed editor cleanup (#6179)', () => {
  it('destroys an unattached failed editor and quits on non-macOS when no editors remain', async() => {
    const menu = {
      removeWindowMenu: vi.fn(),
      addRecentlyUsedDocument: vi.fn(),
      relocateRecentlyUsedDocuments: vi.fn()
    }
    const host = new SessionHost({
      preferences: {
        getAll: () => ({}),
        getPreferredEol: () => 'lf'
      } as never,
      menu,
      windowManager: { withIgnoredFileDeletions: vi.fn() }
    })

    const webContents = Object.assign(new EventEmitter(), { id: 101 })
    const failedEditor = {
      id: 42,
      sessionStateId: 'ghost-win',
      sessionReady: Promise.reject(new Error('Session is not initialized')),
      browserWindow: {
        id: 42,
        webContents,
        isDestroyed: () => false
      },
      destroy: vi.fn()
    }
    void failedEditor.sessionReady.catch(() => undefined)

    host.registerEditor(failedEditor as unknown as EditorWindow)
    host.cleanupFailedEditor(failedEditor as unknown as EditorWindow)

    expect(menu.removeWindowMenu).toHaveBeenCalledWith(42)
    expect(failedEditor.destroy).toHaveBeenCalledOnce()
    if (process.platform !== 'darwin') {
      expect(app.quit).toHaveBeenCalledOnce()
    }
  })

  it('cleans up instead of rejecting when closing an editor whose sessionReady failed', async() => {
    const menu = {
      removeWindowMenu: vi.fn(),
      addRecentlyUsedDocument: vi.fn(),
      relocateRecentlyUsedDocuments: vi.fn()
    }
    const host = new SessionHost({
      preferences: {
        getAll: () => ({}),
        getPreferredEol: () => 'lf'
      } as never,
      menu,
      windowManager: { withIgnoredFileDeletions: vi.fn() }
    })

    const webContents = Object.assign(new EventEmitter(), { id: 102 })
    const failedEditor = {
      id: 43,
      sessionStateId: 'ghost-win-close',
      sessionReady: Promise.reject(new Error('Session is not initialized')),
      browserWindow: {
        id: 43,
        webContents,
        isDestroyed: () => false
      },
      destroy: vi.fn()
    }
    void failedEditor.sessionReady.catch(() => undefined)

    host.registerEditor(failedEditor as unknown as EditorWindow)
    await host.closeWindow(failedEditor as unknown as EditorWindow)

    expect(failedEditor.destroy).toHaveBeenCalledOnce()
  })
})
