import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import type { Muya } from '@muyajs/core'
import type CodeMirror from 'codemirror'
import { clickMenuById, enterSourceMode, exitSourceMode, launchWithMarkdown, expectNoRendererErrors, sendIpcToRenderer } from './helpers'

let app: ElectronApplication
let page: Page
let filePath: string

test.beforeEach(async() => {
  const launched = await launchWithMarkdown('alpha 🍎\n\n- beta\n  - child\n- gamma\n', {
    preferences: { language: 'en', autoSave: false },
    suppressErrorDialog: true
  })
  filePath = launched.filePath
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
const accelerator = async(keyCode: string, modifiers: 'control'[] = []) => {
  const win = await app.browserWindow(page)
  await win.evaluate((w, keys) => {
    w.webContents.sendInputEvent({ type: 'keyDown', ...keys })
    w.webContents.sendInputEvent({ type: 'keyUp', ...keys })
  }, { keyCode, modifiers })
}
const toggle = () => accelerator('F8')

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
  await expect(page.locator('.editor-tabs li.unsaved')).toHaveCount(0)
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
  await expect(status()).toHaveText('NORMAL 3')
  await sendIpcToRenderer(app, 'mt::new-untitled-tab', true, 'one\n\ntwo\n\nthree\n')
  await expect(page.locator('.mu-paragraph').first()).toHaveText('one')
  await expect(status()).toHaveText('NORMAL')
  await page.locator('.mu-paragraph').first().click()
  await page.keyboard.type('j')
  expect((await snapshot()).text).toBe('two')
})

test('Visual motions select whole characters in either direction', async() => {
  await toggle()
  await expect(status()).toHaveText('NORMAL')
  const selection = () => page.evaluate(() => window.getSelection()?.toString())
  await page.keyboard.type('ggwe')
  expect((await snapshot()).text).toBe('beta')
  await page.keyboard.type('ggwv')
  await expect(status()).toHaveText('VISUAL')
  expect(await selection()).toBe('🍎')
  await page.keyboard.type('b')
  expect(await selection()).toBe('alpha 🍎')
  await page.keyboard.press('Escape')
  await page.keyboard.type('vel')
  expect(await selection()).toBe('alpha ')
  await page.keyboard.press('Escape')
  await page.keyboard.type('jV')
  await expect(status()).toHaveText('VISUAL LINE')
  expect(await selection()).toBe('beta')
  await page.keyboard.type('j')
  expect(await selection()).toContain('child')
  await page.keyboard.press('Escape')
  await expect(status()).toHaveText('NORMAL')
})

const source = () => page.evaluate(() => {
  const el = document.querySelector('.source-code .CodeMirror') as HTMLElement & { CodeMirror: CodeMirror.Editor }
  const cm = el.CodeMirror
  return { ...cm.getCursor(), value: cm.getValue(), selection: cm.getSelection() }
})

test('source mode shares motions but starts its own session', async() => {
  await toggle()
  await expect(status()).toHaveText('NORMAL')
  await page.keyboard.type('2')
  await enterSourceMode(page, app)
  await expect(status()).toHaveText('NORMAL')
  await page.locator('.source-code .CodeMirror-line').first().click()
  const original = (await source()).value
  expect(await status().evaluate(el => {
    const editor = el.closest('.document-body')
    return editor && el.getBoundingClientRect().left >= editor.getBoundingClientRect().left
  })).toBe(true)
  await page.keyboard.type('ggwv')
  expect((await source()).selection).toBe('🍎')
  await page.keyboard.press('Escape')
  await page.keyboard.insertText('ignored')
  expect((await source()).value).toBe(original)
  await page.keyboard.type('a!')
  await page.keyboard.press('Escape')
  expect((await source()).value).toContain('alpha 🍎!')
  await exitSourceMode(page, app)
  await expect(status()).toHaveText('NORMAL')
  await expect(page.locator('.mu-paragraph').first()).toContainText('alpha 🍎!')
})

