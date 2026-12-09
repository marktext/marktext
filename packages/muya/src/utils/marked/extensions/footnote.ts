import type { Lexer, MarkedExtension, Token, Tokens } from 'marked';

// Marked binds lexer/parser on hook contexts, but public types omit these internal members.
interface IFootnoteTokenizerThis {
    lexer: Lexer;
}
interface IFootnoteRendererThis {
    parser?: { parse: (toks: Tokens.Generic[]) => string };
}

// Block-level rule for footnote definitions, applied at the start of the
// marked tokenizer's remaining source rather than against a per-line buffer.
//
// The `(?<!\\)` lookbehind in front of the closing `]` lets users escape
// the bracket — `[^foo\]: bar` stays a paragraph instead of becoming a
// footnote with identifier `foo\`. The `:[\s\S]*?` after the marker uses
// `*` (not `+`) so a bare `[^id]:` followed only by a newline is still
// recognised as an empty footnote.
//
// The body ends at a blank line, at the start of the next column-0
// definition, or at end of input. That middle terminator is what keeps
// definitions packed one per line — the shape pandoc and GFM both emit —
// as siblings. Indented (4-space) definitions stay body text, matching
// the continuation rule.
const BLOCK_RULE = /^\[\^([^^[\]\s]+)(?<!\\)\]:([\s\S]*?)(?=\n *\n {0,3}[^ ]|\n\[\^[^^[\]\s]+(?<!\\)\]:|$)/;

// Inline `[^id]` reference. Tokenising it here rather than regexing marked's
// finished HTML is what makes `\[^id]` stay literal: marked's own escape rule
// claims the `\[` before this tokenizer is ever offered the position. For the
// same reason code spans and fenced code need no special handling — marked
// never runs inline extensions over their contents.
const INLINE_RULE = /^\[\^([^^[\]\s]+)\]/;

interface IFootnoteToken {
    type: 'footnote';
    raw: string;
    identifier: string;
    tokens: Tokens.Generic[];
}

interface IFootnoteRefToken {
    type: 'footnoteRef';
    raw: string;
    identifier: string;
}

interface IFootnoteExtensionOptions {
    // Number the references and gather the definitions into a trailing
    // `<section class="footnotes">`. Without it each definition renders in
    // place and each reference as a marker span.
    endnotes?: boolean;
}

