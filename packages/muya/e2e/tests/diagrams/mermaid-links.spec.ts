import { expect, test } from '../fixtures/muya';

const markdown = [
    '```mermaid',
    'flowchart TD',
    '  A[Notes] --> B[Plain]',
    '  click A href "./notes.md" "Open notes"',
    '```',
].join('\n');

test('reading mode follows Mermaid node links and titles them with tooltip and target', async ({ page }) => {
    await page.evaluate((content) => {
        window.muya!.setContent(content);
        window.muya!.setReadOnly(true);
        (window as unknown as { followed: unknown[] }).followed = [];
        window.muya!.on('format-click', ({ formatType, data }: { formatType: string; data: unknown }) => {
            (window as unknown as { followed: unknown[] }).followed.push({ formatType, data });
        });
    }, markdown);

    const link = page.locator('.mu-diagram-preview svg a.mu-diagram-link');
    await expect(link).toHaveCount(1, { timeout: 20_000 });
    await expect(link.locator(':scope > title')).toHaveText('Open notes\n./notes.md');
    await expect(link).toHaveCSS('cursor', 'pointer');

    await link.click();
    expect(await page.evaluate(() => (window as unknown as { followed: unknown[] }).followed))
        .toEqual([{ formatType: 'link', data: { href: './notes.md' } }]);
    expect(page.url()).toContain('localhost:5174');
});
