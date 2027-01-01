import { Marked } from 'marked';
import referenceDefinitionTabs from './extensions/referenceDefinitionTabs';

const marked = new Marked(referenceDefinitionTabs());

/**
 * Whether import reads the whole text as one link reference definition, with or
 * without footnotes enabled: a `[^label]:` line is a footnote when they are.
 */
export function isReferenceDefinition(text: string): boolean {
    if (!/^ {0,3}\[(?!\^)/.test(text))
        return false;

    const tokens = new marked.Lexer(marked.defaults).blockTokens(text);
    return tokens.length === 1 && tokens[0].type === 'def';
}
