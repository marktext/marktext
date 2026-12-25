import { Lexer } from 'marked';

export interface IParagraphBoundary {
    // The whole text is one link reference definition.
    isDefinition: boolean;
    // The text opens a footnote when footnotes are enabled.
    opensFootnote: boolean;
    // Import would not read the next line as part of raw HTML, a footnote or
    // an unfinished definition.
    endsWithoutBlankLine: boolean;
}

const PROBE = 'muya-block-boundary';
const CANDIDATE_REG = /^ {0,3}[[<]/m;
const FOOTNOTE_REG = /^\[\^[^^[\]\s]+\]:/m;

/** Tell how paragraph text ends once it is read back, including text the user typed. */
export function getParagraphBoundary(text: string): IParagraphBoundary {
    if (!CANDIDATE_REG.test(text))
        return { isDefinition: false, opensFootnote: false, endsWithoutBlankLine: true };

    const opensFootnote = FOOTNOTE_REG.test(text);
    const tokens = new Lexer({ gfm: true }).blockTokens(`${text}\n${PROBE}\n`);
    const last = tokens[tokens.length - 1];
    const probeIsText = last?.type === 'paragraph' && last.text.endsWith(PROBE);

    return {
        isDefinition: tokens.length === 2 && tokens[0].type === 'def' && probeIsText,
        opensFootnote,
        endsWithoutBlankLine: probeIsText && !opensFootnote,
    };
}
