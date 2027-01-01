// @vitest-environment happy-dom
import type Content from '../../block/base/content';
import type Parent from '../../block/base/parent';
import { afterEach, describe, expect, it } from 'vitest';
import { Muya } from '../../muya';
import { createTextSelectionState } from '../../selection/state';

const editors: Muya[] = [];

function boot(markdown: string) {
    window.MUYA_VERSION = 'test';
    const host = document.createElement('div');
    document.body.append(host);
    const muya = new Muya(host, { markdown });
    muya.init();
    editors.push(muya);
    return muya;
}

function content(muya: Muya, text: string): Content {
    let found: Content | undefined;
    const visit = (parent: Parent) => parent.forEach((child) => {
        if (child.isContent() && child.text === text)
            found = child;
        else if (child.isParent())
            visit(child);
    });
    visit(muya.editor.scrollPage!);
    if (!found)
        throw new Error(`Missing content ${JSON.stringify(text)}`);
    return found;
}

function select(muya: Muya, a: Content, anchor: number, b = a, focus = anchor) {
    muya.setSelection(createTextSelectionState(
        { block: a, path: a.path, offset: anchor },
        { block: b, path: b.path, offset: focus },
    ));
}

afterEach(() => {
    for (const editor of editors.splice(0)) {
        editor.destroy();
        editor.domNode.remove();
    }
    document.getSelection()?.removeAllRanges();
});

describe('moving the current selection', () => {
    it('moves a multiline paragraph as one unit and isolates each undo step', () => {
        const muya = boot('one\n\ntwo\nlines\n\nthree\n');
        select(muya, content(muya, 'one'), 2);
        muya.moveSelection('down');
        expect(muya.getMarkdown()).toBe('two\nlines\n\none\n\nthree\n');
        muya.moveSelection('down');
        expect(muya.getMarkdown()).toBe('two\nlines\n\nthree\n\none\n');
        expect(muya.editor.selection.getTextSelection()!.focus.offset).toBe(2);
        muya.undo();
        expect(muya.getMarkdown()).toBe('two\nlines\n\none\n\nthree\n');
        muya.undo();
        expect(muya.getMarkdown()).toBe('one\n\ntwo\nlines\n\nthree\n');
        muya.redo();
        expect(muya.editor.selection.getTextSelection()!.focus.block.text).toBe('one');
    });

    it('moves a parent with its subtree and stops at the edge of the nested list', () => {
        const muya = boot('- alpha\n- beta\n  - child\n  - last\n- gamma\n');
        select(muya, content(muya, 'beta'), 1);
        muya.moveSelection('up');
        expect(muya.getMarkdown()).toBe('- beta\n  - child\n  - last\n- alpha\n- gamma\n');
        select(muya, content(muya, 'child'), 3);
        muya.moveSelection('up');
        expect(muya.editor.selection.getTextSelection()!.anchor.offset).toBe(3);
        muya.moveSelection('down');
        expect(muya.getMarkdown()).toBe('- beta\n  - last\n  - child\n- alpha\n- gamma\n');
    });

    it('keeps checked state and a backward selection ending at the next item start', () => {
        const muya = boot('- [ ] a\n- [x] b\n- [ ] c\n- [ ] d\n');
        select(muya, content(muya, 'd'), 0, content(muya, 'b'), 0);
        muya.moveSelection('up');
        expect(muya.getMarkdown()).toBe('- [x] b\n- [ ] c\n- [ ] a\n- [ ] d\n');
        const { anchor, focus } = muya.editor.selection.getTextSelection()!;
        expect([anchor.block.text, anchor.offset, focus.block.text, focus.offset]).toEqual(['a', 0, 'b', 0]);
        muya.moveSelection('down');
        expect(muya.getMarkdown()).toBe('- [ ] a\n- [x] b\n- [ ] c\n- [ ] d\n');
    });

    it('retains the ordered list start and renumbers siblings', () => {
        const muya = boot('3. one\n4. two\n');
        select(muya, content(muya, 'two'), 1);
        muya.moveSelection('up');
        expect(muya.getMarkdown()).toBe('3. two\n4. one\n');
    });

    it('moves selected lines only inside the code fence', () => {
        const muya = boot('~~~js\na\nbb\nc\nd\n~~~\n');
        const code = content(muya, 'a\nbb\nc\nd');
        select(muya, code, 7, code, 2);
        muya.moveSelection('up');
        expect(code.text).toBe('bb\nc\na\nd');
        const { anchor, focus } = muya.editor.selection.getTextSelection()!;
        expect([anchor.offset, focus.offset]).toEqual([5, 0]);
        muya.moveSelection('up');
        expect(code.text).toBe('bb\nc\na\nd');
        muya.undo();
        expect(content(muya, 'a\nbb\nc\nd')).toBeDefined();
    });

    it('moves code across an empty line without changing a Unicode caret offset', () => {
        const muya = boot('~~~\n中文🍎\n\nlast\n~~~\n');
        const code = content(muya, '中文🍎\n\nlast');
        select(muya, code, 4);
        muya.moveSelection('down');
        expect(code.text).toBe('\n中文🍎\nlast');
        expect(muya.editor.selection.getTextSelection()!.anchor.offset).toBe(5);
        muya.moveSelection('up');
        expect(code.text).toBe('中文🍎\n\nlast');
        expect(muya.editor.selection.getTextSelection()!.anchor.offset).toBe(4);
    });

    it('preserves the selection at the boundary without adding an undo step', () => {
        const muya = boot('first\n\nsecond\n');
        select(muya, content(muya, 'second'), 3);
        muya.moveSelection('up');
        const before = muya.getSelectionState();
        muya.moveSelection('up');
        expect(muya.getSelectionState()).toEqual(before);
        muya.undo();
        expect(muya.getMarkdown()).toBe('first\n\nsecond\n');
    });

    it('does not lift a nested item when the selection crosses list levels', () => {
        const muya = boot('- one\n  - child\n- two\n- three\n');
        const before = muya.getMarkdown();
        select(muya, content(muya, 'child'), 1, content(muya, 'two'), 1);
        muya.moveSelection('down');
        expect(muya.getMarkdown()).toBe(before);
    });

    it('moves paragraphs inside one quote and ignores commands in reading mode', () => {
        const muya = boot('> one\n>\n> two\n');
        select(muya, content(muya, 'two'), 1);
        muya.moveSelection('up');
        expect(muya.getMarkdown()).toBe('> two\n>\n> one\n');
        muya.setReadOnly(true);
        muya.moveSelection('down');
        expect(muya.getMarkdown()).toBe('> two\n>\n> one\n');
    });

    it('retains the selection when moving a parent to the end and back', () => {
        const original = '- one\n  - child\n- two\n';
        const muya = boot(original);
        select(muya, content(muya, 'one'), 0, content(muya, 'two'), 0);
        muya.moveSelection('down');
        expect(muya.getMarkdown()).toBe('- two\n- one\n  - child\n');
        muya.moveSelection('up');
        expect(muya.getMarkdown()).toBe(original);
    });

    it('does not move across an intervening heading or out of a quote', () => {
        const muya = boot('one\n\n# Title\n\ntwo\n\nthree\n\n> four\n');
        const before = muya.getMarkdown();
        select(muya, content(muya, 'one'), 1, content(muya, 'two'), 2);
        muya.moveSelection('down');
        select(muya, content(muya, 'four'), 1);
        muya.moveSelection('up');
        expect(muya.getMarkdown()).toBe(before);
    });
});
