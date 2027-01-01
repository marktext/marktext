import type Content from '../block/base/content';

export interface ISearchOption {
    isCaseSensitive?: boolean;
    isWholeWord?: boolean;
    isRegexp?: boolean;
    selectHighlight?: boolean;
    highlightIndex?: number;
}

export interface IReplaceOption extends ISearchOption {
    isSingle?: boolean;
    /** Editor commands select the next result before replacing an unrelated selection. */
    fromSelection?: boolean;
}

export interface IMatch {
    start: number;
    end: number;
    block: Content;
    match: string;
    subMatches: (string | undefined)[];
    /** `start`/`end` index the visible text of an HTML block preview, not `block.text`. */
    preview?: boolean;
}