export default function footnoteExtension({ endnotes = false }: IFootnoteExtensionOptions = {}): MarkedExtension {
    // Disable both hooks inside note bodies: nested notes remain literal.
    let inFootnoteBody = false;

    // Endnote state for one parse, reset by processAllTokens.
    const definitions = new Map<string, IFootnoteToken>();
    const refNumber = new Map<string, number>();
    const refCount = new Map<string, number>();
    let inEndnotes = false;

    return {
        ...(endnotes && {
            hooks: {
                processAllTokens(tokens) {
                    definitions.clear();
                    refNumber.clear();
                    refCount.clear();
                    // Rendered last, after every body reference has its number.
                    tokens.push({ type: 'footnotes', raw: '' } as Tokens.Generic as Token);
                    return tokens;
                },
            },
            // walkTokens runs after every processAllTokens hook, on the final tree.
            walkTokens(token) {
                if (token.type === 'footnote') {
                    const t = token as IFootnoteToken;
                    // The first definition wins for duplicate identifiers.
                    if (!definitions.has(t.identifier))
                        definitions.set(t.identifier, t);
                }
                // Alt text is plain text: a reference there stays literal.
                else if (token.type === 'image') {
                    token.tokens = token.tokens?.map(child => child.type === 'footnoteRef'
                        ? { type: 'text', raw: child.raw, text: child.raw, escaped: false }
                        : child);
                }
            },
        }),
        extensions: [
            {
                name: 'footnote',
                level: 'block',
                start(src: string) {
                    if (inFootnoteBody)
                        return;
                    // Marked passes src.slice(1); only a real newline before the identifier ends a paragraph.
                    const m = /\n\[\^[^^[\]\s]+(?<!\\)\]:/.exec(src);
                    return m ? m.index + 1 : undefined;
                },
                tokenizer(src: string): IFootnoteToken | undefined {
                    if (inFootnoteBody)
                        return;
                    const match = BLOCK_RULE.exec(src);
                    if (!match)
                        return;

                    const [raw, identifier, rest] = match;
                    // Strip initial whitespace and four-space continuation indentation before lexing the body.
                    const cleaned = rest
                        .replace(/^[ \t]*/, '')
                        .replace(/^\n+/, '')
                        .replace(/^ {4}/, '')
                        .replace(/\n {4}(?=\S)/g, '\n')
                        .replace(/\n+$/, '');

                    // Use the bound lexer so nested content is parsed with the
                    // same Marked instance + extensions (math, etc.). A bare
                    // `new Lexer()` would fall back to the global defaults and
                    // re-introduce the "sticky extension" leak the per-call
                    // Marked instance is meant to prevent.
                    // Marked's `TokenizerThis` is `void` in the public types;
                    // the runtime context exposes `lexer` for nested block
                    // parsing. Project this context once per hook.
                    // eslint-disable-next-line no-restricted-syntax
                    const { lexer } = this as unknown as IFootnoteTokenizerThis;
                    inFootnoteBody = true;
                    let tokens: Tokens.Generic[];
                    try {
                        tokens = cleaned
                            ? (lexer.blockTokens(cleaned, []) as Tokens.Generic[])
                            : [];
                    }
                    finally {
                        inFootnoteBody = false;
                    }

                    return {
                        type: 'footnote',
                        raw,
                        identifier,
                        tokens,
                    };
                },
                renderer(token) {
                    if (token.type !== 'footnote')
                        return false;
                    if (endnotes)
                        return '';
                    const t = token as IFootnoteToken;
                    const { parser } = this as IFootnoteRendererThis;
                    const inner = parser ? parser.parse(t.tokens) : '';
                    return `<div class="footnote-block" data-identifier="${escapeAttr(t.identifier)}">${inner}</div>\n`;
                },
            },
            {
                name: 'footnoteRef',
                level: 'inline',
                start(src: string) {
                    const i = src.indexOf('[^');
                    return i === -1 ? undefined : i;
                },
                tokenizer(src: string): IFootnoteRefToken | undefined {
                    const match = INLINE_RULE.exec(src);
                    if (!match)
                        return;

                    return { type: 'footnoteRef', raw: match[0], identifier: match[1] };
                },
                renderer(token) {
                    if (token.type !== 'footnoteRef')
                        return false;
                    const t = token as IFootnoteRefToken;
                    if (!endnotes)
                        return `<span class="footnote-ref" data-identifier="${escapeAttr(t.identifier)}"></span>`;

                    // A note body is not a place references resolve — pandoc has no
                    // nested notes — and unresolved references remain literal.
                    if (inEndnotes || !definitions.has(t.identifier))
                        return literalReference(t.identifier);
                    // Number by first reference order, not definition order.
                    if (!refNumber.has(t.identifier))
                        refNumber.set(t.identifier, refNumber.size + 1);
                    const n = refNumber.get(t.identifier)!;
                    const occurrence = (refCount.get(t.identifier) ?? 0) + 1;
                    refCount.set(t.identifier, occurrence);

                    return `<sup class="footnote-ref"><a href="#fn-${n}" id="${refAnchor(n, occurrence)}">${n}</a></sup>`;
                },
            },
            {
                name: 'footnotes',
                renderer(token) {
                    if (token.type !== 'footnotes')
                        return false;
                    // Omit definitions that have no references.
                    if (refNumber.size === 0)
                        return '';
                    const { parser } = this as IFootnoteRendererThis;
                    const items: string[] = [];
                    inEndnotes = true;
                    try {
                        // Map order is insertion order, which is number order.
                        for (const [id, n] of refNumber) {
                            const t = definitions.get(id)!;
                            const inner = parser ? parser.parse(t.tokens) : '';
                            items.push(`<li id="fn-${n}">${appendBackrefs(inner, n, refCount.get(id) ?? 1)}</li>`);
                        }
                    }
                    finally {
                        inEndnotes = false;
                    }

                    return `\n<section class="footnotes">\n<ol>\n${items.join('\n')}\n</ol>\n</section>\n`;
                },
            },
        ],
    };
}

function literalReference(identifier: string): string {
    return `[^${escapeAttr(identifier)}]`;
}

// `id` has to be unique in a document, so only the first reference to a note
// can own the plain `fnref-N`; later ones take a suffix. GFM numbers them the
// same way.
function refAnchor(n: number, occurrence: number): string {
    return occurrence === 1 ? `fnref-${n}` : `fnref-${n}-${occurrence}`;
}

function appendBackrefs(definitionHtml: string, n: number, occurrences: number): string {
    // Number repeated backrefs so each reference remains distinguishable and reachable.
    let backrefs = '';
    for (let k = 1; k <= occurrences; k++) {
        const label = k === 1 ? '↩' : `↩${k}`;
        backrefs += ` <a href="#${refAnchor(n, k)}" class="footnote-backref">${label}</a>`;
    }

    // Inject the backrefs inside the trailing `</p>` so the arrows sit next to
    // the last word of the last paragraph (pandoc style). If the definition
    // doesn't end with a paragraph (rare — e.g. ends in a list), tack them
    // on after the block.
    const lastClose = definitionHtml.lastIndexOf('</p>');
    if (lastClose >= 0)
        return `${definitionHtml.slice(0, lastClose)}${backrefs}${definitionHtml.slice(lastClose)}`;
    return `${definitionHtml}${backrefs}`;
}

function escapeAttr(s: string): string {
    return s.replace(/[&<>"]/g, (c) => {
        switch (c) {
            case '&': return '&amp;';
            case '<': return '&lt;';
            case '>': return '&gt;';
            case '"': return '&quot;';
            default: return c;
        }
    });
}
