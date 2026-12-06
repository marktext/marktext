import type { ListItemToken, TBlockToken } from '../utils/marked/types';
import type {
    IAtxHeadingState,
    IBulletListState,
    IListItemState,
    IOrderListState,
    ISetextHeadingState,
    ITableState,
    ITaskListItemState,
    ITaskListState,
    TState,
} from './types';
import { firstWordOfInfo, parseFenceLine } from '../utils';
import { createDiagramState, diagramTypeOfLang } from '../utils/diagram/fence';
import { toListDelimiter } from '../utils/listMarker';
import logger from '../utils/logger';
import { lexBlock } from '../utils/marked';

const debug = logger('import markdown: ');

interface IMarkdownToStateOptions {
    footnote: boolean;
    texMathDollars: boolean;
    texMathGfm: boolean;
    texMathSingleBackslash: boolean;
    texMathDoubleBackslash: boolean;
    trimUnnecessaryCodeBlockEmptyLines: boolean;
    frontMatter: boolean;
    multilineBlockquote?: boolean;
    githubAlerts?: boolean;
    fancyLists?: boolean;
};

const DEFAULT_OPTIONS = {
    footnote: false,
    texMathDollars: true,
    texMathGfm: false,
    texMathSingleBackslash: false,
    texMathDoubleBackslash: false,
    trimUnnecessaryCodeBlockEmptyLines: false,
    frontMatter: true,
    multilineBlockquote: false,
};

// Container tokens push the parent stack; synthetic block-end tokens pop it.
const CONTAINER_TOKEN_TYPES = new Set([
    'block-end',
    'blockquote',
    'githubAlert',
    'multilineBlockquote',
    'list',
    'list_item',
    'footnote',
]);

const FULL_DOC_DIR_RE = /^<div\s+dir="(rtl|ltr)"\s*>\n([\s\S]*)\n<\/div>\s*$/;
// Kept only for the `style="direction:..."` fallback in _handleLeafToken.
const BLOCK_DIR_STYLE_RE = /^<div\s+style="direction\s*:\s*(rtl|ltr)\s*"\s*>\n([\s\S]*?)\n<\/div>$/;

// Pre-processing: detect `<div dir="...">` on its own line. CommonMark type-6
// HTML blocks end at blank lines, so any blank line inside a direction wrapper
// would terminate the html-block token before </div> is reached. We extract
// direction wrappers ourselves before handing text to marked.
const DIR_OPEN_LINE_RE = /^<div\s+dir="(rtl|ltr)"\s*>$/;
// Matches any block-level div opening alone on a line (for depth tracking).
const DIV_ANY_OPEN_LINE_RE = /^<div\b[^>]*>\s*$/;
const DIV_CLOSE_LINE_RE = /^<\/div>\s*$/;

export class MarkdownToState {
    public lastDocumentDir: 'ltr' | 'rtl' | null = null;

    constructor(private _options: Partial<IMarkdownToStateOptions> = DEFAULT_OPTIONS) {}

    generate(markdown: string): TState[] {
        const docMatch = FULL_DOC_DIR_RE.exec(markdown);
        if (docMatch) {
            this.lastDocumentDir = docMatch[1] as 'ltr' | 'rtl';
            return this._convertMarkdownToState(docMatch[2]);
        }
        this.lastDocumentDir = null;
        return this._convertMarkdownToState(markdown);
    }

    private _convertMarkdownToState(markdown: string): TState[] {
        // Pre-process: extract direction blocks before the marked lexer sees the text.
        // Type-6 HTML blocks end at blank lines, so any blank line inside a
        // <div dir="...">…</div> wrapper would split the html token mid-wrapper.
        // By splitting on direction-block boundaries here we handle that correctly
        // and recursively parse the inner content through the same pipeline.
        const segments = this._splitOnDirectionBlocks(markdown);
        const states: TState[] = [];

        for (const segment of segments) {
            if (segment.type === 'direction') {
                const innerStates = this._convertMarkdownToState(segment.text);
                const isEmptyParagraph = innerStates.length === 1
                    && innerStates[0].name === 'paragraph'
                    && (innerStates[0] as { text?: string }).text === '';
                if (!isEmptyParagraph) {
                    states.push({
                        name: 'direction-block' as const,
                        meta: { dir: segment.dir },
                        children: innerStates,
                    });
                }
            }
            else {
                states.push(...this._lexMarkdownSegment(segment.text));
            }
        }

        return states.length ? states : [{ name: 'paragraph', text: '' }];
    }

