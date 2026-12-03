// @vitest-environment happy-dom
import type { Muya } from '../../../../muya';
import type { IDiagramMeta, IDiagramState } from '../../../../state/types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLASS_NAMES } from '../../../../config';
import I18n from '../../../../i18n';
import { en } from '../../../../locales/en';
import { zhCN } from '../../../../locales/zh-CN';
import DiagramPreview from '../diagramPreview';

// The diagram renderer (`utils/diagram` default export) dynamically imports
// heavy renderer packages (mermaid / vega / flowchart) that don't load under
// happy-dom. We mock it so:
//   - the "valid" path never runs (we only characterize empty + error states),
//   - the "invalid" path can throw a controlled message we assert is sanitized.
const loadRendererMock = vi.fn();
vi.mock('../../../../utils/diagram', () => ({
    default: (...args: unknown[]) => loadRendererMock(...args),
}));

const bootedHosts: HTMLElement[] = [];

afterEach(() => {
    while (bootedHosts.length) bootedHosts.pop()!.remove();
    loadRendererMock.mockReset();
});

// Build a structurally-typed fake `Muya` carrying only what DiagramPreview
// touches: an `i18n` with `.t(key)` and `options` with the diagram themes.
function makeFakeMuya(locale = en): { muya: Muya; i18n: I18n } {
    const muya = {
        options: {
            mermaidTheme: 'default',
            vegaTheme: 'default',
            sequenceTheme: 'hand',
        },
    } as unknown as Muya;
    const i18n = new I18n(muya, locale);
    (muya as unknown as { i18n: I18n }).i18n = i18n;
    return { muya, i18n };
}

function makeState(text: string, type: IDiagramMeta['type'] = 'mermaid'): IDiagramState {
    return {
        name: 'diagram',
        text,
        meta: { lang: 'yaml', type },
    };
}

// DiagramPreview's constructor fires `update()` unawaited. To get a
// deterministic DOM, construct it, then await our own `update()` call.
function makePreview(text: string, type: IDiagramMeta['type'] = 'mermaid', locale = en) {
    const { muya, i18n } = makeFakeMuya(locale);
    const preview = new DiagramPreview(muya, makeState(text, type));
    bootedHosts.push(preview.domNode!);
    return { preview, muya, i18n };
}

describe('diagramPreview — empty state', () => {
    it('renders the empty-state class + localized "Empty Diagram" for empty code', async () => {
        const { preview } = makePreview('');
        await preview.update('');

        const html = preview.domNode!.innerHTML;
        expect(html).toContain(`class="${CLASS_NAMES.MU_EMPTY}"`);
        expect(CLASS_NAMES.MU_EMPTY).toBe('mu-empty');
        expect(html).toContain('Empty Diagram');
    });

    it('localizes the empty-state label via i18n (zh-CN)', async () => {
        const { preview } = makePreview('', 'mermaid', zhCN);
        await preview.update('');

        const html = preview.domNode!.innerHTML;
        expect(html).toContain(`class="${CLASS_NAMES.MU_EMPTY}"`);
        expect(html).toContain('空图表');
    });
});

