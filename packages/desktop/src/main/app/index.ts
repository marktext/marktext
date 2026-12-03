import path from 'path'
import fsPromises from 'fs/promises'
import { exec } from 'child_process'
import dayjs from 'dayjs'
import log from 'electron-log'
import { app, BrowserWindow, clipboard, nativeTheme, ipcMain } from 'electron'
import type { BrowserWindowConstructorOptions } from 'electron'
import { isChildOfDirectory } from 'common/filesystem/paths'
import type { UserPreferencesPatch } from '@shared/types/preferences'
import { isLinux, isOsx, isWindows } from '../config'
import parseArgs, { userArguments } from '../cli/parser'
import { normalizeAndResolvePath } from '../filesystem'
import { normalizeCliMarkdownPath, normalizeMarkdownPath } from '../filesystem/markdown'
import { confirmAndTrashItem } from '../filesystem/trash'
import { registerKeyboardListeners } from '../keyboard'
import { selectTheme } from '../menu/actions/theme'
import { dockMenu } from '../menu/templates'
import registerSpellcheckerListeners from '../spellchecker'
import { watchers } from '../utils/imagePathAutoComplement'
import { onInternalChannel } from '../utils/internalIpc'
import { WindowType } from '../windows/base'
import { resolveExistingPath } from '../windows/projectRoots'
import EditorWindow, { type FileOpenOptions } from '../windows/editor'
import SettingWindow from '../windows/setting'
import { setLanguage } from '../i18n'
import { matchSupportedLanguage } from 'common/i18n'
import { getNativeThemeSource, isDarkApplicationTheme } from './nativeTheme'
import type Accessor from './accessor'
import type WindowManager from './windowManager'
import type { PreparedSessionWindow } from '@shared/types/applicationState'

interface CliArgs {
  _: string[]
  [flag: string]: unknown
}

interface PathInfo extends FileOpenOptions {
  isDir: boolean
  path: string
}

interface PendingSecondInstance {
  paths: PathInfo[]
  forceNewWindow: boolean
}

class App {
  private _accessor: Accessor
  private _args: CliArgs
  private _openFilesCache: PathInfo[]
  private _openFilesTimer: ReturnType<typeof setTimeout> | null
  private _windowManager: WindowManager
  private _themeListenerRegistered: boolean
  private _initialArgumentsConsumed = false
  private _startupStarted = false
  private _startupFinished = false
  private _pendingSecondInstances: PendingSecondInstance[] = []

  constructor(accessor: Accessor, args: Partial<CliArgs>) {
    this._accessor = accessor
    this._args = (args as CliArgs) || ({ _: [] } as CliArgs)
    this._openFilesCache = []
    this._openFilesTimer = null
    this._windowManager = this._accessor.windowManager

    this._listenForIpcMain()
    this._themeListenerRegistered = false
  }

  init(): void {
    // Enable these features to use `backdrop-filter` css rules!
    if (isOsx) {
      app.commandLine.appendSwitch('enable-experimental-web-platform-features', 'true')
    }

    if (this._accessor.preferences.getItem<boolean>('smoothScrolling') === false) {
      app.commandLine.appendSwitch('disable-smooth-scrolling')
    }

    app.on('second-instance', (_event, argv, workingDirectory, additionalData) => {
      // `argv` lists switches before the other arguments and adds switches of its
      // own, which separates `--user-data-dir <dir>` from its value (#3020), so
      // parse the unchanged copy a second instance sends as additional data.
      // A second instance of a version that doesn't send it falls back to `argv`.
      const sent = additionalData as { argv?: unknown } | null | undefined
      const secondArgv = Array.isArray(sent?.argv) ? (sent.argv as string[]) : argv
      const args = parseArgs(userArguments(secondArgv, !!process.defaultApp, app.getAppPath())) as CliArgs
      const readOnly = args['--read-only'] === true

      const buf: PathInfo[] = []
      for (const pathname of args._) {
        if (pathname.startsWith('--')) {
          continue
        }

        const info = normalizeCliMarkdownPath(path.resolve(workingDirectory, pathname))
        if (info) {
          buf.push({ ...info, ...(readOnly ? { readOnly } : {}) } as PathInfo)
        }
      }

      // Defer second-instance requests until ready() and sessionHost.start() finish (#6179).
      const forceNewWindow = Boolean(args['--new-window'])
      if (!this._startupFinished) {
        if (!this._startupStarted && !forceNewWindow && buf.length) {
          this._openFilesCache.push(...buf)
        } else {
          this._pendingSecondInstances.push({ paths: buf, forceNewWindow })
        }
        return
      }

      this._handleSecondInstance(buf, forceNewWindow)
    })

    app.on('open-file', this.openFile) // macOS only

    app.on('ready', this.ready)

    app.on('window-all-closed', () => {
      for (const watcher of watchers.values()) {
        watcher.close()
      }
      this._windowManager.closeWatcher()
      if (!isOsx) {
        app.quit()
      }
    })

    app.on('activate', () => {
      // macOS only
      // On OS X it's common to re-create a window in the app when the
      // dock icon is clicked and there are no other windows open.
      if (this._startupFinished && this._windowManager.windowCount === 0) {
        this._createEditorWindow()
      }
    })

    // Prevent to load webview and opening links or new windows via HTML/JS.
    app.on('web-contents-created', (_event, contents) => {
      contents.on('will-attach-webview', (event) => {
        event.preventDefault()
      })
      contents.on('will-navigate', (event) => {
        event.preventDefault()
      })
      contents.setWindowOpenHandler(() => {
        return { action: 'deny' }
      })
    })
  }

