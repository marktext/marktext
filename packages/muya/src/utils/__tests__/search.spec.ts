import type { IMatch } from '../../search/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildRegexValue, matchString } from '../search';

// A matching loop that never advances past a zero-width match calls `exec`
// forever. Cap the calls so such a regression fails fast instead of hanging
// the test runner.
function capRegExpExec() {
    let calls = 0;
    const exec = RegExp.prototype.exec;
    vi.spyOn(RegExp.prototype, 'exec').mockImplementation(function (this: RegExp, text: string) {
        if (++calls > 1000)
            throw new Error('RegExp#exec called more than 1000 times');

        return exec.call(this, text);
    });
}

function makeMatch(matchText: string, subMatches: (string | undefined)[]): IMatch {
    return {
        block: null as unknown as IMatch['block'],
        start: 0,
        end: matchText.length,
        match: matchText,
        subMatches,
    };
}

describe('buildRegexValue — marktext 4c517b16 group expansion', () => {
    it('expands $0 to the full match', () => {
        const value = buildRegexValue(makeMatch('hello', []), '<<$0>>');
        expect(value).toBe('<<hello>>');
    });

    it('expands $1, $2… to the corresponding sub-matches', () => {
        const value = buildRegexValue(
            makeMatch('2026-05-20', ['2026', '05', '20']),
            '$3/$2/$1',
        );
        expect(value).toBe('20/05/2026');
    });

    it('leaves `\\$1` literal alone (escape with backslash)', () => {
        const value = buildRegexValue(makeMatch('foo', ['cap']), 'pre \\$1 post');
        expect(value).toBe('pre \\$1 post');
    });

    it('leaves $N alone when N is out of range', () => {
        const value = buildRegexValue(makeMatch('foo', ['only']), '$1 / $2');
        expect(value).toBe('only / $2');
    });

    it('returns the value verbatim when there are no $N tokens', () => {
        const value = buildRegexValue(makeMatch('foo', ['x']), 'plain replacement');
        expect(value).toBe('plain replacement');
    });

    // The captured text comes from the document and is inserted as-is; it is
    // never a replacement pattern of its own.
    it('inserts a capture containing `$$` without collapsing it', () => {
        const value = buildRegexValue(makeMatch('$$100', ['$$100']), '**$1**');
        expect(value).toBe('**$$100**');
    });

    it('inserts a capture containing `$&` verbatim', () => {
        const value = buildRegexValue(makeMatch('$&', ['$&']), '`$1`');
        expect(value).toBe('`$&`');
    });

    it('does not expand a placeholder inside already inserted text', () => {
        const value = buildRegexValue(makeMatch('x', ['$2', 'B']), '$1$2');
        expect(value).toBe('$2B');
    });

    it('expands the real $1 and not an escaped one earlier in the value', () => {
        const value = buildRegexValue(makeMatch('foo', ['cap']), 'literal \\$1 then $1');
        expect(value).toBe('literal \\$1 then cap');
    });

    it('expands every occurrence of a repeated placeholder', () => {
        const value = buildRegexValue(makeMatch('foo', ['cap']), '$1-$1');
        expect(value).toBe('cap-cap');
    });

    it('expands a group that did not take part in the match to nothing', () => {
        const value = buildRegexValue(makeMatch('b', [undefined, 'b']), '[$1][$2]');
        expect(value).toBe('[][b]');
    });
});

// Cases from VS Code's find widget tests (replacePattern.test.ts).
describe('buildRegexValue — two-digit group references', () => {
    const tenGroups = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];

    it('reads $10 as group 10 when the pattern has ten groups', () => {
        expect(buildRegexValue(makeMatch('x', tenGroups), '[$10]')).toBe('[j]');
    });

    it('reads $10 as group 1 and a literal 0 when there is no group 10', () => {
        expect(buildRegexValue(makeMatch('x', ['a']), '[$10]')).toBe('[a0]');
    });

    it('stops at two digits', () => {
        expect(buildRegexValue(makeMatch('x', tenGroups), '[$100]')).toBe('[j0]');
    });

    it('leaves $20 alone when neither group 20 nor group 2 exists', () => {
        expect(buildRegexValue(makeMatch('x', ['a']), '[$20]')).toBe('[$20]');
    });

    it('reads $01 as the whole match and a literal 1', () => {
        expect(buildRegexValue(makeMatch('x', tenGroups), '[$01]')).toBe('[x1]');
    });
});

