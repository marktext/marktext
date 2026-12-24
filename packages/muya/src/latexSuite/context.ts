import type { IMathContext } from './types';

export interface IMathDelimiterOptions {
    texMathDollars: boolean;
    texMathGfm: boolean;
    texMathSingleBackslash: boolean;
    texMathDoubleBackslash: boolean;
}

interface ISpan { start: number; end: number; outerEnd: number; display: boolean }

/** Index of the next unescaped `token` at or after `from`, or -1. */
function findClosing(text: string, token: string, from: number): number {
    for (let i = from; i < text.length; i++) {
        if (text.startsWith(token, i))
            return i;
        if (text[i] === '\\')
            i++;
    }
    return -1;
}

// Deliberately more lenient than the renderer: a formula being typed (`$|$`,
// `$x |$`) must already count as math.
function spanAt(text: string, i: number, caret: number, options: IMathDelimiterOptions): ISpan | number {
    const delimited = (open: string, close: string, display: boolean): ISpan | number => {
        const end = findClosing(text, close, i + open.length);
        return end < 0 ? i + open.length : { start: i + open.length, end, outerEnd: end + close.length, display };
    };

    if (text[i] === '\\') {
        if (options.texMathDoubleBackslash && text.startsWith('\\\\(', i))
            return delimited('\\\\(', '\\\\)', false);
        if (options.texMathSingleBackslash && text.startsWith('\\(', i))
            return delimited('\\(', '\\)', false);
        return i + 2;
    }

    if (text[i] === '`') {
        const run = /^`+/.exec(text.slice(i))![0];
        const close = text.indexOf(run, i + run.length);
        return close < 0 ? i + run.length : close + run.length;
    }

    if (text[i] !== '$')
        return i + 1;
    if (options.texMathGfm && text[i + 1] === '`')
        return delimited('$`', '`$', false);
    if (!options.texMathDollars)
        return i + 1;

    if (text[i + 1] === '$') {
        // `$|$`: the pair inserted by auto-pairing, still an empty inline formula.
        if (caret === i + 1)
            return { start: caret, end: caret, outerEnd: i + 2, display: false };
        return delimited('$$', '$$', true);
    }

    const end = findClosing(text, '$', i + 1);
    const caretInside = caret > i && caret <= end;
    // `$HOME and $PATH`: a dollar after a space and before a word opens something else.
    const opensWord = end > 0 && /\s/.test(text[end - 1]) && /[\p{L}\p{N}_{]/u.test(text[end + 1] ?? '');
    if (
        end < 0
        || opensWord
        || /\d/.test(text[end + 1] ?? '')
        || (!caretInside && (/\s/.test(text[i + 1]) || /\s/.test(text[end - 1])))
    ) {
        return i + 1;
    }
    return { start: i + 1, end, outerEnd: end + 1, display: false };
}

const TEXT_MACROS = new Set([
    'text',
    'textrm',
    'textup',
    'textit',
    'textbf',
    'textsf',
    'texttt',
    'textnormal',
    'clap',
    'textllap',
    'textrlap',
    'textclap',
    'hbox',
    'mbox',
    'fbox',
    'framebox',
]);
/** Macros whose n-th argument is text even though earlier ones are not. */
const LATE_TEXT_ARGS: Record<string, number> = { colorbox: 1, fcolorbox: 2 };
const RESTRICTED = new Set([
    'tag',
    'begin',
    'end',
    'mmlToken',
    'unicode',
    'textcolor',
    'color',
    'colorbox',
    'fcolorbox',
    'style',
    'operatorname',
]);

interface IFrame { name: string; arg: number }

/** The brace groups still open at the end of `source`, outermost first. */
export function openGroups(source: string): IFrame[] {
    const stack: IFrame[] = [];
    let last: IFrame | null = null;
    for (let i = 0; i < source.length; i++) {
        const char = source[i];
        if (char === '\\') {
            const name = /^[a-z]+\*?/i.exec(source.slice(i + 1))?.[0];
            last = name ? { name, arg: 0 } : null;
            i += name ? name.length : 1;
        }
        else if (char === '{') {
            stack.push(last ?? { name: '', arg: 0 });
            last = null;
        }
        else if (char === '}') {
            const closed = stack.pop();
            last = closed?.name ? { name: closed.name, arg: closed.arg + 1 } : null;
        }
        else if (char === '^' || char === '_') {
            last = { name: char, arg: 0 };
        }
        else if (char !== ' ') {
            last = null;
        }
    }
    return stack;
}

export function equationContext(text: string, span: ISpan, caret: number): IMathContext {
    const frames = openGroups(text.slice(span.start, caret)).reverse();
    let mode: IMathContext['mode'] = span.display ? 'block' : 'inline';
    for (const { name, arg } of frames) {
        if ((TEXT_MACROS.has(name) && arg === 0) || LATE_TEXT_ARGS[name] === arg) {
            mode = 'textEnv';
            break;
        }
        if (RESTRICTED.has(name) && arg === 0) {
            mode = 'none';
            break;
        }
    }
    return { mode, start: span.start, end: span.end, outerEnd: span.outerEnd, macros: frames.map(f => f.name) };
}

/** Context of a caret inside paragraph-like markdown text. */
export function inlineContext(text: string, caret: number, options: IMathDelimiterOptions): IMathContext {
    let i = 0;
    while (i < text.length && i < caret) {
        const result = spanAt(text, i, caret, options);
        if (typeof result === 'number') {
            // Inside an inline code span: no snippets at all.
            if (text[i] === '`' && caret < result && result - i > 1)
                return { mode: 'none', start: 0, end: 0, outerEnd: 0, macros: [] };
            i = result;
            continue;
        }
        if (caret >= result.start && caret <= result.end)
            return equationContext(text, result, caret);
        i = result.outerEnd;
    }
    return { mode: 'text', start: 0, end: text.length, outerEnd: text.length, macros: [] };
}