  /**
   * Initialize the main process language from preferences, detecting the
   * system language on first start. Must run after the app is ready —
   * `app.getLocale()` returns an empty string before the ready event — and
   * before the first window is created so menus and the renderer start in
   * the right language.
   */
  private _initializeLanguage(): void {
    try {
      let currentLanguage = this._accessor.preferences.getItem<string>('language')

      if (!currentLanguage) {
        const systemLocale = app.getLocale()
        currentLanguage = matchSupportedLanguage(systemLocale) ?? 'en'
        this._accessor.preferences.setItem('language', currentLanguage)
        log.info(
          `Auto-detected and set language to: ${currentLanguage} (system locale: ${systemLocale})`
        )
      }

      setLanguage(currentLanguage)
      log.info(`Main process language initialized to: ${currentLanguage}`)
    } catch (error) {
      log.error('Failed to initialize main process language:', error)
      setLanguage('en')
    }
  }

  async getScreenshotFileName(): Promise<string> {
    const screenshotFolderPath = (await this._accessor.dataCenter.getItem(
      'screenshotFolderPath'
    )) as string
    const fileName = `${dayjs().format('YYYY-MM-DD-HH-mm-ss')}-screenshot.png`
    return path.join(screenshotFolderPath, fileName)
  }

  ready = (): void => {
    const { _args: args, _openFilesCache } = this
    const { preferences } = this._accessor

    this._initializeLanguage()
    const { theme } = preferences.getAll()
    const followSystemTheme = preferences.getItem<boolean>('followSystemTheme')
    const lightModeTheme = preferences.getItem<string>('lightModeTheme')
    const darkModeTheme = preferences.getItem<string>('darkModeTheme')

    if (!this._initialArgumentsConsumed && args._.length) {
      const readOnly = args['--read-only'] === true
      for (const pathname of args._) {
        if (pathname.startsWith('--')) {
          continue
        }

        const info = normalizeCliMarkdownPath(pathname)
        if (info) {
          _openFilesCache.push({ ...info, ...(readOnly ? { readOnly } : {}) } as PathInfo)
        }
      }
    }

    this._initialArgumentsConsumed = true

    nativeTheme.themeSource = getNativeThemeSource({ followSystemTheme, theme })

    const isDarkTheme = isDarkApplicationTheme(theme)
    const systemIsDark = nativeTheme.shouldUseDarkColors

    if (followSystemTheme && isDarkTheme !== systemIsDark) {
      const newTheme = systemIsDark ? darkModeTheme : lightModeTheme
      log.info(
        `Following system theme at startup: ${newTheme} (system ${systemIsDark ? 'dark' : 'light'})`
      )
      selectTheme(newTheme)
    }

    onInternalChannel(
      'broadcast-preferences-changed',
      (change: UserPreferencesPatch) => {
        const nextPreferences = {
          ...preferences.getAll(),
          ...change
        }
        nativeTheme.themeSource = getNativeThemeSource(nextPreferences)

        if (change.followSystemTheme === true) {
          const systemIsDark = nativeTheme.shouldUseDarkColors
          const lightModeTheme = preferences.getItem<string>('lightModeTheme')
          const darkModeTheme = preferences.getItem<string>('darkModeTheme')
          const newTheme = systemIsDark ? darkModeTheme : lightModeTheme

          log.info(
            `followSystemTheme enabled, switching to: ${newTheme} (system ${systemIsDark ? 'dark' : 'light'})`
          )
          selectTheme(newTheme)
          preferences.setItem('theme', newTheme)
        }
        if (
          preferences.getItem<boolean>('followSystemTheme') &&
        (change.lightModeTheme || change.darkModeTheme)
        ) {
          const systemIsDark = nativeTheme.shouldUseDarkColors

        // Use newly changed theme preferences before the stored values are refreshed.
          let lightModeTheme = preferences.getItem<string>('lightModeTheme')
          let darkModeTheme = preferences.getItem<string>('darkModeTheme')

          if (change.lightModeTheme !== undefined) {
            lightModeTheme = change.lightModeTheme
          }
          if (change.darkModeTheme !== undefined) {
            darkModeTheme = change.darkModeTheme
          }

          const newTheme = systemIsDark ? darkModeTheme : lightModeTheme

          log.info(`Theme preference changed, applying: ${newTheme}`)
          selectTheme(newTheme)
          preferences.setItem('theme', newTheme)
        }
      })

    if (!this._themeListenerRegistered) {
      nativeTheme.on('updated', () => {
        const followSystemTheme = preferences.getItem<boolean>('followSystemTheme')
        const lightModeTheme = preferences.getItem<string>('lightModeTheme')
        const darkModeTheme = preferences.getItem<string>('darkModeTheme')

        if (followSystemTheme) {
          const systemIsDark = nativeTheme.shouldUseDarkColors
          const newTheme = systemIsDark ? darkModeTheme : lightModeTheme
          const currentTheme = preferences.getItem<string>('theme')

          if (newTheme !== currentTheme) {
            log.info(
              `System theme changed, switching to: ${newTheme} (system ${systemIsDark ? 'dark' : 'light'})`
            )
            selectTheme(newTheme)
            preferences.setItem('theme', newTheme)
          }
        }
      })
      this._themeListenerRegistered = true
    }

    if (isOsx) {
      app.dock?.setMenu(dockMenu)
    } else if (isWindows) {
      app.setJumpList([
        {
          type: 'recent'
        },
        {
          type: 'tasks',
          items: [
            {
              type: 'task',
              title: 'New Window',
              description: 'Opens a new window',
              program: process.execPath,
              args: '--new-window',
              iconPath: process.execPath,
              iconIndex: 0
            }
          ]
        }
      ])
    }

    const createWindow = (): void => {
      const host = this._accessor.sessionHost
      this._startupStarted = true
      const paths = _openFilesCache.splice(0)
      void host
        .start(
          paths,
          prepared => this._createEditorWindow(null, [], [], {}, {}, prepared),
          args['--new-window'] === true
        )
        .catch(error => host.report(error))
        .finally(() => {
          this._startupFinished = true
          this._flushPendingSecondInstances()
        })
    }

    if (isLinux) {
      let windowCreated = false

      const createWindowOnce = (): void => {
        if (windowCreated) return
        windowCreated = true
        createWindow()
      }

      // Wait for theme to settle (Linux-specific issue?)
      nativeTheme.once('updated', createWindowOnce)
      // Fallback timeout in case 'updated' never fires (no theme change)
      setTimeout(createWindowOnce, 150)
    } else {
      createWindow()
    }

    //   try {
    //     // write screenshot image into screenshot folder.
    //     await fse.writeFile(screenshotFileName, bufferImage)
    //   } catch (err) {
    //     log.error(err)
    //   }
    // })
  }

