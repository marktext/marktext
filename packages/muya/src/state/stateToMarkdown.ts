import type { IBlockBoundaryContext, TBlockSeparation } from './blockBoundary';
import type {
    IAtxHeadingState,
    IBlockQuoteState,
    IBulletListState,
    ICodeBlockState,
    IDiagramState,
    IFootnoteBlockState,
    IFrontmatterState,
    IHtmlBlockState,
    IListItemState,
    IMathBlockState,
    IOrderListState,
    IParagraphState,
    ISetextHeadingState,
    ITableState,
    ITaskListItemState,
    ITaskListState,
    IThematicBreakState,
    TState,
} from './types';
/* eslint-disable no-fallthrough */
import { deepClone } from '../utils';
import { githubAlertMarker } from '../utils/githubAlerts';
import { indentationWidth, indentToTabStop, indentWithTabs, removeIndent } from '../utils/indentation';
import { continuesList, formatListMarker, minSpacesAfterMarker, parseListMarker } from '../utils/listMarker';
import logger from '../utils/logger';
import stringWidth from '../utils/stringWidth';
import { BlockBoundaryResolver } from './blockBoundary';
import { isAnyListState, isAtxHeadingState, isSetextHeadingState } from './types';

const debug = logger('export markdown: ');

function startsWithIndentedHeading(state: TState): boolean {
    return (isAtxHeadingState(state) || isSetextHeadingState(state)) && /^[ \t]/.test(state.text);
}

type TListMeta = IBulletListState['meta'] | IOrderListState['meta'] | ITaskListState['meta'];

interface IWrittenList {
    name: (IBulletListState | IOrderListState | ITaskListState)['name'];
    meta: TListMeta;
}

function wouldMergeAdjacentLists(previous: TListMeta, meta: TListMeta): boolean {
    if ('delimiter' in previous && 'delimiter' in meta) {
        return continuesList(
            { style: previous.style ?? 'decimal', delimiter: previous.delimiter },
            { value: meta.start, style: meta.style ?? 'decimal', delimiter: meta.delimiter },
            meta.sourceMarkers?.[0],
        );
    }

    return 'marker' in previous && 'marker' in meta && previous.marker === meta.marker;
}

/** Fancy lists such as `a.` or `(1)` cannot start directly below paragraph text. */
function isFancyList({ meta }: { meta: TListMeta }): boolean {
    return 'delimiter' in meta && ((meta.style ?? 'decimal') !== 'decimal' || meta.delimiter === '()');
}

function escapeText(str: string) {
    return str.replace(/(?<!\\)\|/g, '\\|');
}

export interface IExportMarkdownOptions {
    listIndentation?: number | string;
    fancyLists?: boolean;
    // Strings inserted to locate the cursor; the line layout ignores them.
    cursorMarkers?: readonly string[];
}

export default class ExportMarkdown {
    private _blockBoundary: BlockBoundaryResolver;

    // Open list metadata stack; innermost settings control nested item serialization.
    private _listType: TListMeta[];

    private _isLooseParentList: boolean;
    private _listIndentation: string;
    private _listIndentationCount: number;
    private _fancyLists: boolean;

    constructor(
        {
            listIndentation,
            fancyLists = false,
            cursorMarkers,
        }: IExportMarkdownOptions = {
            listIndentation: 1,
        },
    ) {
        this._listType = []; // 'ul' or 'ol'
        // helper to translate the first tight item in a nested list
        this._isLooseParentList = true;
        this._fancyLists = fancyLists;
        this._blockBoundary = new BlockBoundaryResolver(cursorMarkers);

        this._listIndentation = 'number';
        if (listIndentation === 'tab') {
            this._listIndentation = 'tab';
            this._listIndentationCount = 4;
        }
        else if (listIndentation === 'dfm') {
            this._listIndentation = 'dfm';
            this._listIndentationCount = 4;
        }
        else if (typeof listIndentation === 'number') {
            this._listIndentationCount = Math.min(Math.max(listIndentation, 1), 4);
        }
        else {
            this._listIndentationCount = 1;
        }
    }

