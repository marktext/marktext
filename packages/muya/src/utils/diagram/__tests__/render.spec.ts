// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { applyLabelTagsToSvgText, finalizeRenderedDiagram, withMermaidInit } from '../render';

const hosts: HTMLElement[] = [];

afterEach(() => {
    while (hosts.length) hosts.pop()!.remove();
});

function makeTarget(html = ''): HTMLElement {
    const target = document.createElement('div');
    target.innerHTML = html;
    document.body.appendChild(target);
    hosts.push(target);
    return target;
}

const FALLBACK = 'Diagram';

describe('finalizeRenderedDiagram — viewBox', () => {
    it('derives a viewBox from the pixel width/height of an svg that has none', () => {
        const target = makeTarget('<svg width="640" height="480"></svg>');

        finalizeRenderedDiagram(target, FALLBACK);

        expect(target.querySelector('svg')!.getAttribute('viewBox')).toBe('0 0 640 480');
    });

    it('leaves an existing viewBox untouched', () => {
        const target = makeTarget('<svg viewBox="0 0 10 20" width="640" height="480"></svg>');

        finalizeRenderedDiagram(target, FALLBACK);

        expect(target.querySelector('svg')!.getAttribute('viewBox')).toBe('0 0 10 20');
    });

    it('applies once an svg that mounts before its dimensions gets sized', async () => {
        const target = makeTarget();

        finalizeRenderedDiagram(target, FALLBACK);

        target.innerHTML = '<svg></svg>';
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(target.querySelector('svg')!.getAttribute('viewBox')).toBeNull();
        expect(target.getAttribute('role')).toBeNull();

        const svg = target.querySelector('svg')!;
        svg.setAttribute('width', '300');
        svg.setAttribute('height', '150');
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(svg.getAttribute('viewBox')).toBe('0 0 300 150');
        expect(target.getAttribute('role')).toBe('img');
    });
});

describe('finalizeRenderedDiagram — giving up on a render', () => {
    it('stops describing a diagram once the caller cancels', async () => {
        const target = makeTarget();

        const cancel = finalizeRenderedDiagram(target, FALLBACK);
        cancel();

        target.innerHTML = '<svg width="300" height="150"></svg>';
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(target.getAttribute('role')).toBeNull();
        expect(target.getAttribute('aria-label')).toBeNull();
    });

    it('is safe to cancel a render that already finished', () => {
        const target = makeTarget('<svg viewBox="0 0 1 1"></svg>');

        const cancel = finalizeRenderedDiagram(target, FALLBACK);
        cancel();

        expect(target.getAttribute('role')).toBe('img');
    });
});

