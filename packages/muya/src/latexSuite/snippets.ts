import type { IInsert, IMathContext, IRawSnippet, ITabstop } from './types';
import { REPLACEMENT_FUNCTIONS } from './functions';
import { DEFAULT_SNIPPETS, SNIPPET_VARIABLES } from './generated';

/** Upstream `wordDelimiters` default. */
const WORD_DELIMITERS = '., +-\n\t:;!?\\/{}[]()=~$\'"|`<>*^%#@&';
// eslint-disable-next-line no-template-curly-in-string -- a LaTeX Suite variable name
const VISUAL = '${VISUAL}';

interface ISnippet extends IRawSnippet {
    regex?: RegExp;
    priority: number;
    visual: boolean;
}

function insertVariables(source: string) {
    return Object.entries(SNIPPET_VARIABLES).reduce((s, [name, value]) => s.replaceAll(name, value), source);
}

function compile(raw: IRawSnippet): ISnippet {
    const trigger = insertVariables(raw.trigger);
    const regex = raw.isRegex || raw.options.includes('r') ? new RegExp(`(?:${trigger})$`) : undefined;
    return {
        ...raw,
        trigger,
        regex,
        priority: raw.priority ?? 0,
        visual: raw.options.includes('v'),
    };
}

// Higher priority first, then longer trigger; ties keep file order (upstream sort.ts).
const sortLength = (s: ISnippet) => (s.regex ? s.regex.source.length : s.trigger.length);
export const SNIPPETS: ISnippet[] = DEFAULT_SNIPPETS.map(compile)
    .sort((a, b) => b.priority - a.priority || sortLength(b) - sortLength(a));

function runsIn(options: string, mode: IMathContext['mode']) {
    switch (mode) {
        case 'inline': return /[mn]/.test(options);
        case 'block': return /m/i.test(options);
        case 'textEnv': return options.includes('T');
        case 'text': return options.includes('t');
        default: return false;
    }
}

/** Expands `$0` and `${0:placeholder}` (same grammar as upstream). */
export function parseReplacement(source: string): IInsert {
    const pattern = /\$(\d)|\$\{(\d+):([^}]*)\}/g;
    const stops: ITabstop[] = [];
    let text = '';
    let offset = 0;
    for (const match of source.matchAll(pattern)) {
        text += source.slice(offset, match.index);
        const placeholder = match[3] ?? '';
        stops.push({ index: Number(match[1] ?? match[2]), from: text.length, to: text.length + placeholder.length });
        text += placeholder;
        offset = match.index + match[0].length;
    }
    return { text: text + source.slice(offset), stops };
}

function concatInserts(first: IInsert, literal: string, rest: IInsert): IInsert {
    const shift = first.text.length + literal.length;
    return {
        text: first.text + literal + rest.text,
        stops: [...first.stops, ...rest.stops.map(s => ({ ...s, from: s.from + shift, to: s.to + shift }))],
    };
}

export interface IMatch {
    /** Range of `line` replaced by the snippet. */
    from: number;
    to: number;
    insert: IInsert;
    /** The snippet matched only to stop others: change nothing. */
    blocked?: boolean;
    displayMath?: boolean;
}

/**
 * `line` is everything before the caret. `automatic` selects snippets expanding
 * while typing (option A) or those expanding on Tab.
 */
export function matchSnippet(line: string, after: string, context: IMathContext, automatic: boolean): IMatch | null {
    const to = line.length;
    for (const snippet of SNIPPETS) {
        const { options, regex, trigger } = snippet;
        if (snippet.visual || options.includes('A') !== automatic || !runsIn(options, context.mode))
            continue;
        if (snippet.excludedMacros?.some(name => context.macros.includes(name)))
            continue;

        let from: number;
        let captures: RegExpExecArray | null = null;
        if (regex) {
            captures = regex.exec(line);
            if (!captures)
                continue;
            from = captures.index;
        }
        else {
            if (!line.endsWith(trigger))
                continue;
            from = to - trigger.length;
        }

        if (options.includes('w')) {
            const previous = line.charAt(from - 1);
            const next = after.charAt(0);
            if (!WORD_DELIMITERS.includes(previous) || !WORD_DELIMITERS.includes(next))
                continue;
        }

        if (snippet.fn === 'displayMath')
            return { from, to, insert: { text: '', stops: [] }, displayMath: true };

        let source = snippet.replacement!;
        if (snippet.fn) {
            const result = REPLACEMENT_FUNCTIONS[snippet.fn](captures!);
            if (result === false)
                continue;
            if (result === captures![0])
                return { from, to, insert: { text: result, stops: [] }, blocked: true };
            source = result;
        }
        else if (captures) {
            source = source.replace(/\[\[(\d+)\]\]/g, (all, n) =>
                Number(n) + 1 < captures!.length ? captures![Number(n) + 1] ?? '' : all);
        }

        const insert = parseReplacement(source);
        if (context.mode === 'inline') {
            insert.text = insert.text.trimEnd();
            for (const stop of insert.stops) {
                stop.from = Math.min(stop.from, insert.text.length);
                stop.to = Math.min(stop.to, insert.text.length);
            }
        }
        return { from, to, insert };
    }
    return null;
}

/** Snippets applied to a selection when their trigger key is pressed. */
export function matchVisualSnippet(key: string, selected: string, context: IMathContext): IInsert | null {
    const snippet = SNIPPETS.find(s => s.visual && s.trigger === key && runsIn(s.options, context.mode));
    if (!snippet)
        return null;
    // The selection is literal text, so it is never scanned for tab stops.
    const [before, after] = snippet.replacement!.split(VISUAL);
    const insert = concatInserts(parseReplacement(before), selected, parseReplacement(after));
    if (!insert.stops.length)
        insert.stops.push({ index: 0, from: 0, to: insert.text.length });
    return insert;
}
