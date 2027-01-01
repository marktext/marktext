/* eslint-disable no-fallthrough */
import type {
    CodeEmojiMathToken,
    TextToken,
    Token,
} from '../../inline/model/types';
import type { IContentCursor, IRenderCursor } from '../../selection/types';
import type { IBulletListState, IListItemState, IOrderListState, IParagraphState, ITaskListState } from '../../state/types';
import type { Nullable } from '../../types';
import type { ColorFormatType, IColorStyle } from '../../utils/colorSpan';
import type { IImageInfo } from '../../utils/image';
import type { IListMarker } from '../../utils/listMarker';
import type AtxHeading from '../commonMark/atxHeading';
import type BulletList from '../commonMark/bulletList';
import type OrderList from '../commonMark/orderList';
import type SetextHeading from '../commonMark/setextHeading';
import type Parent from './parent';
import type TreeNode from './treeNode';
import Content from '../../block/base/content';
import { ScrollPage } from '../../block/scrollPage';
import {
    CLASS_NAMES,
    EVENT_KEYS,
    FORMAT_MARKER_MAP,
    FORMAT_TAG_MAP,
    FORMAT_TYPES,
    PARAGRAPH_STATE,
    THEMATIC_BREAK_STATE,
} from '../../config';
import { tokenEvents } from '../../inline/model/traversal';
import { parseInline } from '../../inline/parser/lexer';
import { generator, SourceGenerationMode } from '../../inline/serialization';
import Selection, { getCursorReference } from '../../selection';
import { getTextContent, isInlinePreview, nodeAfterCaret } from '../../selection/dom';
import { contentPath } from '../../selection/state';
import { SelectionType } from '../../selection/types';
import { isListItemState } from '../../state/types';
import { conflict, escapeHTML, firstGraphemeLength, isHTMLElement, isKeyboardEvent, isMouseEvent, lastGraphemeLength } from '../../utils';
import { COLOR_SPAN_CLOSE_TAG, colorPropertyOf, colorSpanOpenTag, isColorStyleEmpty, parseColorStyle } from '../../utils/colorSpan';
import { correctImageSrc, getImageInfo, imageToMarkdown, isImageToken } from '../../utils/image';
import { minSpacesAfterMarker, parseListMarker, toListDelimiter } from '../../utils/listMarker';
import logger from '../../utils/logger';

interface IOffset {
    offset: number;
}

interface IOffsetWithDelta extends IOffset {
    delta: number;
}

const debug = logger('block.format:');

function isEmojiToken(token: Token): token is CodeEmojiMathToken {
    return token.type === 'emoji';
}

const INLINE_UPDATE_FRAGMENTS = [
    '(?:^|\n) {0,3}([*+-] {1,4})', // Bullet list
    '^(\\[[x ]\\] {1,4})', // Task list **match from beginning**
    '(?:^|\n) {0,3}(\\d{1,9}(?:\\.|\\)) {1,4})', // Order list
    '(?:^|\n) {0,3}(#{1,6})(?=[ \\t\\n]|$)', // ATX headings
    '^[\\s\\S]+?\\n {0,3}(={3,}|-{3,})(?= +|$)', // Setext headings **match from beginning**
    '(?:^|\n) {0,3}(>).+', // Block quote
    '^( {4,})', // Indent code **match from beginning**
    '(?:^|\n) {0,3}((?:\\* *\\* *\\*|- *- *-|_ *_ *_)[ *_-]*)(?=\n|$)', // Thematic break
];

const INLINE_UPDATE_REG = new RegExp(INLINE_UPDATE_FRAGMENTS.join('|'), 'i');