describe('finalizeRenderedDiagram — accessible name', () => {
    it('marks the target as an image', () => {
        const target = makeTarget('<svg viewBox="0 0 1 1"></svg>');

        finalizeRenderedDiagram(target, FALLBACK);

        expect(target.getAttribute('role')).toBe('img');
    });

    it('names the diagram from its <title>', () => {
        const target = makeTarget('<svg viewBox="0 0 1 1"><title>Order flow</title></svg>');

        finalizeRenderedDiagram(target, FALLBACK);

        expect(target.getAttribute('aria-label')).toBe('Order flow');
    });

    it('names the diagram from its <desc>', () => {
        const target = makeTarget('<svg viewBox="0 0 1 1"><desc>Three services talking</desc></svg>');

        finalizeRenderedDiagram(target, FALLBACK);

        expect(target.getAttribute('aria-label')).toBe('Three services talking');
    });

    it('joins a title and a description', () => {
        const target = makeTarget(
            '<svg viewBox="0 0 1 1"><title>Order flow</title><desc>Three services talking</desc></svg>',
        );

        finalizeRenderedDiagram(target, FALLBACK);

        expect(target.getAttribute('aria-label')).toBe('Order flow. Three services talking');
    });

    it('prefers an aria-label the renderer already put on the svg', () => {
        const target = makeTarget(
            '<svg viewBox="0 0 1 1" aria-label="Explicit"><title>Order flow</title></svg>',
        );

        finalizeRenderedDiagram(target, FALLBACK);

        expect(target.getAttribute('aria-label')).toBe('Explicit');
    });

    it('ignores the boilerplate <desc> Raphael stamps on flowchart.js output', () => {
        const target = makeTarget(
            '<svg viewBox="0 0 1 1"><desc>Created with Raphaël 2.1.0</desc></svg>',
        );

        finalizeRenderedDiagram(target, FALLBACK);

        expect(target.getAttribute('aria-label')).toBe(FALLBACK);
    });

    it('falls back when the svg carries no accessible text', () => {
        const target = makeTarget('<svg viewBox="0 0 1 1"><g></g></svg>');

        finalizeRenderedDiagram(target, FALLBACK);

        expect(target.getAttribute('aria-label')).toBe(FALLBACK);
    });

    it('names a server-rendered PlantUML image', () => {
        const target = makeTarget('<img src="https://www.plantuml.com/plantuml/svg/abc">');

        finalizeRenderedDiagram(target, FALLBACK);

        expect(target.getAttribute('role')).toBe('img');
        expect(target.getAttribute('aria-label')).toBe(FALLBACK);
    });

    it('ignores a nested title that belongs to a shape rather than the diagram', () => {
        const target = makeTarget(
            '<svg viewBox="0 0 1 1"><g><title>Node A</title></g></svg>',
        );

        finalizeRenderedDiagram(target, FALLBACK);

        expect(target.getAttribute('aria-label')).toBe(FALLBACK);
    });
});

describe('withMermaidInit', () => {
    it('puts the directive in front of plain diagram code', () => {
        expect(withMermaidInit('graph TD\n  A-->B', { htmlLabels: false }))
            .toBe('%%{init: {"htmlLabels":false}}%%\ngraph TD\n  A-->B');
    });

    it('puts the directive after a YAML frontmatter block', () => {
        const code = '---\nconfig:\n  theme: forest\n---\ngraph TD\n  A-->B';

        expect(withMermaidInit(code, { htmlLabels: false })).toBe(
            '---\nconfig:\n  theme: forest\n---\n%%{init: {"htmlLabels":false}}%%\ngraph TD\n  A-->B',
        );
    });

    it('survives CRLF frontmatter', () => {
        const code = '---\r\nconfig:\r\n---\r\ngraph TD';

        expect(withMermaidInit(code, { htmlLabels: false }))
            .toBe('---\r\nconfig:\r\n---\r\n%%{init: {"htmlLabels":false}}%%\ngraph TD');
    });

    it('is idempotent', () => {
        const once = withMermaidInit('graph TD', { htmlLabels: false });

        expect(withMermaidInit(once, { htmlLabels: false })).toBe(once);
    });

    it('leaves a `---` that is not frontmatter alone', () => {
        expect(withMermaidInit('graph TD\n---\n', { htmlLabels: false }))
            .toBe('%%{init: {"htmlLabels":false}}%%\ngraph TD\n---\n');
    });
});

// Mermaid's SVG-text labels: one outer tspan per line, one inner tspan per word.
function svgLabel(...rows: string[][]): SVGTextElement {
    const target = makeTarget(`<svg><text>${rows.map(words =>
        `<tspan class="text-outer-tspan row">${words.map(word =>
            `<tspan class="text-inner-tspan" font-weight="normal" font-style="normal">${word}</tspan>`,
        ).join('')}</tspan>`,
    ).join('')}</text></svg>`);
    return target.querySelector('text')!;
}

function words(text: SVGTextElement) {
    return [...text.querySelectorAll('tspan.text-inner-tspan')].map(tspan => ({
        text: tspan.textContent,
        weight: tspan.getAttribute('font-weight'),
        style: tspan.getAttribute('font-style'),
    }));
}

