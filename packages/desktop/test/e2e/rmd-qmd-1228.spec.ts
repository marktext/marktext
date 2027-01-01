import { expect, test } from '@playwright/test'
import type { OpenDialogOptions } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import {
  enterSourceMode, expectNoRendererErrors, launchElectron, sendIpcToRenderer, waitForEditor, waitForMenuReady
} from './helpers'

const reports = [
  {
    name: 'report.Rmd',
    copy: 'draft.rmd',
    markdown: [
      '---', 'title: Report', 'output: html_document', '---', '',
      'Edit here.', '',
      'The answer is `r mean(1:3)`.', '',
      '```{r scatter, fig.cap="A plot", echo=FALSE}', 'plot(1:3)', '```', '',
      '$$x^2 + y^2$$', ''
    ].join('\n')
  },
  {
    name: 'report.qmd',
    copy: 'draft.Qmd',
    markdown: [
      '---', 'title: Report', 'format: html', '---', '',
      'Edit here.', '',
      '## Results {#sec-results}', '',
      '```{python}', '#| label: fig-plot', '#| echo: false', 'print(42)', '```', '',
      '::: {.callout-note}', 'See @fig-plot and [@smith2020].', ':::', ''
    ].join('\n')
  }
]

test('Open File, project files and search agree on report extensions', async() => {
  const names = ['analysis.rmd', 'article.Qmd']
  for (const name of names) writeFileSync(test.info().outputPath(name), name + '\n')
  const { app, page } = await launchElectron([test.info().outputDir], {
    windowLayout: { showSideBar: true },
    suppressErrorDialog: true
  })
  try {
    await waitForMenuReady(app)
    const extensions = await app.evaluate(({ BrowserWindow, dialog, ipcMain }) => {
      return new Promise<string[]>((resolve) => {
        dialog.showOpenDialog = async(_win, options?: OpenDialogOptions) => {
          resolve(options?.filters?.flatMap(filter => filter.extensions) ?? [])
          return { canceled: true, filePaths: [] }
        }
        ipcMain.emit('mt::cmd-open-file', { sender: BrowserWindow.getAllWindows()[0].webContents })
      })
    })
    expect(extensions).toEqual(expect.arrayContaining(['md', 'rmd', 'qmd']))
    const globs = await page.evaluate(() => window.fileUtils.MARKDOWN_INCLUSIONS)
    expect(globs).toEqual(expect.arrayContaining(['*.rmd', '*.qmd']))
    expect(await page.evaluate(() => window.fileUtils.hasMarkdownExtension('draft.Rmd.bak'))).toBe(false)

    for (const name of names) {
      await page.locator('.side-bar-file').getByText(name, { exact: true }).click()
      await expect(page.locator('.mu-paragraph').first()).toHaveText(name)
    }
    await expectNoRendererErrors(app)
  } finally {
    await app.close()
  }
})

for (const { name, copy, markdown } of reports) {
  test('edit prose without changing the report syntax in ' + name, async() => {
    const file = test.info().outputPath(name)
    writeFileSync(file, markdown)
    const { app, page } = await launchElectron([file], {
      preferences: { autoSave: false },
      suppressErrorDialog: true
    })
    try {
      await waitForEditor(page)
      expect(await page.evaluate(n => window.fileUtils.hasMarkdownExtension(n), name)).toBe(true)
      const paragraph = page.locator('.mu-paragraph').first()
      await expect(paragraph).toHaveText('Edit here.')

      await paragraph.click()
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowLeft' : 'Home')
      await page.keyboard.type('New text. ')
      await sendIpcToRenderer(app, 'mt::editor-ask-file-save')
      const edited = markdown.replace('Edit here.', 'New text. Edit here.')
      await expect.poll(() => readFileSync(file, 'utf8')).toBe(edited)

      await enterSourceMode(page, app)
      await page.locator('.CodeMirror-line').filter({ hasText: 'New text.' }).click()
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End')
      await page.keyboard.type(' Draft.')
      const destination = test.info().outputPath(copy)
      await app.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = async() => ({ canceled: false, filePath })
      }, destination)
      await sendIpcToRenderer(app, 'mt::editor-ask-file-save-as')
      await expect.poll(() => existsSync(destination) && readFileSync(destination, 'utf8')).toBe(
        edited.replace('Edit here.', 'Edit here. Draft.')
      )
      expect(readFileSync(file, 'utf8')).toBe(edited)
      await expectNoRendererErrors(app)
    } finally {
      await app.close()
    }
  })
}
