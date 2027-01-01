import type { IInsert } from './types';
import { openGroups } from './context';

// Ports of upstream features/autofraction.ts, tabout.ts and auto_enlarge_brackets.ts.
// All offsets are relative to the formula source.

const GREEK = 'alpha|beta|gamma|Gamma|delta|Delta|epsilon|varepsilon|zeta|eta|theta|Theta|iota|kappa|lambda|Lambda|mu|nu|omicron|xi|Xi|pi|Pi|rho|sigma|Sigma|tau|upsilon|Upsilon|varphi|phi|Phi|chi|psi|Psi|omega|Omega';
const BREAKING = ' $([{\n+-=\t&<>';
const OPENING: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

function matchingOpen(text: string, close: number): number {
    let depth = 0;
    for (let i = close; i >= 0; i--) {
        if (text[i] === text[close])
            depth++;
        else if (text[i] === OPENING[text[close]] && --depth === 0)
            return i;
    }
    return -1;
}

function stripOuterParentheses(value: string) {
    if (!value.startsWith('(') || !value.endsWith(')'))
        return value;
    return matchingOpen(value, value.length - 1) === 0 ? value.slice(1, -1) : value;
}

function inExcludedEnvironment(before: string) {
    return openGroups(before).some(g => g.name === '^' || g.name === 'pu');
}

/** `before` is the formula up to the caret, without the `/` just typed. */
export function autoFraction(before: string, selectionStart?: number): { from: number; insert: IInsert } | null {
    if (inExcludedEnvironment(before))
        return null;
    let start = 0;
    if (selectionStart !== undefined) {
        start = selectionStart;
    }
    else {
        // Spaces after a Greek letter or \cdot do not end the numerator.
        const line = before.replace(new RegExp(`(${GREEK}|cdot) ([^ ])`, 'g'), '$1#$2');
        for (let i = line.length - 1; i >= 0; i--) {
            // Read before jumping: a skipped bracket group is part of the numerator.
            const char = line[i];
            if (')]}'.includes(char)) {
                i = matchingOpen(line, i);
                if (i < 0)
                    return null;
            }
            if (BREAKING.includes(char)) {
                start = i + 1;
                break;
            }
        }
    }
    if (start === before.length)
        return null;

    const numerator = stripOuterParentheses(before.slice(start));
    const head = `\\frac{${numerator}}{`;
    const stops = [
        { index: 1, from: head.length, to: head.length },
        { index: 2, from: head.length + 1, to: head.length + 1 },
    ];
    // Only reachable with a selected `()`: start in the empty numerator.
    if (numerator === '')
        stops.push({ index: 0, from: '\\frac{'.length, to: '\\frac{'.length });
    return { from: start, insert: { text: `${head}}`, stops } };
}

interface IToken { text: string; start: number; end: number }

function tokenize(source: string): IToken[] {
    return [...source.matchAll(/\\[a-z]+|\\[\s\S]|\S/gi)]
        .map(m => ({ text: m[0], start: m.index, end: m.index + m[0].length }));
}

const CLOSING = new Set([')', ']', '\\rbrack', '\\}', '\\rbrace', '\\rangle', '\\rvert', '\\rVert', '\\rfloor', '\\rceil', '\\urcorner', '}']);
const OPENING_TOKENS = new Set(['(', '[', '{', '\\{', '\\lbrack', '\\lbrace', '\\langle', '\\lvert', '\\lVert', '\\lfloor', '\\lceil', '\\ulcorner']);
const LEFT = /^\\(?:left|[bB]igg?l)$/;
const RIGHT = /^\\(?:right|[bB]igg?r)$/;
const DELIMITER = /^(?:[()[\]<>|/.]|\\[{}|]|\\(?:l|r)?(?:brack|brace|angle|vert|Vert|floor|ceil)|\\[\\gl]t)$/;

/** Caret position just after the next closing delimiter, or null. */
export function nextClosing(source: string, caret: number): number | null {
    const tokens = tokenize(source);
    for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i];
        if (token.end <= caret)
            continue;
        const previous = tokens[i - 1]?.text ?? '';
        if (RIGHT.test(previous) && DELIMITER.test(token.text))
            return token.end;
        if (LEFT.test(previous) && DELIMITER.test(token.text))
            continue;
        if (CLOSING.has(token.text) || (RIGHT.test(token.text) && !DELIMITER.test(tokens[i + 1]?.text ?? '')))
            return token.end;
    }
    return null;
}

/** Caret position just before the previous opening delimiter, or null. */
export function previousOpening(source: string, caret: number): number | null {
    const tokens = tokenize(source);
    for (let i = tokens.length - 1; i >= 0; i--) {
        const token = tokens[i];
        if (token.start >= caret)
            continue;
        if (LEFT.test(token.text))
            return token.start;
        if (OPENING_TOKENS.has(token.text)) {
            const previous = tokens[i - 1];
            const position = previous && LEFT.test(previous.text) ? previous.start : token.start;
            if (position < caret)
                return position;
        }
    }
    return null;
}

const TRIGGERS = ['sum', 'int', 'frac', 'prod', 'bigcup', 'bigcap'];
const PAIRS: Record<string, string> = {
    '(': ')',
    '[': ']',
    '\\{': '\\}',
    '\\langle': '\\rangle',
    '\\lvert': '\\rvert',
    '\\lVert': '\\rVert',
    '\\lfloor': '\\rfloor',
    '\\lceil': '\\rceil',
};
const SIZE = /^\\(?:left|right|[bB]igg?[lr]?)$/;

export const needsEnlarging = (inserted: string) => TRIGGERS.some(t => inserted.includes(t));

/**
 * Edits adding `\left` / ` \right` around pairs containing big operators, in
 * order. The closing bracket is replaced, so that a caret just before it stays
 * inside the pair (as upstream does).
 */
export function enlargeBrackets(source: string): { at: number; length: number; text: string }[] {
    const tokens = tokenize(source);
    const stack: number[] = [];
    const edits: { at: number; length: number; text: string }[] = [];
    tokens.forEach((token, i) => {
        if (PAIRS[token.text]) {
            stack.push(i);
            return;
        }
        const top = stack[stack.length - 1];
        if (top === undefined || PAIRS[tokens[top].text] !== token.text)
            return;
        stack.pop();
        const open = tokens[top];
        if (SIZE.test(tokens[top - 1]?.text ?? '') || SIZE.test(tokens[i - 1]?.text ?? ''))
            return;
        const content = source.slice(open.end, token.start);
        if (TRIGGERS.some(t => content.includes(t))) {
            edits.push(
                { at: open.start, length: 0, text: '\\left' },
                { at: open.end, length: 0, text: ' ' },
                { at: token.start, length: token.text.length, text: ` \\right${token.text}` },
            );
        }
    });
    return edits.sort((a, b) => a.at - b.at);
}