describe('diagramPreview — invalid / error state', () => {
    it('renders the error class + localized "Invalid Diagram Code" when the renderer throws', async () => {
        loadRendererMock.mockRejectedValue(new Error('Unknown diagram name mermaid'));
        const { preview } = makePreview('graph TD; A-->B');
        await preview.update('graph TD; A-->B');

        const html = preview.domNode!.innerHTML;
        expect(html).toContain('class="mu-diagram-error"');
        expect(html).toContain('Invalid Diagram Code');
        expect(html).toContain('class="mu-diagram-error-detail"');
        expect(html).toContain('Unknown diagram name mermaid');
    });

    it('sanitizes the error detail (escapes embedded HTML so no raw tag survives)', async () => {
        loadRendererMock.mockRejectedValue(new Error('boom <img src=x onerror=alert(1)>'));
        const { preview } = makePreview('graph TD; A-->B');
        await preview.update('graph TD; A-->B');

        const detail = preview.domNode!.querySelector('.mu-diagram-error-detail')!;
        expect(detail).not.toBeNull();
        expect(detail.querySelector('img')).toBeNull();
        expect(preview.domNode!.querySelector('img')).toBeNull();
        expect(detail.textContent).toContain('boom');
    });

    it('localizes the error label via i18n (zh-CN)', async () => {
        loadRendererMock.mockRejectedValue(new Error('nope'));
        const { preview } = makePreview('graph TD; A-->B', 'mermaid', zhCN);
        await preview.update('graph TD; A-->B');

        const html = preview.domNode!.innerHTML;
        expect(html).toContain('class="mu-diagram-error"');
        expect(html).toContain('图表渲染失败');
    });
});

describe('diagramPreview — clickHandler routing', () => {
    it.each(['svg', 'img'])('opens a successfully rendered %s while reading', async (tag) => {
        loadRendererMock.mockResolvedValue({
            parse: () => ({
                drawSVG: (target: HTMLElement) => {
                    target.innerHTML = `<${tag} width="10" height="10"></${tag}>`;
                },
            }),
        });
        const { preview, muya } = makePreview('', 'flowchart');
        const emit = vi.fn();
        Object.assign(muya, { isReadOnly: true, eventCenter: { emit } });
        await preview.update('st=>start: go');
        preview.domNode!.click();

        expect(emit).toHaveBeenCalledExactlyOnceWith('preview-diagram', {
            type: 'flowchart',
            code: 'st=>start: go',
            preview: preview.domNode,
            label: muya.i18n.t('Diagram'),
        });
    });

    it('does not infer successful rendering from injected DOM', () => {
        const { preview, muya } = makePreview('');
        const emit = vi.fn();
        Object.assign(muya, { isReadOnly: true, eventCenter: { emit } });
        preview.domNode!.innerHTML = '<svg></svg>';
        preview.domNode!.click();
        expect(emit).not.toHaveBeenCalled();
    });

    it('resets preview eligibility during loading and after failure or empty content', async () => {
        loadRendererMock.mockResolvedValue({ parse: () => ({ drawSVG: vi.fn() }) });
        const { preview, muya } = makePreview('', 'flowchart');
        const emit = vi.fn();
        Object.assign(muya, { isReadOnly: true, eventCenter: { emit } });
        await preview.update('valid');
        preview.domNode!.click();
        expect(emit).toHaveBeenCalledTimes(1);
        emit.mockClear();
        loadRendererMock.mockRejectedValue(new Error('invalid'));
        const pending = preview.update('invalid');
        preview.domNode!.click();
        await pending;
        preview.domNode!.click();
        await preview.update('');
        preview.domNode!.click();
        expect(emit).not.toHaveBeenCalled();
    });

    it('preventDefault + stopPropagation + setCursor(0,0) on the parent first content', () => {
        const { preview } = makePreview('');
        const setCursor = vi.fn();
        const cursorBlock = { setCursor };
        const parent = {
            firstContentInDescendant: vi.fn(() => cursorBlock),
        };
        preview.parent = parent as unknown as DiagramPreview['parent'];

        const event = {
            preventDefault: vi.fn(),
            stopPropagation: vi.fn(),
        } as unknown as Event;

        preview.clickHandler(event);

        expect(event.preventDefault).toHaveBeenCalledTimes(1);
        expect(event.stopPropagation).toHaveBeenCalledTimes(1);
        expect(parent.firstContentInDescendant).toHaveBeenCalledTimes(1);
        expect(setCursor).toHaveBeenCalledWith(0, 0);
    });

    it('still preventDefault/stopPropagation but does not throw when parent is null', () => {
        const { preview } = makePreview('');
        preview.parent = null;

        const event = {
            preventDefault: vi.fn(),
            stopPropagation: vi.fn(),
        } as unknown as Event;

        expect(() => preview.clickHandler(event)).not.toThrow();
        expect(event.preventDefault).toHaveBeenCalledTimes(1);
        expect(event.stopPropagation).toHaveBeenCalledTimes(1);
    });

    it('does not throw when parent has no content (firstContentInDescendant returns null)', () => {
        const { preview } = makePreview('');
        const parent = {
            firstContentInDescendant: vi.fn(() => null),
        };
        preview.parent = parent as unknown as DiagramPreview['parent'];

        const event = {
            preventDefault: vi.fn(),
            stopPropagation: vi.fn(),
        } as unknown as Event;

        expect(() => preview.clickHandler(event)).not.toThrow();
        expect(parent.firstContentInDescendant).toHaveBeenCalledTimes(1);
    });
});

