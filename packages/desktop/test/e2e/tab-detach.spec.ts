import { expect, test } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import {
  getMarkdownContent,
  launchElectron,
  launchWithMarkdown,
  placeCaretInEditor,
  sendIpcToRenderer,
  typeIntoEditor
} from './helpers'

const tabSelector = '.tabs-container > li'

const callDetachAction = (
  page: Page,
  tabId: string,
  options?: {
    useCursorPosition?: boolean
    allowMergeIntoExisting?: boolean
    allowNewWindow?: boolean
  }
): Promise<boolean> =>
  page.evaluate(
    ({ id, opts }) => {
      const root = document.querySelector('#app') as
        | (Element & { __vue_app__?: { config?: { globalProperties?: Record<string, unknown> } } })
        | null
      const pinia = root?.__vue_app__?.config?.globalProperties?.$pinia as
        | { _s?: Map<string, Record<string, (...args: unknown[]) => unknown>> }
        | undefined
      const store = pinia?._s?.get('editor')
      if (!store || typeof store.DETACH_TAB_TO_NEW_WINDOW !== 'function') return false
      store.DETACH_TAB_TO_NEW_WINDOW(id, opts)
      return true
    },
    { id: tabId, opts: options }
  )

const readTabIds = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll('.tabs-container > li')).map(
      (li) => li.getAttribute('data-id') ?? ''
    )
  )