  private _handleSecondInstance(paths: PathInfo[], forceNewWindow = false): void {
    const { _openFilesCache, _windowManager } = this
    if (!this._accessor.sessionHost.hasService()) return
    if (forceNewWindow) {
      this._openPathList(paths, true)
      return
    }

    _openFilesCache.push(...paths)
    if (_openFilesCache.length) {
      this._openFilesToOpen()
    } else {
      const activeWindow = _windowManager.getActiveWindow()
      if (activeWindow) {
        activeWindow.bringToFront()
      } else if (_windowManager.windowCount === 0) {
        this._createEditorWindow()
      }
    }
  }

  private _flushPendingSecondInstances(): void {
    const pending = this._pendingSecondInstances.splice(0)
    for (const request of pending) {
      this._handleSecondInstance(request.paths, request.forceNewWindow)
    }
    if (this._openFilesCache.length > 0 && this._accessor.sessionHost.hasService()) {
      this._openFilesToOpen()
    }
  }

  openFile = (event: Electron.Event, pathname: string): void => {
    event.preventDefault()
    const info = normalizeMarkdownPath(pathname)
    if (info) {
      this._openFilesCache.push(info as PathInfo)

      if (this._startupFinished) {
        // It might come more files
        if (this._openFilesTimer) {
          clearTimeout(this._openFilesTimer)
        }
        this._openFilesTimer = setTimeout(() => {
          this._openFilesTimer = null
          this._openFilesToOpen()
        }, 100)
      }
    }
  }