// Pins that the diagram-theme options flow from muya.options through
// renderDiagram into the underlying renderer call (not just that the
// default options carry the right value — diagramFlowchartSequence.spec
// only asserts MUYA_DEFAULT_OPTIONS.sequenceTheme === 'hand').
describe('diagramPreview — renderer theme pass-through', () => {
    // The constructor fires update() unawaited, so assert on lastCall — our
    // explicit update() (after mutating the option) is always the latest.
    it('passes sequenceTheme into the sequence renderer drawSVG options (simple)', async () => {
        const drawSVG = vi.fn();
        loadRendererMock.mockResolvedValue({ parse: () => ({ drawSVG }) });

        const { preview, muya } = makePreview('Alice->Bob: Hi', 'sequence');
        muya.options.sequenceTheme = 'simple';
        await preview.update('Alice->Bob: Hi');

        expect(drawSVG).toHaveBeenCalled();
        expect(drawSVG.mock.lastCall![1]).toMatchObject({ theme: 'simple' });
    });

    it('defaults sequenceTheme to the muya option value (hand) when unchanged', async () => {
        const drawSVG = vi.fn();
        loadRendererMock.mockResolvedValue({ parse: () => ({ drawSVG }) });

        const { preview } = makePreview('Alice->Bob: Hi', 'sequence');
        await preview.update('Alice->Bob: Hi');

        expect(drawSVG).toHaveBeenCalled();
        expect(drawSVG.mock.lastCall![1]).toMatchObject({ theme: 'hand' });
    });

    it('passes vegaTheme + ast:true into the vega-lite renderer options', async () => {
        const render = vi.fn();
        loadRendererMock.mockResolvedValue(render);

        const { preview, muya } = makePreview('{}', 'vega-lite');
        muya.options.vegaTheme = 'dark';
        await preview.update('{"mark":"bar"}');

        expect(render).toHaveBeenCalled();
        expect(render.mock.lastCall![2]).toMatchObject({
            theme: 'dark',
            ast: true,
            actions: false,
            tooltip: false,
            renderer: 'svg',
        });
    });
});

