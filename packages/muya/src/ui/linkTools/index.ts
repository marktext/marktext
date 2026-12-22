import type { VNode } from 'snabbdom';
import type Format from '../../block/base/format';
import type { Muya } from '../../muya';
import type { IBaseOptions } from '../types';
import { h, patch } from '../../utils/snabbdom';
import BaseFloat from '../baseFloat';
import iconsConfig from './config';

import './index.css';

type LinkToolIcon = typeof iconsConfig[number];

interface ILinkInfo {
    href?: string | null;
    text?: string;
    raw?: string;
    range?: { start: number; end: number } | null;
    [key: string]: unknown;
}

interface ILinkToolsOptions extends IBaseOptions {
    jumpClick?: (linkInfo: ILinkInfo | null) => void;
}

interface ILinkToolsEventPayload {
    reference: HTMLElement | null;
    linkInfo?: ILinkInfo | null;
    block?: Format | null;
}

const defaultOptions = {
    placement: 'bottom' as const,
    offsetOptions: {
        mainAxis: 5,
        crossAxis: 0,
        alignmentAxis: 0,
    },
    showArrow: false,
};

// How long (ms) an open popover waits before following the pointer onto
// another link. The popover overlaps the next line, so a pointer on its way
// into it often crosses the link there first (#3669).
const SWITCH_LINK_DELAY = 300;

class LinkTools extends BaseFloat {
    static pluginName = 'linkTools';

    public override options: ILinkToolsOptions;
    private _oldVNode: VNode | null = null;
    private _linkInfo: ILinkInfo | null = null;
    private _linkBlock: Format | null = null;
    private _icons: LinkToolIcon[] = iconsConfig;
    private _hideTimer: ReturnType<typeof setTimeout> | null = null;
    private _switchTimer: ReturnType<typeof setTimeout> | null = null;
    // The link the popover was last shown for.
    private _reference: HTMLElement | null = null;
    private _linkContainer: HTMLElement;

    constructor(muya: Muya, options: Partial<ILinkToolsOptions> = {}) {
        const name = 'mu-link-tools';
        const opts: ILinkToolsOptions = Object.assign({}, defaultOptions, options);
        super(muya, name, opts);
        this.options = opts;
        const linkContainer = (this._linkContainer = document.createElement('div'));
        this.container!.appendChild(linkContainer);
        // Add a per-instance class on the floatBox so the parent
        // `.mu-float-wrapper` is identifiable in DOM and reachable by
        // `.mu-float-wrapper.mu-link-tools-container { … }` selectors.
        this.floatBox!.classList.add('mu-link-tools-container');
        this.listen();
    }

    override listen() {
        const { eventCenter } = this.muya;
        super.listen();
        eventCenter.subscribe('muya-link-tools', ({ reference, linkInfo, block }: ILinkToolsEventPayload) => {
            // Leaving the link a switch is pending for, usually on the way
            // into the popover, keeps the popover on its current link.
            this._cancelSwitch();
            if (reference) {
                // A move straight from one link to another emits the old
                // link's `reference: null` first; cancel the hide it scheduled
                // or it closes the popover of the link now hovered (#5313).
                if (this._hideTimer) {
                    clearTimeout(this._hideTimer);
                    this._hideTimer = null;
                }
                if (this.status && reference !== this._reference) {
                    this._switchTimer = setTimeout(() => {
                        this._switchTimer = null;
                        this._showFor(reference, linkInfo ?? null, block ?? null);
                    }, SWITCH_LINK_DELAY);
                }
                else {
                    this._showFor(reference, linkInfo ?? null, block ?? null);
                }
            }
            else {
                if (this._hideTimer)
                    clearTimeout(this._hideTimer);

                this._hideTimer = setTimeout(() => {
                    this.hide();
                }, 500);
            }
        });

        const mouseOverHandler = () => {
            if (this._hideTimer)
                clearTimeout(this._hideTimer);
        };

        const mouseOutHandler = () => {
            this.hide();
        };

        eventCenter.attachDOMEvent(this.container!, 'mouseover', mouseOverHandler);
        eventCenter.attachDOMEvent(this.container!, 'mouseleave', mouseOutHandler);
    }

    override hide() {
        // A dismissed popover must not reopen for the link it was about to
        // follow.
        this._cancelSwitch();
        super.hide();
    }

    private _showFor(reference: HTMLElement, linkInfo: ILinkInfo | null, block: Format | null) {
        this._reference = reference;
        this._linkInfo = linkInfo;
        this._linkBlock = block;
        setTimeout(() => {
            this.show(reference);
            this.render();
        }, 0);
    }

    private _cancelSwitch() {
        if (this._switchTimer) {
            clearTimeout(this._switchTimer);
            this._switchTimer = null;
        }
    }

    render() {
        const { _oldVNode: oldVNode, _linkContainer: linkContainer } = this;
        // A link whose href was sanitized away (e.g. an unsupported custom
        // protocol, issue #4356) carries `href: null` — there is nothing to
        // jump to, so offer only "unlink" (the same nothing-to-act-on rule
        // that keeps unresolved reference links out of the popover entirely).
        const icons = this._linkInfo?.href
            ? this._icons
            : this._icons.filter(icon => icon.type !== 'jump');
        const children = icons.map((i) => {
            let icon: VNode | undefined;
            let iconWrapperSelector: string | undefined;
            if (i.icon) {
                // SVG icon Asset
                iconWrapperSelector = 'div.icon-wrapper';
                icon = h(
                    'i.icon',
                    h(
                        'i.icon-inner',
                        {
                            style: {
                                'background': `url(${i.icon}) no-repeat`,
                                'background-size': '100%',
                            },
                        },
                        '',
                    ),
                );
            }
            const iconWrapper = h(iconWrapperSelector ?? 'div.icon-wrapper', icon);
            const itemSelector = `li.item.${i.type}`;

            return h(
                itemSelector,
                {
                    on: {
                        click: (event: Event) => {
                            this.selectItem(event, i);
                        },
                    },
                },
                iconWrapper,
            );
        });

        const vnode = h('ul', children);

        if (oldVNode)
            patch(oldVNode, vnode);
        else
            patch(linkContainer, vnode);

        this._oldVNode = vnode;
    }

    selectItem(event: Event, item: LinkToolIcon) {
        event.preventDefault();
        event.stopPropagation();
        switch (item.type) {
            case 'unlink': {
                const block = this._linkBlock;
                const linkInfo = this._linkInfo;
                if (block && linkInfo && linkInfo.range) {
                    block.unlink({
                        range: linkInfo.range,
                        text: linkInfo.text ?? '',
                    });
                }
                this.hide();
                break;
            }

            case 'jump':
                this.options.jumpClick?.(this._linkInfo);
                this.hide();
                break;
        }
    }
}

export default LinkTools;
