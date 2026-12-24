// @vitest-environment happy-dom
import type Content from '../../block/base/content';
import type Parent from '../../block/base/parent';
import type { Nullable } from '../../types';
import type { TState } from '../types';
import { afterEach, describe, expect, it } from 'vitest';
import { Muya } from '../../muya';
import { MarkdownToState } from '../markdownToState';
import ExportMarkdown from '../stateToMarkdown';

const editors: Muya[] = [];

afterEach(() => {
    editors.splice(0).forEach(editor => editor.destroy());
    document.getSelection()?.removeAllRanges();
    delete (window as Partial<Window>).MUYA_VERSION;
});

function boot(markdown: string, options = {}): Muya {
    window.MUYA_VERSION = 'test';
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new Muya(host, { markdown, ...options });
    muya.init();
    editors.push(muya);
    return muya;
}

function assertTree(muya: Muya) {
    const states: TState[] = [];
    muya.editor.scrollPage!.forEach(block => states.push((block as Parent).getState()));
    expect(states).toEqual(muya.getState());
}

function contentOf(muya: Muya, text: string): Content {
    let content: Nullable<Content> = muya.editor.scrollPage!.firstContentInDescendant();
    while (content && content.text !== text)
        content = content.nextContentInContext();
    if (!content)
        throw new Error(`No content block holds ${text}`);
    return content;
}

function edit(muya: Muya, from: string, to: string) {
    const content = contentOf(muya, from);
    muya.transact(() => {
        content.text = to;
    });
    assertTree(muya);
}

function roundTrip(markdown: string, footnote = false) {
    return new ExportMarkdown().generate(new MarkdownToState({ footnote }).generate(markdown));
}

describe('reference definition spacing (#2189)', () => {
    it.each([
        ['packed', 'see [a] and [b]\n\n[a]: /a\n[b]: /b "title"\n[c]: </c d>\n'],
        ['separated', '[a]: /a\n\n[b]: /b\n'],
        ['mixed', '[a]: /a\n[b]: /b\n\n[c]: /c\n[d]: /d\n'],
        ['duplicate labels', '[a]: /a\n[a]: /b\n'],
        ['title on its own line', '[a]:\n  /a\n  "title"\n[b]: /b\n'],
        ['tabs and trailing spaces', '[a]:\t/a\t"title"  \n[b]: /b\n'],
        ['block quote', '> [a]: /a\n> [b]: /b\n'],
        ['tight list item', '- [a]: /a\n  [b]: /b\n- x\n'],
        ['loose list item', '- x\n\n  [a]: /a\n  [b]: /b\n'],
        ['footnote-like labels', '[^a]: /a\n\n[^b]: /b\n'],
    ])('keeps %s definitions as written', (_, source) => {
        expect(roundTrip(source)).toBe(source);
    });

    it('still separates a definition from a following paragraph', () => {
        expect(roundTrip('[a]: /a\n[b]: /b\ntext\n')).toBe('[a]: /a\n[b]: /b\n\ntext\n');
    });

    it('keeps the spacing when a definition is edited, and through undo', () => {
        const source = '[a]: /a\n[b]: /b\n[c]: /c\n';
        const muya = boot(source);
        edit(muya, '[b]: /b', '[b]: /changed');
        expect(muya.getMarkdown()).toBe('[a]: /a\n[b]: /changed\n[c]: /c\n');
        muya.undo();
        expect(muya.getMarkdown()).toBe(source);
        assertTree(muya);
    });

    it('restores the spacing when a removed definition comes back', () => {
        const source = '[a]: /a\n[b]: /b\n[c]: /c\n';
        const muya = boot(source);
        muya.transact(() => contentOf(muya, '[b]: /b').parent!.remove());
        expect(muya.getMarkdown()).toBe('[a]: /a\n[c]: /c\n');
        muya.undo();
        expect(muya.getMarkdown()).toBe(source);
        assertTree(muya);
    });

    // Without the blank line each pair would read back as one paragraph.
    it.each([
        ['[a]: /a', '[a]: /a more text'],
        ['[a]: /a', '[a]: </a'],
        ['[a]: /a', 'text'],
        ['[a]: /a', '[^a]: /a'],
        ['[b]: /b', 'text'],
        ['[b]: /b', ''],
    ])('separates the pair again once %j becomes %j', (from, to) => {
        const muya = boot('[a]: /a\n[b]: /b\n');
        edit(muya, from, to);
        expect(muya.getMarkdown()).toContain('\n\n');
    });

    it.each(['[a]: /a', '[b]: /b'])('marks a tight list loose when %j stops being a definition', (from) => {
        const muya = boot('- [a]: /a\n  [b]: /b\n- x\n');
        edit(muya, from, 'text');
        expect(muya.getState()).toMatchObject([{ meta: { loose: true } }]);
        expect(new MarkdownToState().generate(muya.getMarkdown())).toMatchObject([{ meta: { loose: true } }]);
    });
});