    private _lexMarkdownSegment(markdown: string): TState[] {
        const {
            footnote = false,
            texMathDollars = true,
            texMathGfm = false,
            texMathSingleBackslash = false,
            texMathDoubleBackslash = false,
            trimUnnecessaryCodeBlockEmptyLines = false,
            frontMatter = true,
            multilineBlockquote = false,
            githubAlerts = false,
            fancyLists = false,
        } = this._options;

        // Synthetic block-end markers make this stream wider than the lexer output.
        const tokens: TBlockToken[] = lexBlock(markdown, {
            footnote,
            texMathDollars,
            frontMatter,
            texMathGfm,
            texMathSingleBackslash,
            texMathDoubleBackslash,
            multilineBlockquote,
            githubAlerts,
            fancyLists,
        });

        const states: TState[] = [];
        let token: TBlockToken | undefined;
        const parentList: TState[][] = [states];

        // eslint-disable-next-line no-cond-assign
        while ((token = tokens.shift())) {
            if (CONTAINER_TOKEN_TYPES.has(token.type))
                this._handleContainerToken(token, parentList, tokens);
            else
                this._handleLeafToken(token, parentList, tokens, trimUnnecessaryCodeBlockEmptyLines);
        }

        return states;
    }

    // Split markdown on direction-block boundaries before lexing. Returns an
    // array of segments: 'plain' for regular markdown and 'direction' for the
    // content inside a `<div dir="...">…</div>` wrapper. Direction blocks are
    // detected line-by-line so blank lines inside them are handled correctly
    // (the marked lexer would otherwise end the HTML block at each blank line).
    private _splitOnDirectionBlocks(markdown: string): Array<
        { type: 'plain'; text: string }
        | { type: 'direction'; dir: 'rtl' | 'ltr'; text: string }
    > {
        const lines = markdown.split('\n');
        const segments: Array<
            { type: 'plain'; text: string }
            | { type: 'direction'; dir: 'rtl' | 'ltr'; text: string }
        > = [];
        const plainLines: string[] = [];
        let i = 0;

        while (i < lines.length) {
            const openMatch = DIR_OPEN_LINE_RE.exec(lines[i]);
            if (openMatch) {
                if (plainLines.length > 0) {
                    segments.push({ type: 'plain', text: plainLines.join('\n') });
                    plainLines.splice(0, plainLines.length);
                }
                const dir = openMatch[1] as 'rtl' | 'ltr';
                i++;
                const innerLines: string[] = [];
                let depth = 1;

                while (i < lines.length && depth > 0) {
                    const line = lines[i];
                    // Track nesting depth: any block-level <div> opens a new level.
                    if (DIV_ANY_OPEN_LINE_RE.test(line)) {
                        depth++;
                    }
                    else if (DIV_CLOSE_LINE_RE.test(line)) {
                        depth--;
                        if (depth === 0) {
                            i++;
                            break;
                        }
                    }
                    innerLines.push(line);
                    i++;
                }

                segments.push({ type: 'direction', dir, text: innerLines.join('\n') });
            }
            else {
                plainLines.push(lines[i]);
                i++;
            }
        }

        if (plainLines.length > 0)
            segments.push({ type: 'plain', text: plainLines.join('\n') });

        return segments.length ? segments : [{ type: 'plain', text: markdown }];
    }

