import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import { launchWithMarkdown, sendIpcToRenderer, waitForMenuReady } from './helpers'

// The export settings dialog used to force its selects to 240px, wider than the
// grid cell they sit in. The tab content then overflowed sideways and, once it
// scrolled, every label lost its first letters ("hème", "ype d'en-tête"). Long
// French labels made it obvious, so the check runs in French.
test.describe('export settings dialog layout', () => {
  let app: ElectronApplication
  let page: Page

  test.beforeAll(async() => {
    const launched = await launchWithMarkdown('# Titre\n\nTexte\n')
    app = launched.app
    page = launched.page
    await waitForMenuReady(app)
    await app.evaluate(({ ipcMain }) => {
      ipcMain.emit('set-user-preference', {}, { language: 'fr' })
    })
  })

  test.afterAll(async() => {
    if (app) await app.close()
  })

  test('no tab overflows sideways, so labels are never clipped', async() => {
    await sendIpcToRenderer(app, 'mt::show-export-dialog', 'pdf')
    await expect(page.locator('.print-settings-dialog .button-primary')).toHaveText(/Exporter/)
    // All five tab titles fit on one line: no scroll arrows around them.
    await expect(page.locator('.print-settings-dialog .el-tabs__nav-wrap')).not.toHaveClass(/is-scrollable/)
    const tabs = page.locator('.print-settings-dialog .el-tabs__item')
    const count = await tabs.count()
    expect(count).toBeGreaterThan(2)
    for (let i = 0; i < count; i++) {
      await tabs.nth(i).click()
      const overflow = await page.evaluate(() => {
        const content = document.querySelector('.print-settings-dialog .el-tabs__content') as HTMLElement
        return content.scrollWidth - content.clientWidth
      })
      expect(overflow, `tab ${await tabs.nth(i).innerText()}`).toBeLessThanOrEqual(1)
    }
  })
})
