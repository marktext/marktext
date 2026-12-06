// Convert extension markers to numbered references and footnotes with backrefs.
// Both export paths must run this before DOMPurify strips data-identifier.

const FOOTNOTE_DEF_OPEN_RE = /<div class="footnote-block" data-identifier="([^"]*)">/g;
const DIV_TAG_RE = /<(\/?)div\b[^>]*>/gi;

// The parser already resolves escapes and code spans; only surviving markers are references.
const FOOTNOTE_REF_RE = /<span class="footnote-ref" data-identifier="([^"]*)"><\/span>/g;

export function transformFootnotes(html: string): string {
    const definitions = new Map<string, string>();
    let body = extractDefinitions(html, (id, inner) => {
        // The first definition wins for duplicate identifiers.
        if (!definitions.has(id))
            definitions.set(id, inner);
    });

    if (definitions.size === 0)
        return unmarkReferences(html);

    // Number by first reference order, not definition order. Unresolved references remain literal.
    const refNumber = new Map<string, number>();
    const refCount = new Map<string, number>();
    let nextN = 1;
    body = body.replace(FOOTNOTE_REF_RE, (_, id: string) => {
        if (!definitions.has(id))
            return literalReference(id);
        if (!refNumber.has(id))
            refNumber.set(id, nextN++);
        const n = refNumber.get(id)!;
        const occurrence = (refCount.get(id) ?? 0) + 1;
        refCount.set(id, occurrence);

        return `<sup class="footnote-ref"><a href="#fn-${n}" id="${refAnchor(n, occurrence)}">${n}</a></sup>`;
    });

    if (refNumber.size === 0)
        return body;

    // Omit definitions that have no references.
    const orderedRefs = Array.from(refNumber.entries()).sort(
        (a, b) => a[1] - b[1],
    );
    const items: string[] = [];
    for (const [id, n] of orderedRefs) {
        // A note body is not a place references resolve — pandoc has no
        // nested notes — so any marker in there reverts to literal text.
        const inner = unmarkReferences(definitions.get(id) ?? '');
        items.push(`<li id="fn-${n}">${appendBackrefs(inner, n, refCount.get(id) ?? 1)}</li>`);
    }

    const section = `\n<section class="footnotes">\n<ol>\n${items.join('\n')}\n</ol>\n</section>\n`;
    return `${body.replace(/\s+$/, '')}\n${section}`;
}

// A note body can hold its own divs (raw HTML, GitHub alerts), so the
// definition ends at the `</div>` that balances its opening tag.
function extractDefinitions(html: string, onDefinition: (id: string, inner: string) => void): string {
    let body = '';
    let last = 0;
    for (const open of html.matchAll(FOOTNOTE_DEF_OPEN_RE)) {
        if (open.index < last)
            continue;
        const innerStart = open.index + open[0].length;
        // Unbalanced raw HTML keeps the old cut at the first `</div>`.
        const balanced = matchingDivClose(html, innerStart);
        const closeStart = balanced >= 0 ? balanced : html.indexOf('</div>', innerStart);
        if (closeStart < 0)
            break;

        onDefinition(open[1], html.slice(innerStart, closeStart));
        body += html.slice(last, open.index);
        last = html.indexOf('>', closeStart) + 1;
        while (/\s/.test(html[last] ?? ''))
            last++;
    }

    return body + html.slice(last);
}

function matchingDivClose(html: string, from: number): number {
    let depth = 1;
    for (const tag of html.slice(from).matchAll(DIV_TAG_RE)) {
        depth += tag[1] ? -1 : 1;
        if (depth === 0)
            return from + tag.index;
    }
    return -1;
}

// Identifiers arrive entity-escaped; keep them escaped when restoring literal [^id] text.
function literalReference(escapedIdentifier: string): string {
    return `[^${escapedIdentifier}]`;
}

function unmarkReferences(html: string): string {
    return html.replace(FOOTNOTE_REF_RE, (_, id: string) => literalReference(id));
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
