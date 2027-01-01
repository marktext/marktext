// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { Muya } from '../../muya';
import { citationRanges } from '../../utils/citations';

describe('pandoc citations', () => {
    it.each([
        ['[see @doe99, pp. 33-35; -@smith04]', ['[see @doe99, pp. 33-35; -@smith04]']],
        ['@Darwin1859 [p. 42] and @foo_bar.baz.', ['@Darwin1859 [p. 42]', '@foo_bar.baz']],
        ['[@{foo--bar}] [@x:y] @中文2024', ['[@{foo--bar}]', '[@x:y]', '@中文2024']],
        ['[@foo](url) [@bar][ref] user@host.org \\@name @fig-one @eq-x', []],
        ['[unfinished @foo', []],
    ] as const)('recognizes %s', (text, expected) => {
        expect(citationRanges(text).map(({ start, end }) => text.slice(start, end))).toEqual(expected);
    });

    it('marks only prose and preserves the source on save', () => {
        window.MUYA_VERSION = 'test';
        const host = document.createElement('div');
        document.body.append(host);
        const markdown = 'See [@Darwin1859] and @smith04. `@code` $@math$ [@link](url) a@b.com\n\n~~~\n@code\n~~~\n';
        const muya = new Muya(host, { markdown });
        muya.init();
        try {
            const marked = muya.domNode.querySelectorAll('.mu-citation');
            expect(Array.from(marked, node => node.textContent)).toEqual(['[@Darwin1859]', '@smith04']);
            expect(muya.getMarkdown()).toBe(markdown);
        }
        finally {
            muya.destroy();
            muya.domNode.remove();
        }
    });
});
