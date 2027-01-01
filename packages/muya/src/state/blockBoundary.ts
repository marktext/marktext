import type { IHtmlBlockBoundary } from '../utils/marked/htmlBlockBoundary';
import type { IParagraphBoundary } from '../utils/marked/paragraphBoundary';
import type { IMathBlockState, TState } from './types';
import { getHtmlBlockBoundary } from '../utils/marked/htmlBlockBoundary';
import { getParagraphBoundary } from '../utils/marked/paragraphBoundary';
import { isAnyListState } from './types';

export type TBlockSeparation = 'adjacent' | 'blank-line' | 'rewrite-required';

export interface IBlockBoundaryContext {
    tightListItem: boolean;
    // Whether `next` is a list that can start directly below paragraph text.
    listInterruptsParagraph?: boolean;
    // The block below `next`.
    following?: TState;
}

// These spellings end their block without consuming the next line.
const SELF_TERMINATING_BLOCKS = new Set<TState['name']>([
    'atx-heading',
    'setext-heading',
    'thematic-break',
    'code-block',
    'math-block',
    'diagram',
]);

const SETEXT_UNDERLINE_REG = /^ {0,3}(?:=+|-+)[ \t]*$/m;

// Whether text above could read on through this block to a Setext underline.
// Blocks that would need a look at the one below them count as if it could.
function canReachUnderline(state: TState, text: string): boolean {
    switch (state.name) {
        case 'atx-heading':
        case 'block-quote':
        case 'diagram':
        case 'table':
        case 'task-list':
            return false;

        case 'code-block':
            return state.meta.type !== 'fenced';

        case 'bullet-list': {
            const first = state.children[0]?.children[0];
            return first === undefined || (first.name === 'paragraph' && first.text.trim() === '');
        }

        case 'paragraph':
            return SETEXT_UNDERLINE_REG.test(text);

        default:
            return true;
    }
}

// A plain paragraph can lazily continue a quote. Only an interrupting block
// written outside its `>` prefix reliably ends that quote. Lists and table rows
// end the same way.
function canContinueLazily(previous: TState, next: TState): boolean {
    return (previous.name === 'block-quote' && next.name !== 'block-quote')
        || previous.name === 'table'
        || isAnyListState(previous);
}

/**
 * Choose a separator without changing block meaning. A blank line can change
 * list tightness, and cannot separate two indented code blocks at all.
 */
export class BlockBoundaryResolver {
    private _htmlBoundaries = new Map<string, IHtmlBlockBoundary>();
    private _paragraphBoundaries = new Map<string, IParagraphBoundary>();

    /** `cursorMarkers` are inserted strings that must not affect how blocks are separated. */
    constructor(private _cursorMarkers: readonly string[] = []) {}

    reset() {
        this._htmlBoundaries.clear();
        this._paragraphBoundaries.clear();
    }

    /** The text of a block without cursor markers. */
    textOf(state: { text: string }): string {
        return this._cursorMarkers.reduce((text, marker) => text.replace(marker, ''), state.text);
    }

    resolve(previous: TState, next: TState, context: IBlockBoundaryContext): TBlockSeparation {
        if (previous.name === 'code-block' && previous.meta.type === 'indented'
            && next.name === 'code-block' && next.meta.type === 'indented') {
            return 'rewrite-required';
        }

        const prefersAdjacent = context.tightListItem || next.blankLinesBefore === 0;
        if (!prefersAdjacent || next.name === 'github-alert')
            return 'blank-line';

        if (SELF_TERMINATING_BLOCKS.has(previous.name))
            return 'adjacent';

        if (previous.name === 'html-block') {
            return this._htmlBoundary(this.textOf(previous)).endsWithoutBlankLine
                ? 'adjacent'
                : 'blank-line';
        }

        if (previous.name === 'paragraph') {
            const canTouch = context.tightListItem
                ? this._interruptsParagraph(next, context)
                : this._followsParagraph(this.textOf(previous), next, context);
            return canTouch ? 'adjacent' : 'blank-line';
        }

        if (canContinueLazily(previous, next))
            return this._interruptsParagraph(next, context, false) ? 'adjacent' : 'blank-line';

        // A definition at the start of a line ends the note above it.
        if (previous.name === 'footnote' && next.name === 'footnote')
            return 'adjacent';

        return 'blank-line';
    }

    private _followsParagraph(text: string, next: TState, context: IBlockBoundaryContext): boolean {
        const boundary = this._paragraphBoundary(text);
        if (boundary.isDefinition && next.name === 'paragraph') {
            const following = this._paragraphBoundary(this.textOf(next));
            return following.isDefinition && following.opensFootnote === boundary.opensFootnote;
        }
        if (!boundary.endsWithoutBlankLine)
            return false;
        return this._interruptsParagraph(next, context);
    }

    private _interruptsParagraph(next: TState, context: IBlockBoundaryContext, afterParagraph = true): boolean {
        switch (next.name) {
            case 'order-list':
            case 'bullet-list':
            case 'task-list':
                return context.listInterruptsParagraph === true;

            case 'atx-heading':
            case 'block-quote':
            case 'diagram':
                return true;

            case 'code-block':
                return next.meta.type === 'fenced';

            case 'thematic-break':
                // Directly below paragraph text, contiguous dashes are a
                // Setext underline instead of the intended thematic break.
                return !afterParagraph || !/^ {0,3}-+[ \t]*$/.test(this.textOf(next));

            case 'html-block':
                return this._htmlBoundary(this.textOf(next)).interruptsParagraph;

            // Only paragraph text stops at these; a list or table takes them in.
            case 'math-block':
                return afterParagraph && this._mathInterruptsParagraph(next, context);

            case 'footnote':
                return afterParagraph;

            default:
                return false;
        }
    }

    private _mathInterruptsParagraph(math: IMathBlockState, context: IBlockBoundaryContext): boolean {
        if (math.meta.mathStyle !== '')
            return true;
        // `$$` does not stop a Setext heading: with an underline further down,
        // the paragraph and the math would become its text.
        if (SETEXT_UNDERLINE_REG.test(this.textOf(math)))
            return false;
        const { following, tightListItem } = context;
        if (!following || !(tightListItem || following.blankLinesBefore === 0))
            return true;
        return !canReachUnderline(following, 'text' in following ? this.textOf(following) : '');
    }

    private _paragraphBoundary(text: string): IParagraphBoundary {
        let boundary = this._paragraphBoundaries.get(text);
        if (!boundary) {
            boundary = getParagraphBoundary(text);
            this._paragraphBoundaries.set(text, boundary);
        }
        return boundary;
    }

    private _htmlBoundary(html: string): IHtmlBlockBoundary {
        let boundary = this._htmlBoundaries.get(html);
        if (!boundary) {
            boundary = getHtmlBlockBoundary(html);
            this._htmlBoundaries.set(html, boundary);
        }
        return boundary;
    }
}
