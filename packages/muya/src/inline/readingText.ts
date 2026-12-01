import type { VNode, VNodeData } from 'snabbdom';
import type { ITokenRange } from './model/types';
import { vnode } from 'snabbdom/build/vnode.js';
import { CLASS_NAMES } from '../config';

export interface IReadingSpan extends ITokenRange {
    text: string;
    object?: boolean;
}

interface IReadingVNodeData extends VNodeData {
    readingSpan?: IReadingSpan;
}

export function collectReadingSpans(root: VNode, spans: IReadingSpan[]): void {
    const stack = [root];
    while (stack.length) {
        const node = stack.pop()!;
        const data: IReadingVNodeData | undefined = node.data;
        const span = data?.readingSpan;
        // A hidden source marker can still display a decoded glyph through CSS.
        if (span) {
            if (span.text || span.object)
                spans.push(span);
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

function withReadingSpan(node: VNode, readingSpan: IReadingSpan): VNode {
    return { ...node, data: { ...node.data, readingSpan } };
}

export function renderedObject(reading: boolean, node: VNode, range: ITokenRange): VNode {
    return reading ? withReadingSpan(node, { ...range, text: '', object: true }) : node;
}

export function renderedText(reading: boolean, text: string, start: number, end: number, node: VNode): VNode;
export function renderedText(reading: boolean, text: string, start: number): VNode | string;
export function renderedText(reading: boolean, text: string, start: number, end = start + text.length, node?: VNode) {
    if (!reading)
        return node ?? text;
    const readingSpan = { text, start, end };
    return node
        ? withReadingSpan(node, readingSpan)
        : vnode(undefined, { readingSpan }, undefined, text, undefined);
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
