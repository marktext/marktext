import type { Page } from '@playwright/test';
import { expect, test } from '../fixtures/muya';

const FLOWCHART = 'flowchart TD\n    A["Ada Lovelace"] --> B["Charles Babbage"]';

interface RenderProbe {
    foreignObjects: number;
    labels: string[];
    boldWords: string[];
    italicWords: string[];
}

async function renderForExport(page: Page, htmlLabels: boolean, code = FLOWCHART): Promise<RenderProbe> {
    return page.evaluate(
        async ({ code, htmlLabels }) => {
            const host = document.createElement('div');
            host.style.cssText = 'position:fixed;left:-99999px;top:0';
            document.body.appendChild(host);
            try {
                await window.__e2e!.renderDiagramForExport({
                    type: 'mermaid',
                    code,
                    target: host,
                    htmlLabels,
                    mermaidTheme: 'default',
                    vegaTheme: 'latimes',
                    plantumlServer: 'https://www.plantuml.com/plantuml',
                    sequenceTheme: 'hand',
                });

                return {
                    foreignObjects: host.querySelectorAll('foreignObject').length,
                    labels: [...host.querySelectorAll('text, tspan')]
                        .map(node => node.textContent?.trim() ?? '')
                        .filter(Boolean),
                    boldWords: [...host.querySelectorAll('tspan[font-weight="bold"]')]
                        .map(node => node.textContent?.trim() ?? ''),
                    italicWords: [...host.querySelectorAll('tspan[font-style="italic"]')]
                        .map(node => node.textContent?.trim() ?? ''),
                };
            }
            finally {
                host.remove();
            }
        },
        { code, htmlLabels },
    );
}

test.describe('mermaid export render', () => {
    test('mermaid draws flowchart labels in a foreignObject by default', async ({ page }) => {
        const probe = await renderForExport(page, true);

        expect(probe.foreignObjects).toBeGreaterThan(0);
    });

    test('htmlLabels:false draws the same labels as real <text>', async ({ page }) => {
        const probe = await renderForExport(page, false);

        expect(probe.foreignObjects).toBe(0);
        expect(probe.labels.join(' ')).toContain('Ada Lovelace');
        expect(probe.labels.join(' ')).toContain('Charles Babbage');
    });

    test('htmlLabels:false shows inline HTML tags as formatting, not as text (#6228)', async ({ page }) => {
        const probe = await renderForExport(page, false, 'flowchart TD\n    A["Ada <b>Lovelace</b> <i>wrote</i> it"]');

        const label = probe.labels.join(' ');
        expect(label).not.toMatch(/<\/?[bi]>/);
        expect(label).toContain('Ada');
        expect(probe.boldWords).toEqual(['Lovelace']);
        expect(probe.italicWords).toEqual(['wrote']);
    });

    test('htmlLabels:false keeps class diagram generics, which Mermaid draws as <T>', async ({ page }) => {
        const probe = await renderForExport(page, false, 'classDiagram\n    class Box {\n        +get(x) ~T~\n    }');

        expect(probe.labels.join(' ')).toContain('<T>');
    });
});
