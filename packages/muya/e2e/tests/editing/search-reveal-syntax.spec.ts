import { expect, test } from '../fixtures/muya';
import { getMarkdown } from '../helpers/api';

const highlights = '.mu-editor .mu-highlight, .mu-editor .mu-selection';

test.describe('Find matches inside hidden syntax', () => {
    test('every match inside an entity is visible, and stays visible after clicking another match', async ({ page }) => {
        await page.evaluate(() => {
            window.muya!.setContent('R&amp;D one, R&amp;D two, R&amp;D three\n');
            window.muya!.editor.searchModule.search('&', { selectHighlight: true });
        });

        const matches = page.locator(highlights);
        await expect(matches).toHaveCount(3);
        const entity = page.locator('.mu-html-escape').first();
        expect(await entity.evaluate(node => getComputedStyle(node, '::before').content)).toBe('none');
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
    test('image alt text and titles have source highlights and an editable selection', async ({ page }) => {
        await page.evaluate(() => {
            window.muya!.setContent('Before ![alt-text](example.png "image-title") after.');
            window.muya!.search('alt-text', { selectHighlight: true });
        });

        const matches = page.locator(highlights);
        await expect(matches).toHaveText(['alt-text']);
        expect(await page.evaluate(() => getSelection()?.toString())).toBe('alt-text');

        await page.evaluate(() => {
            window.muya!.search('image-title', { selectHighlight: true });
            window.muya!.setSearchVisible(false);
        });
        await expect(matches).toHaveCount(0);
        expect(await page.evaluate(() => getSelection()?.toString())).toBe('image-title');

        const trailingText = page.locator('.mu-paragraph-content .mu-plain-text').last();
        await trailingText.click();
        await expect(page.locator('.mu-inline-image')).toHaveCount(1);
        await expect(matches).toHaveCount(0);

        await page.evaluate(() => {
            const muya = window.muya!;
            muya.setSearchVisible(true);
            muya.search('alt-text');
            const block = muya.editor.scrollPage!.firstContentInDescendant()!;
            const end = block.text.indexOf(' after.');
            block.setCursor(end, end);
        });
        await page.keyboard.press('Backspace');
        expect(await getMarkdown(page)).toBe('Before ![alt-text](example.png "image-title" after.\n');
    });

    test('matches in both code fence info strings remain visible after navigation', async ({ page }) => {
        await page.evaluate(() => {
            window.muya!.setContent('Intro.\n\n```js title=needle\nconst one = 1;\n```\n\n```js title=needle\nconst two = 2;\n```');
            window.muya!.search('needle', { selectHighlight: true });
        });

        const inputs = page.locator('.mu-language-input');
        await expect(page.locator(highlights)).toHaveText(['needle', 'needle']);
        await expect(inputs.first()).toHaveCSS('opacity', '1');
        await expect(inputs.last()).toHaveCSS('opacity', '1');
        await page.evaluate(() => {
            window.muya!.find('next');
        });
        await expect(inputs.last().locator('.mu-highlight')).toHaveText('needle');
        await expect(inputs.first()).toHaveCSS('opacity', '1');

        await page.evaluate(() => {
            window.muya!.setSearchVisible(false);
        });
        await expect(page.locator(highlights)).toHaveCount(0);
        await expect(inputs.first()).toHaveCSS('opacity', '0');
    });

    test('matches in two thematic breaks stay visible away from the caret', async ({ page }) => {
        await page.evaluate(() => {
            window.muya!.setContent('Intro.\n\n***\n\nMiddle.\n\n***');
            window.muya!.search('***', { selectHighlight: true });
        });

        const breaks = page.locator('.mu-thematic-break-content');
        await expect(page.locator(highlights)).toHaveText(['***', '***']);
        await expect(breaks.first()).toHaveCSS('opacity', '1');
        await expect(breaks.last()).toHaveCSS('opacity', '1');

        await page.locator('.mu-paragraph-content').first().click();
        await expect(breaks.first()).toHaveCSS('opacity', '1');
        await page.evaluate(() => {
            window.muya!.setSearchVisible(false);
        });
        await expect(page.locator(highlights)).toHaveCount(0);
        await expect(breaks.first()).toHaveCSS('opacity', '0');
        await expect(breaks.last()).toHaveCSS('opacity', '0');
    });

});
