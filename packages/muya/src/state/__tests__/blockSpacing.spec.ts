// @vitest-environment happy-dom
import type { TState } from '../types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Muya } from '../../muya';
import { MarkdownToState } from '../markdownToState';
import ExportMarkdown from '../stateToMarkdown';

vi.mock('../../utils/prism/index', () => ({
    default: {},
    walkTokens: () => null,
    loadedLanguages: new Set(),
    transformAliasToOrigin: (languages: string[]) => languages,
    loadLanguage: () => Promise.resolve([]),
    search: () => [],
}));

const OPTIONS = { frontMatter: true, footnote: true, githubAlerts: true, multilineBlockquote: true, texMathDollars: true };
const parse = (markdown: string) => new MarkdownToState(OPTIONS).generate(markdown);
const write = (states: TState[]) => new ExportMarkdown().generate(states);
const roundTrip = (markdown: string) => write(parse(markdown));

const editors: Muya[] = [];

afterEach(() => {
    editors.splice(0).forEach(editor => editor.destroy());
    document.getSelection()?.removeAllRanges();
    delete (window as Partial<Window>).MUYA_VERSION;
});

function boot(markdown: string): Muya {
    window.MUYA_VERSION = 'test';
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new Muya(host, { markdown, ...OPTIONS });
    muya.init();
    editors.push(muya);
    return muya;
}

function caretInBlock(muya: Muya, index: number) {
    const block = muya.editor.scrollPage!.find(index)!;
    const content = block.isParent() ? block.firstContentInDescendant()! : null;
    content!.setCursor(0, 0, true);
}

