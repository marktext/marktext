import { beginRules } from '../inline/parser/rules';

/** The inline Markdown body, without ATX markers or their surrounding whitespace. */
export function atxHeadingBody(text: string): string {
    const { start, end } = atxHeadingBodyRange(text);
    return text.slice(start, end);
}

export function atxHeadingPrefixLength(text: string): number {
    return beginRules.header.exec(text)?.[0].length ?? 0;
}

export function atxHeadingBodyRange(text: string) {
    const start = atxHeadingPrefixLength(text);
    if (!start)
        return { start, end: text.length };

    const skipPadding = (offset: number) => {
        while (offset > start && (text[offset - 1] === ' ' || text[offset - 1] === '\t'))
            offset--;
        return offset;
    };
    let end = skipPadding(text.length);
    let hashes = end;
    while (hashes > start && text[hashes - 1] === '#')
        hashes--;
    if (hashes < end && (text[hashes - 1] === ' ' || text[hashes - 1] === '\t'))
        end = skipPadding(hashes);
    return { start, end };
}

// Structural splits keep trailing heading syntax out of the new paragraph.
export function splitAtxHeading(text: string, start: number, end: number) {
    const { start: bodyStart, end: bodyEnd } = atxHeadingBodyRange(text);
    const inBody = start >= bodyStart && end <= bodyEnd;
    return {
        head: text.slice(0, start),
        tail: text.slice(end, inBody ? bodyEnd : undefined),
        suffix: inBody ? text.slice(bodyEnd) : '',
    };
}

export function changeAtxHeadingLevel(text: string, level: number): string {
    const opening = beginRules.header.exec(text)?.[0];
    if (opening === undefined)
        return `${'#'.repeat(level)} ${text}`;
    const start = opening.indexOf('#');
    const length = opening.trim().length;
    return text.slice(0, start) + '#'.repeat(level) + text.slice(start + length);
}
