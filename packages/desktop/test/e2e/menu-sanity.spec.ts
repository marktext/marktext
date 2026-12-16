import { expect, test } from '@playwright/test'
import type { ElectronApplication } from 'playwright'
import type * as ElectronUpdater from 'electron-updater'
import { launchElectron, waitForMenuReady } from './helpers'

test.describe('Application menu wiring', () => {
  let app: ElectronApplication

  test.beforeAll(async() => {
    const { app: electronApp } = await launchElectron()
    app = electronApp
    await waitForMenuReady(app)
  })

  test.afterAll(async() => {
    if (app) await app.close()
  })

  test('Top-level menu has the expected categories', async() => {
    const labels = await app.evaluate(({ Menu }) => {
      const menu = Menu.getApplicationMenu()
      return menu ? menu.items.map((i) => i.label) : []
    })
    expect(labels.length).toBeGreaterThanOrEqual(5)
  })

  test('allows a new update check after an error but suppresses overlapping requests', async() => {
    const counts = await app.evaluate(({ app, BrowserWindow, ipcMain }) => {
      const modules = process.getBuiltinModule('node:module')
      const load = modules.createRequire(app.getAppPath() + '/package.json')
      const { autoUpdater } = load('electron-updater') as typeof ElectronUpdater
      const sender = BrowserWindow.getAllWindows()[0].webContents
      const original = autoUpdater.checkForUpdates
      let calls = 0
      let fail: (error: Error) => void = () => {}
      autoUpdater.checkForUpdates = () => {
        calls++
        if (calls === 1) return new Promise<null>((_resolve, reject) => { fail = reject })
        autoUpdater.emit('update-not-available', { version: app.getVersion() } as ElectronUpdater.UpdateInfo)
        return Promise.resolve(null)
      }
      try {
        ipcMain.emit('mt::check-for-update', { sender })
        ipcMain.emit('mt::check-for-update', { sender })
        const whilePending = calls
        const error = new Error('Simulated offline check')
        autoUpdater.emit('error', error)
        fail(error)
        ipcMain.emit('mt::check-for-update', { sender })
        return { whilePending, afterRetry: calls }
      } finally {
        autoUpdater.checkForUpdates = original
      }
    })
    expect(counts).toEqual({ whilePending: 1, afterRetry: 2 })
  })

  test('Known menu IDs are registered', async() => {
    const expected = [
      'heading1MenuItem',
      'heading2MenuItem',
      'heading3MenuItem',
      'quoteBlockMenuItem',
      'codeFencesMenuItem',
      'bulletListMenuItem',
      'orderListMenuItem',
      'taskListMenuItem',
      'horizontalLineMenuItem',
      'mathBlockMenuItem',
      'paragraphMenuItem',
      'strongMenuItem',
      'emphasisMenuItem',
      'inlineCodeMenuItem',
      'strikeMenuItem',
      'highlightMenuItem',
      'underlineMenuItem',
      'superscriptMenuItem',
      'subscriptMenuItem',
      'inlineMathMenuItem',
      'sourceCodeModeMenuItem',
      'typewriterModeMenuItem',
      'focusModeMenuItem',
      'sideBarMenuItem',
      'tabBarMenuItem',
      'tocMenuItem',
      'autoSaveMenuItem',
      'dark',
      'light',
      'dracula',
      'nord'
    ]
    const present = await app.evaluate(({ Menu }, ids) => {
      const menu = Menu.getApplicationMenu()
      if (!menu) return ids.map(() => false)
      return ids.map((id) => !!menu.getMenuItemById(id))
    }, expected)
    expected.forEach((id, idx) => {
      expect(present[idx], `menu id "${id}" should exist`).toBe(true)
    })
  })
})