    private _handleContainerToken(
        token: TBlockToken,
        parentList: TState[][],
        tokens: TBlockToken[],
    ) {
        let state: TState;
        switch (token.type) {
            case 'block-end': {
                // Fix #1735 the blockquote maybe empty. like bellow:
                // >
                // bar
                if (
                    parentList[0].length === 0
                    && (
                        token.tokenType === 'blockquote'
                        || token.tokenType === 'multilineBlockquote'
                        || token.tokenType === 'list-item'
                    )
                ) {
                    state = {
                        name: 'paragraph' as const,
                        text: '',
                    };
                    parentList[0].push(state);
                }
                parentList.shift();
                break;
            }

            case 'githubAlert': {
                state = { name: 'github-alert', meta: token.meta, children: [] };
                parentList[0].push(state);
                parentList.unshift(state.children);
                tokens.unshift({ type: 'block-end', tokenType: 'githubAlert' });
                tokens.unshift(...token.tokens as TBlockToken[]);
                break;
            }

            case 'blockquote': {
                state = {
                    name: 'block-quote' as const,
                    children: [],
                };
                parentList[0].push(state);
                parentList.unshift(state.children);
                tokens.unshift({ type: 'block-end', tokenType: 'blockquote' });
                tokens.unshift(...(token.tokens as TBlockToken[]));
                break;
            }

            case 'multilineBlockquote': {
                state = {
                    name: 'block-quote' as const,
                    meta: { style: 'fenced' as const },
                    children: [],
                };
                parentList[0].push(state);
                parentList.unshift(state.children);
                tokens.unshift({ type: 'block-end', tokenType: 'multilineBlockquote' });
                tokens.unshift(...(token.tokens as TBlockToken[]));
                break;
            }

            case 'list': {
                state = this._buildListState(token);
                parentList[0].push(state);
                parentList.unshift(state.children);
                tokens.unshift({ type: 'block-end', tokenType: 'list' });
                tokens.unshift(...(token.items as TBlockToken[]));
                break;
            }

            case 'list_item': {
                const { listItemType, checked, orderMarker } = token;
                let itemState: IListItemState | ITaskListItemState;
                if (listItemType === 'task') {
                    itemState = {
                        name: 'task-list-item',
                        meta: {
                            checked: Boolean(checked),
                            ...(orderMarker ? { orderMarker } : {}),
                        },
                        children: [],
                    };
                }
                else {
                    itemState = {
                        name: 'list-item',
                        ...(orderMarker ? { meta: { orderMarker } } : {}),
                        children: [],
                    };
                }

                state = itemState;
                parentList[0].push(state);
                parentList.unshift(state.children);
                tokens.unshift({ type: 'block-end', tokenType: 'list-item' });
                tokens.unshift(...(token.tokens as TBlockToken[]));
                break;
            }

            case 'footnote': {
                // Footnote tokens contain nested block tokens; traverse them as container children.
                const { identifier } = token;
                state = {
                    name: 'footnote' as const,
                    meta: { identifier },
                    children: [],
                };
                parentList[0].push(state);
                parentList.unshift(state.children);
                tokens.unshift({ type: 'block-end', tokenType: 'footnote' });
                tokens.unshift(...(token.tokens as TBlockToken[]));
                break;
            }
        }
    }

