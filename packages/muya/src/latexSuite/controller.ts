import type Content from '../block/base/content';
import type Parent from '../block/base/parent';
import type CodeBlockContent from '../block/content/codeBlockContent';
import type { Muya } from '../muya';
import type { IInsert, IMathContext, ITabstop } from './types';
import { ScrollPage } from '../block/scrollPage';
import { equationContext, inlineContext } from './context';
import { autoFraction, enlargeBrackets, needsEnlarging, nextClosing, previousOpening } from './math';
import { matchSnippet, matchVisualSnippet } from './snippets';
import { findEdit, TabstopSession } from './tabstops';

const TEXT_BLOCKS = new Set(['paragraph.content', 'atxheading.content', 'setextheading.content', 'table.cell.content']);
/** Stands for the line break preceding a block, which several regex triggers expect. */
const LINE_START = '\n';

interface ISessionState {
    block: Content;
    /** Text the offsets refer to; any untracked change ends the session. */
    text: string;
    stops: TabstopSession;
}

/**
 * Connects the LaTeX Suite engine to the editor. Every entry point is a no-op
 * unless the `latexSuite` option is on.
 */
export class LatexSuite {
    private _state: ISessionState | null = null;
    private _changed = false;

    constructor(private _muya: Muya) {}

    private get _enabled() {
        return this._muya.options.latexSuite && !this._muya.isReadOnly;
    }

    private _context(block: Content, caret: number, text = block.text): IMathContext | null {
        const { blockName } = block;
        if (blockName === 'codeblock.content') {
            const outer = (block as CodeBlockContent).outContainer!;
            if (outer.blockName !== 'math-block')
                return null;
            return equationContext(text, { start: 0, end: text.length, outerEnd: text.length, display: true }, caret);
        }
        return TEXT_BLOCKS.has(blockName) ? inlineContext(text, caret, this._muya.options) : null;
    }

    private _inMath(context: IMathContext | null): context is IMathContext {
        return !!context && context.mode !== 'text' && context.mode !== 'none';
    }

    isInFormula(block: Content, offset: number): boolean {
        return this._enabled && this._inMath(this._context(block, offset));
    }

