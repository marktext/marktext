import { expect, test } from '../fixtures/muya';
import { loadMarkdown } from '../helpers/keyboard';
import { editor } from '../helpers/selectors';

for (const wrap of [false, true]) {
    test(`typing in tab-indented plain code keeps the edit on its line with wrapping ${wrap ? 'on' : 'off'} (#6037)`, async ({ page }) => {
        await page.evaluate(wrapCodeBlocks => window.muya!.setOptions({ wrapCodeBlocks }), wrap);
        await loadMarkdown(page, '```text\n\tfirst\n\tsecond\n```\n');
        const code = page.locator(editor.codeContent);
        await code.click();
        await code.evaluate((el) => {
            const offset = el.textContent!.indexOf('second') + 3;
            window.getSelection()!.collapse(el.firstChild, offset);
        });

        // Desktop marks the tab dirty from this event, without requesting a flush (#6037).
        const change = await page.evaluateHandle(() => {
            const muya = window.muya!;
            const latest = { markdown: '' };
            muya.on('json-change', () => {
                latest.markdown = muya.getMarkdown();
            });
            return latest;
        });
        await page.keyboard.type('XY');

        await expect.poll(() => change.evaluate(value => value.markdown)).toBe('```text\n\tfirst\n\tsecXYond\n```\n');
        expect(await code.textContent()).toBe('\tfirst\n\tsecXYond');
    });
}