describe('matchString — search option matrix', () => {
    describe('isCaseSensitive', () => {
        it('matches every casing when false (3 matches, indices 0/4/8)', () => {
            const matches = matchString('Foo foo FOO', 'foo', { isCaseSensitive: false });
            expect(matches).toHaveLength(3);
            expect(matches.map(m => m.index)).toEqual([0, 4, 8]);
            expect(matches.map(m => m.match)).toEqual(['Foo', 'foo', 'FOO']);
        });

        it('matches only the exact-case occurrence when true (1 match at the lowercase foo)', () => {
            const matches = matchString('Foo foo FOO', 'foo', { isCaseSensitive: true });
            expect(matches).toHaveLength(1);
            expect(matches[0].index).toBe(4);
            expect(matches[0].match).toBe('foo');
        });
    });

    describe('isWholeWord', () => {
        it('matches every substring occurrence when false (3 matches)', () => {
            const matches = matchString('cat category scatter', 'cat', { isWholeWord: false });
            expect(matches).toHaveLength(3);
            expect(matches.map(m => m.index)).toEqual([0, 4, 14]);
        });

        it('matches only the standalone word when true (1 match)', () => {
            const matches = matchString('cat category scatter', 'cat', { isWholeWord: true });
            expect(matches).toHaveLength(1);
            expect(matches[0].index).toBe(0);
            expect(matches[0].match).toBe('cat');
        });

        it('combines isWholeWord with isCaseSensitive', () => {
            const matches = matchString('Cat cat scatter', 'cat', {
                isWholeWord: true,
                isCaseSensitive: true,
            });
            expect(matches).toHaveLength(1);
            expect(matches[0].index).toBe(4);
            expect(matches[0].match).toBe('cat');
        });

        it.each([
            ['finds a Cyrillic word', 'слово и словом', 'слово', [0]],
            ['finds a word that ends in an accented letter', 'um café, por favor', 'café', [3]],
            ['does not split a word at an accented letter', 'el día a día', 'a', [7]],
            ['does not split a word at a combining accent', 'di\u0301a a', 'a', [5]],
            ['does not split a word at a zero-width non-joiner', 'می\u200Cخواهم', 'خواهم', []],
            ['finds a Chinese word between spaces only', '学习中文 中文 text', '中文', [5]],
            ['keeps finding a Latin word inside Chinese text', '使用Git管理', 'Git', [2]],
            ['keeps a digit or an underscore in a Cyrillic word', 'слово1 слово_два слово', 'слово', [17]],
            ['keeps an underscore in a Korean word', '변수_이름 변수', '변수', [6]],
            ['keeps finding a number inside Chinese text', '第3章 和 3', '3', [1, 6]],
            ['keeps finding a number inside Korean text', '2027년 1월', '2027', [0]],
            ['finds a word that ends in a symbol', 'C++ is not C', 'C++', [0]],
        ])('%s', (_, text, query, expected) => {
            const matches = matchString(text, query, { isWholeWord: true });
            expect(matches.map(m => m.index)).toEqual(expected);
        });

        it('applies to every alternative of a regexp', () => {
            const matches = matchString('catalog bobcat cat dog', 'cat|dog', { isWholeWord: true, isRegexp: true });
            expect(matches.map(m => m.index)).toEqual([15, 19]);
        });

        it.each([
            ['a combining accent', 'сло\u0301во сло\u0301', 'сло', [7, 'сло\u0301']],
            ['a zero-width non-joiner', 'می\u200Cخواهم می', 'می', [9, 'می']],
        ])('does not end a regexp match before %s', (_, text, query, expected) => {
            const matches = matchString(text, query, { isWholeWord: true, isRegexp: true });
            expect(matches.map(m => [m.index, m.match])).toEqual([expected]);
        });

        it('still accepts a regexp that is only valid without the Unicode flag', () => {
            const matches = matchString('a-b a-bc', 'a\\-b', { isWholeWord: true, isRegexp: true });
            expect(matches.map(m => m.index)).toEqual([0]);
        });
    });

    describe('isRegexp', () => {
        it('treats the value as a RegExp when true', () => {
            const matches = matchString('2026-05-20', '\\d{4}', { isRegexp: true });
            expect(matches).toHaveLength(1);
            expect(matches[0].match).toBe('2026');
            expect(matches[0].index).toBe(0);
        });

        it('returns [] for an invalid pattern instead of throwing', () => {
            expect(() => matchString('abc', '(', { isRegexp: true })).not.toThrow();
            expect(matchString('abc', '(', { isRegexp: true })).toEqual([]);
        });

        it('populates subMatches from capture groups', () => {
            const matches = matchString('2026-05-20', '(\\d{2})-(\\d{2})', { isRegexp: true });
            expect(matches).toHaveLength(1);
            expect(matches[0].match).toBe('26-05');
            expect(matches[0].index).toBe(2);
            expect(matches[0].subMatches).toEqual(['26', '05']);
        });
    });
});

