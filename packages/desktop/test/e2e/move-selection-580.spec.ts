import { expect, test } from '@playwright/test'
import type CodeMirror from 'codemirror'
import { readFileSync } from 'node:fs'
import { clickMenuById, enterSourceMode, expectNoRendererErrors, launchWithMarkdown } from './helpers'

test('move a nested item with its children, then save and undo', async() => {
  const original = '- alpha\n- beta\n  - child\n- gamma\n'
  const { app, page, filePath } = await launchWithMarkdown(original, {
    suppressErrorDialog: true,
    preferences: { defaultOpenMode: 'edit', autoSave: false }
  })
  try {
    const lines = page.locator('.editor-component .mu-paragraph')
    await lines.nth(1).click()
    await clickMenuById(app, 'moveUpMenuItem')
    await expect(lines).toHaveText(['beta', 'child', 'alpha', 'gamma'])
    await clickMenuById(app, 'fileSaveMenuItem')
    await expect.poll(() => readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n'))
      .toBe('- beta\n  - child\n- alpha\n- gamma\n')
    await clickMenuById(app, 'undoMenuItem')
    await expect(lines).toHaveText(['alpha', 'beta', 'child', 'gamma'])
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

test('source moves keep the terminal newline and separate undo steps', async() => {
  const { app, page } = await launchWithMarkdown('aa\nbb\ncc\ndd\n', {
    suppressErrorDialog: true,
    preferences: { defaultOpenMode: 'edit' }
  })
  try {
    await enterSourceMode(page, app)
    const source = page.locator('.source-code .CodeMirror')
    type EditorNode = HTMLElement & { CodeMirror: CodeMirror.Editor }
    await source.evaluate((node) => {
      const cm = (node as EditorNode).CodeMirror
      cm.focus()
      cm.setCursor(1, 1)
    })
    const snapshot = () => source.evaluate((node) => {
      const cm = (node as EditorNode).CodeMirror
      const { line, ch } = cm.getCursor()
      return [cm.getValue(), line, ch]
    })
    await clickMenuById(app, 'moveDownMenuItem')
    await clickMenuById(app, 'moveDownMenuItem')
    await clickMenuById(app, 'moveDownMenuItem')
    await expect.poll(snapshot).toEqual(['aa\ncc\ndd\nbb\n', 3, 1])
    await clickMenuById(app, 'undoMenuItem')
    await expect.poll(snapshot).toEqual(['aa\ncc\nbb\ndd\n', 2, 1])
    await clickMenuById(app, 'undoMenuItem')
    await expect.poll(snapshot).toEqual(['aa\nbb\ncc\ndd\n', 1, 1])

    await source.evaluate((node) => {
      const cm = (node as EditorNode).CodeMirror
      cm.setSelection({ line: 3, ch: 0 }, { line: 1, ch: 0 })
    })
    await clickMenuById(app, 'moveUpMenuItem')
    await expect.poll(snapshot).toEqual(['bb\ncc\naa\ndd\n', 0, 0])
    await clickMenuById(app, 'moveUpMenuItem')
    await expect.poll(() => source.evaluate((node) => {
      const cm = (node as EditorNode).CodeMirror
      return [cm.getCursor('anchor').line, cm.getSelection()]
    })).toEqual([2, 'bb\ncc\n'])
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})
