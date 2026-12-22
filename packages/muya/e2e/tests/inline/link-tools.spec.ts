import { expect, test } from '../fixtures/muya';
import { editor, floats } from '../helpers/selectors';

test.describe('link tools', () => {
    test('hovering an inline link reveals the LinkTools toolbar', async ({ page }) => {
        await page.evaluate(() => {
            window.muya!.setContent('Here is a [link](https://example.com) inline.');
        });
        // Click outside the link first so the source markers collapse (mu-hide)
        // — LinkTools only pops on preview mode.
        await page.locator(editor.paragraph).first().click({ position: { x: 2, y: 2 } });
        const link = page.locator('span.mu-link').first();
        await expect(link).toBeVisible();
        await link.hover();
        await expect(page.locator(floats.linkTools)).toBeVisible();
    });

    test('clicking the LinkTools jump button fires the jumpClick callback', async ({ page }) => {
        await page.evaluate(() => {
            window.muya!.setContent('Visit [Example](https://example.com) site.');
            window.__e2e!.linkJumps.length = 0;
        });
        // Settle into preview mode so the source markers collapse and the
        // LinkTools popover is reachable.
        await page.locator(editor.paragraph).first().click({ position: { x: 2, y: 2 } });
        await page.locator('span.mu-link').first().hover();
        await expect(page.locator(floats.linkTools)).toBeVisible();

        // The jump action renders as `li.item.jump` inside the popover
        // (`linkTools/index.ts` line 124 builds `li.item.${i.type}`). Clicking
        // it routes through selectItem(item) → options.jumpClick(linkInfo),
        // which the host wires to push into window.__e2e.linkJumps.
        const jumpButton = page.locator(`${floats.linkTools} li.item.jump`);
        await expect(jumpButton).toBeVisible();
        await jumpButton.click();

        const jumps = await page.evaluate(() => window.__e2e!.linkJumps.slice());
        expect(jumps).toHaveLength(1);
        expect(jumps[0].href).toBe('https://example.com');
    });

    test('the popover stays reachable when the next line is also a link (#3669)', async ({ page }) => {
        await page.evaluate(() => {
            window.muya!.setContent([
                'Intro text.',
                '',
                '[The first link on its own line](https://first.example)  ',
                '[The second link on its own line](https://second.example)  ',
                '[The third link on its own line](https://third.example)',
            ].join('\n'));
            window.__e2e!.linkJumps.length = 0;
        });
        await page.locator(editor.paragraph).first().click({ position: { x: 2, y: 2 } });

        const first = (await page.locator('span.mu-link').first().boundingBox())!;
        const start = { x: first.x + 4, y: first.y + first.height / 2 };
        await page.mouse.move(start.x, start.y);

        // The popover opens under the first link and overlaps the next line,
        // so a pointer heading for it crosses the second link on the way.
        const popover = page.locator(floats.linkTools);
        await expect.poll(async () => (await popover.boundingBox())?.y ?? -1)
            .toBeGreaterThan(first.y + first.height);
        const opened = (await popover.boundingBox())!;

        // Sweep towards the popover's centre the way a hand would, a few
        // pixels per frame.
        const end = { x: opened.x + opened.width / 2, y: opened.y + opened.height / 2 };
        const steps = Math.ceil(Math.hypot(end.x - start.x, end.y - start.y) / 3);
        for (let i = 1; i <= steps; i++) {
            await page.mouse.move(
                start.x + ((end.x - start.x) * i) / steps,
                start.y + ((end.y - start.y) * i) / steps,
            );
            await page.waitForTimeout(16);
        }
        await page.waitForTimeout(1000);

        expect(await popover.boundingBox()).toEqual(opened);
        await page.locator(`${floats.linkTools} li.item.jump`).click();
        const jumps = await page.evaluate(() => window.__e2e!.linkJumps.slice());
        expect(jumps.map(jump => jump.href)).toEqual(['https://first.example']);
    });

    test('resting on another link still moves the popover to it', async ({ page }) => {
        await page.evaluate(() => {
            window.muya!.setContent([
                'Intro text.',
                '',
                '[The first link on its own line](https://first.example)  ',
                '[The second link on its own line](https://second.example)',
            ].join('\n'));
        });
        await page.locator(editor.paragraph).first().click({ position: { x: 2, y: 2 } });

        const links = page.locator('span.mu-link');
        const popover = page.locator(floats.linkTools);
        await links.nth(0).hover({ position: { x: 4, y: 4 } });
        const first = (await links.nth(0).boundingBox())!;
        await expect.poll(async () => (await popover.boundingBox())?.y ?? -1)
            .toBeGreaterThan(first.y + first.height);

        await links.nth(1).hover({ position: { x: 4, y: 12 } });
        const second = (await links.nth(1).boundingBox())!;
        await expect.poll(async () => (await popover.boundingBox())?.y ?? -1)
            .toBeGreaterThan(second.y + second.height);
    });
});