describe('matchString — zero-width regexp matches', () => {
    beforeEach(capRegExpExec);
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('finds every word boundary once', () => {
        const matches = matchString('ab cd', '\\b', { isRegexp: true });
        expect(matches.map(m => m.index)).toEqual([0, 2, 3, 5]);
        expect(matches.every(m => m.match === '')).toBe(true);
    });

    it('finds every lookahead position once', () => {
        const matches = matchString('abcb', '(?=b)', { isRegexp: true });
        expect(matches.map(m => m.index)).toEqual([1, 3]);
    });

    it('never stops an empty match between the halves of an emoji', () => {
        // `\-` forces the non-Unicode fallback, where `(?:)` matches at every
        // code unit.
        const matches = matchString('\u{1F642}a', '\\-|(?:)', { isRegexp: true });
        expect(matches.map(m => m.index)).toEqual([0, 2, 3]);
    });
});

// Replacing half of a surrogate pair leaves a lone surrogate in the block text,
// which `ot-text-unicode` cannot encode: the next state flush throws
// "Invalid offset - splits unicode bytes".
describe('matchString — regexp matches keep surrogate pairs whole', () => {
    const SMILE = '\u{1F642}';

    it('matches an emoji as one character with `.`', () => {
        const matches = matchString(`abc${SMILE}`, '.', { isRegexp: true });
        expect(matches.map(m => m.match)).toEqual(['a', 'b', 'c', SMILE]);
        expect(matches.map(m => m.index)).toEqual([0, 1, 2, 3]);
    });

    it('matches an emoji as one character in a negated class', () => {
        const matches = matchString(`abc${SMILE}`, '[^a-z]', { isRegexp: true });
        expect(matches.map(m => m.match)).toEqual([SMILE]);
    });

    it('matches an emoji with a preceding character', () => {
        const matches = matchString(`abc${SMILE}`, 'c.', { isRegexp: true });
        expect(matches.map(m => m.match)).toEqual([`c${SMILE}`]);
    });

    it('still accepts a pattern that is only valid without the Unicode flag', () => {
        // An identity escape like `\-` is a SyntaxError in Unicode mode.
        const matches = matchString('a-b', '\\-', { isRegexp: true });
        expect(matches.map(m => m.index)).toEqual([1]);
    });

    it('takes the whole emoji for a half-pair match when the Unicode flag cannot be used', () => {
        const matches = matchString(`a-${SMILE}`, '\\-|.', { isRegexp: true });
        expect(matches.map(m => m.match)).toEqual(['a', '-', SMILE]);
    });
});

// One user-visible character — an emoji ZWJ sequence, a letter with a combining
// mark — is replaced as a unit, never piece by piece.
describe('matchString — grapheme clusters are one unit', () => {
    // 🧑‍🧑‍🧒‍🧒: 7 code points / 11 code units, one character on screen.
    const FAMILY = '\u{1F9D1}\u200D\u{1F9D1}\u200D\u{1F9D2}\u200D\u{1F9D2}';
    const PERSON = '\u{1F9D1}';
    const E_ACUTE = 'e\u0301';

    it('regexp `.` matches a ZWJ sequence as one character', () => {
        const matches = matchString(`${FAMILY}z`, '.', { isRegexp: true });
        expect(matches.map(m => m.match)).toEqual([FAMILY, 'z']);
        expect(matches.map(m => m.index)).toEqual([0, 11]);
    });

    it('regexp character class matches a ZWJ sequence as one character', () => {
        const matches = matchString(`${FAMILY}z`, '[^a-z]', { isRegexp: true });
        expect(matches.map(m => m.match)).toEqual([FAMILY]);
    });

    it('merges regexp matches that expand into the same character', () => {
        const matches = matchString(`${FAMILY}z`, '.{2}', { isRegexp: true });
        expect(matches.map(m => m.match)).toEqual([`${FAMILY}z`]);
    });

    it('regexp match on a base letter takes its combining mark', () => {
        const matches = matchString(E_ACUTE, 'e', { isRegexp: true });
        expect(matches.map(m => m.match)).toEqual([E_ACUTE]);
    });

    it('drops a zero-width regexp match inside a character', () => {
        expect(matchString(FAMILY, '(?=\\u200D)', { isRegexp: true })).toEqual([]);
    });

    it('literal search does not find a code point inside a ZWJ sequence', () => {
        const matches = matchString(`${FAMILY} ${PERSON}`, PERSON, {});
        expect(matches.map(m => m.index)).toEqual([12]);
    });

    it('literal search does not find a base letter that carries a combining mark', () => {
        const matches = matchString(`${E_ACUTE} e`, 'e', {});
        expect(matches.map(m => m.index)).toEqual([3]);
    });

    it('literal search finds the whole ZWJ sequence', () => {
        const matches = matchString(`a${FAMILY}`, FAMILY, {});
        expect(matches.map(m => m.index)).toEqual([1]);
    });
});
