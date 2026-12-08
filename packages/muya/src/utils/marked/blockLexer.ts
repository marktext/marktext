import type { MarkedOptions } from 'marked';
import { Lexer } from 'marked';

const headingRules = new WeakMap<RegExp, RegExp>();

function allowHeadingWhitespace(rule: RegExp): RegExp {
    const cached = headingRules.get(rule);
    if (cached)
        return cached;
    const source = rule.source.replaceAll(String.raw`#{1,6}(?:[ \t\n]`, String.raw`#{1,6}(?:\s`);
    const adjusted = new RegExp(source, rule.flags);
    headingRules.set(rule, adjusted);
    return adjusted;
}

export function createBlockLexer<ParserOutput = string, RendererOutput = string>(src: string, options?: MarkedOptions<ParserOutput, RendererOutput>) {
    const lexer = new Lexer(options);
    if (options?.pedantic || !/#[^\S \t\n]/.test(src))
        return lexer;

    // Older MarkText documents allow Unicode whitespace after ATX markers.
    // Paragraphs, lists, quotes and tables consult the heading opener before yielding a line.
    const tokenizer = lexer.options.tokenizer!;
    const { block, other } = tokenizer.rules;
    tokenizer.rules = {
        ...tokenizer.rules,
        block: {
            ...block,
            heading: /^ {0,3}(#{1,6})(?=\s|$)(.*)(?:\n+|$)/,
            paragraph: allowHeadingWhitespace(block.paragraph),
            lheading: allowHeadingWhitespace(block.lheading),
            lheadingAfterDef: allowHeadingWhitespace(block.lheadingAfterDef),
            blockquote: allowHeadingWhitespace(block.blockquote),
            table: allowHeadingWhitespace(block.table),
        },
        other: {
            ...other,
            headingBeginRegex: indent => allowHeadingWhitespace(other.headingBeginRegex(indent)),
        },
    };
    return lexer;
}
