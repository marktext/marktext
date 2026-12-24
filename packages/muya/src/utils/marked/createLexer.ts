import type { MarkedOptions } from 'marked';
import { Lexer } from 'marked';

// Marked 18.4.1 repeats an alternation per character, which can exhaust
// V8's regexp stack. A Setext underline can only follow a complete line.
function setextByLine(rule: RegExp) {
    return new RegExp(rule.source.replace('(?:.|\\n', '(?:.+(?=\\n)|\\n'), rule.flags);
}

// Match ordinary destination characters together. The lookahead prevents
// backtracking from splitting a run when the closing parenthesis is missing.
function matchRuns(rule: RegExp, ...classes: string[]) {
    let source = rule.source;
    for (const chars of classes)
        source = source.split(chars).join(`${chars}+(?!${chars})`);
    return new RegExp(source, rule.flags);
}

const { block, inline } = Lexer.rules;
const gfmBlock = {
    ...block.gfm,
    lheading: setextByLine(block.gfm.lheading),
    lheadingAfterDef: setextByLine(block.gfm.lheadingAfterDef),
};
const gfmInline = {
    ...inline.gfm,
    link: matchRuns(inline.gfm.link, String.raw`[^ \t\n\x00-\x1f\\()]`, String.raw`[^\n<>\\]`),
    blockSkip: matchRuns(inline.gfm.blockSkip, String.raw`[^\\\(\)]`),
};

export function createLexer(options: MarkedOptions = {}) {
    const lexer = new Lexer(options);
    const { rules } = lexer.options.tokenizer!;
    if (rules.block === block.gfm)
        rules.block = gfmBlock;
    if (rules.inline === inline.gfm)
        rules.inline = gfmInline;
    return lexer;
}
