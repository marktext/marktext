// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Muya } from '../../muya';

let muya: Muya;

beforeEach(() => {
    window.MUYA_VERSION = 'test';
});

afterEach(() => {
    muya.destroy();
    muya.domNode.remove();
    document.getSelection()?.removeAllRanges();
});

function boot(markdown: string): void {
    const host = document.createElement('div');
    document.body.appendChild(host);
    muya = new Muya(host, { markdown } as ConstructorParameters<typeof Muya>[1]);
    muya.init();
    muya.setReadOnly(true);
}

const preview = () => muya.domNode.querySelector<HTMLElement>('.mu-html-preview')!;
const count = (query: string) => muya.search(query).matches.length;
const marked = (selector: string) => [...preview().querySelectorAll(selector)].map(node => node.textContent);

describe('find in HTML block previews while reading (#6122)', () => {
    it('matches decoded text across a formatting boundary and highlights it', () => {
        boot('<div>R&amp;D <strong>total</strong></div>\n');

        expect(count('R&D total')).toBe(1);
        expect(marked('.mu-highlight')).toEqual(['R&D ', 'total']);

        muya.search('');
        expect(preview().innerHTML.trim()).toBe('<div>R&amp;D <strong>total</strong></div>');
    });

    it('orders preview matches with paragraph matches and moves through them', () => {
        boot('Invoice total\n\n<div>Invoice total</div>\n\nInvoice total\n');
        muya.search('Invoice total', { selectHighlight: true });
        const search = muya.editor.searchModule;

        expect(search.matches.map(match => !!match.preview)).toEqual([false, true, false]);
        expect(search.index).toBe(0);

        muya.find('next');
        expect(search.index).toBe(1);
        expect(marked('.mu-highlight')).toEqual(['Invoice total']);
        muya.find('next');
        expect(search.index).toBe(2);
        expect(marked('.mu-highlight')).toEqual([]);
        muya.find('previous');
        expect(search.index).toBe(1);
    });

    it('collapses source whitespace and keeps separate blocks, cells and images apart', () => {
        boot('<div>\n<p>one\n    two</p>\n<p>three</p>\n<table><tr><td>four</td><td>five</td></tr></table>\nsix<img src="a.png">seven\n</div>\n');

        expect(count('one two')).toBe(1);
        for (const joined of ['twothree', 'two three', 'fourfive', 'sixseven'])
            expect(count(joined)).toBe(0);
    });

    it('skips hidden content, tags and link destinations', () => {
        boot('<div><span hidden>secret</span><span style="display: none">secret</span><a href="https://example.com/secret">link</a><details><summary>shown</summary>folded</details></div>\n');

        expect(count('secret')).toBe(0);
        expect(count('div')).toBe(0);
        expect(count('folded')).toBe(0);
        expect(count('shown')).toBe(1);
        expect(count('link')).toBe(1);
    });

    it('prefills the query from a selection inside the preview', () => {
        boot('<div>R&amp;D <strong>total</strong></div>\n');
        const div = preview().querySelector('div')!;
        document.getSelection()!.setBaseAndExtent(div.firstChild!, 0, div.querySelector('strong')!.firstChild!, 5);

        expect(muya.getSearchSelection()).toBe('R&D total');
    });

    it('searches the HTML source again once editing resumes', () => {
        boot('<div>Invoice</div>\n');
        expect(count('div')).toBe(0);

        muya.setReadOnly(false);

        expect(count('div')).toBe(2);
        expect(marked('[data-mu-preview-match]')).toEqual([]);
    });
});
