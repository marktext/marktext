import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { launchElectron, openProjectFolder } from './helpers'

// The last file starts out below the fold of the list.
const FILE_COUNT = 40
const FIRST = 'note-00.md'
const TOP_EDGE = 'note-10.md'
const CLICKED = 'note-25.md'
const LAST = 'note-39.md'

const treeRow = (page: Page, filename: string) =>
  page.locator(`.tree-wrapper .side-bar-file[title$="${filename}"]`)

const tab = (page: Page, filename: string) =>
  page.locator(`.editor-tabs .tabs-container li[title$="${filename}"]`)

// Where the row is on screen, which `scrollTop` alone does not tell: the list
// itself moves when "Opened files" above it grows.
const rowTop = (page: Page, filename: string): Promise<number> =>
  treeRow(page, filename).evaluate((row) => row.getBoundingClientRect().top)

const expectRowAt = async(page: Page, filename: string, top: number): Promise<void> => {
  expect(Math.abs((await rowTop(page, filename)) - top)).toBeLessThan(1)
}

const isRowFullyVisible = (page: Page, filename: string): Promise<boolean> =>
  treeRow(page, filename).evaluate((row) => {
    const rowRect = row.getBoundingClientRect()
    const listRect = (row.closest('.tree-wrapper') as HTMLElement).getBoundingClientRect()
    return rowRect.top >= listRect.top - 1 && rowRect.bottom <= listRect.bottom + 1
  })

// Scrolls until the row is the last one in the list, with `visiblePart` (0 to 1)
// of its height showing; resolves to a point on the visible part.
const scrollToBottomEdge = (
  page: Page,
  filename: string,
  visiblePart: number
): Promise<{ x: number; y: number }> =>
  treeRow(page, filename).evaluate((row, visiblePart) => {
    const list = row.closest('.tree-wrapper') as HTMLElement
    const { top, height } = row.getBoundingClientRect()
    list.scrollTop += Math.round(top + height * visiblePart - list.getBoundingClientRect().bottom)
    const rect = row.getBoundingClientRect()
    return { x: rect.left + 60, y: rect.top + height / 4 }
  }, visiblePart)

// Scrolls until the row is the first one in the list, with `visiblePart` (0 to 1)
// of its height showing; resolves to a point on the visible part.
const scrollToTopEdge = (
  page: Page,
  filename: string,
  visiblePart: number
): Promise<{ x: number; y: number }> =>
  treeRow(page, filename).evaluate((row, visiblePart) => {
    const list = row.closest('.tree-wrapper') as HTMLElement
    const { bottom, height } = row.getBoundingClientRect()
    list.scrollTop += Math.floor(bottom - height * visiblePart - list.getBoundingClientRect().top)
    const rect = row.getBoundingClientRect()
    return { x: rect.left + 60, y: rect.bottom - height / 4 }
  }, visiblePart)

const visibleHeight = (page: Page, filename: string): Promise<number> =>
  treeRow(page, filename).evaluate((row) => {
    const rowRect = row.getBoundingClientRect()
    const listRect = (row.closest('.tree-wrapper') as HTMLElement).getBoundingClientRect()
    return Math.min(rowRect.bottom, listRect.bottom) - Math.max(rowRect.top, listRect.top)
  })

// The reveal that must not happen has no event to wait for.
const waitForPossibleReveal = (page: Page): Promise<void> => page.waitForTimeout(300)

