import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { launchElectron, openProjectFolder } from './helpers'

const createFixture = (): { root: string; alpha: string } => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marktext-collapse-'))
  const alpha = path.join(root, 'alpha.md')
  fs.writeFileSync(alpha, '# Alpha\n')
  fs.writeFileSync(path.join(root, 'beta.md'), '# Beta\n')
  return { root, alpha }
}

const sideBarWidth = (page: Page): Promise<number> =>
  page.locator('.side-bar').evaluate((el) => Math.round(el.getBoundingClientRect().width))

const COLLAPSED_WIDTH = 32

test.describe('sidebar file-tree collapse', () => {
  let app: ElectronApplication
  let page: Page
  const fixture = createFixture()

  test.beforeAll(async() => {
    const launched = await launchElectron(undefined, {
      windowLayout: { showSideBar: true, showTabBar: true }
    })
    app = launched.app
    page = launched.page
    await openProjectFolder(app, page, fixture.root, fixture.alpha)
  })

  test.afterAll(async() => {
    if (app) await app.close()
    fs.rmSync(fixture.root, { recursive: true, force: true })
  })

  test('folds the file tree into a narrow rail and restores it', async() => {
    const tree = page.locator('.tree-wrapper')
    await expect(tree).toBeVisible()
    expect(await sideBarWidth(page)).toBeGreaterThan(200)

    await page.locator('.collapse-tree-button').click()

    await expect.poll(() => sideBarWidth(page)).toBe(COLLAPSED_WIDTH)
    await expect(tree).toBeHidden()
    await expect(page.locator('.expand-tree-button')).toBeVisible()
    await expect(page.locator('.expand-tree-button')).toBeFocused()

    await page.locator('.expand-tree-button').click()

    await expect.poll(() => sideBarWidth(page)).toBeGreaterThan(200)
    await expect(tree).toBeVisible()
    await expect(page.locator('.collapse-tree-button')).toBeFocused()
  })

  test('offers the fold control only in the files view', async() => {
    await page.locator('.search-button').click()
    await expect(page.locator('.side-bar-search')).toBeVisible()
    await expect(page.locator('.collapse-tree-button')).toHaveCount(0)
  })
})
