// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type Accessor from 'main_renderer/app/accessor'
import type { UserPreferences } from '@shared/types/preferences'

interface Bounds {
  x: number
  y: number
  width: number
  height: number
}

interface MockDisplay {
  id: number
  workArea: Bounds
}

const mockState = await vi.hoisted(async() => {
  const { EventEmitter } = await import('node:events')
  const appEmitter = new EventEmitter()
  const ipcEmitter = new EventEmitter()
  const themeEmitter = new EventEmitter()
  let userDataDir = ''
  let nextWindowId = 1
  let displays: MockDisplay[] = [
    { id: 1, workArea: { x: 0, y: 25, width: 1440, height: 875 } }
  ]
  const createdWindows: MockBrowserWindow[] = []

  class MockBrowserWindow extends EventEmitter {
    id = nextWindowId++
    webContents = Object.assign(new EventEmitter(), {
      id: 100 + this.id,
      send: vi.fn(),
      setIgnoreMenuShortcuts: vi.fn(),
      toggleDevTools: vi.fn()
    })

    private _bounds: Bounds = { x: 0, y: 0, width: 1200, height: 800 }
    private _maximized = false
    private _visible = false
    private _destroyed = false

    loadURL = vi.fn()
    setSheetOffset = vi.fn()
    show = vi.fn(() => { this._visible = true })
    focus = vi.fn()
    moveTop = vi.fn()
    restore = vi.fn()
    isVisible = (): boolean => this._visible
    isMinimized = (): boolean => false
    isDestroyed = (): boolean => this._destroyed
    isMaximized = (): boolean => this._maximized
    getNormalBounds = (): Bounds => ({ ...this._bounds })

    setBounds = vi.fn((next: Bounds) => {
      this._bounds = { ...next }
    })

    maximize = vi.fn(() => {
      this._maximized = true
    })

    unmaximize = vi.fn(() => {
      this._maximized = false
    })

    setTestBounds(next: Bounds): void {
      this._bounds = { ...next }
    }

    destroy = (): void => {
      if (this._destroyed) return
      this._destroyed = true
      this.webContents.emit('destroyed')
      this.emit('closed')
    }

    static getAllWindows = (): MockBrowserWindow[] =>
      createdWindows.filter((win) => !win.isDestroyed())

    static fromWebContents = (sender: unknown): MockBrowserWindow | null =>
      createdWindows.find((win) => !win.isDestroyed() && win.webContents === sender) ?? null

    constructor() {
      super()
      createdWindows.push(this)
    }
  }

  const electronApp = Object.assign(appEmitter, {
    commandLine: { appendSwitch: vi.fn() },
    dock: { setMenu: vi.fn() },
    getPath: vi.fn((name: string) => (name === 'userData' ? userDataDir : userDataDir)),
    getLocale: vi.fn(() => 'en-US'),
    getAppPath: vi.fn(() => userDataDir),
    isReady: vi.fn(() => true),
    quit: vi.fn(),
    show: vi.fn(),
    focus: vi.fn(),
    setJumpList: vi.fn()
  })

  const ipcMain = Object.assign(ipcEmitter, {
    handle: vi.fn(),
    removeHandler: vi.fn()
  })

  const nativeTheme = Object.assign(themeEmitter, {
    themeSource: 'system',
    shouldUseDarkColors: false
  })

  const screen = {
    getAllDisplays: vi.fn(() => displays),
    getPrimaryDisplay: vi.fn(() => displays[0])
  }

  return {
    MockBrowserWindow,
    electronApp,
    ipcMain,
    nativeTheme,
    screen,
    createdWindows,
    setUserDataDir: (dir: string) => { userDataDir = dir },
    setDisplays: (next: MockDisplay[]) => { displays = next },
    reset: () => {
      nextWindowId = 1
      createdWindows.length = 0
      displays = [{ id: 1, workArea: { x: 0, y: 25, width: 1440, height: 875 } }]
      electronApp.removeAllListeners()
      ipcMain.removeAllListeners()
      nativeTheme.removeAllListeners()
    }
  }
})

