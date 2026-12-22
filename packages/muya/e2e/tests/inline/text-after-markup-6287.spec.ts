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
