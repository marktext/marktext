import type { VNode } from 'snabbdom';
import type { ITokenRange } from './model/types';
import { vnode } from 'snabbdom/build/vnode.js';
import { CLASS_NAMES } from '../config';

export interface IReadingSpan extends ITokenRange {
    text: string;
    object?: boolean;
}

export class ReadingText {
    readonly spans: IReadingSpan[] = [];
    private _leaves = new WeakMap<VNode, IReadingSpan>();

    mark(node: VNode, span: IReadingSpan): VNode {
        this._leaves.set(node, span);
        return node;
    }

    markObject(node: VNode, range: ITokenRange): void {
        this._leaves.set(node, { ...range, text: '', object: true });
    }

    collect(root: VNode): void {
        const stack = [root];
        while (stack.length) {
            const node = stack.pop()!;
            const span = this._leaves.get(node);
            if (span) {
                if (span.text || span.object)
                    this.spans.push(span);
                continue;
            }
            if (node.sel?.split('.').includes(CLASS_NAMES.MU_HIDE))
                continue;
            const children = node.children ?? [];
            for (let i = children.length - 1; i >= 0; i--) {
                const child = children[i];
                if (typeof child !== 'string')
                    stack.push(child);
            }
        }
    }
}

interface IRenderSession { reading?: ReadingText }

export function renderedText(session: IRenderSession, text: string, start: number, end: number, node: VNode): VNode;
export function renderedText(session: IRenderSession, text: string, start: number): VNode | string;
export function renderedText({ reading }: IRenderSession, text: string, start: number, end = start + text.length, node?: VNode) {
    if (!reading)
        return node ?? text;
    return reading.mark(node ?? vnode(undefined, undefined, undefined, text, undefined), { text, start, end });
}

export function selectedReadingText(spans: IReadingSpan[], start: number, end: number): string {
    const selected = spans.filter(span => span.start < end && span.end > start);
    if (selected.some(span => span.object))
        return '';
    return selected.map(span =>
        span.text.length === span.end - span.start
            ? span.text.slice(Math.max(0, start - span.start), end - span.start)
            : span.text,
    ).join('');
}
