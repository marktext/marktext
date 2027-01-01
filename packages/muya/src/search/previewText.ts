// Find over rendered HTML block previews (#6122). A preview has no source offsets
// to map to, so offsets here index its visible text, with one extra position
// between runs.

import type Content from '../block/base/content';
import type { IHighlight } from '../inline/model/types';
import type { IMatch, ISearchOption } from './types';
import { CLASS_NAMES } from '../config';
import { matchString } from '../utils/search';

interface ICharacter {
    node: Text;
    offset: number;
}

/** Text a query may match as a whole; `characters[i]` is where `text[i]` lives, `null` for a `<br>`. */
interface IRun {
    start: number;
    text: string;
    characters: (ICharacter | null)[];
}

const HIGHLIGHT_ATTRIBUTE = 'data-mu-preview-match';
// Their content is not document text, and they separate the text around them.
const OPAQUE_ELEMENTS = 'img, svg, video, audio, iframe, canvas, object, input, select, textarea, script, style, template, hr';

/** The preview that stands in for `block`'s source while reading, if any. */
export function htmlPreviewOf(block: Content): HTMLElement | null {
    const htmlBlock = block.closestBlock('html-block');
    if (!htmlBlock || block.muya.options.disableHtml)
        return null;

    return htmlBlock.domNode?.querySelector<HTMLElement>(`:scope > .${CLASS_NAMES.MU_HTML_PREVIEW}`) ?? null;
}

function visibleRuns(preview: HTMLElement): IRun[] {
    const runs: IRun[] = [];
    let text = '';
    let characters: (ICharacter | null)[] = [];
    let start = 0;

    const endRun = () => {
        const length = text.trimEnd().length;
        if (length) {
            runs.push({ start, text: text.slice(0, length), characters: characters.slice(0, length) });
            start += length + 1;
        }
        text = '';
        characters = [];
    };

    const addText = (node: Text, preserveSpace: boolean) => {
        for (let offset = 0; offset < node.data.length; offset++) {
            let character = node.data[offset];
            if (!preserveSpace && /[\t\n\f\r ]/.test(character)) {
                if (!text || text.endsWith(' ') || text.endsWith('\n'))
                    continue;
                character = ' ';
            }
            text += character === ' ' ? ' ' : character;
            characters.push({ node, offset });
        }
    };

    const visit = (element: Element, preserveSpace: boolean, visible: boolean) => {
        const closedDetails = element.tagName === 'DETAILS' && !element.hasAttribute('open');
        for (const child of element.childNodes) {
            if (child instanceof Text) {
                // A closed <details> shows only its <summary> element.
                if (visible && !closedDetails)
                    addText(child, preserveSpace);
                continue;
            }
            if (!(child instanceof Element) || (closedDetails && child.tagName !== 'SUMMARY'))
                continue;
            if (child.tagName === 'BR') {
                text += '\n';
                characters.push(null);
                continue;
            }
            const style = getComputedStyle(child);
            if (style.display === 'none' || child.hasAttribute('hidden'))
                continue;
            if (child.matches(OPAQUE_ELEMENTS)) {
                endRun();
                continue;
            }
            const separate = !!style.display && !style.display.startsWith('inline') && style.display !== 'contents';
            if (separate)
                endRun();
            visit(
                child,
                style.whiteSpace ? style.whiteSpace.startsWith('pre') : preserveSpace || child.tagName === 'PRE',
                style.visibility ? style.visibility !== 'hidden' : visible,
            );
            if (separate)
                endRun();
        }
    };

    visit(preview, false, true);
    endRun();

    return runs;
}

export function matchPreview(block: Content, preview: HTMLElement, query: string, options: ISearchOption): IMatch[] {
    return visibleRuns(preview).flatMap(run =>
        matchString(run.text, query, options)
            .filter(({ match }) => match.length)
            .map(({ index, match, subMatches }) => ({
                block,
                start: run.start + index,
                end: run.start + index + match.length,
                match,
                subMatches,
                preview: true,
            })),
    );
}

/** The DOM pieces of a match, one per text node it crosses, in document order. */
function segments(runs: IRun[], start: number, end: number): { node: Text; from: number; to: number }[] {
    const result: { node: Text; from: number; to: number }[] = [];
    for (const run of runs) {
        for (const character of run.characters.slice(Math.max(start - run.start, 0), Math.max(end - run.start, 0))) {
            if (!character)
                continue;
            const last = result.at(-1);
            if (last?.node === character.node)
                last.to = character.offset + 1;
            else
                result.push({ node: character.node, from: character.offset, to: character.offset + 1 });
        }
    }
    return result;
}

export function previewRange(preview: HTMLElement, start: number, end: number): Range | null {
    const pieces = segments(visibleRuns(preview), start, end);
    if (!pieces.length)
        return null;

    const range = document.createRange();
    range.setStart(pieces[0].node, pieces[0].from);
    range.setEnd(pieces.at(-1)!.node, pieces.at(-1)!.to);

    return range;
}

export function highlightPreview(preview: HTMLElement, highlights: IHighlight[]): void {
    for (const wrapper of preview.querySelectorAll(`[${HIGHLIGHT_ATTRIBUTE}]`)) {
        const parent = wrapper.parentNode!;
        wrapper.replaceWith(...wrapper.childNodes);
        parent.normalize();
    }
    if (!highlights.length)
        return;

    const runs = visibleRuns(preview);
    // Wrapping splits text nodes, so work backwards to keep earlier offsets valid.
    for (const { start, end, active } of [...highlights].reverse()) {
        for (const { node, from, to } of segments(runs, start, end).reverse()) {
            node.splitText(to);
            const matched = node.splitText(from);
            const wrapper = document.createElement('span');
            wrapper.className = active ? CLASS_NAMES.MU_HIGHLIGHT : CLASS_NAMES.MU_SELECTION;
            wrapper.setAttribute(HIGHLIGHT_ATTRIBUTE, '');
            matched.replaceWith(wrapper);
            wrapper.appendChild(matched);
        }
    }
}

/** Visible text of a selection inside one preview, or `''` if it is elsewhere or spans separate runs. */
export function previewSelectionText(root: HTMLElement, selection: Selection | null): string {
    if (!selection?.rangeCount || selection.isCollapsed)
        return '';
    const range = selection.getRangeAt(0);
    const container = range.commonAncestorContainer;
    const element = container instanceof Element ? container : container.parentElement;
    const preview = element?.closest<HTMLElement>(`.${CLASS_NAMES.MU_HTML_PREVIEW}`);
    if (!preview || !root.contains(preview))
        return '';

    const selected = visibleRuns(preview)
        .map(run => [...run.text]
            .filter((_, i) => {
                const character = run.characters[i];
                return character
                    && range.comparePoint(character.node, character.offset) >= 0
                    && range.comparePoint(character.node, character.offset + 1) <= 0;
            })
            .join(''))
        .filter(Boolean);

    return selected.length === 1 ? selected[0] : '';
}
