import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import { launchWithMarkdown, sendIpcToRenderer } from './helpers'

// Printed tables: a full-width table lost its right border because half of a
// collapsed outer border lies outside the table box and html/body clip the
// overflow in print, and a short header word ("Référence") was split across
// two lines because every cell allowed breaks anywhere.

const LONG_CELL = 'Une remarque assez longue pour que le tableau occupe toute la largeur de la page imprimée. '.repeat(4)
const TABLE_DOC =
  '# Tableau\n\n' +
  '| Référence | Mots-clés | Remarque |\n' +
  '|---|---|---|\n' +
  `| **Jn 1.1** | « la Parole était Dieu » | ${LONG_CELL} |\n` +
  `| **Jn 1.18** | « Dieu unique » | ${LONG_CELL} |\n`

// Keeps the print container mounted: the save dialog never answers, so the
// export never reaches printToPDF and its cleanup.
const holdSaveDialog = async(app: ElectronApplication): Promise<void> => {
  await app.evaluate(({ dialog }) => {
    ;(dialog as unknown as { showSaveDialog: unknown }).showSaveDialog = () => new Promise(() => {})
  })
}

const preparePrintContainer = async(app: ElectronApplication, page: Page): Promise<void> => {
  await holdSaveDialog(app)
  await sendIpcToRenderer(app, 'mt::show-export-dialog', 'pdf')
  const confirm = page.locator('.print-settings-dialog .button-primary')
  await confirm.waitFor({ state: 'visible', timeout: 10000 })
  await confirm.click()
  await page.waitForSelector('article.print-container .markdown-body table', { state: 'attached' })
  await page.emulateMedia({ media: 'print' })
}

test.describe('printed table layout', () => {
  let app: ElectronApplication
  let page: Page

  test.beforeAll(async() => {
    const launched = await launchWithMarkdown(TABLE_DOC)
    app = launched.app
    page = launched.page
    await preparePrintContainer(app, page)
  })

  test.afterAll(async() => {
    if (app) await app.close()
  })

  test('a full-width table keeps its right border inside the printable area', async() => {
    const { tableRight, bodyRight } = await page.evaluate(() => {
      const body = document.querySelector('article.print-container .markdown-body') as HTMLElement
      const table = body.querySelector('table') as HTMLElement
      return {
        tableRight: table.getBoundingClientRect().right,
        bodyRight: body.getBoundingClientRect().right
      }
    })
    expect(tableRight).toBeLessThanOrEqual(bodyRight - 1)
  })

  test('a header word is not split across lines', async() => {
    const lineCount = await page.evaluate(() => {
      const th = document.querySelector('article.print-container .markdown-body table th') as HTMLElement
      const range = document.createRange()
      range.selectNodeContents(th)
      const tops = new Set(Array.from(range.getClientRects()).map((rect) => Math.round(rect.top)))
      return tops.size
    })
    expect(lineCount).toBe(1)
  })
})