describe('diagramPreview — accessible name', () => {
    it('marks a rendered diagram as an image named by its <title>', async () => {
        loadRendererMock.mockResolvedValue({
            parse: () => ({
                drawSVG: (target: HTMLElement) => {
                    target.innerHTML = '<svg width="10" height="10"><title>Order flow</title></svg>';
                },
            }),
        });

        const { preview } = makePreview('st=>start: go', 'flowchart');
        await preview.update('st=>start: go');

        expect(preview.domNode!.getAttribute('role')).toBe('img');
        expect(preview.domNode!.getAttribute('aria-label')).toBe('Order flow');
    });

    it('falls back to the localized diagram label', async () => {
        loadRendererMock.mockResolvedValue({
            parse: () => ({
                drawSVG: (target: HTMLElement) => {
                    target.innerHTML = '<svg width="10" height="10"></svg>';
                },
            }),
        });

        const { preview, i18n } = makePreview('st=>start: go', 'flowchart', zhCN);
        await preview.update('st=>start: go');

        expect(preview.domNode!.getAttribute('aria-label')).toBe(i18n.t('Diagram'));
        expect(i18n.t('Diagram')).not.toBe('Diagram');
    });

    it('leaves the error state readable instead of hiding it behind role="img"', async () => {
        loadRendererMock.mockRejectedValue(new Error('boom'));

        const { preview } = makePreview('graph TD', 'mermaid');
        await preview.update('graph TD');

        expect(preview.domNode!.getAttribute('role')).toBeNull();
        expect(preview.domNode!.getAttribute('aria-label')).toBeNull();
    });

    it('leaves the empty state readable', async () => {
        const { preview } = makePreview('', 'mermaid');
        await preview.update('');

        expect(preview.domNode!.getAttribute('role')).toBeNull();
        expect(preview.domNode!.getAttribute('aria-label')).toBeNull();
    });

    it('drops a stale name when a working diagram is edited into a broken one', async () => {
        loadRendererMock.mockResolvedValue({
            parse: () => ({
                drawSVG: (target: HTMLElement) => {
                    target.innerHTML = '<svg width="10" height="10"><title>Order flow</title></svg>';
                },
            }),
        });

        const { preview } = makePreview('st=>start: go', 'flowchart');
        await preview.update('st=>start: go');
        expect(preview.domNode!.getAttribute('aria-label')).toBe('Order flow');

        loadRendererMock.mockRejectedValue(new Error('boom'));
        await preview.update('nonsense');

        expect(preview.domNode!.getAttribute('role')).toBeNull();
        expect(preview.domNode!.getAttribute('aria-label')).toBeNull();
    });
});

describe('diagramPreview — mermaid links', () => {
    const LINKED_SVG = '<svg width="10" height="10"><a xlink:href="./notes.md" target="_blank">'
        + '<g class="node clickable" title="Open notes"><text>A</text></g></a></svg>';

    function mockMermaid() {
        loadRendererMock.mockResolvedValue({
            initialize: vi.fn(),
            parse: vi.fn(),
            render: vi.fn(async () => ({ svg: LINKED_SVG })),
        });
    }

    async function renderLinked(isReadOnly: boolean) {
        mockMermaid();
        const { preview, muya } = makePreview('');
        const emit = vi.fn();
        Object.assign(muya, { isReadOnly, eventCenter: { emit } });
        await preview.update('graph TD; A; click A href "./notes.md" "Open notes"');
        return { preview, emit, link: preview.domNode!.querySelector('a')! };
    }

    it('exposes the tooltip and target through a native SVG title', async () => {
        const { link } = await renderLinked(true);

        expect(link.querySelector(':scope > title')!.textContent).toBe('Open notes\n./notes.md');
        expect(link.querySelector('[title]')).toBeNull();
        expect(link.hasAttribute('target')).toBe(false);
        expect(link.classList.contains('mu-diagram-link')).toBe(true);
    });

    it('follows the link instead of opening the diagram viewer while reading', async () => {
        const { emit, link } = await renderLinked(true);
        const text = link.querySelector('text')!;
        const event = new MouseEvent('click', { bubbles: true, cancelable: true });
        text.dispatchEvent(event);

        expect(event.defaultPrevented).toBe(true);
        expect(emit).toHaveBeenCalledExactlyOnceWith('format-click', {
            event,
            formatType: 'link',
            data: { href: './notes.md' },
        });
    });

    it('follows the link only on a modifier click while editing', async () => {
        const { preview, emit, link } = await renderLinked(false);
        preview.parent = null;
        link.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(emit).not.toHaveBeenCalled();

        link.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
        expect(emit).toHaveBeenCalledWith('format-click', expect.objectContaining({
            data: { href: './notes.md' },
        }));
    });
});
