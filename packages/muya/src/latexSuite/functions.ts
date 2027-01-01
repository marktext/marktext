import { ALL_MACROS, SNIPPET_VARIABLES } from './generated';

// Hand ports of the JavaScript replacements in upstream default_snippets.js.
// `false` means "this snippet does not apply". `displayMath` needs the block
// tree and lives in the controller.

// eslint-disable-next-line no-template-curly-in-string -- a LaTeX Suite variable name
const GREEK = new RegExp(`^(?:${SNIPPET_VARIABLES['${GREEK}']})$`);

export const REPLACEMENT_FUNCTIONS: Record<string, (match: RegExpExecArray) => string | false> = {
    autoSubscript: ([, backslash, name, digit]) => {
        if (backslash !== '\\')
            return `${name}_{${digit}}`;
        return GREEK.test(name) ? `\\${name}_{${digit}}` : `\\${name} ${digit}`;
    },
    // Returning the input unchanged stops lower-priority snippets while a macro is being typed.
    macroGuard: ([string]) => ALL_MACROS.some(name => name.startsWith(string)) ? string : false,
    macroSpace: ([string]) => ALL_MACROS.some(name => name.startsWith(string))
        ? false
        : `${string.slice(0, -1)} ${string.slice(-1)}`,
    identityMatrix: ([, digit]) => {
        const n = Number(digit);
        const rows = Array.from({ length: n }, (_, j) =>
            Array.from({ length: n }, (_, i) => (i === j ? 1 : 0)).join(' & '));
        return `\\begin{pmatrix}\n${rows.join(' \\\\\n')}\n\\end{pmatrix}`;
    },
};
