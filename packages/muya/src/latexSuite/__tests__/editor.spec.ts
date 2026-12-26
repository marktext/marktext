// @vitest-environment happy-dom
import type Content from '../../block/base/content';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Muya } from '../../muya';

const hosts: HTMLElement[] = [];
beforeEach(() => {
    window.MUYA_VERSION = 'test';
});
afterEach(() => {
    while (hosts.length) hosts.pop()!.remove();
    document.getSelection()?.removeAllRanges();
});

function boot(markdown = '', latexSuite = true) {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new Muya(host, { markdown, latexSuite } as ConstructorParameters<typeof Muya>[1]);
    muya.init();
    hosts.push(muya.domNode);
    const block = muya.editor.scrollPage!.firstContentInDescendant() as unknown as Content;
    muya.editor.activeContentBlock = block as never;
    block.setCursor(block.text.length, block.text.length, true);
    return muya;
}

const active = (muya: Muya) => muya.editor.activeContentBlock as unknown as Content;
const caret = (muya: Muya) => active(muya).getCursor()!.start.offset;
const markdown = (muya: Muya) => muya.getMarkdown().replace(/\n+$/, '');

/** What a browser does for one key: keydown, default edit, input, keyup. */
function press(muya: Muya, key: string, init: KeyboardEventInit = {}) {
    const block = active(muya);
    const target = block.domNode!;
    const down = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(down);
    if (down.defaultPrevented)
        return;
    if (key.length === 1) {
        target.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: key, bubbles: true }));
        const selection = document.getSelection()!;
        const range = selection.getRangeAt(0);
        range.deleteContents();
        const node = document.createTextNode(key);
        range.insertNode(node);
        range.setStart(node, 1);
        range.collapse(true);
        selection.removeAllRanges();
        selection.addRange(range);
        target.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: key, bubbles: true }));
    }
    active(muya).domNode!.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true }));
}

const type = (muya: Muya, text: string) => [...text].forEach(c => press(muya, c));

/** An empty `$$` block, caret inside. */
function displayMath() {
    const muya = boot();
    type(muya, 'dm');
    return muya;
}

/** Opens an inline formula the way a user does: `$`, which is auto-paired. */
function formula(latexSuite = true) {
    const muya = boot('', latexSuite);
    type(muya, '$');
    return muya;
}