// Fancy-list markers (`a.`, `IV)`, `(1)`, `#.`); the decimal `1.` and `1)`
// ones are in INLINE_UPDATE_FRAGMENTS.
const FANCY_LIST_PREFIX_REG = /^ {0,3}(\((?:[A-Z\d]+|#)\)|(?:[A-Z]+|#)[.)])( {1,4})/i;

interface IFancyListPrefix {
    marker: IListMarker;
    text: string;
}

// A fancy marker opens a list only on a paragraph's first line, as pandoc
// needs a blank line before a list, and with the spaces pandoc requires so
// `B. Russell` stays text. A nested list has to start at one.
function matchFancyListPrefix(text: string, nested: boolean): IFancyListPrefix | null {
    const match = FANCY_LIST_PREFIX_REG.exec(text);
    const marker = match && parseListMarker(match[1]);
    if (!match || !marker)
        return null;
    const itemText = text.slice(match[0].length);
    if (match[2].length < minSpacesAfterMarker(marker, itemText) || (nested && marker.value !== 1))
        return null;

    return { marker, text: itemText };
}

function stripHardBreakMarker(line: string): string {
    const trimmed = line.replace(/[ \t]+$/, '');
    if (trimmed !== line)
        return trimmed;

    const backslashes = /\\*$/.exec(line)![0].length;

    return backslashes % 2 === 1 ? line.slice(0, -1) : line;
}

// Marker lengths differ for asymmetric HTML tags; offsets must account for each end.
function markeredOffset(dis: number, len: number, open: number, close: number) {
    if (dis < 0)
        return 0;
    if (dis < open)
        return -dis;
    if (dis <= len - close)
        return -open;
    if (dis <= len)
        return len - dis - open - close;
    return -open - close;
}

function linkOffset(dis: number, anchorLen: number) {
    if (dis < 1)
        return 0;
    if (dis <= 1 + anchorLen)
        return -1;
    return anchorLen - dis;
}

function imageOffset(dis: number, altLen: number) {
    if (dis < 1)
        return 0;
    if (dis < 2)
        return -1;
    if (dis <= 2 + altLen)
        return -2;
    return altLen - dis;
}

function getOffset(offset: number, token: Token) {
    const {
        range: { start, end },
        type,
    } = token;
    const dis = offset - start;
    const len = end - start;

    switch (type) {
        case 'strong':

        case 'del':

        case 'em':

        case 'inline_code':

        case 'mark':

        case 'inline_diff':

        case 'inline_math': {
            const markerLen = token.marker.length;
            return markeredOffset(dis, len, markerLen, markerLen);
        }

        case 'html_tag': {
            const { tag } = token;
            // Tags outside the fixed map (e.g. a colour `<span>`) size their
            // markers from the token itself.
            const markers = FORMAT_TAG_MAP[tag];
            return markeredOffset(
                dis,
                len,
                markers ? markers.open.length : token.openTag?.length ?? 0,
                markers ? markers.close.length : token.closeTag?.length ?? 0,
            );
        }

        case 'link':
            return linkOffset(dis, token.anchor.length);

        case 'image':
            return imageOffset(dis, token.alt.length);
    }
}

function clearFormat(token: Token, cursor: IContentCursor) {
    switch (token.type) {
        case 'strong':

        case 'del':

        case 'em':

        case 'mark': {
            const { parent, children, backlash } = token;
            const index = parent.indexOf(token);
            const replacement: Token[] = [...(children as Token[])];

            if (backlash) {
                replacement.push({
                    type: 'text',
                    raw: backlash,
                    content: backlash,
                    parent,
                    range: token.range,
                });
            }

            parent.splice(index, 1, ...replacement);

            break;
        }

        case 'link':

        case 'html_tag': {
            const { parent, children } = token;
            const index = parent.indexOf(token);
            parent.splice(index, 1, ...(children as Token[]));

            break;
        }

        case 'image': {
            const { parent, range } = token;
            const index = parent.indexOf(token);
            const newToken: TextToken = {
                type: 'text',
                raw: token.alt,
                content: token.alt, // maybe src is better?
                parent,
                range, // the range is wrong, but it will not be used.
            };

            parent.splice(index, 1, newToken);

            break;
        }

        case 'inline_math':

        case 'inline_code':

        case 'inline_diff': {
            const { parent, range } = token;
            const index = parent.indexOf(token);
            const content = token.type === 'inline_code'
                ? token.raw.slice(token.marker.length, -token.marker.length)
                : token.content;
            const newToken: TextToken = {
                type: 'text',
                raw: content,
                content,
                parent,
                range, // the range is wrong, but it will not be used.
            };

            parent.splice(index, 1, newToken);

            break;
        }
    }

    const start = cursor.start as IOffsetWithDelta;
    const end = cursor.end as IOffsetWithDelta;

    if (start) {
        const deltaStart = getOffset(start.offset, token)!;
        start.delta += deltaStart;
    }

    if (end) {
        const deltaEnd = getOffset(end.offset, token)!;
        end.delta += deltaEnd;
    }
}

function checkTokenIsInlineFormat(token: Token) {
    const { type } = token;

    if (FORMAT_TYPES.includes(type))
        return true;

    if (type === 'html_tag')
        return /^(?:u|sub|sup|mark)$/i.test(token.tag) || isColorSpanToken(token);

    return false;
}

function isColorSpanToken(token: Token): boolean {
    if (token.type !== 'html_tag' || token.tag.toLowerCase() !== 'span')
        return false;

    return parseColorStyle(token.attrs?.style) !== null;
}

interface IColorSpan {
    openStart: number;
    contentStart: number;
    contentEnd: number;
    closeEnd: number;
    style: IColorStyle;
}

function collectColorSpans(
    tokens: Token[],
    rangeStart: number,
    rangeEnd: number,
): IColorSpan[] {
    const out: IColorSpan[] = [];
    for (const { token, exiting } of tokenEvents(tokens, token => token.range.end > rangeStart && token.range.start < rangeEnd)) {
        if (exiting || token.range.end <= rangeStart || token.range.start >= rangeEnd)
            continue;

        if (token.type === 'html_tag' && token.tag.toLowerCase() === 'span') {
            const style = parseColorStyle(token.attrs?.style);
            if (style && token.openTag && token.closeTag) {
                out.push({
                    openStart: token.range.start,
                    contentStart: token.range.start + token.openTag.length,
                    contentEnd: token.range.end - token.closeTag.length,
                    closeEnd: token.range.end,
                    style,
                });
            }
        }
    }

    return out;
}

class Format extends Content {
    static override blockName = 'format';

    protected override get autoPairType() {
        return 'format';
    }

    private _checkCursorInTokenType(
        text: string,
        offset: number,
        type: Token['type'],
        includeEnd = false,
    ): Nullable<Token> {
        const tokens = parseInline(text, {
            profile: 'inline',
            options: this.muya.options,
        });

        for (const { token, exiting } of tokenEvents(tokens, token => token.range.start <= offset && offset <= token.range.end)) {
            if (exiting)
                continue;
            if (token.range.start > offset)
                break;
            if (
                token.type === type
                && offset > token.range.start
                && (offset < token.range.end || (includeEnd && offset === token.range.end))
            ) {
                return token;
            }
        }

        return null;
    }

    private _checkNotSameToken(oldText: string, text: string) {
        const { options } = this.muya;
        const oldTokens = parseInline(oldText, {
            options,
        });
        const tokens = parseInline(text, {
            options,
        });

        const oldCache: Record<string, number> = {};
        const cache: Record<string, number> = {};

        for (const { type } of oldTokens) {
            if (oldCache[type])
                oldCache[type]++;
            else
                oldCache[type] = 1;
        }

        for (const { type } of tokens) {
            if (cache[type])
                cache[type]++;
            else
                cache[type] = 1;
        }

        if (Object.keys(oldCache).length !== Object.keys(cache).length)
            return true;

        for (const key of Object.keys(oldCache)) {
            if (!cache[key] || oldCache[key] !== cache[key])
                return true;
        }

        return false;
    }

    checkNeedRender(cursor: IRenderCursor = {
        anchor: this.selection.anchor ?? undefined,
        focus: this.selection.focus ?? undefined,
    }) {
        const { labels } = this.inlineEngine;
        const { text } = this;
        const anchor = cursor.start ?? cursor.anchor;
        const focus = cursor.end ?? cursor.focus;
        if (!anchor || !focus)
            return false;
        const offsets = [anchor.offset, focus.offset];
        const NO_NEED_TOKEN_REG = /text|soft_line_break/;

        for (const token of parseInline(text, {
            labels,
            options: this.muya.options,
        })) {
            if (NO_NEED_TOKEN_REG.test(token.type))
                continue;

            const { start, end } = token.range;
            const range: [number, number] = [Math.max(0, start - 1), Math.min(text.length, end + 1)];
            if (offsets.some(offset => conflict(range, [offset, offset])))
                return true;
        }

        return false;
    }

    override blurHandler() {
        super.blurHandler();
        const needRender = this.checkNeedRender();
        if (needRender)
            this.update();
    }

    /**
     * Update emoji text if cursor is in emoji syntax.
     * @param {string} text emoji text
     */
    setEmoji(text: string) {
        const { anchor } = this.selection;
        const editEmoji = this._checkCursorInTokenType(
            this.text,
            anchor!.offset,
            'emoji',
        );

        if (editEmoji) {
            const { start, end } = editEmoji.range;
            const oldText = this.text;
            this.text
                = `${oldText.substring(0, start)}:${text}:${oldText.substring(end)}`;
            const offset = start + text.length + 2;
            this.setCursor(offset, offset, true);
        }
    }

    replaceImage({ token }: IImageInfo, { alt = '', src = '', title = '' }) {
        const { type } = token;
        const { start, end } = token.range;
        const oldText = this.text;
        let imageText = '';
        if (type === 'image') {
            imageText = imageToMarkdown({ alt, src, title });
        }
        else if (type === 'html_tag') {
            const { attrs } = token;
            Object.assign(attrs, { alt, src, title });
            imageText = '<img ';

            for (const attr of Object.keys(attrs)) {
                let value = attrs[attr];
                if (value && attr === 'src')
                    value = correctImageSrc(value);

                imageText += `${attr}="${escapeHTML(String(value))}" `;
            }
            imageText = imageText.trim();
            imageText += ' />';
        }

        this.text
            = oldText.substring(0, start) + imageText + oldText.substring(end);

        this.update();
    }

    updateImage(
        { token }: IImageInfo,
        attrName: string,
        attrValue: string,
    ) {
        const { start, end } = token.range;
        const oldText = this.text;
        let imageText = '';
        const attrs = Object.assign({}, token.attrs);
        attrs[attrName] = attrValue;

        imageText = '<img ';

        for (const attr of Object.keys(attrs)) {
            let value = attrs[attr];
            if (value && attr === 'src')
                value = correctImageSrc(value);

            imageText += `${attr}="${escapeHTML(String(value))}" `;
        }
        imageText = imageText.trim();
        imageText += ' />';
        this.text
            = oldText.substring(0, start) + imageText + oldText.substring(end);

        this.update();

        this.selection.setSelection({
            kind: SelectionType.IMAGE,
            path: contentPath(this),
            range: {
                start,
                end: start + imageText.length,
            },
            raw: imageText,
        });
    }

    // Unlink keeps the visible anchor text rather than substituting the URL.
    unlink({ range, text }: { range: { start: number; end: number } | null; text: string }) {
        if (!range)
            return;

        const oldText = this.text;
        this.text = oldText.substring(0, range.start) + text + oldText.substring(range.end);
        this.setCursor(range.start + text.length, range.start + text.length, true);
        this.muya.eventCenter.emit('muya-link-tools', { reference: null });
    }

    deleteImage({ token }: IImageInfo) {
        const oldText = this.text;
        const { start, end } = token.range;
        this.text = oldText.substring(0, start) + oldText.substring(end);
        this.setCursor(start, start, true);
    }

    override clickHandler(event: Event): void {
        if (!isMouseEvent(event))
            return;

        // Use Element: KaTeX clicks can originate on SVG paths inside the math wrapper.
        const { target } = event;
        if (!(target instanceof Element))
            return;
        const inlineRuleRenderEle
            = target.closest<HTMLElement>(`.${CLASS_NAMES.MU_MATH_RENDER}`)
                || target.closest<HTMLElement>(`.${CLASS_NAMES.MU_RUBY_RENDER}`);

        if (inlineRuleRenderEle)
            return this._handleClickInlineRuleRender(event, inlineRuleRenderEle);

        // Keep cursor placement running after opening the footnote tool so identifiers remain editable.
        const footnoteEl = target.closest<HTMLElement>(
            `.${CLASS_NAMES.MU_INLINE_FOOTNOTE_IDENTIFIER}`,
        );
        if (footnoteEl)
            this._emitFootnoteToolEvent(footnoteEl);

        const hadFocus = this.muya.hasFocus();
        requestAnimationFrame(() => {
            // Applying the click selection would take focus back from the host.
            if (hadFocus && !this.muya.hasFocus())
                return;
            if (event.shiftKey && this.selection.anchorBlock !== this) {
                // TODO: handle select multiple paragraphs
                return;
            }

            const currentCursor = this.getCursor();

            if (!currentCursor)
                return;

            const cursor = Object.assign({}, currentCursor, {
                block: this,
            });

            const needRender = this.checkNeedRender(cursor)
                || (this.selection.anchorBlock === this && this.checkNeedRender());
            if (needRender)
                this.update(cursor);

            this.setCursor(currentCursor.anchor.offset, currentCursor.focus.offset);
        });
    }

    override arrowHandler(event: Event): void {
        if (isKeyboardEvent(event) && this._isArrowOntoInlinePreview(event)) {
            this._stepOverInlinePreview(event);
            return;
        }

        super.arrowHandler(event);
    }

    /**
     * Whether a plain ArrowRight would only cross a math/ruby preview. The
     * browser spends the key on that non-editable span without changing the
     * text offset, and the keyup repaint then puts the caret back in front of
     * it, so the caret never gets past the preview.
     */
    private _isArrowOntoInlinePreview(event: KeyboardEvent): boolean {
        if (event.key !== EVENT_KEYS.ArrowRight || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey)
            return false;

        if (this.domNode?.closest('[dir]')?.getAttribute('dir') === 'rtl')
            return false;

        const cursor = this.getCursor();
        if (!cursor || cursor.start.offset !== cursor.end.offset || cursor.start.offset === this.text.length)
            return false;

        const selection = document.getSelection();
        if (!selection?.anchorNode)
            return false;

        return isInlinePreview(nodeAfterCaret(selection.anchorNode, selection.anchorOffset, this.domNode!));
    }

    private _stepOverInlinePreview(event: KeyboardEvent): void {
        event.preventDefault();
        event.stopPropagation();

        const { offset } = this.getCursor()!.start;
        const next = offset + firstGraphemeLength(this.text.slice(offset));
        this.setCursor(next, next, true);
    }

    override keyupHandler(): void {
        if (this.isComposed)
            return;

        const {
            anchor: oldAnchor,
            focus: oldFocus,
        } = this.selection;
        const currentCursor = this.getCursor();
        if (!currentCursor)
            return;

        const { anchor, focus } = currentCursor;
        const cursor = {
            anchor,
            focus,
            block: this,
        };
        const needUpdate = this.checkNeedRender(cursor)
            || (this.selection.anchorBlock === this && this.checkNeedRender());

        if (
            anchor.offset !== oldAnchor?.offset
            || focus.offset !== oldFocus?.offset
            || needUpdate
        ) {
            if (needUpdate)
                this.update(cursor);

            this.setCursor(anchor.offset, focus.offset);
        }

        const editEmoji = this._checkCursorInTokenType(
            this.text,
            anchor.offset,
            'emoji',
        );

        if (!editEmoji) {
            this.muya.eventCenter.emit('muya-emoji-picker', {
                emojiText: '',
            });
        }
    }

    override inputHandler(event: Event): void {
        // compositionend also reaches this handler and has no inputType.
        const inputType = 'inputType' in event && typeof event.inputType === 'string'
            ? event.inputType
            : '';
        if (
            this.isComposed
            || /historyUndo|historyRedo/.test(inputType)
        ) {
            return;
        }

        const { domNode } = this;
        const { start, end } = this.getCursor()!;
        const textContent = getTextContent(domNode!, [
            CLASS_NAMES.MU_MATH_RENDER,
            CLASS_NAMES.MU_RUBY_RENDER,
        ]);
        // Also counts the caret right after the `$` that closed the formula, so
        // typing `$$x$$` does not pair that `$` into `$$x$$$`.
        const isInInlineMath = !!this._checkCursorInTokenType(
            textContent,
            start.offset,
            'inline_math',
            true,
        );
        const isInInlineCode = !!this._checkCursorInTokenType(
            textContent,
            start.offset,
            'inline_code',
        );

        let { needRender, text } = this.autoPair(
            event,
            textContent,
            start,
            end,
            isInInlineMath,
            isInInlineCode,
            'format',
        );

        if (this._checkNotSameToken(this.text, text))
            needRender = true;

        const inputData = 'data' in event && typeof event.data === 'string' ? event.data : null;
        this.muya.editor.history.markInputBoundary(inputType, inputData);

        this.text = text;

        const cursor = {
            block: this,
            anchor: {
                offset: start.offset,
            },
            focus: {
                offset: end.offset,
            },
        };

        const checkMarkedUpdate = this.checkNeedRender(cursor);

        if (checkMarkedUpdate || needRender)
            this.update(cursor);

        this.setCursor(start.offset, end.offset);
        if (
            inputType !== 'insertFromPaste'
            && inputType !== 'deleteByCut'
        ) {
            const emojiToken = this._checkCursorInTokenType(
                this.text,
                start.offset,
                'emoji',
            );
            if (emojiToken && isEmojiToken(emojiToken)) {
                const { content: emojiText } = emojiToken;
                const reference = getCursorReference();

                this.muya.eventCenter.emit('muya-emoji-picker', {
                    reference,
                    emojiText,
                    block: this,
                });
            }
        }

        this.checkInlineUpdate();
    }

    // Re-evaluate this block's type from its text (a leading `# `, `- `, `> `…
    // promotes/demotes it). Table cells never reinterpret their text as markdown.
    checkInlineUpdate(): void {
        if (this.blockName !== 'table.cell.content')
            this._convertIfNeeded();
    }

    private _convertIfNeeded() {
        const { text } = this;
        // A run of `>` with nothing else is the prefix of a GitLab `>>>` fence,
        // so hold off promoting it to a blockquote until the user types more
        // (a space, or the rest of the quote).
        const pendingFence
            = this.muya.options.multilineBlockquote && /^ {0,3}>+$/.test(text);

        const [
            match,
            bulletList,
            taskList,
            orderList,
            atxHeading,
            setextHeading,
            blockquote,
            indentedCodeBlock,
            thematicBreak,
        ] = text.match(INLINE_UPDATE_REG) || [];
        const fancyList = this._fancyListPrefix();

        switch (true) {
            case !!thematicBreak
                && new Set(thematicBreak.split('').filter(i => /\S/.test(i))).size === 1:
                this._convertToThematicBreak();
                break;

            case !!bulletList:
                this._convertToList();
                break;

            case !!orderList:
                this._convertToList();
                break;

            case !!fancyList:
                this._convertToFancyList(fancyList!);
                break;

            case !!taskList:
                this._convertToTaskList();
                break;

            case !!atxHeading:
                this._convertToAtxHeading(atxHeading);
                break;

            case !!setextHeading:
                this._convertToSetextHeading(setextHeading);
                break;

            case !!blockquote && !pendingFence:
                this._convertToBlockQuote();
                break;

            case !!indentedCodeBlock:
                this._convertToIndentedCodeBlock();
                break;

            case !match:
            default:
                this.convertToParagraph();
                break;
        }
    }

    private _convertToThematicBreak() {
        if (this.parent?.blockName === 'thematic-break')
            return;

        const { hasSelection } = this;
        const { start, end } = this.getCursor()!;
        const { text, muya } = this;
        const lines = text.split('\n');
        const preParagraphLines = [];
        let thematicLine = '';
        const postParagraphLines = [];
        let thematicLineHasPushed = false;

        for (const l of lines) {
            const THEMATIC_BREAK_REG

                = / {0,3}(?:\* *\* *\*|- *- *-|_ *_ *_)[ *\-_]*$/;
            if (THEMATIC_BREAK_REG.test(l) && !thematicLineHasPushed) {
                thematicLine = l;
                thematicLineHasPushed = true;
            }
            else if (!thematicLineHasPushed) {
                preParagraphLines.push(l);
            }
            else {
                postParagraphLines.push(l);
            }
        }

        const newNodeState = Object.assign({}, THEMATIC_BREAK_STATE, {
            text: thematicLine,
        });

        if (preParagraphLines.length) {
            const preParagraphState = Object.assign({}, PARAGRAPH_STATE, {
                text: preParagraphLines.join('\n'),
            });
            const preParagraphBlock = ScrollPage.loadBlock(
                preParagraphState.name,
            ).create(muya, preParagraphState);
            this.parent!.parent!.insertBefore(preParagraphBlock, this.parent);
        }

        if (postParagraphLines.length) {
            const postParagraphState = Object.assign({}, PARAGRAPH_STATE, {
                text: postParagraphLines.join('\n'),
            });
            const postParagraphBlock = ScrollPage.loadBlock(
                postParagraphState.name,
            ).create(muya, postParagraphState);
            this.parent!.parent!.insertAfter(postParagraphBlock, this.parent);
        }

        const thematicBlock = ScrollPage.loadBlock(newNodeState.name).create(
            muya,
            newNodeState,
        );

        this.parent!.replaceWith(thematicBlock);

        if (hasSelection) {
            const thematicBreakContent = thematicBlock.children.head;
            const preParagraphTextLength = preParagraphLines.reduce(
                (acc, i) => acc + i.length + 1,
                0,
            ); // Add one, because the `\n`
            const startOffset = Math.max(0, start.offset - preParagraphTextLength);
            const endOffset = Math.max(0, end.offset - preParagraphTextLength);

            thematicBreakContent.setCursor(startOffset, endOffset, true);
        }
    }

    private _convertToList() {
        const { text, parent, muya } = this;
        const { preferLooseListItem } = muya.options;
        // The marker must start a line: the pre-group captures whole lines up to
        // (and including) the newline before the marker, so a `*` inside e.g.
        // `**bold**` on an earlier soft-line is never mistaken for the bullet
        // marker (#2429).
        const matches = text.match(
            /^([\s\S]*\n)? {0,3}([*+-]|\d{1,9}(?:\.|\))) {1,4}([\s\S]*)$/,
        );
        const isOrdered = /\d/.test(matches![2]);

        if (matches![1]) {
            const paragraphState: IParagraphState = {
                name: 'paragraph',
                text: matches![1].trim(),
            };
            const paragraph = ScrollPage.loadBlock(paragraphState.name).create(
                muya,
                paragraphState,
            );
            parent!.parent!.insertBefore(paragraph, parent);
        }

        const children: IListItemState[] = [
            {
                name: 'list-item',
                children: [
                    {
                        name: 'paragraph',
                        text: matches![3],
                    },
                ],
            },
        ];

        const listState: IOrderListState | IBulletListState = isOrdered
            ? {
                    name: 'order-list',
                    meta: {
                        loose: preferLooseListItem,
                        delimiter: toListDelimiter(matches![2].slice(-1)),
                        start: Number(matches![2].slice(0, -1)),
                    },
                    children,
                }
            : {
                    name: 'bullet-list',
                    meta: {
                        loose: preferLooseListItem,
                        marker: matches![2],
                    },
                    children,
                };

        this._replaceParagraphWithList(listState);
    }

    private _fancyListPrefix(): IFancyListPrefix | null {
        const { parent } = this;
        if (!this.muya.options.fancyLists || parent?.blockName !== 'paragraph')
            return null;
        const item = parent.parent?.blockName;

        return matchFancyListPrefix(this.text, item === 'list-item' || item === 'task-list-item');
    }

    private _convertToFancyList({ marker: { value, style, delimiter }, text }: IFancyListPrefix) {
        this._replaceParagraphWithList({
            name: 'order-list',
            meta: {
                loose: this.muya.options.preferLooseListItem,
                start: value,
                delimiter,
                ...(style === 'decimal' ? {} : { style }),
            },
            children: [{ name: 'list-item', children: [{ name: 'paragraph', text }] }],
        });
    }

    private _replaceParagraphWithList(listState: IOrderListState | IBulletListState) {
        const { parent, muya, hasSelection } = this;
        const list = ScrollPage.loadBlock(listState.name).create(muya, listState);
        parent!.replaceWith(list);

        const firstContent = list.firstContentInDescendant();

        if (hasSelection)
            firstContent.setCursor(0, 0, true);

        const TASK_LIST_REG = /^\[[x ]\] {1,4}/i;
        if (TASK_LIST_REG.test(firstContent.text))
            firstContent._convertToTaskList();
    }

    // The item becomes a task item; an ordered list keeps its numbering.
    private _convertToTaskList() {
        const { text, parent, muya, hasSelection } = this;
        const listItem = parent!.parent!;
        const list = listItem?.parent as BulletList | OrderList;
        const matches = text.match(/^\[([x ])\] {1,4}([\s\S]*)$/i);

        if (
            !list
            || (list.blockName !== 'bullet-list' && list.blockName !== 'order-list')
            || !parent!.isFirstChild()
            || matches == null
        ) {
            return;
        }

        const offset = list.offset(listItem);
        const { loose } = list.meta;
        const ordered = list.blockName === 'order-list';
        const meta: ITaskListState['meta'] = ordered
            ? {
                    ordered: true,
                    loose,
                    start: (list.meta as IOrderListState['meta']).start + offset,
                    delimiter: (list.meta as IOrderListState['meta']).delimiter,
                    ...('style' in list.meta ? { style: list.meta.style } : {}),
                }
            : {
                    loose,
                    marker: (list.meta as IBulletListState['meta']).marker,
                };
        const listState: ITaskListState = {
            name: 'task-list',
            meta,
            children: [
                {
                    name: 'task-list-item',
                    meta: {
                        checked: matches[1] !== ' ',
                    },
                    children: listItem.map((node) => {
                        if (node === parent) {
                            return {
                                name: 'paragraph',
                                text: matches[2],
                            };
                        }
                        else if (node.isParent()) {
                            return node.getState();
                        }
                        else {
                            return { name: 'paragraph', text: '' };
                        }
                    }),
                },
            ],
        };

        const newTaskList = ScrollPage.loadBlock(listState.name).create(
            muya,
            listState,
        );

        switch (true) {
            case listItem.isOnlyChild():
                list.replaceWith(newTaskList);
                break;

            case listItem.isFirstChild():
                list.parent!.insertBefore(newTaskList, list);
                listItem.remove();
                // Dropping the leading item shifts the tail's numbers up by one.
                if (ordered) {
                    const listMeta = list.meta as IOrderListState['meta'];
                    const oldStart = listMeta.start;
                    listMeta.start = oldStart + 1;
                    list.domNode!.setAttribute('start', String(listMeta.start));
                    // `path` ends at the children array; the meta sits one level up.
                    const path = list.path;
                    path.pop();
                    path.push('meta', 'start');
                    list.transactions.replaceOperation(
                        path,
                        oldStart,
                        listMeta.start,
                    );
                }
                break;

            case listItem.isLastChild():
                list.parent!.insertAfter(newTaskList, list);
                listItem.remove();
                break;

            default: {
                // The tail keeps the same list kind, numbered past the converted item.
                const tailState: IBulletListState | IOrderListState = ordered
                    ? {
                            name: 'order-list',
                            meta: {
                                loose,
                                start: (list.meta as IOrderListState['meta']).start + offset + 1,
                                delimiter: (list.meta as IOrderListState['meta']).delimiter,
                                ...('style' in list.meta ? { style: list.meta.style } : {}),
                            },
                            children: [],
                        }
                    : {
                            name: 'bullet-list',
                            meta: {
                                loose,
                                marker: (list.meta as IBulletListState['meta']).marker,
                            },
                            children: [],
                        };
                list.forEachAt(offset + 1, undefined, (node: TreeNode) => {
                    if (node.isParent()) {
                        const childState = node.getState();
                        if (isListItemState(childState))
                            tailState.children.push(childState);
                    }
                    node.remove();
                });

                const tailList = ScrollPage.loadBlock(tailState.name).create(
                    muya,
                    tailState,
                );
                list.parent!.insertAfter(newTaskList, list);
                newTaskList.parent.insertAfter(tailList, newTaskList);
                listItem.remove();
                break;
            }
        }

        if (hasSelection)
            newTaskList.firstContentInDescendant().setCursor(0, 0, true);
    }

    private _convertToAtxHeading(atxHeading: string) {
        const level = atxHeading.length;
        if (
            this.parent!.blockName === 'atx-heading'
            && (this.parent as AtxHeading).meta.level === level
        ) {
            return;
        }

        const { hasSelection } = this;
        const { start, end } = this.getCursor()!;
        const { text, muya } = this;
        const lines = text.split('\n');
        const preParagraphLines = [];
        let atxLine = '';
        const postParagraphLines = [];
        let atxLineHasPushed = false;

        for (const l of lines) {
            if (/^ {0,3}#{1,6}(?=[ \t]|$)/.test(l) && !atxLineHasPushed) {
                atxLine = l;
                atxLineHasPushed = true;
            }
            else if (!atxLineHasPushed) {
                preParagraphLines.push(l);
            }
            else {
                postParagraphLines.push(l);
            }
        }

        if (preParagraphLines.length) {
            const preParagraphState = {
                name: 'paragraph',
                text: preParagraphLines.join('\n'),
            };
            const preParagraphBlock = ScrollPage.loadBlock(
                preParagraphState.name,
            ).create(muya, preParagraphState);
            this.parent!.parent!.insertBefore(preParagraphBlock, this.parent);
        }

        if (postParagraphLines.length) {
            const postParagraphState = {
                name: 'paragraph',
                text: postParagraphLines.join('\n'),
            };
            const postParagraphBlock = ScrollPage.loadBlock(
                postParagraphState.name,
            ).create(muya, postParagraphState);
            this.parent!.parent!.insertAfter(postParagraphBlock, this.parent);
        }

        const newNodeState = {
            name: 'atx-heading',
            meta: {
                level,
            },
            text: atxLine,
        };

        const atxHeadingBlock = ScrollPage.loadBlock(newNodeState.name).create(
            muya,
            newNodeState,
        );

        this.parent!.replaceWith(atxHeadingBlock);

        if (hasSelection) {
            const atxHeadingContent = atxHeadingBlock.children.head;
            const preParagraphTextLength = preParagraphLines.reduce(
                (acc, i) => acc + i.length + 1,
                0,
            ); // Add one, because the `\n`
            const startOffset = Math.max(0, start.offset - preParagraphTextLength);
            const endOffset = Math.max(0, end.offset - preParagraphTextLength);
            atxHeadingContent.setCursor(startOffset, endOffset, true);
        }
    }

    private _convertToSetextHeading(setextHeading: string) {
        const level = /=/.test(setextHeading) ? 1 : 2;
        if (
            this.parent?.blockName === 'setext-heading'
            && (this.parent as SetextHeading).meta.level === level
        ) {
            return;
        }

        const { hasSelection } = this;
        const { text, muya } = this;
        const lines = text.split('\n');
        const setextLines = [];
        const postParagraphLines = [];
        let setextLineHasPushed = false;
        let underline = setextHeading;

        for (const l of lines) {
            if (/^ {0,3}(?:={3,}|-{3,})(?= +|$)/.test(l) && !setextLineHasPushed) {
                setextLineHasPushed = true;
                underline = l;
            }
            else if (!setextLineHasPushed) {
                setextLines.push(l);
            }
            else {
                postParagraphLines.push(l);
            }
        }

        const newNodeState = {
            name: 'setext-heading',
            meta: {
                level,
            },
            syntax: { underline },
            text: setextLines.join('\n'),
        };

        const setextHeadingBlock = ScrollPage.loadBlock(newNodeState.name).create(
            muya,
            newNodeState,
        );

        this.parent!.replaceWith(setextHeadingBlock);

        if (postParagraphLines.length) {
            const postParagraphState = {
                name: 'paragraph',
                text: postParagraphLines.join('\n'),
            };
            const postParagraphBlock = ScrollPage.loadBlock(
                postParagraphState.name,
            ).create(muya, postParagraphState);
            setextHeadingBlock.parent.insertAfter(
                postParagraphBlock,
                setextHeadingBlock,
            );
        }

        if (hasSelection) {
            const cursorBlock = setextHeadingBlock.children.head;
            const offset = cursorBlock.text.length;
            cursorBlock.setCursor(offset, offset, true);
        }
    }

    private _convertToBlockQuote() {
        const { text, muya, hasSelection } = this;
        const { start, end } = this.getCursor()!;
        const lines = text.split('\n');
        const preParagraphLines = [];
        const quoteLines = [];
        let quoteLinesHasPushed = false;
        let delta = 0;

        for (const l of lines) {
            if (/^ {0,3}>/.test(l) && !quoteLinesHasPushed) {
                quoteLinesHasPushed = true;
                const tokens = /( *> *)(.*)/.exec(l);
                delta = tokens![1].length;
                quoteLines.push(tokens![2]);
            }
            else if (!quoteLinesHasPushed) {
                preParagraphLines.push(l);
            }
            else {
                quoteLines.push(l);
            }
        }

        let quoteParagraphState;
        if (this.blockName === 'setextheading.content') {
            quoteParagraphState = {
                name: 'setext-heading',
                meta: (this.parent as SetextHeading).meta,
                syntax: (this.parent as SetextHeading).syntax,
                text: quoteLines.join('\n'),
            };
        }
        else if (this.blockName === 'atxheading.content') {
            quoteParagraphState = {
                name: 'atx-heading',
                meta: (this.parent as AtxHeading).meta,
                text: quoteLines.join(' '),
            };
        }
        else {
            quoteParagraphState = {
                name: 'paragraph',
                text: quoteLines.join('\n'),
            };
        }

        const newNodeState = {
            name: 'block-quote',
            children: [quoteParagraphState],
        };

        const quoteBlock = ScrollPage.loadBlock(newNodeState.name).create(
            muya,
            newNodeState,
        );

        this.parent!.replaceWith(quoteBlock);

        if (preParagraphLines.length) {
            const preParagraphState = {
                name: 'paragraph',
                text: preParagraphLines.join('\n'),
            };
            const preParagraphBlock = ScrollPage.loadBlock(
                preParagraphState.name,
            ).create(muya, preParagraphState);
            quoteBlock.parent.insertBefore(preParagraphBlock, quoteBlock);
        }

        if (hasSelection) {
            const cursorBlock = quoteBlock.children.head.children.head;
            cursorBlock.setCursor(
                Math.max(0, start.offset - delta),
                Math.max(0, end.offset - delta),
                true,
            );
        }
    }

    private _convertToIndentedCodeBlock() {
        const { text, muya, hasSelection } = this;
        const lines = text.split('\n');
        const codeLines = [];
        const paragraphLines = [];
        let canBeCodeLine = true;

        for (const l of lines) {
            if (/^ {4,}/.test(l) && canBeCodeLine) {
                codeLines.push(l.replace(/^ {4}/, ''));
            }
            else {
                canBeCodeLine = false;
                paragraphLines.push(l);
            }
        }

        const codeState = {
            name: 'code-block',
            meta: {
                lang: '',
                type: 'indented',
            },
            text: codeLines.join('\n'),
        };

        const codeBlock = ScrollPage.loadBlock(codeState.name).create(
            muya,
            codeState,
        );
        this.parent!.replaceWith(codeBlock);

        if (paragraphLines.length > 0) {
            const paragraphState = {
                name: 'paragraph',
                text: paragraphLines.join('\n'),
            };
            const paragraphBlock = ScrollPage.loadBlock(paragraphState.name).create(
                muya,
                paragraphState,
            );
            codeBlock.parent.insertAfter(paragraphBlock, codeBlock);
        }

        if (hasSelection) {
            const cursorBlock = codeBlock.lastContentInDescendant();
            cursorBlock.setCursor(0, 0);
        }
    }

    protected convertToParagraph(force = false) {
        if (
            !force
            && (this.parent!.blockName === 'setext-heading'
                || this.parent!.blockName === 'paragraph')
        ) {
            return;
        }

        const { text, muya, hasSelection } = this;
        const { start, end } = this.getCursor()!;

        const newNodeState = {
            name: 'paragraph',
            text,
        };

        const paragraphBlock = ScrollPage.loadBlock(newNodeState.name).create(
            muya,
            newNodeState,
        );

        this.parent!.replaceWith(paragraphBlock);

        if (hasSelection) {
            const cursorBlock = paragraphBlock.children.head;
            cursorBlock.setCursor(start.offset, end.offset, true);
        }
    }

    override backspaceHandler(event: Event): void {
        const { start, end } = this.getCursor() ?? {};
        // Let input handler to handle this case.
        if (!start || !end || start?.offset !== end?.offset)
            return;

        // Ctrl/Alt/Cmd+Backspace deletes a word or line: leave it to the browser (#5239).
        if (isKeyboardEvent(event) && (event.ctrlKey || event.altKey || event.metaKey))
            return;

        this.muya.editor.history.markInputBoundary('deleteContentBackward', null);

        // fix: #897 in marktext repo
        const { text } = this;
        const { footnote, cjkEmphasis, superSubScript, texMathDollars, texMathGfm, texMathSingleBackslash, texMathDoubleBackslash, highlightSyntax, inlineDiff } = this.muya.options;
        const { labels } = this.inlineEngine;
        const tokens = parseInline(text, {
            labels,
            options: { footnote, cjkEmphasis, superSubScript, texMathDollars, texMathGfm, texMathSingleBackslash, texMathDoubleBackslash, highlightSyntax, inlineDiff },
        });
        // The caret offset is unreliable when it is parked on a
        // `contenteditable=false` inline image; resolve the real offset from the
        // DOM so the scan can match the image token like any other caret.
        const offset = this._caretOffsetOnInlineImage() ?? start.offset;
        const { needRender, imageToken, referenceImageToken, offsetDelta }
            = this._scanBackspaceTokens(tokens, offset);

        if (referenceImageToken) {
            event.preventDefault();
            event.stopPropagation();
            const { start: from, end: to } = referenceImageToken.range;
            this.text = text.substring(0, from) + text.substring(to);
            this.setCursor(from, from, true);
            return;
        }

        if (needRender) {
            event.preventDefault();
            this.text = generator(tokens);

            start.offset -= offsetDelta;
            end.offset -= offsetDelta;
            this.setCursor(start.offset, end.offset, true);
            // The native Backspace this replaces would re-read the block type
            // in `inputHandler` (#5388).
            this.checkInlineUpdate();
        }

        if (imageToken) {
            const images = this.domNode!.querySelectorAll<HTMLElement>(
                `.${CLASS_NAMES.MU_INLINE_IMAGE}`,
            );
            const imageWrapper = [...images].find(image => getImageInfo(image).token.range.start === imageToken.range.start);
            if (imageWrapper)
                this._selectInlineImage(event, imageWrapper);
        }
    }

    // Mutate inline marker tokens to regenerate text; report image tokens for selection or deletion.
    private _scanBackspaceTokens(tokens: Token[], offset: number): {
        needRender: boolean;
        imageToken: Token | null;
        referenceImageToken: Token | null;
        offsetDelta: number;
    } {
        for (const token of tokens) {
            // An inline image followed by other content: the caret lands on the
            // next node at the image's end offset. Select the whole image so the
            // next Backspace deletes it as a unit (matching muyajs interaction).
            if (token.range.end === offset && isImageToken(token))
                return { needRender: false, imageToken: token, referenceImageToken: null, offsetDelta: 0 };

            // A reference image (`![alt][ref]`) is editable marked text, so it has
            // no inline-image wrapper to select. Delete the whole token at once.
            if (token.range.end === offset && token.type === 'reference_image')
                return { needRender: false, imageToken: null, referenceImageToken: token, offsetDelta: 0 };

            // handle delete the second marker(et:*、$) in inline syntax.(Firefox compatible)
            // Fix: https://github.com/marktext/muya/issues/113
            // for example: foo **strong**|
            if (token.range.end === offset) {
                // Remove a whole trailing character — a grapheme cluster, so an
                // emoji is deleted in one piece instead of losing one code unit
                // (or one code point) of it (#4926).
                const removedLength = lastGraphemeLength(token.raw);
                token.raw = token.raw.substring(0, token.raw.length - removedLength);
                return { needRender: true, imageToken: null, referenceImageToken: null, offsetDelta: removedLength };
            }

            // When the caret is just after a token's first character, remove
            // that character and place the cursor manually (Firefox parity).
            // Fix: https://github.com/marktext/muya/issues/113
            const removedLength = firstGraphemeLength(token.raw);
            if (token.range.start + removedLength === offset) {
                token.raw = token.raw.substring(removedLength);
                return { needRender: true, imageToken: null, referenceImageToken: null, offsetDelta: removedLength };
            }
        }

        return { needRender: false, imageToken: null, referenceImageToken: null, offsetDelta: 0 };
    }

    // Atomic images make getCursor report the wrapper’s start offset. For a trailing
    // image, recover its end offset so Backspace can find the token. Return null otherwise.
    private _caretOffsetOnInlineImage(): number | null {
        const selection = document.getSelection();
        if (!selection || selection.rangeCount === 0 || !selection.isCollapsed)
            return null;

        const { anchorNode } = selection;
        if (!anchorNode)
            return null;

        const element = isHTMLElement(anchorNode)
            ? anchorNode
            : anchorNode.parentElement;
        const imageWrapper = element?.closest<HTMLElement>(
            `.${CLASS_NAMES.MU_INLINE_IMAGE}`,
        );
        if (
            !imageWrapper
            || !this.domNode!.contains(imageWrapper)
            || !this._isTrailingInlineImage(imageWrapper)
        ) {
            return null;
        }

        return getImageInfo(imageWrapper).token.range.end;
    }

    // Whether nothing editable follows the inline image in its content block, so
    // a caret parked on it is after it rather than before a leading image.
    private _isTrailingInlineImage(imageWrapper: HTMLElement): boolean {
        let sibling = imageWrapper.nextSibling;
        while (sibling) {
            if ((sibling.textContent ?? '').length > 0)
                return false;
            sibling = sibling.nextSibling;
        }

        return true;
    }

    // Select the whole inline image. Stop propagation so this Backspace only
    // selects; the next Backspace is handled by ImageSelection and deletes it.
    private _selectInlineImage(event: Event, imageWrapper: HTMLElement): void {
        event.preventDefault();
        event.stopPropagation();
        const imageInfo = getImageInfo(imageWrapper);
        this.muya.editor.selection.selectImage(Object.assign({}, imageInfo, {
            block: this,
        }));
        this.update();
    }

    override deleteHandler(event: KeyboardEvent): void {
        const { start, end } = this.getCursor()!;
        const { text } = this;
        // Let input handler to handle this case.
        if (start.offset !== end.offset || start.offset !== text.length)
            return;

        this.muya.editor.history.markInputBoundary('deleteContentForward', null);

        const nextBlock = this.nextContentInContext();
        if (!nextBlock || nextBlock.blockName !== 'paragraph.content') {
            // If the next block is code content or table cell, nothing need to do.
            event.preventDefault();
            return;
        }

        event.preventDefault();

        const paragraphBlock = nextBlock.parent!;

        this.text = text + nextBlock.text;
        this.setCursor(start.offset, end.offset, true);

        // Blocks after the merged paragraph in a list item (e.g. a nested
        // sublist) move up with it, or they would serialize with a doubled
        // bullet (#1845). Other containers keep them (#5423). From a table cell
        // they go after the table, since a row holds only cells (#5386).
        const hostBlock = this.getAnchor();
        const nextContainer = paragraphBlock.parent;
        const nextContainerIsListItem = nextContainer?.blockName === 'list-item'
            || nextContainer?.blockName === 'task-list-item';
        if (hostBlock && nextContainer !== hostBlock.parent && nextContainerIsListItem) {
            const trailing: TreeNode[] = [];
            let sibling = paragraphBlock.next;
            while (sibling) {
                trailing.push(sibling);
                sibling = sibling.next;
            }

            let anchor: Parent = hostBlock;
            for (const block of trailing) {
                block.insertInto(hostBlock.parent!, anchor.next as Nullable<Parent>);
                anchor = block as Parent;
            }
        }

        let needRemovedBlock: Nullable<Parent> = paragraphBlock;
        while (
            needRemovedBlock
            && needRemovedBlock.isOnlyChild()
            && !needRemovedBlock.isScrollPage
        ) {
            needRemovedBlock = needRemovedBlock.parent;
        }
        needRemovedBlock!.remove();
    }

    protected shiftEnterHandler(event: Event): void {
        event.preventDefault();
        event.stopPropagation();

        const { text: oldText } = this;
        const { start, end } = this.getCursor()!;
        this.text
            = `${oldText.substring(0, start.offset)}\n${oldText.substring(end.offset)}`;
        this.setCursor(start.offset + 1, end.offset + 1, true);
    }

    // Markdown ends a paragraph at a blank line, so Shift+Enter must not leave an
    // empty line in the block. When the caret's line is blank up to the caret,
    // removes that line break and returns true: handle the key as Enter.
    protected dropSoftBreakBeforeCursor(): boolean {
        const { text } = this;
        const { start, end } = this.getCursor()!;
        const head = text.substring(0, start.offset);
        const lineStart = head.lastIndexOf('\n');
        if (lineStart === -1 || /[^ \t]/.test(head.substring(lineStart + 1)))
            return false;

        this.muya.editor.history.markInputBoundary('insertParagraph', '\n');
        const before = stripHardBreakMarker(head.substring(0, lineStart));
        const after = text.substring(end.offset).replace(/^[ \t]*\n/, '');
        this.text = before + after;
        this.setCursor(before.length, before.length, true);

        return true;
    }

    override enterHandler(event: KeyboardEvent): void {
        const { text } = this;
        const { start, end } = this.getCursor()!;
        this.splitToParagraph(event, text.substring(0, start.offset), text.substring(end.offset));
    }

    protected splitToParagraph(event: KeyboardEvent, head: string, tail: string): void {
        event.preventDefault();
        this.muya.editor.history.markInputBoundary('insertParagraph', '\n');
        const { muya, parent } = this;
        this.text = head;
        const newParagraphState = {
            name: 'paragraph',
            text: tail,
        };

        const newNode = ScrollPage.loadBlock(newParagraphState.name).create(
            muya,
            newParagraphState,
        );

        parent!.parent!.insertAfter(newNode, parent);

        this.update();
        const cursorBlock = newNode.firstContentInDescendant();
        cursorBlock.setCursor(0, 0, true);
    }

    getFormatsInRange(cursor: IContentCursor | null = this.getCursor()) {
        if (cursor == null)
            return { formats: [], tokens: [], neighbors: [] };

        const { start, end } = cursor;

        const { text } = this;
        const formats = [];
        const neighbors = [];
        const tokens = parseInline(text, {
            options: this.muya.options,
        });

        for (const { token, exiting } of tokenEvents(tokens)) {
            if (exiting)
                continue;
            if (
                checkTokenIsInlineFormat(token)
                && start.offset >= token.range.start
                && end.offset <= token.range.end
            ) {
                formats.push(token);
            }

            if (
                checkTokenIsInlineFormat(token)
                && ((start.offset >= token.range.start
                    && start.offset <= token.range.end)
                || (end.offset >= token.range.start
                    && end.offset <= token.range.end)
                || (start.offset <= token.range.start
                    && token.range.end <= end.offset))
            ) {
                neighbors.push(token);
            }
        }

        return { formats, tokens, neighbors };
    }

    format(type: string) {
        const cursor = this.getCursor();
        if (cursor == null)
            return;

        const start = cursor.start as IOffsetWithDelta;
        const end = cursor.end as IOffsetWithDelta;

        if (start == null || end == null)
            return debug.warn('You need to special the range you want to format.');

        start.delta = end.delta = 0;
        const { formats, tokens, neighbors } = this.getFormatsInRange(cursor);

        const [currentFormats, currentNeighbors] = [formats, neighbors].map(
            item =>
                item
                    .filter((format) => {
                        return (
                            format.type === type
                            || (format.type === 'html_tag' && format.tag === type)
                        );
                    })
                    .reverse(),
        );

        if (type === 'clear') {
            for (const neighbor of neighbors)
                clearFormat(neighbor, cursor);

            start.offset += start.delta;
            end.offset += end.delta;

            this.text = generator(tokens, SourceGenerationMode.RebuildWrappers);
        }
        else if (currentFormats.length) {
            for (const token of currentFormats)
                clearFormat(token, cursor);

            start.offset += start.delta;
            end.offset += end.delta;
            this.text = generator(tokens, SourceGenerationMode.RebuildWrappers);
        }
        else {
            if (currentNeighbors.length) {
                for (const neighbor of currentNeighbors)
                    clearFormat(neighbor, cursor);
            }

            start.offset += start.delta;
            end.offset += end.delta;
            this.text = generator(tokens, SourceGenerationMode.RebuildWrappers);

            // Whitespace wrapped inside emphasis markers is invalid CommonMark
            // (`**foo **` is not right-flanking, so it renders literally), so
            // trim the selection to its non-whitespace span before wrapping.
            const selected = this.text.substring(start.offset, end.offset);
            if (selected.trim().length > 0) {
                start.offset += selected.length - selected.trimStart().length;
                end.offset -= selected.length - selected.trimEnd().length;
            }

            this._addFormat(type, { start, end });

            if (type === 'image') {
                requestAnimationFrame(() => {
                    const startNode = Selection.getSelectionStart();

                    if (isHTMLElement(startNode)) {
                        const imageWrapper = startNode.closest<HTMLElement>('.mu-inline-image');

                        if (
                            imageWrapper
                            && imageWrapper.classList.contains(CLASS_NAMES.MU_EMPTY_IMAGE)
                        ) {
                            const imageInfo = getImageInfo(imageWrapper);
                            const rect = imageWrapper.getBoundingClientRect();

                            const reference = {
                                getBoundingClientRect: () => rect,
                                width: imageWrapper.offsetWidth,
                                height: imageWrapper.offsetHeight,
                            };

                            this.muya.eventCenter.emit('muya-image-selector', {
                                block: this,
                                reference,
                                imageInfo,
                            });
                        }
                    }
                });
            }
        }

        this.setCursor(start.offset, end.offset, true);
    }

    /**
     * Unlike `format()`, this replaces rather than only toggles: picking the
     * applied colour clears it, a different colour replaces it, and the other
     * declaration on a shared span is preserved (both stay in one span).
     */
    formatColor(type: ColorFormatType, value: string | null): void {
        const cursor = this.getCursor();
        if (cursor == null)
            return;

        const start = cursor.start.offset;
        const end = cursor.end.offset;
        if (start == null || end == null)
            return;
        if (start === end)
            return;

        const property = colorPropertyOf(type);
        const text = this.text;
        const tokens = parseInline(text, { options: this.muya.options });
        const spans = collectColorSpans(tokens, start, end).sort(
            (a, b) => a.openStart - b.openStart,
        );

        const representative = spans
            .filter(s => s.contentStart <= start && s.contentEnd >= end)
            .sort(
                (a, b) =>
                    a.contentEnd - a.contentStart - (b.contentEnd - b.contentStart),
            )[0];
        const currentValue
            = property === 'color'
                ? representative?.style.color ?? null
                : representative?.style.backgroundColor ?? null;

        if (value !== null && value === currentValue)
            value = null;

        const targetStyle: IColorStyle = { color: null, backgroundColor: null };
        if (value !== null) {
            if (property === 'color')
                targetStyle.color = value;
            else
                targetStyle.backgroundColor = value;
        }

        const mergeStyle = (base: IColorStyle): IColorStyle => {
            const style: IColorStyle = { color: null, backgroundColor: null };
            if (property === 'color')
                style.backgroundColor = base.backgroundColor;
            else
                style.color = base.color;
            if (value !== null) {
                if (property === 'color')
                    style.color = value;
                else
                    style.backgroundColor = value;
            }

            return style;
        };

        let output = '';
        let newStart = start;
        let newEnd = end;
        let placedStart = false;

        const emit = (a: number, b: number, style: IColorStyle) => {
            if (a >= b)
                return;

            // Chunks are emitted in source order and align with the selection
            // edges, so mapping start/end by "which chunks the selection covers"
            // stays correct even when an edge lands on a span's tag boundary
            // (there `a === start`/`b === end` never holds, which left the raw
            // pre-edit offset pointing into the regenerated markup).
            const inSelection = b > start && a < end;
            const tag = isColorStyleEmpty(style) ? '' : colorSpanOpenTag(style);
            if (tag)
                output += tag;
            if (inSelection && !placedStart) {
                newStart = output.length;
                placedStart = true;
            }
            output += text.slice(a, b);
            if (inSelection)
                newEnd = output.length;
            if (tag)
                output += COLOR_SPAN_CLOSE_TAG;
        };

        const empty: IColorStyle = { color: null, backgroundColor: null };
        const emitGap = (a: number, b: number) => {
            if (a >= b)
                return;
            if (b <= start || a >= end) {
                emit(a, b, empty);
                return;
            }
            if (a < start)
                emit(a, start, empty);
            emit(Math.max(a, start), Math.min(b, end), targetStyle);
            if (b > end)
                emit(Math.min(b, end), b, empty);
        };

        let pos = 0;
        for (const span of spans) {
            if (span.openStart < pos)
                continue;

            emitGap(pos, span.openStart);

            const leftEnd = Math.min(
                Math.max(start, span.contentStart),
                span.contentEnd,
            );
            const midEnd = Math.min(
                Math.max(end, span.contentStart),
                span.contentEnd,
            );
            emit(span.contentStart, leftEnd, span.style);
            emit(leftEnd, midEnd, mergeStyle(span.style));
            emit(midEnd, span.contentEnd, span.style);
            pos = span.closeEnd;
        }
        emitGap(pos, text.length);

        if (output !== text)
            this.text = output;

        this.setCursor(newStart, newEnd, true);
    }

    private _addFormat(
        type: string,
        { start, end }: { start: IOffset; end: IOffset },
    ) {
        switch (type) {
            case 'em':

            case 'del':

            case 'inline_code':

            case 'strong':

            case 'inline_math': {
                const MARKER = FORMAT_MARKER_MAP[type];
                const oldText = this.text;
                this.text
                    = oldText.substring(0, start.offset)
                        + MARKER
                        + oldText.substring(start.offset, end.offset)
                        + MARKER
                        + oldText.substring(end.offset);
                // Keep the same text selected after inserting markers; a caret stays between them.
                start.offset += MARKER.length;
                end.offset += MARKER.length;
                break;
            }

            case 'sub':

            case 'sup':

            case 'mark':

            case 'u': {
                const MARKER = FORMAT_TAG_MAP[type];
                const oldText = this.text;
                this.text
                    = oldText.substring(0, start.offset)
                        + MARKER.open
                        + oldText.substring(start.offset, end.offset)
                        + MARKER.close
                        + oldText.substring(end.offset);
                start.offset += MARKER.open.length;
                end.offset += MARKER.open.length;
                break;
            }

            case 'link':

            case 'image': {
                const oldText = this.text;
                const anchorTextLen = end.offset - start.offset;
                this.text
                    = `${oldText.substring(0, start.offset)
                    + (type === 'link' ? '[' : '![')
                    + oldText.substring(start.offset, end.offset)
                    }]()${
                        oldText.substring(end.offset)}`;
                start.offset += type === 'link' ? 3 + anchorTextLen : 4 + anchorTextLen;
                end.offset = start.offset;
                break;
            }
        }
    }

    private _handleClickInlineRuleRender(
        event: Event,
        inlineRuleRenderEle: Element,
    ) {
        event.preventDefault();
        event.stopPropagation();

        const startOffset = +inlineRuleRenderEle.getAttribute('data-start')!;
        const endOffset = +inlineRuleRenderEle.getAttribute('data-end')!;

        return this.setCursor(startOffset, endOffset, true);
    }

    private _emitFootnoteToolEvent(reference: HTMLElement) {
        const identifier = reference.id.replace(/^noteref-/, '');
        const { scrollPage } = this.muya.editor;
        if (!scrollPage)
            return;

        // Collect the first definition for each identifier — duplicates in
        // the document share the same `#fn-{N}` target on the HTML side.
        const footnotes = new Map<string, unknown>();
        scrollPage.breadthFirstTraverse((node) => {
            if (node.blockName !== 'footnote')
                return;
            const id = (node as TreeNode & { meta?: { identifier?: string } }).meta?.identifier;
            if (typeof id === 'string' && !footnotes.has(id))
                footnotes.set(id, node);
        });

        // Re-rendering detaches the clicked reference before the floating tool opens.
        // Snapshot its bounds so a detached node cannot pin the tool to the viewport corner.
        const rect = reference.getBoundingClientRect();
        const virtualReference = {
            getBoundingClientRect: () =>
                ({
                    x: rect.x,
                    y: rect.y,
                    top: rect.top,
                    left: rect.left,
                    right: rect.right,
                    bottom: rect.bottom,
                    width: rect.width,
                    height: rect.height,
                    toJSON: () => ({}),
                }) as DOMRect,
        };

        this.muya.eventCenter.emit('muya-footnote-tool', {
            reference: virtualReference,
            identifier,
            footnotes,
        });
    }
}

export default Format;