test.describe('Issue #6269 clicking a partly visible file in the sidebar', () => {
  let app: ElectronApplication
  let page: Page
  let projectDir: string

  test.beforeEach(async() => {
    projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marktext-click-scroll-'))
    for (let i = 0; i < FILE_COUNT; i++) {
      const name = `note-${String(i).padStart(2, '0')}`
      fs.writeFileSync(path.join(projectDir, `${name}.md`), `# ${name}\n`)
    }
    const launched = await launchElectron(undefined, {
      windowLayout: { showSideBar: true, showTabBar: true },
      preferences: { openFilesInPreviewMode: true, autoRevealInSidebar: true }
    })
    app = launched.app
    page = launched.page
    await openProjectFolder(app, page, projectDir, path.join(projectDir, LAST))
    // A pinned tab and no preview tab, so the next click adds a row to "Opened files".
    await treeRow(page, FIRST).dblclick()
    await expect(tab(page, FIRST)).toHaveCount(1)
    await expect(tab(page, FIRST)).not.toHaveClass(/preview/)
  })

  test.afterEach(async() => {
    if (app) await app.close()
    fs.rmSync(projectDir, { recursive: true, force: true })
  })

  for (const [description, visiblePart] of [
    ['a partly visible file', 0.5],
    ['the last fully visible file', 1]
  ] as const) {
    test(`${description} stays under the pointer, so the second click pins it`, async() => {
      const { x, y } = await scrollToBottomEdge(page, CLICKED, visiblePart)
      const top = await rowTop(page, CLICKED)

      await page.mouse.click(x, y)
      await expect(tab(page, CLICKED)).toHaveClass(/preview/)
      await expect(page.locator('.opened-file')).toHaveCount(2)
      await waitForPossibleReveal(page)
      await expectRowAt(page, CLICKED, top)

      await page.mouse.down({ clickCount: 2 })
      await page.mouse.up({ clickCount: 2 })
      await expect(tab(page, CLICKED)).not.toHaveClass(/preview/)
      await expect(treeRow(page, CLICKED)).toHaveClass(/active/)
      await expectRowAt(page, CLICKED, top)
    })
  }

  for (const [description, visiblePart] of [
    ['a partly visible file', 0.5],
    ['the first fully visible file', 1]
  ] as const) {
    test(`${description} at the top edge is not covered by "Opened files"`, async() => {
      const { x, y } = await scrollToTopEdge(page, TOP_EDGE, visiblePart)
      const height = await visibleHeight(page, TOP_EDGE)
      expect(await isRowFullyVisible(page, TOP_EDGE)).toBe(visiblePart === 1)

      await page.mouse.click(x, y)
      await expect(tab(page, TOP_EDGE)).toHaveClass(/preview/)
      await expect(page.locator('.opened-file')).toHaveCount(2)
      await waitForPossibleReveal(page)
      expect(await visibleHeight(page, TOP_EDGE)).toBeGreaterThan(height - 1)
    })
  }

  test('a tree update after the click does not move the list', async() => {
    const { x, y } = await scrollToBottomEdge(page, CLICKED, 0.5)
    const top = await rowTop(page, CLICKED)
    await page.mouse.click(x, y)
    await expect(treeRow(page, CLICKED)).toHaveClass(/current/)

    fs.writeFileSync(path.join(projectDir, 'note-99.md'), '# new\n')
    await expect(treeRow(page, 'note-99.md')).toHaveCount(1)
    await waitForPossibleReveal(page)
    await expectRowAt(page, CLICKED, top)
  })

  test('scrolling while the file opens is kept', async() => {
    await scrollToBottomEdge(page, CLICKED, 0.5)
    const top = await rowTop(page, CLICKED)
    // In one task, so the scroll always comes before the file is open.
    await treeRow(page, CLICKED).evaluate((row) => {
      ;(row as HTMLElement).click()
      ;(row.closest('.tree-wrapper') as HTMLElement).scrollTop += 90
    })
    await expect(treeRow(page, CLICKED)).toHaveClass(/current/)
    await waitForPossibleReveal(page)
    await expectRowAt(page, CLICKED, top - 90)
  })

  test('switching tabs still reveals, even back to the clicked file', async() => {
    const { x, y } = await scrollToBottomEdge(page, CLICKED, 0.5)
    await page.mouse.click(x, y)
    await expect(treeRow(page, CLICKED)).toHaveClass(/current/)
    // Past the double-click interval: a new click on the file that is already active.
    await page.waitForTimeout(600)
    await page.mouse.click(x, y)

    await tab(page, FIRST).click()
    await expect.poll(() => isRowFullyVisible(page, FIRST)).toBe(true)
    expect(await isRowFullyVisible(page, CLICKED)).toBe(false)

    await tab(page, CLICKED).click()
    await expect.poll(() => isRowFullyVisible(page, CLICKED)).toBe(true)
  })
})
