import { describe, expect, it } from 'vitest';
import { inlineContext } from '../context';
import { autoFraction, nextClosing } from '../math';
import { matchSnippet } from '../snippets';

const options = { texMathDollars: true, texMathGfm: false, texMathSingleBackslash: false, texMathDoubleBackslash: false };
/** `|` marks the caret. */
const mode = (marked: string) => inlineContext(marked.replace('|', ''), marked.indexOf('|'), options).mode;

describe('formula detection', () => {
    it.each([
        ['$|$', 'inline'],
        // Spaces against a delimiter: the renderer shows plain text.
        ['$a |$', 'text'],
        ['$ sq|$', 'text'],
        ['$ |$', 'text'],
        ['$a b|$', 'inline'],
        ['$$ sq|$$', 'block'],
        ['$$x|$$', 'block'],
        ['$a$ b| $c$', 'text'],
        ['$a$|', 'text'],
        ['\\$a| $', 'text'],
        ['costs $5 and |$10', 'text'],
        ['`$a|$`', 'none'],
        ['$\\text{a|}$', 'textEnv'],
        ['$\\begin{pm|}$', 'none'],
        ['$\\text{a} b|$', 'inline'],
    ])('%s is %s', (marked, expected) => expect(mode(marked)).toBe(expected));
});

describe('matching', () => {
    const inline = inlineContext('$$', 1, options);

    it('respects excluded macros', () => {
        const inCe = inlineContext('$\\ce{A ->}$', 9, options);
        expect(matchSnippet('$\\ce{A ->', '}$', inCe, true)).toBeNull();
    });

    it('requires word boundaries for option w', () => {
        expect(matchSnippet('\n$rand', '$', inline, true)).toBeNull();
        expect(matchSnippet('\n$a and', '$', inline, true)?.insert.text).toBe('\\cap');
    });

    it('builds fractions like upstream', () => {
        expect(autoFraction('a+(b+c)')?.insert.text).toBe('\\frac{b+c}{}');
        expect(autoFraction('2+x')?.insert.text).toBe('\\frac{x}{}');
        // A space after a Greek letter does not end the numerator.
        expect(autoFraction('2\\pi x')?.insert.text).toBe('\\frac{2\\pi x}{}');
        expect(autoFraction('\\alpha x')?.from).toBe(0);
        expect(autoFraction('e^{x')).toBeNull();
        expect(autoFraction('a+')).toBeNull();
    });

    it('finds the next closing delimiter', () => {
        expect(nextClosing('\\left( x \\right) y', 8)).toBe('\\left( x \\right)'.length);
        expect(nextClosing('x', 1)).toBeNull();
    });
});
