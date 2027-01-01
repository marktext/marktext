export interface IRawSnippet {
    trigger: string;
    isRegex?: boolean;
    replacement?: string;
    /** Identifier of a hand-ported JavaScript replacement (see functions.ts). */
    fn?: string;
    options: string;
    priority?: number;
    description?: string;
    excludedMacros?: string[];
}

/** A position to visit with Tab. Parts sharing an index are mirrored. */
export interface ITabstop {
    index: number;
    from: number;
    to: number;
}

export interface IInsert {
    text: string;
    /** Offsets are relative to `text`. */
    stops: ITabstop[];
}

export interface IMathContext {
    /** `text`: outside math. `textEnv`: inside `\text{}` and friends. */
    mode: 'text' | 'inline' | 'block' | 'textEnv' | 'none';
    /** Bounds of the formula source, delimiters excluded. */
    start: number;
    end: number;
    /** Offset just after the closing delimiter. */
    outerEnd: number;
    /** Names of the macros whose arguments surround the cursor, innermost first. */
    macros: string[];
}
