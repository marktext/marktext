import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, expect, it, vi } from 'vitest'
import { ipcMain, shell } from 'electron'

const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => Promise<void>>())
vi.mock('electron', () => ({
  ipcMain: {
    on: (channel: string, listener: (...args: unknown[]) => Promise<void>) => handlers.set(channel, listener),
    handle: vi.fn(),
    emit: vi.fn()
  },
  dialog: {},
  BrowserWindow: { fromWebContents: () => ({ id: 1 }), getAllWindows: () => [] },
  shell: { openExternal: vi.fn(), openPath: vi.fn() },
  app: { getPath: () => '/tmp', getVersion: () => '0.0.0' }
}))
vi.mock('electron-log', () => ({ default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }))
vi.mock('electron-updater', () => ({ autoUpdater: { on: vi.fn(), checkForUpdates: vi.fn() } }))
vi.mock('ced', () => ({ default: () => 'UTF-8' }))
vi.mock('main_renderer/i18n', () => ({ t: (key: string) => key, getCurrentLanguage: () => 'en' }))

await import('main_renderer/menu/actions/file')

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-drive-'))
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

it('only opens existing Windows Markdown drive targets inside the editor', async() => {
  const click = handlers.get('mt::format-link-click')
  if (!click) throw new Error('Missing format-link-click handler')
  for (const [name, anchor] of [['中文 notes.md', 'section'], ['a.markdown', ''], ['C#.md', '']]) {
    const file = path.join(dir, name)
    fs.writeFileSync(file, '')
    const markdownPath = encodeURI(file.replaceAll('\\', '/')) + (anchor ? '#' + anchor : '')
    await click({}, { data: { markdownPath }, readOnly: true })
    if (process.platform === 'win32') {
      expect(ipcMain.emit).toHaveBeenCalledWith('app-open-file-by-id', 1, file, {
        anchor,
        readOnly: true
      })
    } else {
      expect(ipcMain.emit).not.toHaveBeenCalled()
    }

    expect(shell.openExternal).not.toHaveBeenCalled()
    expect(shell.openPath).not.toHaveBeenCalled()
    vi.clearAllMocks()
  }
  const other = path.join(dir, 'other.bin')
  fs.writeFileSync(other, '')
  for (const target of [
    'D:relative.md',
    'x://example.org/doc.md',
    path.join(dir, 'missing.md').replaceAll('\\', '/'),
    other.replaceAll('\\', '/')
  ]) {
    await click({}, { data: { markdownPath: target } })
  }
  expect(ipcMain.emit).not.toHaveBeenCalled()
  expect(shell.openExternal).not.toHaveBeenCalled()
  expect(shell.openPath).not.toHaveBeenCalled()
})