test('edits use the native history and save pipeline', async() => {
  await toggle()
  await expect(status()).toHaveText('NORMAL')
  await page.keyboard.type('gg$x')
  expect((await snapshot()).text).toBe('alpha ')
  await page.keyboard.type('u')
  await expect.poll(async() => (await snapshot()).text).toBe('alpha 🍎')
  await accelerator('R', ['control'])
  await expect.poll(async() => (await snapshot()).text).toBe('alpha ')
  await page.keyboard.type('ggciw')
  await expect(status()).toHaveText('INSERT')
  await page.keyboard.insertText('new')
  await page.keyboard.press('Escape')
  await page.keyboard.type(':w')
  await expect(status()).toContainText(':w')
  await page.keyboard.press('Enter')
  await expect.poll(() => readFileSync(filePath, 'utf8')).toMatch(/^new\s*\r?\n/)
  await expect(status()).toHaveText('NORMAL')
})

test('repeated dd moves forward and undo restores the deleted paragraph', async() => {
  await toggle()
  await sendIpcToRenderer(app, 'mt::new-untitled-tab', true, 'first\n\nsecond\n\nthird\n\nlast\n')
  await page.locator('.mu-paragraph').filter({ hasText: 'second' }).click()
  await page.keyboard.type('dd')
  expect((await snapshot()).text).toBe('third')
  await page.keyboard.type('dd')
  expect(await snapshot()).toMatchObject({ text: 'last', markdown: 'first\n\nlast\n' })
  await page.keyboard.type('u')
  expect(await snapshot()).toMatchObject({ text: 'third', markdown: 'first\n\nthird\n\nlast\n' })
})

test('an unsupported counted edit cannot turn the next motion into a deletion', async() => {
  await toggle()
  await expect(status()).toHaveText('NORMAL')
  const original = (await snapshot()).markdown
  for (const keys of ['2dd', 'd2d']) {
    await page.keyboard.type('gg' + keys + 'w')
    expect(await snapshot()).toMatchObject({ markdown: original, offset: 6 })
    await expect(status()).toHaveText('NORMAL')
  }
})

test('deleting a logical line cannot remove a list subtree', async() => {
  await toggle()
  await expect(status()).toHaveText('NORMAL')
  const original = (await snapshot()).markdown
  await page.keyboard.type('ggjdd')
  expect((await snapshot()).markdown).toBe(original)
  await page.keyboard.type('ggdd')
  expect((await snapshot()).markdown).not.toContain('alpha')
  expect((await snapshot()).markdown).toContain('child')
  await page.keyboard.type('u')
  await expect.poll(async() => (await snapshot()).markdown).toBe(original)
  await page.keyboard.type('ggonew line')
  await page.keyboard.press('Escape')
  expect((await snapshot()).text).toBe('new line')
  await page.keyboard.type('0dw')
  expect((await snapshot()).text).toBe('line')
})

test('source motions and dd leave the terminal newline intact', async() => {
  await toggle()
  await enterSourceMode(page, app)
  await page.locator('.source-code .CodeMirror-line').first().click()
  const original = (await source()).value
  expect(original).toMatch(/- gamma\n$/)
  await page.keyboard.type('Gjdd')
  expect(await source()).toMatchObject({ value: original.replace(/- gamma\n$/, ''), line: 3 })
  await page.keyboard.type('u')
  expect((await source()).value).toBe(original)
})

test('source deletes and restores complete graphemes and lines', async() => {
  await toggle()
  await enterSourceMode(page, app)
  await expect(status()).toHaveText('NORMAL')
  await page.locator('.source-code .CodeMirror-line').first().click()
  const original = (await source()).value
  await page.keyboard.type('gg$xp')
  expect((await source()).value).toBe(original)
  await page.keyboard.type('ggdd')
  expect((await source()).value).not.toContain('alpha')
  await page.keyboard.type('u')
  expect((await source()).value).toBe(original)
})

test('visible lines skip a collapsed section and preserve the grapheme column', async() => {
  await toggle()
  await sendIpcToRenderer(app, 'mt::new-untitled-tab', true,
    'a👨‍👩‍👧‍👧bcd\n\n# A\n\nhidden\n\n# Outside\n\n012345\n')
  await page.locator('.mu-fold-toggle').first().click()
  await expect(page.locator('.mu-paragraph').filter({ hasText: 'hidden' })).toBeHidden()
  await page.locator('.mu-paragraph').first().click()
  await page.keyboard.type('gg4l')
  expect((await snapshot()).offset).toBe(14)
  await page.keyboard.type('2j')
  expect(await snapshot()).toMatchObject({ text: '# Outside', offset: 4 })
  await page.keyboard.type('j')
  expect(await snapshot()).toMatchObject({ text: '012345', offset: 4 })
  await page.keyboard.type('gglx')
  expect((await snapshot()).text).toBe('abcd')
})

