import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

// `menu/actions/file.ts` registers on `ipcMain` at load, so the handler is driven here.
const { handlers, openPath, openExternal, emitted, sent } = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  openPath: vi.fn(),
  openExternal: vi.fn(),
  emitted: [] as unknown[][],
  sent: [] as string[]
}))

const FAKE_WIN = {
  id: 1,
  isDestroyed: () => false,
  webContents: {
    send: (channel: string) => {
      sent.push(channel)
    }
  }
}

vi.mock('electron', () => ({
  ipcMain: {
    on: (channel: string, listener: (...args: unknown[]) => unknown) => {
      handlers.set(channel, listener)
    },
    handle: () => {},
    emit: (...args: unknown[]) => {
      emitted.push(args)
    }
  },
  dialog: { showMessageBox: vi.fn() },
  BrowserWindow: { fromWebContents: () => FAKE_WIN, getAllWindows: () => [] },
  shell: { openExternal, openPath },
  app: { getPath: () => '/tmp', getVersion: () => '0.0.0' }
}))

vi.mock('electron-log', () => ({ default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }))
vi.mock('electron-updater', () => ({ autoUpdater: { on: vi.fn(), checkForUpdates: vi.fn() } }))
// `main/filesystem` reaches the native `ced` addon, built for Electron's ABI, not this Node.
vi.mock('ced', () => ({ default: () => 'UTF-8' }))
vi.mock('main_renderer/i18n', () => ({ t: (key: string) => key, getCurrentLanguage: () => 'en' }))

await import('main_renderer/menu/actions/file')

// Muya resolves `[link](<./My Folder>)` to the destination without its pointy
// brackets, so the handler receives `./My Folder` (#6255).
const clickLink = async(href: string, dirname: string): Promise<void> => {
  const handler = handlers.get('mt::format-link-click')
  if (!handler) throw new Error('mt::format-link-click handler was not registered')
  await handler({ sender: {} } as never, { data: { href, text: 'link' }, dirname })
}

describe('mt::format-link-click with a space in the destination (#6255)', () => {
  let dir: string

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-link-space-'))
    fs.mkdirSync(path.join(dir, 'My Folder'))
    fs.writeFileSync(path.join(dir, 'My Link.md'), '')
  })

  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })

  beforeEach(() => {
    openPath.mockClear()
    openExternal.mockClear()
    emitted.length = 0
    sent.length = 0
  })

  it('opens a folder whose name contains a space', async() => {
    await clickLink('./My Folder', dir)

    expect(sent).not.toContain('mt::show-notification')
    expect(openPath).toHaveBeenCalledWith(path.join(dir, 'My Folder'))
  })

  it('opens a markdown file whose name contains a space', async() => {
    await clickLink('./My Link.md', dir)

    expect(sent).not.toContain('mt::show-notification')
    expect(emitted).toContainEqual([
      'app-open-file-by-id',
      FAKE_WIN.id,
      path.join(dir, 'My Link.md'),
      { anchor: '', readOnly: undefined }
    ])
  })

  it('still accepts a destination that keeps its pointy brackets', async() => {
    await clickLink('<./My Link.md>', dir)

    expect(sent).not.toContain('mt::show-notification')
    expect(emitted[0]?.[2]).toBe(path.join(dir, 'My Link.md'))
  })
})
