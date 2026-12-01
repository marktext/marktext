import { expect, test } from '../fixtures/muya'

// An ATX heading hides its `#` marker, but the space after it stays in the DOM
// (`.mu-header-tight-space`). That space must take up no width, otherwise the
// heading text starts to the right of paragraph text. A fixed negative margin
// only cancels the space for fonts whose space is that wide, so check both a
// proportional and a monospace font.

const FONTS = ['Open Sans', 'monospace']

async function headingIndent(page, font: string, level: number): Promise<number> {
  const md = `${'#'.repeat(level)} Heading\n\nParagraph\n`
  await page.evaluate(({ m, f }) => {
    document.documentElement.style.setProperty('--mu-font-family', f)
    window.muya!.setContent(m)
  }, { m: md, f: font })
  await page.waitForTimeout(150)
  return page.evaluate(() => {
    function charLeft(root: Element, ch: string): number {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      let node: Node | null
      while ((node = walker.nextNode())) {
        const i = (node.textContent || '').indexOf(ch)
        if (i >= 0) {
          const range = document.createRange()
          range.setStart(node, i)
          range.setEnd(node, i + 1)
          return range.getBoundingClientRect().left
        }
      }
      throw new Error(`character ${ch} not found`)
    }
    const heading = document.querySelector('.mu-atxheading-content')!
    const paragraph = document.querySelector('.mu-paragraph-content')!
    return charLeft(heading, 'H') - charLeft(paragraph, 'P')
  })
}

for (const font of FONTS) {
  for (let level = 1; level <= 6; level++) {
    test(`h${level} text is left-aligned with paragraph text (${font})`, async ({ page }) => {
      expect(Math.abs(await headingIndent(page, font, level))).toBeLessThanOrEqual(1)
    })
  }
}