  private _createEditorWindow(
    rootDirectory: string | null = null,
    fileList: string[] = [],
    markdownList: string[] = [],
    options: Partial<BrowserWindowConstructorOptions> = {},
    fileOptions: Record<string, FileOpenOptions> = {},
    preparedSession?: PreparedSessionWindow
  ): EditorWindow {
    const editor = new EditorWindow(this._accessor, preparedSession)
    const nativeWindow = editor.createWindow(
      rootDirectory,
      fileList,
      markdownList,
      options,
      fileOptions
    )
    this._windowManager.add(editor)
    if (this._windowManager.windowCount === 1) {
      this._accessor.menu.setActiveWindow(nativeWindow.id)
    }
    return editor
  }

  private _createSettingWindow(category?: string | null): void {
    const setting = new SettingWindow(this._accessor)
    const nativeWindow = setting.createWindow(category ?? null)
    this._windowManager.add(setting)
    if (this._windowManager.windowCount === 1) {
      this._accessor.menu.setActiveWindow(nativeWindow.id)
    }
  }

  private _openFilesToOpen(): void {
    this._openPathList(this._openFilesCache, false)
  }

  /** CLI --new-window groups the explicit targets in one fresh window. */
  private _openPathList(pathsToOpen: PathInfo[], forceNewWindow: boolean = false): void {
    const { _windowManager } = this
    const openFilesInNewWindow = this._accessor.preferences.getItem<boolean>('openFilesInNewWindow')

    const fileOptions: Record<string, FileOpenOptions> = {}
    const fileSet = new Set<string>()
    const directorySet = new Set<string>()
    for (const { allowMissing, isDir, path: pathname, readOnly } of pathsToOpen) {
      if (isDir) {
        directorySet.add(pathname)
      } else {
        fileSet.add(pathname)
        fileOptions[pathname] = {
          ...fileOptions[pathname],
          ...(allowMissing ? { allowMissing: true } : {}),
          ...(readOnly ? { readOnly: true } : {})
        }
      }
    }

    for (const window of _windowManager.windows.values()) {
      if (!forceNewWindow && window.type === WindowType.EDITOR) {
        for (const root of (window as EditorWindow).projectRoots.roots) {
          for (const directory of directorySet) {
            if (resolveExistingPath(directory) === root.key) {
              window.bringToFront()
              directorySet.delete(directory)
            }
          }
        }
      }
    }

    const directoriesToOpen: { rootDirectory: string | null; fileList: string[] }[] = Array.from(
      directorySet
    ).map((dir) => ({
      rootDirectory: dir,
      fileList: []
    }))
    const filesToOpen = Array.from(fileSet)

    if (forceNewWindow) {
      if (directoriesToOpen.length) {
        directoriesToOpen[0].fileList.push(...filesToOpen)
        directoriesToOpen.length = 1
      } else {
        directoriesToOpen.push({ rootDirectory: null, fileList: [...filesToOpen] })
      }
      filesToOpen.length = 0
    }

    if (!forceNewWindow && !openFilesInNewWindow) {
      const isFirstWindow = _windowManager.getActiveEditorId() === null

      for (let i = 0; i < directoriesToOpen.length; ++i) {
        const { fileList, rootDirectory } = directoriesToOpen[i]

        let breakOuterLoop = false
        for (let j = 0; j < filesToOpen.length; ++j) {
          const pathname = filesToOpen[j]
          if (isChildOfDirectory(rootDirectory ?? '', pathname)) {
            if (isFirstWindow) {
              fileList.push(...filesToOpen)
              filesToOpen.length = 0
              breakOuterLoop = true
              break
            }
            fileList.push(pathname)
            filesToOpen.splice(j, 1)
            --j
          }
        }

        if (breakOuterLoop) {
          break
        }
      }

      if (isFirstWindow && directoriesToOpen.length && filesToOpen.length) {
        const { fileList } = directoriesToOpen[0]
        fileList.push(...filesToOpen)
        filesToOpen.length = 0
      } else {
        const windowList = _windowManager.findBestWindowToOpenIn(filesToOpen)
        for (const item of windowList) {
          const { windowId, fileList } = item

          if (fileList.length === 0) {
            continue
          }

          if (windowId !== null) {
            const window = _windowManager.get(windowId) as EditorWindow | undefined
            if (window) {
              window.openTabsFromPaths(fileList, fileOptions)
              window.bringToFront()
              continue
            }
            // else: fallthrough
          }
          this._createEditorWindow(null, fileList, [], {}, fileOptions)
        }
      }

      for (const item of directoriesToOpen) {
        const { rootDirectory, fileList } = item
        this._createEditorWindow(rootDirectory, fileList, [], {}, fileOptions)
      }
    } else {

      for (const pathname of filesToOpen) {
        this._createEditorWindow(null, [pathname], [], {}, fileOptions)
      }

      for (const item of directoriesToOpen) {
        const { rootDirectory, fileList } = item
        this._createEditorWindow(rootDirectory, fileList, [], {}, fileOptions)
      }
    }

    pathsToOpen.length = 0
  }

