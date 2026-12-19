import { expect, test } from '../fixtures/muya';
import { getMarkdown } from '../helpers/api';
import { lineEndKey, loadMarkdown } from '../helpers/keyboard';

test('isolates hidden ATX marker whitespace from heading underlining (#6268)', async ({ page }) => {
    await loadMarkdown(page, '##   Heading\n\nA paragraph.\n');
    await page.addStyleTag({ content: 'h2 { text-decoration: underline; }' });
    const markerSpace = page.locator('h2 .mu-header-tight-space');

    expect(await markerSpace.textContent()).toBe('   ');
    await expect(markerSpace).toHaveCSS('display', 'inline-block');
    await expect(page.locator('h2')).toHaveCSS('text-decoration-line', 'underline');
});

test('can select and replace the first character of an ATX heading', async ({ page }) => {
    await loadMarkdown(page, '## Heading\n\nA paragraph.\n');
    const heading = page.locator('h2 .mu-atxheading-content');
    await heading.click();
    await page.keyboard.press(lineEndKey());
    for (let i = 0; i < 'Heading'.length; i++)
        await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Shift+ArrowRight');
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('H');
    await page.keyboard.type('L');

    await expect.poll(() => getMarkdown(page)).toBe('## Leading\n\nA paragraph.\n');
});