    // `token` is one run of same-kind items (see compatibleTaskList).
    private _buildListState(
        token: Extract<TBlockToken, { type: 'list' }>,
    ): IOrderListState | IBulletListState | ITaskListState {
        const { listType, loose, start } = token;
        const bulletMarkerOrDelimiter = token.items[0].bulletMarkerOrDelimiter;
        const ordered = token.ordered === true;
        // Resolved by `compatibleTaskList` (list's first marker + run offset).
        const orderStart
            = typeof start === 'number' && Number.isFinite(start) ? start : 1;
        const sourceMarkers = token.items.map((item: ListItemToken) => item.orderMarker);
        const markers = sourceMarkers.every((marker): marker is string => !!marker)
            ? { sourceMarkers }
            : {};
        const delimiter = token.delimiter ?? toListDelimiter(bulletMarkerOrDelimiter);
        const style = token.style && token.style !== 'decimal' ? { style: token.style } : {};

        if (listType === 'order') {
            return {
                name: 'order-list',
                meta: {
                    loose,
                    start: orderStart,
                    delimiter,
                    ...style,
                    ...markers,
                },
                children: [],
            };
        }

        if (listType === 'task') {
            return ordered
                ? {
                        name: 'task-list',
                        meta: {
                            ordered: true,
                            loose,
                            start: orderStart,
                            delimiter,
                            ...style,
                            ...markers,
                        },
                        children: [],
                    }
                : {
                        name: 'task-list',
                        meta: { loose, marker: bulletMarkerOrDelimiter || '-' },
                        children: [],
                    };
        }

        return {
            name: 'bullet-list',
            meta: { loose, marker: bulletMarkerOrDelimiter || '-' },
            children: [],
        };
    }

    private _handleLeafToken(
        token: TBlockToken,
        parentList: TState[][],
        tokens: TBlockToken[],
        trimUnnecessaryCodeBlockEmptyLines: boolean,
    ) {
        let state: TState;
        let value: string;
        switch (token.type) {
            case 'frontmatter': {
                const { lang, style, text } = token;
                value = text.replace(/^\s+/, '').replace(/\s$/, '');

                state = {
                    name: 'frontmatter' as const,
                    meta: {
                        lang,
                        style,
                    },
                    text: value,
                };

                parentList[0].push(state);
                break;
            }

            case 'hr': {
                state = {
                    name: 'thematic-break' as const,
                    text: token.raw.replace(/\n+$/, ''),
                };

                parentList[0].push(state);
                break;
            }

            case 'heading': {
                parentList[0].push(this._buildHeadingState(token));
                break;
            }

            case 'code': {
                parentList[0].push(this._buildCodeState(token, trimUnnecessaryCodeBlockEmptyLines));
                break;
            }

            case 'table': {
                parentList[0].push(this._buildTableState(token));
                break;
            }

            case 'html': {
                const text = token.text.trim();
                const isSingleImage = /^<img[^<>]+>$/.test(text);
                if (isSingleImage) {
                    state = {
                        name: 'paragraph' as const,
                        text,
                    };
                    parentList[0].push(state);
                    break;
                }

                // BLOCK_DIR_ATTR_RE is no longer needed here: direction blocks are
                // extracted in _splitOnDirectionBlocks before lexing, so they never
                // reach this handler. Only the legacy style-attribute form remains.
                const dirMatch = BLOCK_DIR_STYLE_RE.exec(text);
                if (dirMatch) {
                    const dir = dirMatch[1] as 'ltr' | 'rtl';
                    const innerContent = dirMatch[2];
                    const innerStates = this._convertMarkdownToState(innerContent);
                    if (innerStates.length > 0 && !(innerStates.length === 1 && innerStates[0].name === 'paragraph' && (innerStates[0] as { text: string }).text === '')) {
                        parentList[0].push({
                            name: 'direction-block' as const,
                            meta: { dir },
                            children: innerStates,
                        });
                        break;
                    }
                }

                state = {
                    name: 'html-block' as const,
                    text,
                };
                parentList[0].push(state);
                break;
            }

            case 'multiplemath': {
                const text = token.text.trim();
                const { mathStyle = '' } = token;
                const state = {
                    name: 'math-block' as const,
                    text,
                    meta: { mathStyle },
                };
                parentList[0].push(state);
                break;
            }

            case 'text': {
                value = token.text;
                while (tokens[0]?.type === 'text') {
                    const next = tokens.shift() as Extract<TBlockToken, { type: 'text' }>;
                    value += `\n${next.text}`;
                }
                state = {
                    name: 'paragraph',
                    text: value,
                };
                parentList[0].push(state);
                break;
            }

            case 'paragraph': {
                value = token.text;
                state = {
                    name: 'paragraph' as const,
                    text: value,
                };
                parentList[0].push(state);
                break;
            }

            case 'space': {
                break;
            }

            case 'def': {
                // Keep reference definitions as raw paragraph text for rendering and lossless Markdown round-trips.
                state = {
                    name: 'paragraph' as const,
                    text: token.raw.replace(/\n+$/, ''),
                };
                parentList[0].push(state);
                break;
            }

            default:
                debug.warn(`Unknown type ${token.type}`);
                break;
        }
    }