    generate(states: TState[]) {
        this._blockBoundary.reset();
        return this._convertStatesToMarkdown(states);
    }

    private _convertStatesToMarkdown(
        states: TState[],
        indent = '',
        listIndent = '',
        isTightItem = false,
    ): string {
        const result: string[] = [];
        // helper for CommonMark 264
        let previousList: IWrittenList | undefined;
        let previousState: TState | undefined;

        for (const [index, originalState] of states.entries()) {
            let state = originalState;
            if (
                state.name !== 'order-list'
                && state.name !== 'bullet-list'
                && state.name !== 'task-list'
            ) {
                previousList = undefined;
            }

            if (isAnyListState(state)) {
                const listNeedsSeparator = this._listNeedsParagraphSeparator(state);
                const needsParagraphSeparator = previousState?.name === 'paragraph'
                    && this._blockBoundary.textOf(previousState).trim() !== '' && listNeedsSeparator;
                const listInterruptsParagraph = !listNeedsSeparator && !isFancyList(state);
                const keepsAdjacent = state.blankLinesBefore === 0 && previousState !== undefined
                    && this._blockBoundary.resolve(previousState, state, { tightListItem: false, listInterruptsParagraph }) === 'adjacent';
                const followsTightList = previousState !== undefined
                    && isAnyListState(previousState)
                    && !previousState.meta.loose
                    && !state.meta.loose;
                previousList = this._serializeListBlock(
                    state,
                    result,
                    indent,
                    listIndent,
                    previousList,
                    needsParagraphSeparator,
                    followsTightList,
                    keepsAdjacent,
                );
            }
            else if (state.name === 'list-item' || state.name === 'task-list-item') {
                this._serializeListItemBlock(state, result, indent, listIndent, previousState === undefined);
            }
            else {
                const prepared = this._prepareBlockBoundary(state, previousState, { tightListItem: isTightItem, following: states[index + 1] });
                state = prepared.state;
                this._serializeSimpleBlock(state, result, indent, prepared.separation);
            }

            previousState = state;
        }

        return result.join('');
    }

    private _prepareBlockBoundary(state: TState, previous: TState | undefined, context: IBlockBoundaryContext) {
        let separation: TBlockSeparation = previous
            ? this._blockBoundary.resolve(previous, state, context)
            : 'adjacent';
        if (separation === 'rewrite-required' && state.name === 'code-block') {
            // Blank lines remain part of indented code. Fence the next
            // block on output to keep two code blocks without mutating state.
            state = { ...state, meta: { ...state.meta, type: 'fenced' } };
            separation = context.tightListItem ? 'adjacent' : 'blank-line';
        }
        return { state, separation };
    }

    private _serializeSimpleBlock(
        state: TState,
        result: string[],
        indent: string,
        separation: TBlockSeparation,
    ) {
        if (state.name !== 'frontmatter' && separation !== 'adjacent')
            this._insertLineBreak(result, indent, state.blankLinesBefore);

        switch (state.name) {
            case 'frontmatter':
                result.push(this._serializeFrontMatter(state));
                break;

            case 'paragraph':

            case 'thematic-break':
                result.push(this._serializeTextParagraph(state, indent));
                break;

            case 'atx-heading':
                result.push(this._serializeAtxHeading(state, indent));
                break;

            case 'setext-heading':
                result.push(this._serializeSetextHeading(state, indent));
                break;

            case 'code-block':
                result.push(this._serializeCodeBlock(state, indent));
                break;

            case 'html-block':
                result.push(this._serializeHtmlBlock(state, indent));
                break;

            case 'math-block':
                result.push(this._serializeMathBlock(state, indent));
                break;

            case 'diagram':
                result.push(this._serializeDiagramBlock(state, indent));
                break;

            case 'github-alert': {
                const prefix = `${indent}> `;
                const body = this._convertStatesToMarkdown(state.children, prefix);
                result.push(`${prefix}${githubAlertMarker(state.meta)}\n${state.meta.blankLineAfterMarker && body.trim() ? `${prefix}\n` : ''}${body}`);
                break;
            }

            case 'block-quote':
                result.push(this._serializeBlockquote(state, indent));
                break;

            case 'table':
                result.push(this._serializeTable(state, indent));
                break;

            case 'footnote':
                result.push(this._serializeFootnote(state, indent));
                break;

            default: {
                debug.warn(
                    'convertStatesToMarkdown: Unknown state type:',
                    state.name,
                );
                break;
            }
        }
    }

