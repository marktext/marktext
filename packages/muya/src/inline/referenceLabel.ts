// Read as text and parsed at run time: imported as JSON, a bundler emits the
// table as an object literal with unquoted keys, and a key that is an
// identifier only under Unicode 16 (U+1C89) is a SyntaxError to an engine
// whose tables are older, as some WebKit builds' are.
import caseFoldingJson from './caseFolding.json?raw';

// Default Unicode 17 folding overrides Unicode 14 lowercase so supported runtimes agree.
// https://www.unicode.org/Public/17.0.0/ucd/CaseFolding.txt
const folds: Record<string, string> = (JSON.parse(caseFoldingJson) as { mappings: Record<string, string> }).mappings;

export function normalizeReferenceLabel(label: string): string {
    const collapsed = label.replace(/[\t\n\r\f\p{Zs}]+/gu, ' ').replace(/^ | $/g, '');
    return Array.from(collapsed, char => folds[char] ?? char.toLowerCase()).join('');
}
