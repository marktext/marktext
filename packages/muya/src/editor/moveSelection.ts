import type Content from '../block/base/content';
import type Parent from '../block/base/parent';
import type { Muya } from '../muya';
import type { IResolvedTextSelection } from '../selection/types';
import { isHiddenByFold } from '../block/folding';
import { createTextSelectionState } from '../selection/state';
import { SelectionDirection } from '../selection/types';

function moveCodeLines(block: Content, anchor: number, focus: number, up: boolean) {
    const { text } = block;
    const start = Math.min(anchor, focus);
    const end = Math.max(anchor, focus);
    const from = start === 0 ? 0 : text.lastIndexOf('\n', start - 1) + 1;
    const newline = text.indexOf('\n', end > start ? end - 1 : end);
    const to = newline === -1 ? text.length : newline;
    if (up ? from === 0 : to === text.length)
        return;

    const selected = text.slice(from, to);
    let delta: number;
    if (up) {
        const previous = from === 1 ? 0 : text.lastIndexOf('\n', from - 2) + 1;
        block.text = `${text.slice(0, previous)}${selected}\n${text.slice(previous, from - 1)}${text.slice(to)}`;
        delta = previous - from;
    }
    else {
        const next = text.indexOf('\n', to + 1);
        const after = next === -1 ? text.length : next;
        block.text = `${text.slice(0, from)}${text.slice(to + 1, after)}\n${selected}${text.slice(after)}`;
        delta = after - to;
    }
    block.setCursor(anchor + delta, focus + delta, true);
}

function movableBlock(block: Content) {
    const paragraph = block.parent;
    if (block.blockName !== 'paragraph.content' || paragraph?.blockName !== 'paragraph')
        return null;
    const container = paragraph.parent;
    switch (container?.blockName) {
        case 'list-item':
        case 'task-list-item':
            return container;
        case 'block-quote':
        case 'scrollpage':
            return paragraph;
        default:
            return null;
    }
}

function canMoveRange(first: Parent, last: Parent) {
    for (let block: Parent | null = first; block; block = block.next ?? null) {
        if (block.blockName !== first.blockName || isHiddenByFold(block))
            return false;
        if (block === last)
            return true;
    }
    return false;
}

function excludedSelectionEnd(last: Parent) {
    const next = last.next?.blockName === last.blockName ? last.next.firstContentInDescendant() : null;
    // Keep the endpoint at this depth even when the last item has children.
    const block = next ?? last.firstContentInDescendant();
    if (!block)
        return null;
    return { block, path: block.path, offset: next ? 0 : block.text.length };
}

export function moveSelection(muya: Muya, selection: IResolvedTextSelection, direction: 'up' | 'down') {
    const { anchor, focus } = selection;
    const up = direction === 'up';
    if (selection.isSelectionInSameBlock && anchor.block.blockName === 'codeblock.content'
        && anchor.block.parent?.parent?.blockName === 'code-block') {
        moveCodeLines(anchor.block, anchor.offset, focus.offset, up);
        return;
    }

    moveBlocks(muya, selection, up);
}

function moveBlocks(muya: Muya, selection: IResolvedTextSelection, up: boolean) {
    const { anchor, focus } = selection;
    const backward = selection.direction === SelectionDirection.BACKWARD;
    const [start, end] = backward ? [focus, anchor] : [anchor, focus];
    const first = movableBlock(start.block);
    const endpoint = movableBlock(end.block);
    if (!first?.parent || !endpoint || first.parent !== endpoint.parent)
        return;

    // A selection ending at the next item's start excludes that item, even
    // when the preceding item ends in a nested list.
    const excluded = first !== endpoint && end.offset === 0 && endpoint.firstContentInDescendant() === end.block;
    const last = excluded ? endpoint.prev : endpoint;
    if (!last || !canMoveRange(first, last))
        return;
    const neighbor = up ? first.prev : last.next;
    if (!neighbor || neighbor.blockName !== first.blockName || isHiddenByFold(neighbor))
        return;

    neighbor.insertInto(first.parent, up ? last.next : first);
    const finish = excluded ? excludedSelectionEnd(last) ?? end : end;
    muya.editor.selection.setSelection(backward
        ? createTextSelectionState(finish, start)
        : createTextSelectionState(start, finish));
}
