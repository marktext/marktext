import type Content from '../block/base/content';
import type { IReadingSpan } from '../inline/readingText';
import type { IMatch, ISearchOption } from './types';
import { matchString } from '../utils/search';

function paragraphAnchors(query: string, atStart: boolean, atEnd: boolean): string {
    if (atStart && atEnd)
        return query;
    // Images and formulas split a paragraph into separate regex inputs. Without
    // a guard, ^beta could match after the formula in A$x$beta. Requiring a
    // neighbor inside the run preserves anchors at real line breaks in multiline mode.
    return query.replace(/\\[\s\S]|\[(?:\\[\s\S]|[^\]\\])*\]?|[$^]/g, (token) => {
        if (token === '^' && !atStart)
            return '(?<=[\\s\\S])^';
        if (token === '$' && !atEnd)
            return '(?=[\\s\\S])$';
        return token;
    });
}

export function matchBlock(block: Content, query: string, options: ISearchOption, readOnly: boolean): IMatch[] {
    if (!readOnly) {
        return matchString(block.text, query, options).map(({ index, match, subMatches }) => ({
            block,
            start: index,
            end: index + match.length,
            match,
            subMatches,
        }));
    }

    const matches: IMatch[] = [];
    const spans = block.getReadingSpans();
    let start = 0;
    for (let i = 0; i <= spans.length; i++) {
        if (i < spans.length && !spans[i].object)
            continue;
        if (start < i) {
            const pattern = options.isRegexp ? paragraphAnchors(query, start === 0, i === spans.length) : query;
            for (const match of matchReadingRun(block, pattern, options, spans.slice(start, i)))
                matches.push(match);
        }
        start = i + 1;
    }
    return matches;
}

function matchReadingRun(block: Content, query: string, options: ISearchOption, spans: readonly IReadingSpan[]): IMatch[] {
    const text = spans.map(span => span.text).join('');
    let cursor = 0;
    let offset = 0;
    // Matches arrive in order. At a hidden delimiter the two endpoints belong to different spans.
    function sourceOffset(position: number, end: boolean): number {
        const character = end ? position - 1 : position;
        while (character >= offset + spans[cursor].text.length) {
            offset += spans[cursor].text.length;
            cursor++;
        }
        const span = spans[cursor];
        if (span.end - span.start === span.text.length)
            return span.start + position - offset;
        return end ? span.end : span.start;
    }

    const matches: IMatch[] = [];
    for (const { index, match, subMatches } of matchString(text, query, options)) {
        if (!match.length)
            continue;
        const start = sourceOffset(index, false);
        const end = sourceOffset(index + match.length, true);
        const previous = matches.at(-1);
        // A decoded entity can have multiple matches that share a single highlightable range.
        if (previous?.start === start && previous.end === end)
            continue;
        matches.push({ block, start, end, match, subMatches });
    }
    return matches;
}