test.describe('Detach tab to new window', () => {
  test('detaches an unsaved tab to a new window via context-menu action and blocks single-tab detach', async() => {
    const launched = await launchWithMarkdown('# First tab\n', {
      windowLayout: { showTabBar: true },
      preferences: { language: 'en' }
    })
    const app: ElectronApplication = launched.app
    const page: Page = launched.page
    try {
      await expect(page.locator(tabSelector)).toHaveCount(1)

      // Single tab: calling detach must not open a second window.
      const [onlyId] = await readTabIds(page)
      await callDetachAction(page, onlyId)
      await page.waitForTimeout(300)
      expect(app.windows()).toHaveLength(1)

      // Open a second untitled tab and type unsaved text.
      await sendIpcToRenderer(app, 'mt::new-untitled-tab', true, '')
      await expect(page.locator(tabSelector)).toHaveCount(2)
      await placeCaretInEditor(page)
      await typeIntoEditor(page, 'Detached unsaved content')
      await expect.poll(() => getMarkdownContent(page, app)).toContain('Detached unsaved content')

      const ids = await readTabIds(page)
      const secondTabId = ids[1]

      const newWindowPromise = app.waitForEvent('window')
      await callDetachAction(page, secondTabId)
      const detachedPage = await newWindowPromise
      await detachedPage.waitForLoadState('domcontentloaded')

      await expect(page.locator(tabSelector)).toHaveCount(1)
      await expect(detachedPage.locator(tabSelector)).toHaveCount(1)
      await expect
        .poll(() => getMarkdownContent(detachedPage, app), { timeout: 10000 })
        .toContain('Detached unsaved content')
      expect(app.windows()).toHaveLength(2)
    } finally {
      await app.close()
    }
  })

  test('drags a tab downward past threshold to detach into a new window and cancels on Escape', async() => {
    const launched = await launchWithMarkdown('# Tab One\n', {
      windowLayout: { showTabBar: true },
      preferences: { language: 'en' }
    })
    const app: ElectronApplication = launched.app
    const page: Page = launched.page
    try {
      await sendIpcToRenderer(app, 'mt::new-untitled-tab', true, '# Tab Two\n')
      await expect(page.locator(tabSelector)).toHaveCount(2)

      const secondTab = page.locator(tabSelector).nth(1)
      const box = await secondTab.boundingBox()
      expect(box).not.toBeNull()
      if (!box) return
      const startX = box.x + box.width / 2
      const startY = box.y + box.height / 2

      // Drag downward past threshold and press Escape -> must NOT detach.
      await page.mouse.move(startX, startY)
      await page.mouse.down()
      await page.mouse.move(startX, startY + 110, { steps: 8 })
      await page.keyboard.press('Escape')
      await page.mouse.up()
      await page.waitForTimeout(300)
      expect(app.windows()).toHaveLength(1)
      await expect(page.locator(tabSelector)).toHaveCount(2)

      // Drag downward past threshold and release -> detaches into a new window.
      const newWindowPromise = app.waitForEvent('window')
      await page.mouse.move(startX, startY)
      await page.mouse.down()
      await page.mouse.move(startX, startY + 120, { steps: 10 })
      await page.mouse.up()

      const detachedPage = await newWindowPromise
      await detachedPage.waitForLoadState('domcontentloaded')
      await expect(page.locator(tabSelector)).toHaveCount(1)
      await expect(detachedPage.locator(tabSelector)).toHaveCount(1)
      await expect
        .poll(() => getMarkdownContent(detachedPage, app), { timeout: 10000 })
        .toContain('# Tab Two')
    } finally {
      await app.close()
    }
  })

  test('re-merges a single-tab detached window back into the original window and closes the empty window', async() => {
    const launched = await launchWithMarkdown('# Primary Tab\n', {
      windowLayout: { showTabBar: true },
      preferences: { language: 'en' }
    })
    const app: ElectronApplication = launched.app
    const page: Page = launched.page
    try {
      await sendIpcToRenderer(app, 'mt::new-untitled-tab', true, '')
      await expect(page.locator(tabSelector)).toHaveCount(2)
      await placeCaretInEditor(page)
      await typeIntoEditor(page, 'Round-trip unsaved draft')
      await expect.poll(() => getMarkdownContent(page, app)).toContain('Round-trip unsaved draft')

      const [, secondTabId] = await readTabIds(page)
      const newWindowPromise = app.waitForEvent('window')
      await callDetachAction(page, secondTabId)
      const detachedPage = await newWindowPromise
      await detachedPage.waitForLoadState('domcontentloaded')
      await expect(detachedPage.locator(tabSelector)).toHaveCount(1)
      await expect(page.locator(tabSelector)).toHaveCount(1)

      // Simulate cursor positioned over window 1's tab bar when dropping window 2's sole tab.
      await app.evaluate(({ BrowserWindow, screen }) => {
        const [win1] = BrowserWindow.getAllWindows()
        const bounds = win1.getBounds()
        const dropPoint = { x: bounds.x + 120, y: bounds.y + 40 }
        ;(screen as unknown as { getCursorScreenPoint: () => { x: number; y: number } }).getCursorScreenPoint =
          () => dropPoint
      })

      const [detachedTabId] = await readTabIds(detachedPage)
      await callDetachAction(detachedPage, detachedTabId, {
        useCursorPosition: true,
        allowMergeIntoExisting: true,
        allowNewWindow: false
      })

      await expect.poll(() => app.windows().length, { timeout: 10000 }).toBe(1)
      await expect(page.locator(tabSelector)).toHaveCount(2)
      await expect
        .poll(() => getMarkdownContent(page, app), { timeout: 10000 })
        .toContain('Round-trip unsaved draft')
    } finally {
      await app.close()
    }
  })

  test('restores saved tab bar visibility and window bounds when launching with an explicit Markdown file (#6161)', async() => {
    const dir = mkdtempSync(path.join(tmpdir(), 'marktext-6161-'))
    const userDataDir = mkdtempSync(path.join(tmpdir(), 'marktext-6161-user-'))
    const firstFile = path.join(dir, 'first.md')
    const secondFile = path.join(dir, 'second.md')
    writeFileSync(firstFile, '# First\n')
    writeFileSync(secondFile, '# Second\n')

    try {
      const firstRun = await launchElectron([], {
        userDataDir,
        windowLayout: { showTabBar: true },
        preferences: {
          language: 'en',
          restoreLayoutState: true,
          openFilesInNewWindow: false
        }
      })
      try {
        await firstRun.app.evaluate(({ BrowserWindow }) => {
          const win = BrowserWindow.getAllWindows()[0]
          win.setBounds({ x: 140, y: 120, width: 960, height: 680 })
        })
        await firstRun.page.waitForTimeout(350)
        await expect(firstRun.page.locator('.editor-tabs')).toBeVisible()
      } finally {
        await firstRun.app.close()
      }

      const secondRun = await launchElectron([secondFile], {
        userDataDir,
        preferences: {
          language: 'en',
          restoreLayoutState: true,
          openFilesInNewWindow: false
        }
      })
      try {
        await expect(secondRun.page.locator('.editor-tabs')).toBeVisible()
        await expect(secondRun.page.locator(tabSelector)).toHaveCount(1)
        const bounds = await secondRun.app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0].getBounds()
        )
        expect(bounds.width).toBe(960)
        expect(bounds.height).toBe(680)
      } finally {
        await secondRun.app.close()
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
      rmSync(userDataDir, { recursive: true, force: true })
    }
  })
})