test('Vim leaves read-only documents and the native Replace shortcut alone', async() => {
  await toggle()
  await expect(status()).toHaveText('NORMAL')
  await clickMenuById(app, 'readOnlyModeMenuItem')
  await expect(status()).toHaveCount(0)
  await clickMenuById(app, 'readOnlyModeMenuItem')
  await expect(status()).toHaveText('NORMAL')
  await toggle()
  await expect(status()).toHaveCount(0)
  if (process.platform !== 'darwin') {
    await accelerator('R', ['control'])
    await expect(page.locator('.search-bar .replace input')).toBeVisible()
  }
})

test('display lines and logical lines use different motions', async() => {
  await toggle()
  const paragraph = 'one two three '.repeat(32).trim()
  await sendIpcToRenderer(app, 'mt::new-untitled-tab', true, paragraph + '\n\nnext\n')
  await expect(page.locator('.mu-paragraph').first()).toHaveText(paragraph)
  await page.locator('.mu-paragraph').first().click()
  await page.keyboard.type('gggj')
  expect((await snapshot()).text).toBe(paragraph)
  expect((await snapshot()).offset).toBeGreaterThan(0)
  await page.keyboard.type('gk')
  expect((await snapshot()).offset).toBe(0)
  await page.keyboard.type('j')
  expect((await snapshot()).text).toBe('next')
})

test('Visual yank copies plain text and p uses the local register', async() => {
  // Keep the test off the machine's system clipboard.
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('mt::clipboard::write-text')
    ipcMain.handle('mt::clipboard::write-text', (_event, text) => {
      Reflect.set(ipcMain, 'copied', text)
      return true
    })
  })
  await toggle()
  await expect(status()).toHaveText('NORMAL')
  await page.keyboard.type('ggvey$p')
  expect((await snapshot()).text).toBe('alpha 🍎alpha')
  expect(await app.evaluate(({ ipcMain }) => Reflect.get(ipcMain, 'copied'))).toBe('alpha')
  await expect(status()).toHaveText('NORMAL')
})

test('IME composition cannot leak from Normal into Insert', async() => {
  await toggle()
  await expect(status()).toHaveText('NORMAL')
  await page.keyboard.type('gg0')
  const session = await page.context().newCDPSession(page)
  const compose = (text: string) => session.send('Input.imeSetComposition',
    { text, selectionStart: text.length, selectionEnd: text.length })
  await compose('输入')
  await expect(page.locator('.mu-paragraph').first()).toHaveText('alpha 🍎')
  await page.keyboard.press('i')
  await compose('拼')
  await session.send('Input.insertText', { text: '拼音' })
  await expect(page.locator('.mu-paragraph').first()).toHaveText('拼音alpha 🍎')
  await page.keyboard.press('Escape')
  await expect(status()).toHaveText('NORMAL')
  await session.detach()
})

test('blank code lines stay inside their fence', async() => {
  await toggle()
  await sendIpcToRenderer(app, 'mt::new-untitled-tab', true,
    'start\n\n~~~js\nfirst\n\nlast\n~~~\n\nend\n')
  await expect(page.locator('.mu-paragraph').first()).toHaveText('start')
  await page.locator('.mu-paragraph').first().click()
  await page.keyboard.type('gg2j')
  expect(await snapshot()).toMatchObject({ text: 'first\n\nlast', offset: 6 })
  await page.keyboard.type('dd')
  expect((await snapshot()).text).toBe('first\nlast')
  await page.keyboard.type('Ohello')
  await page.keyboard.press('Escape')
  expect((await snapshot()).text).toBe('first\nhello\nlast')
})

test('navigation skips tables and direct clicks leave cells editable', async() => {
  await toggle()
  await sendIpcToRenderer(app, 'mt::new-untitled-tab', true,
    'Before\n\n| Test | Table |\n| --- | --- |\n| A | B |\n\nAfter\n')
  await page.locator('.mu-editor td').first().waitFor()
  await page.locator('.mu-paragraph').first().click()
  await page.keyboard.type('ggj')
  expect((await snapshot()).text).toBe('After')
  await page.locator('.mu-editor td').first().click()
  await expect(status()).toHaveText('PAUSED')
  await page.keyboard.type('j')
  expect((await snapshot()).text).toContain('j')
  await page.locator('.mu-paragraph').first().click()
  await expect(status()).toHaveText('NORMAL')
})
