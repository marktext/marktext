import { expect, test } from '@playwright/test'
import type { ElectronApplication, Page } from 'playwright'
import {
  clickMenuById,
  expectNoRendererErrors,
  getMarkdownContent,
  launchElectron,
  placeCaretInEditor,
  waitForEditor
} from './helpers'

const launch = async(latexSuite: boolean) => {
  const launched = await launchElectron([], {
    preferences: { latexSuite },
    suppressErrorDialog: true
  })
  await waitForEditor(launched.page)
  await placeCaretInEditor(launched.page)
  return launched
}

const type = (page: Page, text: string) => page.keyboard.type(text, { delay: 40 })
const markdown = async(page: Page, app: ElectronApplication) =>
  (await getMarkdownContent(page, app)).trim()

test.describe('LaTeX Suite', () => {
  let app: ElectronApplication
  let page: Page

  test.afterEach(async() => {
    await expectNoRendererErrors(app)
    await app.close()
  })

  test('expands in inline formulas, walks tab stops and undoes one step', async() => {
    ;({ app, page } = await launch(true))
    await type(page, 'Soit mk')
    await type(page, 'alpha+x/2')
    await page.keyboard.press('Tab')
    await type(page, ' = sq2')
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab') // past the `{}` that mk inserted
    await page.keyboard.press('Tab') // out of the formula
    await type(page, ' fin @a')
    expect(await markdown(page, app)).toBe('Soit ${}\\alpha+\\frac{x}{2} = \\sqrt{ 2 }{}$ fin @a')
  })

  test('undo restores the typed trigger', async() => {
    ;({ app, page } = await launch(true))
    await type(page, '$@a')
    // Menu accelerators are not reachable from synthetic keys.
    await clickMenuById(app, 'undoMenuItem')
    expect(await markdown(page, app)).toBe('$@a$')
  })

  test('creates a display block with dm, fills a matrix and leaves with Tab', async() => {
    ;({ app, page } = await launch(true))
    await type(page, 'dm')
    await type(page, 'pmat')
    await type(page, 'a & b')
    await page.keyboard.press('Tab') // past `\end{pmatrix}`
    await page.keyboard.press('Tab') // out of the block
    await type(page, 'suite')
    expect(await markdown(page, app)).toBe('$$\n\\begin{pmatrix}\na & b\n\\end{pmatrix}\n$$\n\nsuite')
  })

  test('selects placeholders and mirrors them', async() => {
    ;({ app, page } = await launch(true))
    await type(page, '$outerv')
    await page.keyboard.press('Tab')
    await type(page, ' sum')
    await page.keyboard.press('Tab')
    await type(page, 'k')
    expect(await markdown(page, app)).toBe('$\\ket{v} \\bra{v} \\sum_{k=1}^{N}$')
  })

  test('does nothing when the option is off', async() => {
    ;({ app, page } = await launch(false))
    await type(page, 'mk $@a x/')
    expect(await markdown(page, app)).toBe('mk $@a x/$')
  })
})
