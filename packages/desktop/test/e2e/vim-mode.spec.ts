import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import type { Muya } from '@muyajs/core'
import { launchWithMarkdown, expectNoRendererErrors, sendIpcToRenderer } from './helpers'

let app: ElectronApplication
let page: Page

test.beforeEach(async() => {
  const launched = await launchWithMarkdown('alpha 🍎\n\n- beta\n  - child\n- gamma\n', {
    preferences: { language: 'en', autoSave: false },
    suppressErrorDialog: true
  })
  app = launched.app
  page = launched.page
  await page.locator('.mu-paragraph').first().click()
})

test.afterEach(async() => {
  try {
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

const status = () => page.locator('.vim-status')
const toggle = async() => {
  const win = await app.browserWindow(page)
  await win.evaluate((w) => {
    w.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'F8' })
    w.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'F8' })
  })
}

const snapshot = () => page.evaluate(() => {
  const node = document.querySelector('.mu-content') as HTMLElement & { __MUYA_BLOCK__: { muya: Muya } }
  const muya = node.__MUYA_BLOCK__.muya
  const point = muya.editor.selection.getTextSelection()?.focus
  return { text: point?.block.text, offset: point?.offset, markdown: muya.getMarkdown() }
})

test('opt-in navigation, Unicode, native insertion and disabling', async() => {
  await expect(status()).toHaveCount(0)
  const original = (await snapshot()).markdown
  await toggle()
  await expect(status()).toHaveText('NORMAL')
  await page.keyboard.type('gg$')
  expect((await snapshot()).offset).toBe(6)
  await page.keyboard.type('2j')
  expect(await snapshot()).toMatchObject({ text: 'child', offset: 4 })
  await page.keyboard.type('Gk')
  expect((await snapshot()).text).toBe('child')
  await page.keyboard.type('gg0')
  await page.keyboard.insertText('ignored')
  expect((await snapshot()).markdown).toBe(original)
  await page.keyboard.press('i')
  await expect(status()).toHaveText('INSERT')
  await page.keyboard.insertText('你好')
  await page.keyboard.press('Escape')
  await expect(status()).toHaveText('NORMAL')
  expect(await snapshot()).toMatchObject({ text: '你好alpha 🍎', offset: 1 })
  await toggle()
  await expect(status()).toHaveCount(0)
  await page.keyboard.type('j')
  expect((await snapshot()).text).toContain('j')
})

test('a pending count cannot carry into a second tab', async() => {
  await toggle()
  await expect(status()).toHaveText('NORMAL')
  await page.keyboard.type('3')
  await sendIpcToRenderer(app, 'mt::new-untitled-tab', true, 'one\n\ntwo\n\nthree\n')
  await expect(page.locator('.mu-paragraph').first()).toHaveText('one')
  await page.locator('.mu-paragraph').first().click()
  await page.keyboard.type('j')
  expect((await snapshot()).text).toBe('two')
})