    private _buildHeadingState(token: Extract<TBlockToken, { type: 'heading' }>): IAtxHeadingState | ISetextHeadingState {
        const { headingStyle, depth } = token;
        const raw = token.raw.replace(/\n+$/, '');
        if (headingStyle === 'atx') {
            return {
                name: 'atx-heading',
                meta: { level: depth },
                text: raw,
            };
        }

        const underlineStart = raw.lastIndexOf('\n');
        return {
            name: 'setext-heading',
            meta: { level: depth },
            text: raw.slice(0, underlineStart),
            syntax: { underline: raw.slice(underlineStart + 1) },
        };
    }

    private _buildTableState(token: Extract<TBlockToken, { type: 'table' }>): ITableState {
        const { header, align, rows } = token;
        const tableState: ITableState = {
            name: 'table',
            children: [],
        };

        // Store the cell text as marked emits it (with the table `\|`
        // escape already resolved to a literal `|`), so the editor shows
        // `` `|` `` rather than the escaped `` `\|` `` inside inline code
        // (#4849). `escapeText` re-adds the `\|` escape on serialization,
        // keeping the markdown round-trip intact.
        tableState.children.push({
            name: 'table.row',
            children: header.map((h, i) => ({
                name: 'table.cell' as const,
                meta: { align: align[i] || 'none' },
                text: h.text,
            })),
        });

        tableState.children.push(
            ...rows.map(row => ({
                name: 'table.row' as const,
                children: row.map((c, i) => ({
                    name: 'table.cell' as const,
                    meta: { align: align[i] || 'none' },
                    text: c.text,
                })),
            })),
        );

        return tableState;
    }

    private _buildCodeState(
        token: Extract<TBlockToken, { type: 'code' }>,
        trimUnnecessaryCodeBlockEmptyLines: boolean,
    ): TState {
        const { codeBlockStyle, text, lang: infoString = '', raw = '' } = token;
        // marked >=17 appends a trailing newline to indented code text
        // (fenced text has none); strip it so indented blocks round-trip.
        const codeText = codeBlockStyle === 'indented' ? text.replace(/\n$/, '') : text;
        // Read the opening fence itself so its character (` or ~) and
        // run length both survive the round trip (CommonMark §4.5).
        const fence = parseFenceLine(raw);
        const { fenceLength, fenceChar } = fence ?? {};
        // Preserve info-string attributes; diagram detection uses only the first word.
        const info = (infoString || '').trim();
        const lang = firstWordOfInfo(info);

        let value = codeText;
        // Fix: #1265.
        if (
            trimUnnecessaryCodeBlockEmptyLines
            && (value.endsWith('\n') || value.startsWith('\n'))
        ) {
            value = value.replace(/\n+$/, '').replace(/^\n+/, '');
        }

        const diagramType = diagramTypeOfLang(lang);
        if (diagramType)
            return createDiagramState(diagramType, value);

        // walkTokens adds 'fenced', which marked's declared codeBlockStyle type omits.
        const isFenced = (codeBlockStyle as 'indented' | 'fenced' | undefined) === 'fenced';
        return {
            name: 'code-block' as const,
            meta: {
                type: isFenced ? 'fenced' : 'indented',
                lang: info,
                ...(isFenced && fenceLength && fenceLength > 3 ? { fenceLength } : {}),
                ...(isFenced ? { fenceChar: fenceChar ?? '`' } : {}),
            },
            text: value,
        };
    }
}