    private _serializeListBlock(
        state: Extract<TState, IOrderListState | IBulletListState | ITaskListState>,
        result: string[],
        indent: string,
        listIndent: string,
        previousList: IWrittenList | undefined,
        needsParagraphSeparator = false,
        followsTightList = false,
        keepsAdjacent = false,
    ): IWrittenList {
        let insertNewLine = (this._isLooseParentList && !keepsAdjacent) || needsParagraphSeparator;
        this._isLooseParentList = true;
        const meta = deepClone(state.meta);
        if (state.name !== 'bullet-list' && 'sourceMarkers' in meta && !this._shouldPreserveOrderMarkers(state))
            delete meta.sourceMarkers;

        const wouldMergeLists = previousList !== undefined && wouldMergeAdjacentLists(previousList.meta, meta);

        if (previousList && !wouldMergeLists)
            insertNewLine = false;

        // Adjacent tight lists with the same marker are one markdown list (the
        // parser splits it where items switch between plain and task), so a
        // blank line would only make that list loose on the next parse.
        if (wouldMergeLists && followsTightList)
            insertNewLine = false;

        const needsListSeparator = this._fancyLists && wouldMergeLists
            && previousList?.name === state.name && 'delimiter' in meta;
        // Blank lines cannot preserve independent lists whose markers would merge
        // on reparse. See https://pandoc.org/MANUAL.html#ending-a-list.
        if (needsListSeparator) {
            this._insertLineBreak(result, indent);
            result.push(`${indent}<!-- -->\n`);
            insertNewLine = true;
        }

        if (insertNewLine)
            this._insertLineBreak(result, indent, state.blankLinesBefore);

        this._listType.push(meta);
        result.push(this._serializeList(state, indent, listIndent));
        this._listType.pop();

        return { name: state.name, meta };
    }

    // Source markers only hold while the list keeps the items it was parsed
    // with: an insert, delete or reorder breaks the per-item match, and the
    // list falls back to numbering from `start`.
    private _shouldPreserveOrderMarkers(state: IOrderListState | ITaskListState) {
        const sourceMarkers = 'sourceMarkers' in state.meta
            ? state.meta.sourceMarkers
            : undefined;
        if (!sourceMarkers || sourceMarkers.length !== state.children.length)
            return false;

        return state.children.every((child, index) =>
            child.meta?.orderMarker === sourceMarkers[index],
        );
    }

