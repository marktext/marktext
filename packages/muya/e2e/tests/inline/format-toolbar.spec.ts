import type { Locator, Page } from '@playwright/test';
import { expect, test } from '../fixtures/muya';
import { getMarkdown } from '../helpers/api';
import { editor, floats } from '../helpers/selectors';

async function selectAllOfFirstParagraph(page: Page) {
    const para = page.locator(editor.paragraph).first();
    // Triple-click to select the full paragraph text — this is the standard
    // browser gesture that fires selectionchange so the IFT pops up.
    await para.click({ clickCount: 3 });
    return para;
}

async function locateText(paragraph: Locator, text: string) {
    return paragraph.evaluate((element, value) => {
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const offset = node.textContent!.indexOf(value);
            if (offset === -1)
                continue;
            const range = document.createRange();
            range.setStart(node, offset);
            range.setEnd(node, offset + value.length);
            const rect = range.getBoundingClientRect();
            return { left: rect.left, right: rect.right, y: rect.y + rect.height / 2 };
        }
        throw new Error(`No rendered text containing ${value}`);
    }, text);
}

async function selectAlpha(page: Page, paragraph: Locator) {
    const alpha = await locateText(paragraph, 'alpha');
    await page.mouse.dblclick((alpha.left + alpha.right) / 2, alpha.y);
}

async function dragSelectBetaGamma(page: Page, paragraph: Locator) {
    const beta = await locateText(paragraph, 'beta');
    const editorRight = await page.locator(editor.root).evaluate(element => element.getBoundingClientRect().right);
    await page.mouse.move(beta.left + 1, beta.y);
    await page.mouse.down();
    await page.mouse.move(editorRight + 8, beta.y, { steps: 10 });
    await page.mouse.up();

    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe('beta gamma');
}

// Inline strong markers (`**`) are rendered as `span.mu-remove` sibling nodes
// either side of the `<strong.mu-inline-rule>` run. Source of truth:
// packages/muya/src/inline/renderer/delEmStrongFactory.ts builds
// `span.${className}.mu-remove` where className comes from
// Renderer#getClassName: when the caret is OUTSIDE the token the markers get
// `mu-hide` (collapsed); when the caret is INSIDE (checkConflicted true) they
// get `mu-gray` (revealed). `.mu-remove` is stable across both states, so we
// scope to it and assert the mu-hide/mu-gray toggle.
const strongMarker = `${editor.paragraph} span.mu-remove`;
const strongMarkerHidden = `${editor.paragraph} span.mu-remove.mu-hide`;
const strongMarkerGray = `${editor.paragraph} span.mu-remove.mu-gray`;

