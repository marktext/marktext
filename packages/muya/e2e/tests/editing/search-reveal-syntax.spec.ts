import { expect, test } from '../fixtures/muya';

const highlights = '.mu-editor .mu-highlight, .mu-editor .mu-selection';

test.describe('Find matches inside hidden syntax', () => {
    test('every match inside an entity is visible, and stays visible after clicking another match', async ({ page }) => {
        await page.evaluate(() => {
            window.muya!.setContent('R&amp;D one, R&amp;D two, R&amp;D three\n');
            window.muya!.editor.searchModule.search('&', { selectHighlight: true });
        });

        const matches = page.locator(highlights);
        await expect(matches).toHaveCount(3);
        for (const match of await matches.all())
            await expect(match).toBeVisible();

        // The editor re-renders the block when the caret enters syntax; that render must keep the highlights.
        await matches.nth(1).click();
        await expect(matches).toHaveCount(3);
        for (const match of await matches.all())
            await expect(match).toBeVisible();
    });

    test('changing the query clears highlights from a block that re-renders on blur', async ({ page }) => {
        await page.evaluate(() => {
            const muya = window.muya!;
            muya.setContent('A　R&amp;D one, R&amp;D two, &copy; three.\n\n### Heading');
            muya.editor.scrollPage!.lastContentInDescendant()!.setCursor(3, 3);
            muya.search('&');
        });

        await expect(page.locator('p.mu-paragraph')).toHaveClass(/mu-active/);
        await expect(page.locator(highlights)).toHaveCount(3);

        await page.evaluate(() => {
            window.muya!.search('###', { selectHighlight: true });
        });
        await expect(page.locator(highlights)).toHaveText(['###']);
    });

    test('a match in a hidden link destination is visible', async ({ page }) => {
        await page.evaluate(() => {
            window.muya!.setContent('See [link](https://needle.test) here\n');
            window.muya!.editor.searchModule.search('needle');
        });
        await expect(page.locator(highlights)).toHaveText(['needle']);
        await expect(page.locator(highlights)).toBeVisible();
    });
});
