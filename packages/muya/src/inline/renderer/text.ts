import type { TextToken } from '../model/types';
import type Renderer from './index';
import type { ISyntaxRenderOptions } from './types';
import { CLASS_NAMES } from '../../config';
import { citationRanges } from '../../utils/citations';

export default function text(
    this: Renderer,
    { h, block, token, cursor, outerClass }: ISyntaxRenderOptions & { token: TextToken },
) {
    const { start, end } = token.range;

    const contentEnd = start + token.content.length;
    const children = [];
    let offset = start;
    for (const range of citationRanges(token.content)) {
        const from = start + range.start;
        const to = start + range.end;
        if (block.text[from - 1] === '\\' || (block.text[start - 1] === '[' && block.text[contentEnd] === ']'))
            continue;
        if (offset < from)
            children.push(...this.highlight(h, block, offset, from, token));
        children.push(h('span.mu-citation', this.highlight(h, block, from, to, token)));
        offset = to;
    }
    if (offset < contentEnd || !children.length)
        children.push(...this.highlight(h, block, offset, contentEnd, token));
    const nodes = [h('span.mu-plain-text', children)];
    if (contentEnd < end) {
        // Ignored paragraph whitespace stays editable without affecting reading semantics (#5995).
        const className = this.getClassName(outerClass, block, token, cursor);
        nodes.push(h(`span.${className}.${CLASS_NAMES.MU_REMOVE}`, this.highlight(h, block, contentEnd, end, token)));
    }
    return nodes;
}