test.describe('inline format toolbar', () => {
    test('appears on text selection', async ({ page }) => {
        await page.evaluate(() => window.muya!.setContent('hello world'));
        await selectAllOfFirstParagraph(page);
        await expect(page.locator(floats.inlineFormatToolbar)).toBeVisible();
    });

    for (const completion of ['compositionend', 'document load'] as const) {
        test(`resumes after ${completion} clears the editor composition state`, async ({
            page,
        }) => {
            await page.evaluate(() => window.muya!.setContent('hello world'));
            await selectAllOfFirstParagraph(page);
            const toolbar = page.locator(floats.inlineFormatToolbar);
            await expect(toolbar).toBeInViewport();
            await page.locator(editor.paragraphContent).dispatchEvent('compositionstart');
            expect(await page.evaluate(() => window.muya!.editor.isComposing)).toBe(true);
            await expect(toolbar).not.toBeInViewport();

            if (completion === 'compositionend')
                await page.locator(editor.paragraphContent).dispatchEvent('compositionend', {
                    data: '',
                });
            else await page.evaluate(() => window.muya!.setContent('new document'));

            expect(await page.evaluate(() => window.muya!.editor.isComposing)).toBe(false);
            await selectAllOfFirstParagraph(page);
            await expect(toolbar).toBeInViewport();
        });
    }

    test('clicking the strong button wraps the selection in **bold**', async ({ page }) => {
        await page.evaluate(() => window.muya!.setContent('hello world'));
        await selectAllOfFirstParagraph(page);
        await expect(page.locator(floats.inlineFormatToolbar)).toBeVisible();
        await page.locator(`${floats.inlineFormatToolbar} li.item.strong`).click();
        const md = await getMarkdown(page);
        expect(md).toContain('**hello world**');
    });

    test('formats the new selection when a drag ends outside the editor', async ({ page }) => {
        await page.evaluate(() => window.muya!.setContent('alpha beta gamma'));
        const paragraph = page.locator(editor.paragraphContent).first();
        const bold = page.locator(`${floats.inlineFormatToolbar} li.item.strong`);

        await selectAlpha(page, paragraph);
        await bold.click();
        await expect.poll(() => getMarkdown(page)).toBe('**alpha** beta gamma\n');

        await dragSelectBetaGamma(page, paragraph);
        await bold.click();
        await expect.poll(() => getMarkdown(page)).toBe('**alpha** **beta gamma**\n');
    });

    for (const action of ['apply', 'reset'] as const) {
        test(`color ${action} acts on the new selection after dragging outside`, async ({ page }) => {
            const colored = '<span style="color:#e64340">beta gamma</span>';
            const initial = action === 'apply' ? 'beta gamma' : colored;
            const result = action === 'apply' ? colored : 'beta gamma';
            await page.evaluate(text => window.muya!.setContent(text), `alpha ${initial}`);
            const paragraph = page.locator(editor.paragraphContent).first();
            await selectAlpha(page, paragraph);
            await page.locator(`${floats.inlineFormatToolbar} li.item.strong`).click();
            await expect.poll(() => getMarkdown(page)).toBe(`**alpha** ${initial}\n`);

            await dragSelectBetaGamma(page, paragraph);
            await page.locator(floats.colorToggle).hover();
            const colorItem = action === 'apply'
                ? `${floats.colorPicker} ${floats.colorSwatchText}[data-color="#e64340"]`
                : floats.colorReset;
            await page.locator(colorItem).click();
            await expect.poll(() => getMarkdown(page)).toBe(`**alpha** ${result}\n`);

            const search = page.locator('#search');
            await search.focus();
            await expect(search).toBeFocused();
            await expect(page.locator(floats.inlineFormatToolbar)).not.toBeInViewport();
            await page.locator('#undo').click();
            await expect.poll(() => getMarkdown(page)).toBe(`**alpha** ${initial}\n`);
        });
    }

    test('clicking the em button wraps the selection in *italic*', async ({ page }) => {
        await page.evaluate(() => window.muya!.setContent('alpha'));
        await selectAllOfFirstParagraph(page);
        await page.locator(`${floats.inlineFormatToolbar} li.item.em`).click();
        const md = await getMarkdown(page);
        expect(md).toMatch(/[*_]alpha[*_]/);
    });

    test('strong run renders with collapsed (mu-hide) markers when the caret is outside', async ({
        page,
    }) => {
        await page.evaluate(() => window.muya!.setContent('a **bold** b'));
        // Click at the very start of the paragraph so the caret sits OUTSIDE
        // the strong token; the markers should collapse to `.mu-hide`.
        await page
            .locator(editor.paragraph)
            .first()
            .click({
                position: {
                    x: 2,
                    y: 2,
                },
            });

        const strongRun = page.locator(`${editor.paragraph} strong.mu-inline-rule`);
        await expect(strongRun).toHaveCount(1);
        await expect(strongRun).toHaveText('bold');

        // Two `**` marker spans, both collapsed via `.mu-hide`, none revealed.
        await expect(page.locator(strongMarker)).toHaveCount(2);
        await expect(page.locator(strongMarkerHidden)).toHaveCount(2);
        await expect(page.locator(strongMarkerGray)).toHaveCount(0);

        expect(await getMarkdown(page)).toContain('**bold**');
    });

    test('mu-hide toggles off the **markers as the caret enters the strong run, and back on as it leaves', async ({
        page,
    }) => {
        await page.evaluate(() => window.muya!.setContent('a **bold** b'));

        // 1) Caret outside the strong run → both markers carry `.mu-hide`.
        await page
            .locator(editor.paragraph)
            .first()
            .click({
                position: {
                    x: 2,
                    y: 2,
                },
            });
        await expect(page.locator(strongMarkerHidden)).toHaveCount(2);
        await expect(page.locator(strongMarkerGray)).toHaveCount(0);

        // 2) Move the caret INTO the strong run by clicking the rendered word.
        //    The markers re-render WITHOUT `.mu-hide` (they become `.mu-gray`,
        //    i.e. revealed) — this is the toggle the inline renderer performs
        //    via Renderer#getClassName + checkConflicted.
        await page.locator(`${editor.paragraph} strong.mu-inline-rule`).click();
        await expect(page.locator(strongMarkerHidden)).toHaveCount(0);
        await expect(page.locator(strongMarkerGray)).toHaveCount(2);

        // 3) Move the caret back OUT → `.mu-hide` returns on both markers.
        await page
            .locator(editor.paragraph)
            .first()
            .click({
                position: {
                    x: 2,
                    y: 2,
                },
            });
        await expect(page.locator(strongMarkerHidden)).toHaveCount(2);
        await expect(page.locator(strongMarkerGray)).toHaveCount(0);
    });
});
