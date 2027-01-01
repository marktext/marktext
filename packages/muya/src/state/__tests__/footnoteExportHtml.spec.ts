// @vitest-environment happy-dom

import { describe, expect, it } from 'vitest';
import { MarkdownToHtml } from '../markdownToHtml';

// The styled-HTML / PDF export path goes through `MarkdownToHtml.renderHtml`,
// which (unlike the spec-conformance `renderToStaticHTML`) historically never
// ran the footnote post-processing. So an exported document left inline `[^id]`
// refs as literal text and footnote definitions as raw
// `<div class="footnote-block">` blocks (the `data-identifier` already stripped
// by DOMPurify) — the bottom footnotes section never appeared. These assert the
// export path now produces the standard GFM / pandoc footnote shape.

const MUYA_FOOTNOTES_ON = {
    options: { texMathDollars: true, footnote: true },
} as unknown as ConstructorParameters<typeof MarkdownToHtml>[1];

async function renderExport(markdown: string): Promise<string> {
    return new MarkdownToHtml(markdown, MUYA_FOOTNOTES_ON).renderHtml();
}

describe('footnote post-processing in MarkdownToHtml export', () => {
    const MD = [
        'Here is a ref[^1] and another[^2].',
        '',
        '[^1]: First note.',
        '',
        '[^2]: Second note.',
        '',
    ].join('\n');

    it('numbers inline references as <sup class="footnote-ref">', async () => {
        const out = await renderExport(MD);

        expect(out).toMatch(
            /<sup class="footnote-ref"><a href="#fn-1" id="fnref-1">1<\/a><\/sup>/,
        );
        expect(out).toMatch(
            /<sup class="footnote-ref"><a href="#fn-2" id="fnref-2">2<\/a><\/sup>/,
        );
        expect(out).not.toMatch(/ref\[\^1\]/);
        expect(out).not.toMatch(/another\[\^2\]/);
    });

    it('emits a bottom <section class="footnotes"> with backrefs', async () => {
        const out = await renderExport(MD);

        expect(out).toContain('<section class="footnotes">');
        expect(out).toMatch(/<li id="fn-1">[\s\S]*First note\./);
        expect(out).toMatch(/<li id="fn-2">[\s\S]*Second note\./);
        expect(out).toMatch(/<a href="#fnref-1" class="footnote-backref">↩<\/a>/);
        expect(out).not.toContain('footnote-block');
    });

    it('keeps a note body that contains a <div> inside its footnote', async () => {
        const out = await renderExport([
            'Claim[^1].',
            '',
            '[^1]: <div>boxed</div>',
            '',
            '    after the box',
            '',
        ].join('\n'));

        const [body, section] = out.split('<section class="footnotes">');
        expect(body).not.toContain('after the box');
        expect(section).toMatch(/<li id="fn-1">[\s\S]*boxed[\s\S]*after the box[\s\S]*<\/li>/);
    });

    it('puts the backref in the last Markdown paragraph, not in raw HTML after it', async () => {
        const out = await renderExport([
            'Claim[^1].',
            '',
            '[^1]: Intro paragraph.',
            '',
            '    <div><p>boxed</p></div>',
            '',
        ].join('\n'));

        expect(out).toContain('Intro paragraph. <a href="#fnref-1" class="footnote-backref">↩</a></p>');
        expect(out).toContain('<div><p>boxed</p></div>');
    });
});
