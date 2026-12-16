import loadRenderer from './index';
import { renderMermaid } from './mermaid';

const RAPHAEL_DESC = /^Created with Rapha/;

// Supply a viewBox for fixed-size SVGs so responsive sizing scales instead of clips.
// Return false until dimensions are available.
function sizeSvg(svg: Element): boolean {
    if (svg.getAttribute('viewBox'))
        return true;
    const width = Number.parseFloat(svg.getAttribute('width') ?? '');
    const height = Number.parseFloat(svg.getAttribute('height') ?? '');
    if (width > 0 && height > 0) {
        svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
        return true;
    }
    return false;
}

function accessibleName(media: Element, fallback: string): string {
    if (media.tagName.toLowerCase() !== 'svg')
        return fallback;

    const explicit = media.getAttribute('aria-label');
    if (explicit)
        return explicit;

    let title = '';
    let desc = '';
    for (const child of Array.from(media.children)) {
        const tag = child.tagName.toLowerCase();
        if (tag === 'title' && !title)
            title = (child.textContent ?? '').trim();
        else if (tag === 'desc' && !desc)
            desc = (child.textContent ?? '').trim();
    }
    // flowchart.js draws through Raphael, which stamps its own <desc> on every diagram.
    if (RAPHAEL_DESC.test(desc))
        desc = '';

    return [title, desc].filter(Boolean).join('. ') || fallback;
}

function applyFinalizations(target: HTMLElement, fallback: string): boolean {
    const media = target.querySelector('svg, img');
    if (!media)
        return false;
    if (media.tagName.toLowerCase() === 'svg' && !sizeSvg(media))
        return false;

    target.setAttribute('role', 'img');
    target.setAttribute('aria-label', accessibleName(media, fallback));

    return true;
}

// drawSVG may finish after fonts load. Observe until the SVG and dimensions arrive.
export function finalizeRenderedDiagram(target: HTMLElement, fallbackLabel: string): () => void {
    if (applyFinalizations(target, fallbackLabel))
        return () => {};

    const observer = new MutationObserver(() => {
        if (applyFinalizations(target, fallbackLabel))
            observer.disconnect();
    });
    observer.observe(target, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['width', 'height'],
    });
    // Safety net so the observer can't leak if the diagram never renders.
    const timer = setTimeout(() => observer.disconnect(), 5000);

    // The render owner must cancel observation when its target is replaced.
    return () => {
        clearTimeout(timer);
        observer.disconnect();
    };
}

const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---\r?\n/;

// Export-only options must not become defaults for subsequent previews.
export function withMermaidInit(code: string, config: Record<string, unknown>): string {
    const directive = `%%{init: ${JSON.stringify(config)}}%%`;
    const frontmatter = FRONTMATTER.exec(code)?.[0] ?? '';
    const body = code.slice(frontmatter.length);

    return body.startsWith(directive)
        ? code
        : `${frontmatter}${directive}\n${body}`;
}

// One whole tag such as `<b>`, `</em>` or `<span style="...">`, as a single word.
const LABEL_TAG = /^\s*<(\/?)([a-z][\w-]*)(?:\s[^<>]*)?\/?>$/i;
const BOLD_TAGS = new Set(['b', 'strong']);
const ITALIC_TAGS = new Set(['i', 'em']);

// Mermaid's SVG-text labels (`htmlLabels: false`) print inline HTML tags as words, one
// `tspan.text-inner-tspan` each (#6228). Drop those words and render <b>/<strong> as bold
// and <i>/<em> as italic, as the HTML labels of the preview do. Other tags are dropped
// with their formatting. A word counts as a tag only when `code`, the diagram source,
// writes that tag: class diagram generics (`~T~` draws `<T>`) and escaped tags
// (`#lt;b#gt;`) reach the SVG as the same text and must stay. The label keeps the size
// and lines Mermaid laid out with the tags in it, so a line that held only tags is empty.
export function applyLabelTagsToSvgText(svg: Element, code: string): void {
    const source = code.toLowerCase();
    for (const text of Array.from(svg.querySelectorAll('text'))) {
        let bold = 0;
        let italic = 0;
        for (const word of Array.from(text.querySelectorAll('tspan.text-inner-tspan'))) {
            const tag = LABEL_TAG.exec(word.textContent ?? '');
            const name = tag?.[2].toLowerCase() ?? '';
            if (tag && new RegExp(`<${tag[1]}${name}[\\s/>]`).test(source)) {
                const step = tag[1] ? -1 : 1;
                if (BOLD_TAGS.has(name))
                    bold = Math.max(0, bold + step);
                else if (ITALIC_TAGS.has(name))
                    italic = Math.max(0, italic + step);
                word.remove();
                continue;
            }
            if (bold)
                word.setAttribute('font-weight', 'bold');
            if (italic)
                word.setAttribute('font-style', 'italic');
        }
        // Mermaid writes a space before every word but the first of a line.
        for (const line of Array.from(text.querySelectorAll('tspan.text-outer-tspan'))) {
            const first = line.querySelector('tspan.text-inner-tspan');
            if (first?.textContent?.startsWith(' '))
                first.textContent = first.textContent.slice(1);
        }
    }
}

export interface IRenderOptions {
    type: string;
    code: string;
    target: HTMLElement;
    vegaTheme: string;
    mermaidTheme: string;
    plantumlServer: string;
    sequenceTheme: 'hand' | 'simple';
}

export interface IExportRenderOptions extends IRenderOptions {
    // Disable foreignObject labels for rasterization: Chromium drops them in SVG images.
    htmlLabels: boolean;
}

export async function renderDiagramForExport({
    htmlLabels,
    ...options
}: IExportRenderOptions): Promise<void> {
    const code = options.type === 'mermaid' && !htmlLabels
        ? withMermaidInit(options.code, { htmlLabels: false })
        : options.code;

    await renderDiagram({ ...options, code });
    if (options.type === 'mermaid' && !htmlLabels)
        applyLabelTagsToSvgText(options.target, options.code);
}

export async function renderDiagram({
    type,
    code,
    target,
    vegaTheme,
    mermaidTheme,
    plantumlServer,
    sequenceTheme,
}: IRenderOptions) {
    if (type === 'mermaid') {
        await renderMermaid({ code, target, theme: mermaidTheme });
        return;
    }

    const render = await loadRenderer(type);
    const options = {};
    if (type === 'vega-lite') {
        Object.assign(options, {
            actions: false,
            tooltip: false,
            renderer: 'svg',
            theme: vegaTheme,
            ast: true,
        });
    }
    else if (type === 'sequence') {
        Object.assign(options, { theme: sequenceTheme });
    }

    if (type === 'plantuml') {
        const diagram = render.parse(code, plantumlServer);
        target.innerHTML = '';
        diagram.insertImgElement(target);
    }
    else if (type === 'vega-lite') {
        await render(target, JSON.parse(code), options);
    }
    else if (type === 'flowchart' || type === 'sequence') {
        const diagram = render.parse(code);
        target.innerHTML = '';
        diagram.drawSVG(target, options);
    }
}
