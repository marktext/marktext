import type { HTMLTagToken } from '../model/types';
import type Renderer from './index';
import type { ISyntaxRenderOptions } from './types';
import { CLASS_NAMES } from '../../config';
import { htmlToVNode } from '../../utils/snabbdom';
import { renderedObject } from '../readingText';

export default function htmlRuby(
    this: Renderer,
    {
        h,
        cursor,
        block,
        token,
        outerClass,
    }: ISyntaxRenderOptions & { token: HTMLTagToken },
) {
    const className = this.getClassName(outerClass, block, token, cursor);
    const { start, end } = token.range;
    const content = this.highlight(h, block, start, end, token);
    const children = [h(`span.${CLASS_NAMES.MU_INLINE_RULE}.${CLASS_NAMES.MU_RUBY_TEXT}`, content)];
    if (token.children?.length) {
        children.push(h(
            `span.${CLASS_NAMES.MU_RUBY_RENDER}`,
            {
                attrs: { contenteditable: 'false', spellcheck: 'false' },
                dataset: {
                    start: String(start + token.openTag.length),
                    end: String(end - (token.closeTag?.length ?? 0)),
                },
            },
            htmlToVNode(token.raw),
        ));
    }
    const node = h(`span.${className}.${CLASS_NAMES.MU_RUBY}`, children);
    return [renderedObject(this.reading, node, token.range)];
}