vi.mock('electron', () => ({
  app: mockState.electronApp,
  BrowserWindow: mockState.MockBrowserWindow,
  ipcMain: mockState.ipcMain,
  nativeTheme: mockState.nativeTheme,
  screen: mockState.screen,
  dialog: {
    showMessageBox: vi.fn(async() => ({ response: 1 })),
    showSaveDialog: vi.fn(async() => ({ canceled: true })),
    showOpenDialog: vi.fn(async() => ({ canceled: true, filePaths: [] }))
  },
  clipboard: { read: vi.fn(async() => []) },
  Menu: { buildFromTemplate: vi.fn(() => ({})) }
}))
vi.mock('ced', () => ({ default: () => 'UTF-8' }))
vi.mock('electron-log', () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('common/localShortcut', () => ({ electronLocalshortcut: { register: vi.fn() } }))
vi.mock('main_renderer/config', () => ({
  TITLE_BAR_HEIGHT: 24,
  editorWinOptions: { webPreferences: { spellcheck: true } },
  preferencesWinOptions: { width: 800, height: 600 },
  isLinux: false,
  isOsx: true,
  isWindows: false
}))
vi.mock('main_renderer/keyboard', () => ({ registerKeyboardListeners: vi.fn() }))
vi.mock('main_renderer/spellchecker', () => ({
  default: vi.fn(),
  switchLanguage: vi.fn()
}))
vi.mock('main_renderer/menu/templates', () => ({ dockMenu: {} }))
vi.mock('main_renderer/menu/actions/theme', () => ({ selectTheme: vi.fn() }))
vi.mock('main_renderer/contextMenu/editor', () => ({ showEditorContextMenu: vi.fn() }))
vi.mock('main_renderer/i18n', () => ({
  setLanguage: vi.fn(),
  t: (key: string) => key
}))
vi.mock('main_renderer/utils/imagePathAutoComplement', () => ({ watchers: new Map() }))
vi.mock('main_renderer/filesystem/watcher', () => ({
  WATCHER_STABILITY_THRESHOLD: 100,
  WATCHER_STABILITY_POLL_INTERVAL: 50,
  default: class {
    watch = vi.fn()
    unwatch = vi.fn()
    unwatchByWindowId = vi.fn()
    close = vi.fn()
    ignoreChangedEvent = vi.fn()
    withIgnoredFileDeletions = async(_win: unknown, _paths: readonly string[], op: () => Promise<void>) => op()
  }
}))

import App from 'main_renderer/app'
import WindowManager from 'main_renderer/app/windowManager'
import { SessionHost } from 'main_renderer/applicationState/sessionHost'
import type EditorWindow from 'main_renderer/windows/editor'

const createPreferences = (overrides: Partial<UserPreferences> = {}) => {
  const values: Record<string, unknown> = {
    theme: 'light',
    followSystemTheme: false,
    lightModeTheme: 'light',
    darkModeTheme: 'dark',
    language: 'en',
    smoothScrolling: true,
    titleBarStyle: 'custom',
    spellcheckerEnabled: false,
    spellcheckerLanguage: 'en-US',
    sourceCodeModeEnabled: false,
    tocPosition: 'left',
    defaultEncoding: 'utf8',
    trimTrailingNewline: 2,
    autoGuessEncoding: true,
    autoNormalizeLineEndings: false,
    defaultOpenMode: 'edit',
    openFilesInNewWindow: false,
    openFolderInNewWindow: false,
    openFilesInPreviewMode: false,
    startUpAction: 'restoreAll',
    defaultDirectoryToOpen: '',
    restoreLayoutState: true,
    restoreEditors: true,
    restoreViewState: true,
    ...overrides
  }
  return {
    getAll: () => values,
    getItem: (key: string) => values[key],
    setItem: (key: string, value: unknown) => { values[key] = value },
    getPreferredEol: () => 'lf'
  }
}

const waitFor = async(predicate: () => boolean, timeoutMs = 2000): Promise<void> => {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for condition')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

const createAppFixture = (prefOverrides: Partial<UserPreferences> = {}) => {
  const preferences = createPreferences(prefOverrides)
  const menu = {
    has: vi.fn(() => true),
    addDefaultMenu: vi.fn(),
    addEditorMenu: vi.fn(),
    setActiveWindow: vi.fn(),
    removeWindowMenu: vi.fn(),
    updateAlwaysOnTopMenu: vi.fn(),
    updateLineEndingMenu: vi.fn(),
    addRecentlyUsedDocument: vi.fn(),
    relocateRecentlyUsedDocuments: vi.fn()
  }
  const windowManager = new WindowManager(menu, preferences as never)
  const sessionHost = new SessionHost({
    preferences: preferences as never,
    menu,
    windowManager
  })
  const accessor = {
    env: { debug: false, disableSpellcheck: false, paths: { userDataPath: '' } },
    preferences,
    menu,
    windowManager,
    sessionHost,
    dataCenter: { getItem: vi.fn() },
    keybindings: { keys: new Map(), getAccelerator: () => null }
  } as unknown as Accessor

  const application = new App(accessor, { _: [] })
  application.init()
  return { accessor, application, windowManager }
}

const getFirstEditor = (windowManager: WindowManager): EditorWindow => {
  const editors = [...windowManager.windows.values()]
  if (editors.length === 0) throw new Error('Expected an open editor window')
  return editors[editors.length - 1] as EditorWindow
}

const launchAndWaitForInitialWindow = async(windowManager: WindowManager): Promise<EditorWindow> => {
  mockState.electronApp.emit('ready')
  await waitFor(() => windowManager.windowCount === 1)
  const editor = getFirstEditor(windowManager)
  await editor.sessionReady
  return editor
}

const closeWindowViaRedButton = async(editor: EditorWindow, windowManager: WindowManager): Promise<void> => {
  const native = editor.browserWindow
  if (!native) throw new Error('Expected editor native window')
  native.emit('close', { preventDefault: vi.fn() })
  await waitFor(() => windowManager.windowCount === 0)
}

let tempDir = ''

beforeEach(() => {
  vi.clearAllMocks()
  mockState.reset()
  tempDir = mkdtempSync(path.join(os.tmpdir(), 'marktext-activate-'))
  mockState.setUserDataDir(tempDir)
  vi.stubEnv('ELECTRON_RENDERER_URL', 'http://localhost:5173')
})

afterEach(() => {
  mockState.reset()
  vi.unstubAllEnvs()
  if (tempDir) rmSync(tempDir, { recursive: true, force: true })
})

describe('macOS Dock activate window geometry restoration (#6292)', () => {
  it('restores saved window bounds when reopening from the Dock after closing the last window', async() => {
    const externalDisplay: MockDisplay = {
      id: 5,
      workArea: { x: -2560, y: 0, width: 2560, height: 1440 }
    }
    const primaryDisplay: MockDisplay = {
      id: 1,
      workArea: { x: 0, y: 25, width: 1440, height: 875 }
    }
    mockState.setDisplays([primaryDisplay, externalDisplay])

    const { windowManager } = createAppFixture({ restoreLayoutState: true })
    const initialEditor = await launchAndWaitForInitialWindow(windowManager)
    const initialNative = mockState.createdWindows[0]

    const savedBounds: Bounds = { x: -2411, y: 24, width: 1120, height: 760 }
    initialNative.setTestBounds(savedBounds)
    initialNative.emit('resized')

    await closeWindowViaRedButton(initialEditor, windowManager)
    expect(windowManager.windowCount).toBe(0)

    mockState.electronApp.emit('activate')
    await waitFor(() => windowManager.windowCount === 1)
    const reopenedEditor = getFirstEditor(windowManager)
    await reopenedEditor.sessionReady

    const reopenedNative = mockState.createdWindows[1]
    expect(reopenedNative.setBounds).toHaveBeenCalledWith(savedBounds)
    expect(reopenedNative.maximize).not.toHaveBeenCalled()
  })

  it('fits saved external-display geometry onto the primary display if that display was disconnected', async() => {
    const primaryDisplay: MockDisplay = {
      id: 1,
      workArea: { x: 0, y: 25, width: 1440, height: 875 }
    }
    const externalDisplay: MockDisplay = {
      id: 5,
      workArea: { x: -2560, y: 0, width: 2560, height: 1440 }
    }
    mockState.setDisplays([primaryDisplay, externalDisplay])

    const { windowManager } = createAppFixture({ restoreLayoutState: true })
    const initialEditor = await launchAndWaitForInitialWindow(windowManager)
    const initialNative = mockState.createdWindows[0]

    initialNative.setTestBounds({ x: -2411, y: 24, width: 1200, height: 800 })
    initialNative.emit('resized')

    await closeWindowViaRedButton(initialEditor, windowManager)

    // External monitor is unplugged before reopening from the Dock.
    mockState.setDisplays([primaryDisplay])

    mockState.electronApp.emit('activate')
    await waitFor(() => windowManager.windowCount === 1)
    const reopenedEditor = getFirstEditor(windowManager)
    await reopenedEditor.sessionReady

    const reopenedNative = mockState.createdWindows[1]
    expect(reopenedNative.setBounds).toHaveBeenCalledWith({
      x: 0,
      y: 25,
      width: 1200,
      height: 800
    })
  })

  it('restores maximized state along with the normal bounds on Dock reactivation', async() => {
    const { windowManager } = createAppFixture({ restoreLayoutState: true })
    const initialEditor = await launchAndWaitForInitialWindow(windowManager)
    const initialNative = mockState.createdWindows[0]

    const normalBounds: Bounds = { x: 120, y: 80, width: 960, height: 640 }
    initialNative.setTestBounds(normalBounds)
    initialNative.emit('resized')
    initialNative.maximize()
    initialNative.emit('maximize')

    await closeWindowViaRedButton(initialEditor, windowManager)

    mockState.electronApp.emit('activate')
    await waitFor(() => windowManager.windowCount === 1)
    const reopenedEditor = getFirstEditor(windowManager)
    await reopenedEditor.sessionReady

    const reopenedNative = mockState.createdWindows[1]
    expect(reopenedNative.setBounds).toHaveBeenCalledWith(normalBounds)
    expect(reopenedNative.maximize).toHaveBeenCalledOnce()
  })

  it('does not restore saved geometry on Dock reactivation when restoreLayoutState is disabled', async() => {
    const { windowManager } = createAppFixture({ restoreLayoutState: false })
    const initialEditor = await launchAndWaitForInitialWindow(windowManager)
    const initialNative = mockState.createdWindows[0]

    initialNative.setTestBounds({ x: 180, y: 90, width: 900, height: 650 })
    initialNative.emit('resized')

    await closeWindowViaRedButton(initialEditor, windowManager)

    mockState.electronApp.emit('activate')
    await waitFor(() => windowManager.windowCount === 1)
    const reopenedEditor = getFirstEditor(windowManager)
    await reopenedEditor.sessionReady

    const reopenedNative = mockState.createdWindows[1]
    expect(reopenedNative.setBounds).not.toHaveBeenCalled()
    expect(reopenedNative.maximize).not.toHaveBeenCalled()
  })

  it('keeps Cmd+N new-window creation unchanged while another editor window is already open', async() => {
    const { windowManager } = createAppFixture({ restoreLayoutState: true })
    await launchAndWaitForInitialWindow(windowManager)
    const initialNative = mockState.createdWindows[0]

    initialNative.setTestBounds({ x: 200, y: 110, width: 940, height: 700 })
    initialNative.emit('resized')

    mockState.ipcMain.emit('app-create-editor-window')
    await waitFor(() => windowManager.windowCount === 2)
    const secondEditor = getFirstEditor(windowManager)
    await secondEditor.sessionReady

    const secondNative = mockState.createdWindows[1]
    expect(secondNative.setBounds).not.toHaveBeenCalled()
    expect(secondNative.maximize).not.toHaveBeenCalled()
  })
})