describe('blank lines between blocks', () => {
    it.each([
        ['heading and paragraph', '# a\nb\n'],
        ['heading and list', '# a\n- b\n'],
        ['heading and heading', '# a\n## b\n'],
        ['setext heading and paragraph', 'a\n=\nb\n'],
        ['paragraph and heading', 'a\n# b\n'],
        ['paragraph and bullet list', 'a:\n- b\n- c\n'],
        ['paragraph and task list', 'a:\n- [ ] b\n'],
        ['paragraph and ordered list', 'a:\n1. b\n2. c\n'],
        ['paragraph and fenced code', 'a\n```js\nb\n```\nc\n'],
        ['paragraph and quote', 'a\n> b\n'],
        ['paragraph and HTML', 'a\n<div>\nb\n</div>\n'],
        ['paragraph and thematic break', 'a\n***\nb\n'],
        ['paragraphs around math', 'a\n$$\nb\n$$\nc\n'],
        ['paragraph and math in a list', '- a\n  $$\n  b\n  $$\n- c\n'],
        ['paragraph and footnote', 'a[^1]\n[^1]: b\n'],
        ['HTML comments', '<!-- a -->\n<!-- b -->\nc\n'],
        ['list and heading', '- a\n# b\n'],
        ['list and fenced code', '- a\n```\nb\n```\n'],
        ['list and thematic break', '- a\n***\n'],
        ['quote and heading', '> a\n# b\n'],
        ['table and quote', '| a   |\n| --- |\n| b   |\n> c\n'],
        ['math and paragraph', '$$\na\n$$\nb\n'],
        ['reference definitions', '[a]: https://a.example\n[b]: https://b.example "B"\n[c]: <https://c.example>\n'],
        ['footnotes', '[^1]: a\n[^2]: b\n'],
        ['blocks in a quote', '> # a\n> b\n> - c\n'],
        ['blocks in an alert', '> [!NOTE]\n> a\n> ```\n> b\n> ```\n'],
        ['blocks in a fenced quote', '>>>\n# a\nb\n>>>\n'],
        ['several blank lines', '# a\n\n\nb\n\n\n\n- c\n\n\n## d\n'],
        ['several blank lines in a quote', '> a\n>\n>\n> b\n'],
        ['several blank lines after front matter', '---\na: b\n---\n\n\n# c\n'],
        ['usual spacing', '# a\n\nb\n\n- c\n\n```\nd\n```\n'],
    ])('keeps the source between %s', (_name, source) => {
        expect(roundTrip(source)).toBe(source);
    });

    it('keeps a list tight when a nested list is followed by another block', () => {
        const source = '- a\n  - b\n  ```\n  c\n  ```\n- d\n';
        expect(roundTrip(source)).toBe(source);
    });

    it.each(['b. c', 'ii. c', '(1) c'])('separates the fancy list %j from a paragraph', (item) => {
        const options = { ...OPTIONS, fancyLists: true };
        const states = new MarkdownToState(options).generate(`a\n# b\n${item}\n`);
        states.splice(1, 1);
        const markdown = new ExportMarkdown({ fancyLists: true }).generate(states);
        expect(markdown).toBe(`a\n\n${item}\n`);
    });

    it.each([
        ['an underline', '---'],
        ['an underlined heading', 'c\n==='],
        ['an empty list item', '- '],
        ['math that touches an underline', '$$\nc\n$$\n---'],
    ])('keeps a paragraph and math out of a heading made by %s', (_name, below) => {
        const states = parse(`a\n\n$$\nb\n$$\n${below}\n`);
        states[1].blankLinesBefore = 0;
        expect(parse(write(states)).map(state => state.name)).toEqual(states.map(state => state.name));
    });

    it('keeps a paragraph apart from math with an underline in it', () => {
        const states = parse('a\n\n$$\nb\n=\nc\n$$\n');
        states[1].blankLinesBefore = 0;
        expect(write(states)).toBe('a\n\n$$\nb\n=\nc\n$$\n');
    });

    it('records only spacing that differs from one blank line', () => {
        expect(parse('# a\nb\n\nc\n\n\nd\n')).toEqual([
            { name: 'atx-heading', meta: { level: 1 }, text: '# a' },
            { name: 'paragraph', text: 'b', blankLinesBefore: 0 },
            { name: 'paragraph', text: 'c' },
            { name: 'paragraph', text: 'd', blankLinesBefore: 2 },
        ]);
    });

    it('leaves list items and footnote bodies to their own rules', () => {
        const source = '- a\n\n\n- b\n  # c\n  d\n\n[^1]: e\n\n    # f\n    g\n';
        expect(JSON.stringify(parse(source))).not.toContain('blankLinesBefore');
    });

    it.each([
        ['paragraphs', '# a\n# b\nc\n', 1, '# a\nc\n'],
        ['a paragraph and the paragraph below a heading', 'a\n# b\nc\n', 1, 'a\n\nc\n'],
        ['a list and the paragraph below a heading', '- a\n# b\nc\n', 1, '- a\n\nc\n'],
        ['a list and math', '- a\n# b\n$$\nc\n$$\n', 1, '- a\n\n$$\nc\n$$\n'],
        ['a paragraph and a list that cannot interrupt it', 'a\n# b\n2. c\n', 1, 'a\n\n2. c\n'],
        ['a paragraph and dashes that would underline it', 'a\n***\n---\n', 1, 'a\n\n---\n'],
        ['raw HTML and the paragraph below a heading', '<div>a</div>\n\n# b\nc\n', 1, '<div>a</div>\n\nc\n'],
        ['front matter and a tight block', '---\na: b\n---\n\n# c\n# d\n', 1, '---\na: b\n---\n\n# d\n'],
    ])('keeps apart %s when the block between them goes', (_name, source, index, expected) => {
        const states = parse(source);
        states.splice(index, 1);
        const markdown = write(states);
        expect(markdown).toBe(expected);
        expect(parse(markdown).map(state => state.name)).toEqual(states.map(state => state.name));
    });

    it.each([
        ['plain text above a definition', 0, 'plain', 'plain\n\n[b]: y\n# c\n'],
        ['plain text below a definition', 1, 'plain', '[a]: x\n\nplain\n# c\n'],
        ['a definition without a quoted title', 0, '[a]: x y', '[a]: x y\n\n[b]: y\n# c\n'],
        ['a footnote', 0, '[^a]: x', '[^a]: x\n\n[b]: y\n# c\n'],
        ['an HTML tag', 1, '<div>', '[a]: x\n\n<div>\n\n# c\n'],
        ['an unfinished definition', 1, '[b]:', '[a]: x\n\n[b]:\n\n# c\n'],
    ])('adds a blank line where edited text becomes %s', (_name, index, text, expected) => {
        const states = parse('[a]: x\n[b]: y\n# c\n');
        (states[index] as Extract<TState, { name: 'paragraph' }>).text = text;
        expect(write(states)).toBe(expected);
    });

    describe('in the editor', () => {
        const source = '# a\nb\n## c\n- d\n\n\n\ne\n';

        it('changes only the edited line', () => {
            const muya = boot(source);
            muya.editor.jsonState.apply([1, 'text', { es: [1, 'B'] }]);
            expect(muya.getMarkdown()).toBe(source.replace('b', 'bB'));
        });

        it('keeps the spacing above a converted block through undo and redo', () => {
            const muya = boot(source);
            caretInBlock(muya, 2);
            muya.updateParagraph('heading 3');
            const converted = source.replace('## c', '### c');
            expect(muya.getMarkdown()).toBe(converted);
            muya.undo();
            expect(muya.getMarkdown()).toBe(source);
            muya.redo();
            expect(muya.getMarkdown()).toBe(converted);
        });

        it('restores the spacing of a removed block', () => {
            const muya = boot(source);
            caretInBlock(muya, 1);
            muya.deleteParagraph();
            expect(muya.getMarkdown()).toBe('# a\n## c\n- d\n\n\n\ne\n');
            muya.undo();
            expect(muya.getMarkdown()).toBe(source);
        });

        it('separates a paragraph inserted between adjacent blocks', () => {
            const muya = boot(source);
            caretInBlock(muya, 0);
            muya.insertParagraph('after', 'new');
            expect(muya.getMarkdown()).toBe(source.replace('# a\nb', '# a\n\nnew\n\nb'));
        });
    });
});
