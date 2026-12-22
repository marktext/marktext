import { expect, test } from '../fixtures/muya';
import { getMarkdown } from '../helpers/api';
import { slowType } from '../helpers/keyboard';
import { editor } from '../helpers/selectors';

for (const [input, markup] of [['$x', '$x$'], ['**bold', '**bold**']]) {
    test(`text typed after ${markup} and a space uses the paragraph color (#6287)`, async ({ page }) => {
        await page.evaluate(() => {
            window.muya!.setContent('');
            window.muya!.focus();
            window.muya!.domNode.focus();
        });
        await slowType(page, input);
        await page.keyboard.press('Tab');
        await slowType(page, ' after');

        const paragraph = page.locator(editor.paragraphContent);
        const color = await paragraph.evaluate(element => getComputedStyle(element).color);
        await expect(paragraph.getByText('after', { exact: true })).toHaveCSS('color', color);
        expect(await getMarkdown(page)).toBe(`${markup} after\n`);
    });
}

test('typing after a saved paragraph with trailing spaces uses the paragraph color (#6287)', async ({ page }) => {
    await page.evaluate(() => window.muya!.setContent('**bold** plain  \n'));
    const paragraph = page.locator(editor.paragraphContent);
    await paragraph.click();
    await page.keyboard.press('End');
    await slowType(page, 'after');

    const color = await paragraph.evaluate(element => getComputedStyle(element).color);
    await expect(paragraph.getByText(/after$/)).toHaveCSS('color', color);
    expect(await getMarkdown(page)).toBe('**bold** plain  after\n');
});
