import { expect, test } from '@playwright/test'
import { launchWithMarkdown } from './helpers'

test('dragging near the bottom and applying a background keeps the paragraph in place', async() => {
  const text = '**Sample** followed by `code` and more text.'
  const { app, page } = await launchWithMarkdown(Array.from({ length: 100 }, () => text).join('\n\n'))
  try {
    const paragraph = page.locator('.mu-paragraph').nth(50)
    const scrollTop = () => page.locator('.editor-component').evaluate(el => el.scrollTop)
    await paragraph.evaluate(el => {
      const editor = el.closest('.editor-component')
      if (!editor) throw new Error('Expected the paragraph inside the editor')
      editor.scrollTop += el.getBoundingClientRect().bottom - (editor.clientHeight - 20)
    })
    const before = await scrollTop()
    expect(before).toBeGreaterThan(0)
    const bold = await paragraph.locator('strong').boundingBox()
    const line = await paragraph.boundingBox()
    if (!bold || !line) throw new Error('Expected a visible bold run and paragraph')
    const y = bold.y + bold.height / 2
    await page.mouse.move(bold.x + 1, y)
    await page.mouse.down()
    await page.mouse.move(line.x + line.width - 2, y, { steps: 12 })
    await page.mouse.up()

    const toolbar = page.locator('.mu-format-picker')
    await expect(toolbar).toBeInViewport()
    await expect.poll(async() => (await toolbar.boundingBox())?.y).toBeGreaterThan(y - 100)
    expect(await scrollTop()).toBe(before)
    await toolbar.locator('i.caret').click()
    await toolbar.locator('.mu-color-swatch.bg[data-color="#fbbfbc"]').click()
    await expect(paragraph.locator('.mu-raw-html')).toHaveCSS('background-color', 'rgb(251, 191, 188)')
    expect(await scrollTop()).toBe(before)
  } finally {
    await app.close()
  }
})
