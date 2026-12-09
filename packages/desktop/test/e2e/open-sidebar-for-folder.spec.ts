import { expect, test } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { launchElectron } from './helpers'

// The default window layout hides the side bar, so these fail unless opening
// the folder shows it (#6207).

const createFolder = (): string => {
  const folder = mkdtempSync(path.join(tmpdir(), 'marktext-open-folder-'))
  writeFileSync(path.join(folder, 'note.md'), '# note\n')
  return folder
}

test('a folder passed on the command line opens with its tree visible', async() => {
  const folder = createFolder()
  const { app, page } = await launchElectron([folder])
  try {
    await expect(page.locator('.tree-wrapper').getByText('note.md', { exact: true })).toBeVisible()
  } finally {
    await app.close()
    rmSync(folder, { recursive: true, force: true })
  }
})

test('a folder opened in a new window from the app opens with its tree visible', async() => {
  const folder = createFolder()
  const { app } = await launchElectron([], {
    preferences: { language: 'en', openFolderInNewWindow: true }
  })
  try {
    const opened = app.waitForEvent('window')
    // The same channel as File > Open Folder after the folder dialog closes.
    await app.evaluate(({ BrowserWindow, ipcMain }, target) => {
      const win = BrowserWindow.getAllWindows()[0]
      if (!win) throw new Error('no editor window')
      ipcMain.emit('app-open-directory-by-id', win.id, target)
    }, folder)
    const page = await opened
    await expect(page.locator('.tree-wrapper').getByText('note.md', { exact: true })).toBeVisible()
  } finally {
    await app.close()
    rmSync(folder, { recursive: true, force: true })
  }
})
