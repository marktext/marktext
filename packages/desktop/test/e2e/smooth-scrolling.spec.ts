import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { launchElectron, launchWithMarkdown } from './helpers'

const hasDisableSwitch = (app: ElectronApplication) =>
  app.evaluate(({ app }) => app.commandLine.hasSwitch('disable-smooth-scrolling'))

for (const initiallyEnabled of [true, false]) {
  test(`turning smooth scrolling ${initiallyEnabled ? 'off' : 'on'} takes effect after restarting MarkText`, async() => {
    const preferences = initiallyEnabled ? { language: 'en' } : { language: 'en', smoothScrolling: false }
    const { app, page, filePath } = await launchWithMarkdown('# Smooth scrolling\n', { preferences })
    const userDataDir = await app.evaluate(({ app }) => app.getPath('userData'))
    try {
      expect(await hasDisableSwitch(app)).toBe(!initiallyEnabled)
      const settingsWindow = app.waitForEvent('window')
      await page.evaluate(() => window.electron.ipcRenderer.send('mt::open-setting-window'))
      const settings = await settingsWindow
      await settings.locator('.pref-sidebar input').fill('Smooth Scrolling')
      await settings.locator('.pref-autocomplete li').first().click()
      const control = settings.locator('#setting-smoothScrolling')
      await expect(control).toBeFocused()
      await expect(control.getByText(/Restart MarkText/)).toBeVisible()
      const toggle = control.getByRole('switch')
      await expect(toggle).toBeChecked({ checked: initiallyEnabled })
      await toggle.locator('..').click()
      await expect(toggle).toBeChecked({ checked: !initiallyEnabled })
      await expect.poll(() => JSON.parse(readFileSync(join(userDataDir, 'preferences.json'), 'utf8')).smoothScrolling)
        .toBe(!initiallyEnabled)
      expect(await hasDisableSwitch(app)).toBe(!initiallyEnabled)
    } finally {
      await app.close()
    }

    const restarted = await launchElectron([filePath], { userDataDir })
    try {
      expect(await hasDisableSwitch(restarted.app)).toBe(initiallyEnabled)
    } finally {
      await restarted.app.close()
    }
  })
}