    /** In formulas, brackets and quotes are closed by snippets, not by the editor's auto-pairing. */
    handlesPairing(block: Content, caret: number, data: string | null): boolean {
        if (!this._enabled || !data || !/^[()[\]{}"']$/.test(data))
            return false;
        // `block.text` still holds the value from before this keystroke, and `$x |$`
        // only becomes a formula once the character is in: judge the result.
        const at = caret - data.length;
        const typed = block.text.slice(0, at) + data + block.text.slice(at);
        return this._inMath(this._context(block, caret, typed));
    }

    /** Returns true when the key was consumed. */
    handleKeydown(event: KeyboardEvent, block: Content): boolean {
        if (!this._enabled || event.isComposing || event.defaultPrevented)
            return false;
        // Ctrl+Alt is AltGr on Windows; Option on macOS types brackets on AZERTY.
        if (event.metaKey || (event.ctrlKey && !event.altKey))
            return false;
        const cursor = block.getCursor();
        if (!cursor)
            return false;
        const start = cursor.start.offset;
        const end = cursor.end.offset;
        const context = this._context(block, start);
        if (!context)
            return false;
        const session = this._sessionFor(block, start, end);

        let handled = false;
        if (event.key === 'Escape') {
            this._state = null;
        }
        else if (event.key === 'Tab') {
            handled = this._tab(block, context, session, start, end, event.shiftKey);
        }
        else if (event.key.length === 1 && start !== end && this._inMath(context) && end <= context.end) {
            handled = this._visual(event.key, block, context, start, end);
        }
        else if (event.key.length === 1 && ')]}'.includes(event.key) && this._inMath(context) && block.text[start] === event.key) {
            this._select(block, start + 1, start + 1);
            handled = true;
        }
        if (handled) {
            event.preventDefault();
            event.stopPropagation();
        }
        return handled;
    }

    /** Runs after the editor has committed the event, so an expansion is its own undo step. */
    afterEvent(event: Event) {
        if (this._enabled && (event.type === 'input' || event.type === 'compositionend'))
            this._afterInput(event);
        if (this._changed) {
            this._changed = false;
            this._muya.editor.history.cutoff();
        }
    }

    private _afterInput(event: Event) {
        const block = this._muya.editor.activeContentBlock;
        const cursor = block?.getCursor();
        if (!block || !cursor)
            return;
        const inputType = 'inputType' in event ? String(event.inputType) : '';
        const data = 'data' in event && typeof event.data === 'string' ? event.data : '';
        const caret = cursor.end.offset;

        this._track(block, caret);

        // Typed characters only: never paste, deletion, undo or a multi-character IME commit.
        const typed = event.type === 'compositionend'
            ? data.length === 1
            : inputType === 'insertText';
        if (!typed || cursor.start.offset !== caret)
            return;
        const context = this._context(block, caret);
        if (!context)
            return;

        const line = LINE_START + block.text.slice(0, caret);
        const match = matchSnippet(line, block.text.slice(caret), context, true);
        if (match?.blocked)
            return;
        if (match?.displayMath)
            this._displayMath(block, match.from - LINE_START.length, caret);
        else if (match)
            this._expand(block, context, match.from - LINE_START.length, caret, match.insert);
        else if (data.endsWith('/') && (context.mode === 'inline' || context.mode === 'block'))
            this._fraction(block, context, caret - 1, caret);
    }

    private _tab(block: Content, context: IMathContext, session: TabstopSession | null, start: number, end: number, shift: boolean): boolean {
        if (!shift && start === end) {
            const line = LINE_START + block.text.slice(0, start);
            const match = matchSnippet(line, block.text.slice(start), context, false);
            if (match && !match.blocked) {
                this._expand(block, context, match.from - LINE_START.length, start, match.insert);
                return true;
            }
        }
        if (session) {
            const range = session.move(shift ? -1 : 1);
            if (range) {
                this._select(block, range.from, range.to);
                if (session.finished)
                    this._state = null;
                return true;
            }
            // Shift+Tab on the first stop keeps the stops alive, as upstream does.
            if (shift)
                return true;
            this._state = null;
        }
        if (start !== end || !this._inMath(context))
            return false;

        const source = block.text.slice(context.start, context.end);
        if (shift) {
            const position = previousOpening(source, start - context.start);
            if (position === null)
                return false;
            this._select(block, context.start + position, context.start + position);
            return true;
        }
        const position = nextClosing(source, start - context.start);
        if (position !== null) {
            this._select(block, context.start + position, context.start + position);
            return true;
        }
        if (block.text.slice(start, context.end).trim())
            return false;
        if (block.blockName === 'codeblock.content')
            this._leaveMathBlock(block);
        else
            this._select(block, context.outerEnd, context.outerEnd);
        return true;
    }

    private _visual(key: string, block: Content, context: IMathContext, start: number, end: number): boolean {
        const selected = block.text.slice(start, end);
        const insert = matchVisualSnippet(key, selected, context);
        if (insert) {
            this._expand(block, context, start, end, insert);
            return true;
        }
        if (key === '/' && (context.mode === 'inline' || context.mode === 'block'))
            return this._fraction(block, context, end, end, start);
        return false;
    }

    private _fraction(block: Content, context: IMathContext, slash: number, to: number, selectionStart?: number): boolean {
        const before = block.text.slice(context.start, slash);
        const result = autoFraction(before, selectionStart === undefined ? undefined : selectionStart - context.start);
        if (!result)
            return false;
        this._expand(block, context, context.start + result.from, to, result.insert);
        return true;
    }

    private _expand(block: Content, context: IMathContext, from: number, to: number, insert: IInsert) {
        let { text } = insert;
        let stops: ITabstop[] = insert.stops;
        // A trigger that consumed the virtual line break must not insert it.
        if (from < 0) {
            text = text.slice(-from);
            stops = stops.map(s => ({ ...s, from: Math.max(0, s.from + from), to: Math.max(0, s.to + from) }));
            from = 0;
        }
        // Only a `$$` block can hold line breaks: elsewhere an empty line would split the formula.
        if (block.blockName !== 'codeblock.content')
            text = text.replace(/\n/g, ' ');

        let value = block.text.slice(0, from) + text + block.text.slice(to);
        const absolute = stops.map(s => ({ ...s, from: s.from + from, to: s.to + from }));

        const session = this._state?.block === block ? this._state.stops : null;
        let next: TabstopSession | null;
        if (session) {
            session.apply({ from, to, insert: text });
            session.nest(absolute);
            next = session;
        }
        else {
            next = TabstopSession.create(absolute);
        }

        const first = [...absolute].sort((a, b) => a.index - b.index)[0];
        let selection = first ? { from: first.from, to: first.to } : { from: from + text.length, to: from + text.length };

        if (this._inMath(context) && needsEnlarging(text)) {
            const end = context.end + value.length - block.text.length;
            let added = 0;
            for (const edit of enlargeBrackets(value.slice(context.start, end))) {
                const at = context.start + edit.at + added;
                const delta = edit.text.length - edit.length;
                value = value.slice(0, at) + edit.text + value.slice(at + edit.length);
                next?.apply({ from: at, to: at + edit.length, insert: edit.text });
                // A caret sitting just before a closing bracket stays where it is.
                if (edit.length ? at < selection.from : at <= selection.from)
                    selection = { from: selection.from + delta, to: selection.to + delta };
                else if (at < selection.to)
                    selection.to += delta;
                added += delta;
            }
        }

        this._write(block, value, selection.from, selection.to);
        this._state = next && !next.finished ? { block, text: value, stops: next } : null;
    }

    /** Keeps tab stops aligned with what was just typed, and updates mirrors. */
    private _track(block: Content, caret: number) {
        const state = this._state;
        if (!state || state.block !== block) {
            this._state = null;
            return;
        }
        if (state.text === block.text)
            return;
        state.stops.apply(findEdit(state.text, block.text, caret));
        const mirrored = state.stops.mirror(block.text, caret);
        if (mirrored.text !== block.text)
            this._write(block, mirrored.text, mirrored.caret, mirrored.caret, false);
        state.text = block.text;
        if (!state.stops.contains(mirrored.caret, mirrored.caret))
            this._state = null;
    }

    private _sessionFor(block: Content, start: number, end: number): TabstopSession | null {
        const state = this._state;
        if (state && (state.block !== block || state.text !== block.text || !state.stops.contains(start, end)))
            this._state = null;
        return this._state?.stops ?? null;
    }

    private _write(block: Content, text: string, anchor: number, focus: number, newUndoStep = true) {
        const { editor } = this._muya;
        if (newUndoStep) {
            editor.history.cutoff();
            this._changed = true;
        }
        editor.transact(() => {
            block.text = text;
            block.setCursor(anchor, focus, true);
        });
    }

    private _select(block: Content, anchor: number, focus: number) {
        block.setCursor(anchor, focus, true);
    }

    /** `dm`: an empty `$$` block replaces the paragraph, or follows its text. */
    private _displayMath(block: Content, from: number, to: number) {
        const paragraph = block.parent;
        if (
            block.blockName !== 'paragraph.content'
            || !paragraph
            || !this._muya.options.texMathDollars
            || block.text.slice(to).trim()
        ) {
            return;
        }
        const before = block.text.slice(0, from).trimEnd();
        const { editor } = this._muya;
        editor.history.cutoff();
        this._changed = true;
        this._state = null;
        editor.transact(() => {
            const mathBlock = ScrollPage.loadBlock('math-block').create(this._muya, {
                name: 'math-block',
                text: '',
                meta: { mathStyle: '' },
            }) as Parent;
            if (before) {
                block.text = before;
                block.update();
                paragraph.parent!.insertAfter(mathBlock, paragraph);
            }
            else {
                paragraph.replaceWith(mathBlock);
            }
            mathBlock.firstContentInDescendant()!.setCursor(0, 0, true);
        });
    }

    private _leaveMathBlock(block: Content) {
        const mathBlock = (block as CodeBlockContent).outContainer!;
        let target = mathBlock.next?.firstContentInDescendant();
        if (!target) {
            const paragraph = ScrollPage.loadBlock('paragraph').create(this._muya, { name: 'paragraph', text: '' }) as Parent;
            mathBlock.parent!.insertAfter(paragraph, mathBlock);
            target = paragraph.firstContentInDescendant()!;
        }
        this._muya.editor.activeContentBlock = target;
        target.setCursor(0, 0, true);
    }
}
