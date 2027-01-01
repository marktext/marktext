// A citekey can contain single internal punctuation marks. Braces allow
// punctuation at the end, consecutive punctuation and URL-shaped keys.
const part = /[[\]]|(?<![\p{L}\p{N}_@/\\])-?@(?:\{[^{}\s]+\}|[\p{L}\p{N}_]+(?:[:.#$%&+?<>~/-][\p{L}\p{N}_]+)*)/gu;
const crossReference = /^-?@(?:fig|tbl|eq|sec|lst|thm|lem|cor|prp|cnj|def|exm|exr|sol|rem|alg|vid|nte|tip|wrn|imp|cau)-/;

export interface ICitationRange {
    start: number;
    end: number;
}

/** Scan plain text only. Links, code and math belong to the host parser. */
export function citationRanges(text: string): ICitationRange[] {
    const ranges: ICitationRange[] = [];
    if (!text.includes('@'))
        return ranges;

    let bracket = -1;
    let hasKey = false;
    let excluded = false;
    for (const match of text.matchAll(part)) {
        const [value] = match;
        const start = match.index;
        const end = start + value.length;
        if (value === '[') {
            bracket = start;
            hasKey = false;
            excluded = text[start - 1] === '\\' || text[start - 1] === '!';
        }
        else if (value === ']') {
            if (bracket >= 0 && hasKey && !excluded && text[end] !== '[' && text[end] !== '(')
                ranges.push({ start: bracket, end });
            bracket = -1;
        }
        else if (crossReference.test(value)) {
            excluded = true;
        }
        else if (bracket >= 0) {
            hasKey = true;
        }
        else {
            const locator = /^[ \t]+\[[^[\]@\n]+\](?![[(])/.exec(text.slice(end));
            ranges.push({ start, end: end + (locator?.[0].length ?? 0) });
        }
    }
    return ranges;
}
