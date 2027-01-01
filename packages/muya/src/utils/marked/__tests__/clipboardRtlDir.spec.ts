import { describe, expect, it } from 'vitest';
import { getClipBoardHtml } from '../getClipboardHtml';

describe('getClipBoardHtml — rtl direction (#4053)', () => {
    it('adds dir=auto to blocks with Arabic text', () => {
        const html = getClipBoardHtml('- نص عربي\n');

        expect(html).toContain('<li dir="auto">');
    });

    it('leaves plain LTR html alone', () => {
        const html = getClipBoardHtml('- hello\n');

        expect(html).not.toContain('dir=');
    });
});