  private _openSettingsWindow(category?: string | null): void {
    const settingWins = this._windowManager.getWindowsByType(WindowType.SETTINGS)
    if (settingWins.length >= 1) {
      const browserSettingWindow = settingWins[0].win.browserWindow!
      browserSettingWindow.webContents.send('settings::change-tab', category)
      if (isLinux) {
        browserSettingWindow.focus()
      } else {
        browserSettingWindow.moveTop()
      }
      return
    }
    this._createSettingWindow(category)
  }

  private _listenForIpcMain(): void {
    registerKeyboardListeners()
    registerSpellcheckerListeners()

    ipcMain.on('mt::get-current-language', (event) => {
      const { language } = this._accessor.preferences.getAll()
      event.reply('mt::current-language', language || 'en')
    })

    ipcMain.on('app-create-editor-window', () => {
      this._createEditorWindow()
    })

    onInternalChannel('screen-capture', async(win: BrowserWindow) => {
      if (isOsx) {
        const screenshotFileName = await this.getScreenshotFileName()
        exec('screencapture -i -c', async(err) => {
          if (err) {
            log.error(err)
            return
          }
          // Persist screenshot bitmaps and pass a file path: Chromium no longer supports programmatic paste.
          let savedPath = ''
          try {
            const items = await clipboard.read()
            const item = items.find((entry) => entry.types.includes('image/png'))
            // `screencapture` leaves the clipboard untouched when the user
            // cancels (Esc); skip so we don't insert a stale/empty image.
            if (item) {
              const blob = await item.getType('image/png')
              const bufferImage = Buffer.from(await blob.arrayBuffer())
              await fsPromises.writeFile(screenshotFileName, bufferImage)
              savedPath = screenshotFileName
            }
          } catch (writeErr) {
            log.error(writeErr)
          }
          win.webContents.send('mt::screenshot-captured', savedPath)
        })
      } else {
        // TODO: Do nothing, maybe we'll add screenCapture later on Linux and Windows.
        // if (this.shortcutCapture) {
        //   this.launchScreenshotWin = win
        //   this.shortcutCapture.shortcutCapture()
        // }
      }
    })

    onInternalChannel('app-create-settings-window', (category?: string) => {
      this._openSettingsWindow(category)
    })

    onInternalChannel(
      'app-open-file-by-id',
      (windowId: number, filePath: string, options: Record<string, unknown> = {}) => {
        const openFilesInNewWindow =
          this._accessor.preferences.getItem<boolean>('openFilesInNewWindow')
        if (openFilesInNewWindow) {
          this._createEditorWindow(null, [filePath], [], {}, {
            [filePath]: options as FileOpenOptions
          })
        } else {
          const editor = this._windowManager.get(windowId) as EditorWindow | undefined
          if (editor) {
            editor.openTab(filePath, options, true)
          }
        }
      }
    )
    onInternalChannel('app-open-files-by-id', (windowId: number, fileList: string[]) => {
      const openFilesInNewWindow = this._accessor.preferences.getItem<boolean>('openFilesInNewWindow')
      if (openFilesInNewWindow) {
        this._createEditorWindow(null, fileList)
      } else {
        const editor = this._windowManager.get(windowId) as EditorWindow | undefined
        if (editor) {
          editor.openTabsFromPaths(
            fileList
              .map((p) => normalizeMarkdownPath(p))
              .filter((i): i is PathInfo => i !== null && !i.isDir)
              .map((i) => i.path)
          )
        }
      }
    })

    onInternalChannel('app-open-markdown-by-id', (windowId: number, data: string) => {
      const openFilesInNewWindow = this._accessor.preferences.getItem<boolean>('openFilesInNewWindow')
      if (openFilesInNewWindow) {
        this._createEditorWindow(null, [], [data])
      } else {
        const editor = this._windowManager.get(windowId) as EditorWindow | undefined
        if (editor) {
          editor.openUntitledTab(true, data)
        }
      }
    })

    onInternalChannel(
      'app-open-directory-by-id',
      (windowId: number, pathname: string, openInSameWindow: boolean) => {
        const { openFolderInNewWindow } = this._accessor.preferences.getAll()
        if (openInSameWindow || !openFolderInNewWindow) {
          const editor = this._windowManager.get(windowId) as EditorWindow | undefined
          if (editor) {
            editor.openFolder(pathname)
            return
          }
        }
        this._createEditorWindow(pathname)
      }
    )

    ipcMain.on('mt::app-try-quit', () => {
      app.quit()
    })

    ipcMain.on('mt::open-file-by-window-id', (_e, windowId: number, filePath: string) => {
      const resolvedPath = normalizeAndResolvePath(filePath)
      const openFilesInNewWindow = this._accessor.preferences.getItem<boolean>('openFilesInNewWindow')
      if (openFilesInNewWindow) {
        this._createEditorWindow(null, [resolvedPath])
      } else {
        const editor = this._windowManager.get(windowId) as EditorWindow | undefined
        if (editor) {
          editor.openTab(resolvedPath, {}, true)
        }
      }
    })

    ipcMain.on('mt::open-directory-by-window-id', (_e, windowId: number, dirPath: string) => {
      ipcMain.emit('app-open-directory-by-id', windowId, dirPath)
    })

    ipcMain.on('mt::open-setting-window', () => {
      this._openSettingsWindow()
    })

    ipcMain.on('mt::make-screenshot', (e) => {
      const win = BrowserWindow.fromWebContents(e.sender)
      ipcMain.emit('screen-capture', win)
    })

    ipcMain.on('mt::request-keybindings', (e) => {
      const win = BrowserWindow.fromWebContents(e.sender)
      if (!win) return
      const { keybindings } = this._accessor
      win.webContents.send('mt::keybindings-response', Object.fromEntries(keybindings.keys))
    })

    ipcMain.on('mt::open-keybindings-config', () => {
      const { keybindings } = this._accessor
      keybindings.openConfigInFileManager()
    })

    ipcMain.handle('mt::keybinding-get-pref-keybindings', () => {
      const { keybindings } = this._accessor
      const defaultKeybindings = keybindings.getDefaultKeybindings()
      const userKeybindings = keybindings.getUserKeybindings()
      return { defaultKeybindings, userKeybindings }
    })

    ipcMain.handle('mt::keybinding-save-user-keybindings', async(_event, userKeybindings) => {
      const { keybindings, menu } = this._accessor
      const editorWindows = this._windowManager
        .getWindowsByType(WindowType.EDITOR)
        .map(({ win }) => win.browserWindow)
        .filter((win): win is BrowserWindow => win != null)
      const saved = await keybindings.setUserKeybindings(userKeybindings, editorWindows)

      menu.updateKeybindings()
      const keybindingMap = Object.fromEntries(keybindings.keys)
      for (const win of editorWindows) {
        win.webContents.send('mt::keybindings-response', keybindingMap)
      }

      return saved
    })

    ipcMain.handle('mt::fs-trash-item', async(event, fullPath: string) => {
      const win = BrowserWindow.fromWebContents(event.sender)
      return confirmAndTrashItem(win, fullPath)
    })
  }
}

export default App
