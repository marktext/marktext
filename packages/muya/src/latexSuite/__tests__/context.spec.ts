import { describe, expect, it } from 'vitest';
import { inlineContext } from '../context';

const options = {
    texMathDollars: true,
    texMathGfm: false,
    texMathSingleBackslash: false,
    texMathDoubleBackslash: false,
};

/** Mode at the `|` marker. */
function mode(marked: string) {
    const caret = marked.indexOf('|');
    return inlineContext(marked.replace('|', ''), caret, options).mode;
}

describe('literal dollars', () => {
    it.each([
        '$HOME |and $PATH',
        '$HOME and |$PATH',
        'use $A or| ${B}',
        'coût en $ et| $été',
    ])('%s is plain text', (marked) => {
        expect(mode(marked)).toBe('text');
    });

    it.each([
        '$|$',
        '$x |$',
        '$ x|$',
        '$x |$ and text',
        '$x|$s',
    ])('%s is still a formula', (marked) => {
        expect(mode(marked)).toBe('inline');
    });
});