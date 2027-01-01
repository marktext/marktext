import type { Muya } from '../../../muya';
import type { IParagraphState } from '../../../state/types';
import type ParagraphContent from '../../content/paragraphContent';
import { CLASS_NAMES } from '../../../config';
import { mixins } from '../../../utils';
import Parent from '../../base/parent';
import LeafQueryBlock from '../../mixins/leafQueryBlock';
import { ScrollPage } from '../../scrollPage';

@mixins(LeafQueryBlock)
class Paragraph extends Parent {
    public meta?: IParagraphState['meta'];

    static override blockName = 'paragraph';

    static create(muya: Muya, state: IParagraphState) {
        const paragraph = new Paragraph(muya, state);

        paragraph.append(
            ScrollPage.loadBlock('paragraph.content').create(muya, state.text),
        );

        return paragraph;
    }

    override get path() {
        const { path: pPath } = this.parent!;
        const offset = this.parent!.offset(this);

        return [...pPath, offset];
    }

    constructor(muya: Muya, { meta }: IParagraphState) {
        super(muya);
        this.tagName = 'p';
        this.meta = meta;
        this.classList = [CLASS_NAMES.MU_PARAGRAPH];
        this.createDomNode();
    }

    override getState(): IParagraphState {
        return {
            name: 'paragraph',
            ...(this.meta ? { meta: { ...this.meta } } : {}),
            text: (this.children.head as ParagraphContent).text,
        };
    }
}

export default Paragraph;
