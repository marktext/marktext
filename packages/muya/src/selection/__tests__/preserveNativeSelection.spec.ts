// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Muya } from '../../muya';

let muya: Muya;

beforeEach(() => {
    window.MUYA_VERSION = 'test';
    const host = document.createElement('div');
    document.body.appendChild(host);
    muya = new Muya(host, { markdown: 'constatado' });
    muya.init();
});

afterEach(() => {
    vi.restoreAllMocks();
    muya.destroy();
    muya.domNode.remove();
    document.getSelection()?.removeAllRanges();
});

describe('native text selection preservation', () => {
    it('preserves the native range through ordinary typing', () => {
        const block = muya.editor.scrollPage!.firstContentInDescendant()!;
        block.setCursor(3, 3, true);
        const selection = document.getSelection()!;
        const textNode = selection.anchorNode!;
        block.domNode!.dispatchEvent(new InputEvent('beforeinput', {
            bubbles: true,
            inputType: 'insertText',
            data: 'x',
        }));
        textNode.textContent = 'conxstatado';
        selection.setBaseAndExtent(textNode, 4, textNode, 4);
        const remove = vi.spyOn(selection, 'removeAllRanges');

        block.domNode!.dispatchEvent(new InputEvent('input', {
            bubbles: true,
            inputType: 'insertText',
            data: 'x',
        }));
        muya.flush();

        expect(muya.getMarkdown()).toBe('conxstatado\n');
        expect(remove).not.toHaveBeenCalled();
        expect(selection.anchorOffset).toBe(4);
    });

    it.each([[3, 3], [1, 5], [5, 1]])('does not recreate unchanged endpoints %s:%s', (anchor, focus) => {
        const block = muya.editor.scrollPage!.firstContentInDescendant()!;
        block.setCursor(anchor, focus, true);
        const selection = document.getSelection()!;
        const remove = vi.spyOn(selection, 'removeAllRanges');
        const add = vi.spyOn(selection, 'addRange');

        block.setCursor(anchor, focus);

        expect(remove).not.toHaveBeenCalled();
        expect(add).not.toHaveBeenCalled();
        expect(muya.editor.selection.getTextSelection()?.anchor.offset).toBe(anchor);
        expect(muya.editor.selection.getTextSelection()?.focus.offset).toBe(focus);
    });

    it('still moves the native caret when the requested position changes', () => {
        const block = muya.editor.scrollPage!.firstContentInDescendant()!;
        block.setCursor(3, 3, true);
        block.setCursor(5, 5);
        expect(muya.editor.selection.getTextSelection()?.anchor.offset).toBe(5);
    });
});