describe('applyLabelTagsToSvgText', () => {
    it('drops tag words and shows <b> and <i> as bold and italic', () => {
        const text = svgLabel(['Start', ' &lt;b&gt;', ' bold', ' &lt;/b&gt;', ' &lt;i&gt;', ' it', ' &lt;/i&gt;', ' end']);

        applyLabelTagsToSvgText(text.ownerSVGElement!, 'A["Start <b>bold</b> <i>it</i> end"]');

        expect(words(text)).toEqual([
            { text: 'Start', weight: 'normal', style: 'normal' },
            { text: ' bold', weight: 'bold', style: 'normal' },
            { text: ' it', weight: 'normal', style: 'italic' },
            { text: ' end', weight: 'normal', style: 'normal' },
        ]);
    });

    it('treats <strong> and <em> like <b> and <i>, and drops other tags', () => {
        const text = svgLabel(['&lt;strong&gt;', ' a', ' &lt;/strong&gt;', ' &lt;em&gt;', ' b', ' &lt;/em&gt;', ' &lt;span style="color:red"&gt;', ' c', ' &lt;/span&gt;']);

        applyLabelTagsToSvgText(text.ownerSVGElement!, 'A["<strong>a</strong> <em>b</em> <span style=color:red>c</span>"]');

        expect(words(text)).toEqual([
            { text: 'a', weight: 'bold', style: 'normal' },
            { text: ' b', weight: 'normal', style: 'italic' },
            { text: ' c', weight: 'normal', style: 'normal' },
        ]);
    });

    it('keeps a tag open across wrapped lines of the same label', () => {
        const text = svgLabel(['&lt;b&gt;', ' one'], ['two', ' &lt;/b&gt;', ' three']);

        applyLabelTagsToSvgText(text.ownerSVGElement!, 'A["<b>one two</b> three"]');

        expect(words(text).map(word => [word.text, word.weight])).toEqual([
            ['one', 'bold'],
            ['two', 'bold'],
            [' three', 'normal'],
        ]);
    });

    it('does not carry an unclosed tag into the next label', () => {
        const target = makeTarget(`<svg>
            <text><tspan class="text-outer-tspan"><tspan class="text-inner-tspan">&lt;b&gt;</tspan><tspan class="text-inner-tspan"> a</tspan></tspan></text>
            <text><tspan class="text-outer-tspan"><tspan class="text-inner-tspan">b</tspan></tspan></text>
        </svg>`);

        applyLabelTagsToSvgText(target.querySelector('svg')!, 'A["<b>a"] --> B["b"]');

        const [first, second] = target.querySelectorAll('text');
        expect(words(first)).toEqual([{ text: 'a', weight: 'bold', style: null }]);
        expect(words(second)).toEqual([{ text: 'b', weight: null, style: null }]);
    });

    it('leaves text that only looks like a comparison alone', () => {
        const text = svgLabel(['a', ' &lt;', ' b', ' &gt;', ' c', ' &lt;3&gt;']);

        applyLabelTagsToSvgText(text.ownerSVGElement!, 'A["a < b > c <3>"]');

        expect(words(text).map(word => word.text)).toEqual(['a', ' <', ' b', ' >', ' c', ' <3>']);
    });

    it('keeps a word that looks like a tag but is not written as one in the source', () => {
        const text = svgLabel(['+get(x)', ' :', ' &lt;T&gt;'], ['a', ' &lt;b&gt;', ' literal', ' &lt;/b&gt;', ' z']);

        applyLabelTagsToSvgText(text.ownerSVGElement!, 'classDiagram\n  class A {\n    +get(x) ~T~\n    a #lt;b#gt; literal #lt;/b#gt; z\n  }');

        expect(words(text).map(word => [word.text, word.weight])).toEqual([
            ['+get(x)', 'normal'],
            [' :', 'normal'],
            [' <T>', 'normal'],
            ['a', 'normal'],
            [' <b>', 'normal'],
            [' literal', 'normal'],
            [' </b>', 'normal'],
            [' z', 'normal'],
        ]);
    });
});