    private _listNeedsParagraphSeparator(state: IOrderListState | IBulletListState | ITaskListState): boolean {
        // CommonMark §5.2 requires a blank line before empty items or non-1 decimal markers.
        if (state.name !== 'bullet-list' && 'start' in state.meta) {
            const { style = 'decimal', delimiter, start } = state.meta;
            if (style !== 'decimal' || delimiter === '()')
                return false;
            const marker = this._shouldPreserveOrderMarkers(state)
                ? state.meta.sourceMarkers?.[0]
                : undefined;
            if (marker ? !/^1[.)]$/.test(marker) : start !== 1)
                return true;
        }
        if (state.name === 'task-list')
            return false;
        const first = state.children[0]?.children[0];
        return !first || (first.name === 'paragraph' && this._blockBoundary.textOf(first).trim() === '');
    }

    private _serializeListItemBlock(
        state: IListItemState | ITaskListItemState,
        result: string[],
        indent: string,
        listIndent: string,
        firstItem: boolean,
    ) {
        const { loose } = this._listType[this._listType.length - 1];

        this._isLooseParentList = loose;
        if (loose)
            this._insertLineBreak(result, indent);

        // An item of a tight list keeps its direct children blank-line free
        // unless a pair of them genuinely needs a separator.
        result.push(this._serializeListItem(state, indent + listIndent, !loose, firstItem));
        this._isLooseParentList = true;
    }

    private _insertLineBreak(result: unknown[], indent: string, sourceBlankLines = 1) {
        if (!result.length)
            return;
        // Blank lines inside a list item should be empty, not carry the
        // item's indent as trailing whitespace. For blockquote-style indents
        // like `> ` we keep the `>` so the quote stays continuous — only
        // strip the trailing run of plain spaces.
        result.push(`${indent.replace(/ +$/, '')}\n`.repeat(Math.max(1, sourceBlankLines)));
    }

    private _serializeFrontMatter(state: IFrontmatterState) {
        let startToken;
        let endToken;
        switch (state.meta.lang) {
            case 'yaml':
                startToken = '---\n';
                endToken = '---\n';
                break;

            case 'toml':
                startToken = '+++\n';
                endToken = '+++\n';
                break;

            case 'json':
                if (state.meta.style === ';') {
                    startToken = ';;;\n';
                    endToken = ';;;\n';
                }
                else {
                    startToken = '{\n';
                    endToken = '}\n';
                }
                break;
        }

        const result = [];
        result.push(startToken);
        const { text } = state;
        const lines = text.split('\n');

        for (const line of lines)
            result.push(`${line}\n`);

        result.push(endToken);

        return result.join('');
    }

    private _serializeTextParagraph(
        state: IParagraphState | IThematicBreakState,
        indent: string,
    ) {
        const { text } = state;
        const lines = text.split('\n');

        return `${lines.map(line => `${indent}${line}`).join('\n')}\n`;
    }

    private _serializeAtxHeading(state: IAtxHeadingState, indent: string) {
        return `${indent}${state.text}\n`;
    }

    private _serializeSetextHeading(state: ISetextHeadingState, indent: string) {
        const { text, syntax } = state;
        const lines = text.split('\n');

        return (
            `${lines.map(line => `${indent}${line}`).join('\n')
            }\n${indent}${syntax.underline}\n`
        );
    }

    private _serializeCodeBlock(state: ICodeBlockState, indent: string) {
        const result = [];
        const { text, meta } = state;
        const textList = text.split('\n');
        const { type, lang } = meta;

        if (type === 'fenced') {
            // A backtick fence's info string may not contain a backtick
            // (CommonMark §4.5), so fall back to a tilde fence rather than emit
            // markdown that would not read back as a code block.
            const fenceChar: '`' | '~'
                = meta.fenceChar === '~' || lang.includes('`') ? '~' : '`';
            const fence = fenceChar.repeat(
                this._codeFenceLength(text, meta.fenceLength, fenceChar),
            );
            result.push(`${indent}${lang ? `${fence}${lang}\n` : `${fence}\n`}`);
            textList.forEach((text) => {
                result.push(`${indent}${text}\n`);
            });
            result.push(`${indent}${fence}\n`);
        }
        else {
            textList.forEach((text) => {
                result.push(`${indent}    ${text}\n`);
            });
        }

        return result.join('');
    }

    // The opening fence must be longer than any interior line made only of the
    // same fence character (else that line closes the block early), at least as
    // long as the original fence, and never shorter than the markdown minimum
    // of 3.
    private _codeFenceLength(text: string, stored: number | undefined, fenceChar: '`' | '~'): number {
        const fenceRun = fenceChar === '`' ? /^`+$/ : /^~+$/;
        let longestInterior = 0;
        for (const line of text.split('\n')) {
            const trimmed = line.trim();
            if (fenceRun.test(trimmed))
                longestInterior = Math.max(longestInterior, trimmed.length);
        }

        return Math.max(3, stored ?? 3, longestInterior + 1);
    }

    private _serializeHtmlBlock(state: IHtmlBlockState, indent: string) {
        const result = [];
        const { text } = state;
        const lines = text.split('\n');

        for (const line of lines)
            result.push(`${indent}${line}\n`);

        return result.join('');
    }

    private _serializeMathBlock(state: IMathBlockState, indent: string) {
        const result = [];
        const {
            text,
            meta: { mathStyle },
        } = state;
        const lines = text.split('\n');
        result.push(indent + (mathStyle === '' ? '$$\n' : '```math\n'));

        for (const line of lines)
            result.push(`${indent}${line}\n`);

        result.push(indent + (mathStyle === '' ? '$$\n' : '```\n'));

        return result.join('');
    }

    private _serializeDiagramBlock(state: IDiagramState, indent: string) {
        const result = [];
        const {
            text,
            meta: { type },
        } = state;
        const lines = text.split('\n');
        result.push(`${indent}\`\`\`${type}\n`);

        for (const line of lines)
            result.push(`${indent}${line}\n`);

        result.push(`${indent}\`\`\`\n`);

        return result.join('');
    }

    private _serializeBlockquote(state: IBlockQuoteState, indent: string) {
        const { children, meta } = state;

        if (meta?.style === 'fenced') {
            const inner = this._convertStatesToMarkdown(children, indent);
            return `${indent}>>>\n${inner}${indent}>>>\n`;
        }

        const newIndent = `${indent}> `;
        return this._convertStatesToMarkdown(children, newIndent);
    }

    private _serializeFootnote(state: IFootnoteBlockState, indent: string) {
        // Prefix the first line with [^id]: and indent continuation blocks by four spaces.
        const { meta, children } = state;
        const innerIndent = `${indent}    `;
        const inner = this._convertStatesToMarkdown(children, innerIndent);
        const prefix = `${indent}[^${meta.identifier}]: `;
        // Strip the inner indent off the first non-empty line so the prefix
        // sits flush, leaving subsequent lines at the four-space indent.
        const stripped = inner.replace(innerIndent, '');
        return `${prefix}${stripped}`;
    }

    private _serializeTable(state: ITableState, indent: string) {
        const result: string[] = [];
        const row = state.children.length;
        const tableData = [];

        for (const rowState of state.children) {
            tableData.push(
                rowState.children.map(cell => escapeText(cell.text.replace(/^[ \t]+|(?<![ \t])[ \t]+$/g, ''))),
            );
        }

        const columnWidth = state.children[0].children.map(th => ({
            width: 5,
            align: th.meta.align,
        }));

        let i;
        let j;

        for (i = 0; i < row; i++) {
            const cells = Math.min(tableData[i].length, columnWidth.length);
            for (j = 0; j < cells; j++) {
                columnWidth[j].width = Math.max(
                    columnWidth[j].width,
                    stringWidth(tableData[i][j]) + 2,
                ); // add 2, because have two space around text
            }
        }

        tableData.forEach((r, i) => {
            const rs
                = `${indent
                }|${
                    r
                        .slice(0, columnWidth.length)
                        .map((cell, j) => {
                            // Pad by visual column width, not code-unit length,
                            // so combining marks and wide characters stay
                            // aligned (#1983). One leading space + cell + fill.
                            const fill = columnWidth[j].width - 1 - stringWidth(cell);

                            return ` ${cell}${' '.repeat(Math.max(fill, 0))}`;
                        })
                        .join('|')
                }|`;
            result.push(rs);
            if (i === 0) {
                const cutOff
                    = `${indent
                    }|${
                        columnWidth
                            .map(({ width, align }) => {
                                let raw = '-'.repeat(width - 2);
                                switch (align) {
                                    case 'left':
                                        raw = `:${raw} `;
                                        break;

                                    case 'center':
                                        raw = `:${raw}:`;
                                        break;

                                    case 'right':
                                        raw = ` ${raw}:`;
                                        break;
                                    default:
                                        raw = ` ${raw} `;
                                        break;
                                }

                                return raw;
                            })
                            .join('|')
                    }|`;
                result.push(cutOff);
            }
        });

        return `${result.join('\n')}\n`;
    }

    private _serializeList(
        state: IBulletListState | IOrderListState | ITaskListState,
        indent: string,
        listIndent: string,
    ) {
        const { children } = state;

        return this._convertStatesToMarkdown(children, indent, listIndent);
    }

    private _serializeListItem(
        state: IListItemState | ITaskListItemState,
        indent: string,
        isTightItem: boolean,
        firstItem: boolean,
    ) {
        const listInfo = this._listType[this._listType.length - 1];
        const marker = 'marker' in listInfo ? listInfo.marker : undefined;
        const isUnorderedList = !!marker;
        const { children, name } = state;
        let itemMarker;

        if (isUnorderedList) {
            itemMarker = marker ? `${marker} ` : '- ';
        }
        else if ('start' in listInfo) {
            const firstText = name === 'list-item' && children[0]?.name === 'paragraph' ? children[0].text : '';
            itemMarker = this._orderedItemMarker(listInfo, firstText, firstItem);
        }
        else {
            itemMarker = '- ';
        }

        const layout = this._listItemIndent(indent, itemMarker);
        indent = layout.indent;
        const { newIndent, container, contentColumn } = layout;

        // Additional nesting indentation beyond the parent item’s content column;
        // CommonMark already permits nesting at that column.
        let listIndent = '';
        const { _listIndentation: listIndentation } = this;
        if (listIndentation === 'dfm')
            listIndent = ' '.repeat(Math.max(0, 4 - itemMarker.length));
        else if (listIndentation === 'number')
            listIndent = ' '.repeat(this._listIndentationCount - 1);

        if (name === 'task-list-item')
            itemMarker += state.meta.checked ? '[x] ' : '[ ] ';

        if (!children.length)
            return `${indent}${itemMarker}\n`;

        const content = this._convertStatesToMarkdown(children, newIndent, listIndent, isTightItem);
        // Joining an indented heading would widen the item's continuation column.
        if (startsWithIndentedHeading(children[0]))
            return `${indent}${itemMarker.trimEnd()}\n${content}`;

        const firstContent = content.startsWith(newIndent)
            ? content.slice(newIndent.length)
            : removeIndent(content.slice(container.length), contentColumn, indentationWidth(container));
        return `${indent}${itemMarker}${firstContent}`;
    }

    // The next item's marker with the spaces after it; advances the list's count.
    private _orderedItemMarker(listInfo: Extract<TListMeta, { start: number }>, firstText: string, firstItem: boolean): string {
        const style = listInfo.style ?? 'decimal';
        const preservedMarker = listInfo.sourceMarkers?.shift();
        // NOTE: GitHub and Bitbucket limit the list count to 99 but this is nowhere defined.
        //  We limit the number to 99 for Daring Fireball Markdown to prevent indentation issues.
        let n = listInfo.start++;
        if (style === 'decimal' && ((this._listIndentation === 'dfm' && n > 99) || n > 999999999))
            n = 1;
        const orderMarker = (preservedMarker && parseListMarker(preservedMarker, style))
            || { value: n, style, delimiter: listInfo.delimiter };

        return `${preservedMarker || formatListMarker(orderMarker, firstItem ? 'first' : 'continuation')}${' '.repeat(minSpacesAfterMarker(orderMarker, firstText))}`;
    }

    private _listItemIndent(indent: string, itemMarker: string) {
        const quoteEnd = indent.lastIndexOf('>');
        const container = quoteEnd < 0 ? '' : `${indent.slice(0, quoteEnd + 1)} `;
        const startColumn = indentationWidth(container);
        if (this._listIndentation === 'tab') {
            const prefix = indent.slice(container.length);
            // Marked restarts tab columns after each "> "; satisfy that origin too.
            const quotePadding = container && prefix ? Math.max(0, 2 - startColumn % 4) : 0;
            indent = container + (container
                ? indentWithTabs(indentationWidth(prefix, startColumn) + quotePadding, startColumn)
                : indentToTabStop(prefix));
        }
        const contentColumn = indentationWidth(indent + itemMarker) - startColumn;
        const newIndent = this._listIndentation === 'tab'
            ? container + indentWithTabs(contentColumn, startColumn)
            : indent + ' '.repeat(itemMarker.length);
        return { indent, newIndent, container, contentColumn };
    }
}
