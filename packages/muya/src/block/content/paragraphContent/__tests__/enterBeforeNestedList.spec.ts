// @vitest-environment happy-dom

import type { Nullable } from '../../../../types';
import type Content from '../../../base/content';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Muya } from '../../../../muya';

// #6262: Enter in the text of a list item that has a nested list must add an
// item, as it does without one. It used to add a paragraph to the same item,
// which also put blank lines between the list's items.

const bootedHosts: HTMLElement[] = [];
let originalVersion: string | undefined;
let hadVersion = false;

beforeEach(() => {
    hadVersion = 'MUYA_VERSION' in window;
    originalVersion = window.MUYA_VERSION;
    window.MUYA_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length)
        bootedHosts.pop()!.remove();
    document.getSelection()?.removeAllRanges();
    if (hadVersion)
        window.MUYA_VERSION = originalVersion as string;
    else
        delete (window as Partial<Window>).MUYA_VERSION;
});

function bootMuya(markdown: string): Muya {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new Muya(host, { markdown } as ConstructorParameters<typeof Muya>[1]);
    muya.init();
    bootedHosts.push(muya.domNode);
    return muya;
}

function contentByText(muya: Muya, text: string): Content {
    let content: Nullable<Content> = muya.editor.scrollPage!.firstContentInDescendant();
    while (content && content.text !== text)
        content = content.nextContentInContext();
    if (!content)
        throw new Error(`content block with text "${text}" not found`);
    return content;
}

function enterAt(muya: Muya, content: Content, start: number, end = start) {
    muya.editor.activeContentBlock = content;
    content.setCursor(start, end, true);
    content.enterHandler({
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
        shiftKey: false,
        key: 'Enter',
    } as unknown as KeyboardEvent);
}

function lines(muya: Muya): string[] {
    muya.flush();
    return muya.getMarkdown().trimEnd().split('\n');
}

describe('#6262 enter in a list item followed by its nested list', () => {
    it.each([
        ['bullet', '- parent\n  - child 1\n  - child 2\n- next\n', ['- parent', '- X', '  - child 1', '  - child 2', '- next']],
        ['ordered', '1. parent\n   1. child\n2. next\n', ['1. parent', '2. X', '   1. child', '3. next']],
        ['task', '- [x] parent\n  - [x] child\n- [ ] next\n', ['- [x] parent', '- [ ] X', '  - [x] child', '- [ ] next']],
        ['bullet holding an ordered list', '- parent\n  1. child\n', ['- parent', '- X', '  1. child']],
    ])('adds an item to a %s list and gives it the nested list', (_, markdown, expected) => {
        const muya = bootMuya(markdown);
        enterAt(muya, contentByText(muya, 'parent'), 6);

        const added = muya.editor.activeContentBlock!;
        expect(added.text).toBe('');
        added.text = 'X';

        expect(lines(muya)).toEqual(expected);
    });

    it('splits the text at the caret, without the selected part', () => {
        const muya = bootMuya('- parent\n  - child\n');
        enterAt(muya, contentByText(muya, 'parent'), 2, 4);

        expect(lines(muya)).toEqual(['- pa', '- nt', '  - child']);
        expect(muya.editor.activeContentBlock!.text).toBe('nt');
        expect(muya.editor.activeContentBlock!.getCursor()!.start.offset).toBe(0);
    });

    it('keeps the caret above the nested list when pressed again', () => {
        const muya = bootMuya('- parent\n  - child\n');
        enterAt(muya, contentByText(muya, 'parent'), 6);
        enterAt(muya, muya.editor.activeContentBlock!, 0);
        muya.editor.activeContentBlock!.text = 'X';

        expect(lines(muya)).toEqual(['- parent', '- ', '- X', '  - child']);
    });

    it('moves the blocks after the nested list too', () => {
        const muya = bootMuya('- parent\n\n  - child\n\n  tail\n');
        enterAt(muya, contentByText(muya, 'parent'), 2);

        expect(lines(muya)).toEqual(['- pa', '', '- rent', '', '  - child', '', '  tail']);
    });

    it('still adds a paragraph when the item continues with another paragraph', () => {
        const muya = bootMuya('- parent\n\n  second\n\n  - child\n');
        enterAt(muya, contentByText(muya, 'parent'), 2);

        expect(lines(muya)).toEqual(['- pa', '', '  rent', '', '  second', '', '  - child']);
    });

    it('is undone in one step', () => {
        const markdown = '- parent\n  - child\n- next\n';
        const muya = bootMuya(markdown);
        enterAt(muya, contentByText(muya, 'parent'), 6);
        muya.flush();
        muya.undo();

        expect(muya.getMarkdown()).toBe(markdown);
    });
});