describe('laTeX Suite in the editor', () => {
    it.each([
        ['alpha', '$\\alpha$'],
        ['@a', '$\\alpha$'],
        ['beta', '$\\beta$'],
        ['@b', '$\\beta$'],
        ['x/', '$\\frac{x}{}$'],
        ['x2', '$x_{2}$'],
        ['x23', '$x_{23}$'],
        ['alpha sr', '$\\alpha^{2}$'],
        ['sin', '$\\sin$'],
        ['arcsin', '$\\arcsin$'],
        ['xhat', '$\\hat{x}$'],
        ['->', '$\\to$'],
        ['<->', '$\\leftrightarrow$'],
        ['RR', '$\\mathbb{R}$'],
        ['nothing', '$nothing$'],
        ['alphax', '$\\alpha x$'],
    ])('expands %s', (input, expected) => {
        const muya = formula();
        type(muya, input);
        expect(markdown(muya)).toBe(expected);
    });

    it('leaves plain text alone', () => {
        const muya = boot();
        type(muya, '@a alpha x/ sr');
        expect(markdown(muya)).toBe('@a alpha x/ sr');
    });

    it('stays off where a space keeps the text from being a formula', () => {
        const muya = formula();
        type(muya, ' sq x/ @a');
        expect(markdown(muya)).toBe('$ sq x/ @a$');
    });

    it('pairs a bracket once after a space inside a formula', () => {
        const muya = formula();
        type(muya, 'x (y');
        expect(markdown(muya)).toBe('$x (y)$');
    });

    it('changes nothing when the option is off', () => {
        const muya = formula(false);
        type(muya, '@a x/ (');
        // The editor's own pairing rules apply: nothing is added before `$`.
        expect(markdown(muya)).toBe('$@a x/ ($');
    });

    it('mk opens an inline formula with the caret inside', () => {
        const muya = boot();
        type(muya, 'mk');
        expect(markdown(muya)).toBe('${}{}$');
        type(muya, '@a');
        expect(markdown(muya)).toBe('${}\\alpha{}$');
    });

    it('undo removes only the expansion', () => {
        const muya = formula();
        type(muya, '@a');
        muya.undo();
        expect(markdown(muya)).toBe('$@a$');
    });

    it('does not double brackets', () => {
        const muya = formula();
        type(muya, '(x');
        expect(markdown(muya)).toBe('$(x)$');
        type(muya, ')');
        expect(markdown(muya)).toBe('$(x)$');
        expect(caret(muya)).toBe(4);
    });

    it('walks tab stops, then leaves the formula', () => {
        const muya = formula();
        type(muya, 'sq2');
        expect(markdown(muya)).toBe('$\\sqrt{ 2 }$');
        press(muya, 'Tab');
        expect(caret(muya)).toBe('$\\sqrt{ 2 }'.length);
        press(muya, 'Tab');
        expect(caret(muya)).toBe('$\\sqrt{ 2 }$'.length);
    });

    it('fills a fraction and tabs out of it', () => {
        const muya = formula();
        type(muya, '//a');
        press(muya, 'Tab');
        type(muya, 'b');
        press(muya, 'Tab');
        type(muya, '+');
        expect(markdown(muya)).toBe('$\\frac{a}{b}+$');
    });

    it('expands Tab snippets with placeholders, keeping nested stops in order', () => {
        const muya = formula();
        type(muya, 'sum');
        press(muya, 'Tab');
        type(muya, 'k');
        press(muya, 'Tab');
        type(muya, '0');
        press(muya, 'Tab');
        type(muya, 'sq');
        type(muya, 'n');
        press(muya, 'Tab');
        press(muya, 'Tab');
        type(muya, 'x');
        expect(markdown(muya)).toBe('$\\sum_{k=0}^{\\sqrt{ n }}x$');
    });

    it('updates mirrored stops', () => {
        const muya = formula();
        type(muya, 'outer');
        type(muya, 'u');
        expect(markdown(muya)).toBe('$\\ket{u} \\bra{u}$');
    });

    it('wraps a selection with a visual snippet', () => {
        const muya = formula();
        type(muya, 'abc');
        active(muya).setCursor(1, 4, true);
        press(muya, 'U');
        type(muya, 'n');
        expect(markdown(muya)).toBe('$\\underbrace{ abc }_{ n }$');
    });

    it('enlarges brackets around big operators', () => {
        const muya = formula();
        type(muya, '(sum');
        expect(markdown(muya)).toBe('$\\left( \\sum \\right)$');
    });

    it('stays quiet inside \\text{}', () => {
        const muya = formula();
        type(muya, 'textalpha x/');
        expect(markdown(muya)).toBe('$\\text{alpha x/}$');
    });

    it('works in a display math block, and Tab leaves it', () => {
        const muya = displayMath();
        type(muya, 'alpha');
        expect(markdown(muya)).toBe('$$\n\\alpha\n$$');
        press(muya, 'Tab');
        type(muya, 'ok');
        expect(markdown(muya)).toBe('$$\n\\alpha\n$$\n\nok');
    });

    it('dm creates a display math block', () => {
        const muya = boot();
        type(muya, 'dm');
        type(muya, 'pmat');
        expect(markdown(muya)).toBe('$$\n\\begin{pmatrix}\n\n\\end{pmatrix}\n$$');
    });

    it('builds an identity matrix', () => {
        const muya = displayMath();
        type(muya, 'iden2');
        expect(markdown(muya)).toContain('1 & 0 \\\\\n0 & 1');
    });

    it('never expands in code blocks or inline code', () => {
        const code = boot('```\n\n```\n');
        const body = code.editor.scrollPage!.lastContentInDescendant() as unknown as Content;
        code.editor.activeContentBlock = body as never;
        body.setCursor(0, 0, true);
        type(code, 'mk alpha');
        expect(markdown(code)).toBe('```\nmk alpha\n```');
        const inline = boot('`ab`');
        active(inline).setCursor(2, 2, true);
        type(inline, 'mk');
        expect(markdown(inline)).toBe('`amkb`');
    });

    it('expands after an accent composed with a dead key without breaking', () => {
        const muya = formula();
        const target = active(muya).domNode!;
        target.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
        const down = new KeyboardEvent('keydown', { key: 'Tab', isComposing: true, bubbles: true, cancelable: true });
        target.dispatchEvent(down);
        target.dispatchEvent(new CompositionEvent('compositionend', { data: '', bubbles: true }));
        type(muya, '@a');
        expect(markdown(muya)).toBe('$\\alpha$');
    });

    it('keeps typing inside enlarged brackets', () => {
        const muya = formula();
        type(muya, '(sum x');
        expect(markdown(muya)).toBe('$\\left( \\sum x \\right)$');
    });

    it('keeps the stops after Shift+Tab on the first one', () => {
        const muya = formula();
        type(muya, 'sum');
        press(muya, 'Tab');
        press(muya, 'Tab', { shiftKey: true });
        press(muya, 'Tab');
        expect(markdown(muya)).toBe('$\\sum_{i=1}^{N}$');
    });

    it('does not wrap a selection running out of the formula', () => {
        const muya = boot('$ab$ cd');
        active(muya).setCursor(2, 6, true);
        type(muya, 'C');
        expect(markdown(muya)).not.toContain('cancel');
    });

    it('keeps a formula inside a paragraph on one line', () => {
        const muya = boot('a $$x$$ b');
        active(muya).setCursor(5, 5, true);
        type(muya, ' pmat');
        expect(markdown(muya)).not.toContain('\n');
    });
});
