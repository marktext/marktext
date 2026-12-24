// @vitest-environment happy-dom

import { expect, it } from 'vitest';
import { getClipBoardHtml } from '../getClipboardHtml';
import { getHighlightHtml } from '../getHighlightHtml';
import { lexBlock } from '../lexBlock';

const line = 'a'.repeat(21_333_333);

it('keeps a long line and the paragraph after it intact (#6313)', () => {
    const tokens = lexBlock(`${line}\n\nLast paragraph\n`);
    expect(tokens.map(token => token.type)).toEqual(['paragraph', 'space', 'paragraph']);
    expect(tokens[0].raw === line).toBe(true);
    expect(tokens[2].raw.trim()).toBe('Last paragraph');
});

it('recognizes a long multiline Setext heading after a link definition', () => {
    const heading = `Title\n${line}\n===\n`;
    const tokens = lexBlock(`[ref]: /url\n${heading}`);
    expect(tokens[1]).toMatchObject({ type: 'heading', depth: 1, headingStyle: 'setext' });
    expect(tokens[1].raw === heading).toBe(true);
});

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1">${' '.repeat(16_000_000)}</svg>`;
const url = `data:image/svg+xml;base64,${btoa(svg)}`;

it('copies a long image destination with its title', () => {
    const html = getClipBoardHtml(`![photo](${url} "title")`);
    expect(html.includes(`src="${url}"`)).toBe(true);
    expect(html.includes('title="title"')).toBe(true);
});

it('keeps the long destination when an alert body is parsed again', () => {
    const html = getClipBoardHtml(`> [!NOTE]\n> ![photo](${url})`, { githubAlerts: true });
    expect(html.includes(`src="${url}"`)).toBe(true);
});

it('exports a long angle-bracket destination with fancy lists enabled', () => {
    const html = getHighlightHtml(`![photo](<${url}>)`, { fancyLists: true });
    expect(html.includes(`src="${url}"`)).toBe(true);
});
