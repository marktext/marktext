import { expect, test } from '../fixtures/muya';
import { loadMarkdown } from '../helpers/keyboard';
import { editor } from '../helpers/selectors';

const bold = 'bold text here';
for (const [from, to] of [[0, bold.length], [5, bold.length], [bold.length, 0], [5, 9]]) {
    test(`dragging across bold offsets ${from} to ${to} copies only visible text (#6266)`, async ({ page }) => {
        await loadMarkdown(page, `xxxx **${bold}** yyyy\n\nother`);
        await page.locator(editor.paragraph).last().click();
        const paragraph = page.locator(editor.paragraphContent).first();
        const { start, end, y } = await paragraph.locator('strong').evaluate((element, [from, to]) => {
            // Moving even one pixel inside the run can miss a hidden marker at its edge.
            const text = document.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode()!;
            const range = document.createRange();
            range.setStart(text, from);
            range.collapse(true);
            const start = range.getBoundingClientRect();
            range.setStart(text, to);
            range.collapse(true);
            return { start: start.x, end: range.getBoundingClientRect().x, y: start.y + start.height / 2 };
        }, [from, to]);

        await page.mouse.move(start, y);
        await page.mouse.down();
        await page.mouse.move(end, y, { steps: 16 });
        await page.mouse.up();

        const result = await page.evaluate(async () => {
            // The click following mouseup can replace the selection on the next frame.
            await new Promise(requestAnimationFrame);
            const muya = window.muya!;
            const selected = muya.getSelectedText();
            const clipboardData = new DataTransfer();
            muya.domNode.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, clipboardData }));
            muya.domNode.dispatchEvent(new KeyboardEvent('keyup', { key: 'c', ctrlKey: true, bubbles: true }));
            return { selected, copied: clipboardData.getData('text/plain') };
        });
        const expected = bold.slice(Math.min(from, to), Math.max(from, to));
        expect.soft(result).toEqual({ selected: expected, copied: expected });
        await expect(paragraph.getByText('**', { exact: true }).filter({ visible: true })).toHaveCount(0);
    });
}

test('Shift+Arrow can extend a selection into an exposed bold marker', async ({ page }) => {
    await loadMarkdown(page, 'xx **bold** yy');
    await page.locator('strong').click();
    await page.evaluate(() => {
        const block = window.muya!.editor.scrollPage!.firstContentInDescendant()!;
        const offset = block.text.indexOf('d');
        block.setCursor(offset, offset, true);
    });
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Shift+ArrowRight');
    expect(await page.evaluate(() => window.muya!.getSelectedText())).toBe('d*');
});
