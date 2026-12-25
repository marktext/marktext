import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- plain Node script without type declarations
import { convertSnippets, render } from '../../../scripts/convertLatexSuite.mjs';
import { DEFAULT_SNIPPETS } from '../generated';

describe('upstream snippet conversion', () => {
    it('keeps every upstream snippet unchanged', () => {
        expect(DEFAULT_SNIPPETS).toHaveLength(199);
        expect(DEFAULT_SNIPPETS).toEqual(convertSnippets());
        expect(DEFAULT_SNIPPETS.filter(s => s.fn)).toHaveLength(5);
    });

    it('generated.ts is up to date', () => {
        expect(readFileSync(resolve(__dirname, '../generated.ts'), 'utf8')).toBe(render());
    });
});
