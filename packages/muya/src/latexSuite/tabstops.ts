import type { ITabstop } from './types';

export interface IRange { from: number; to: number }

export interface IEdit { from: number; to: number; insert: string }

/** The single edit turning `before` into `after`, anchored at the resulting caret. */
export function findEdit(before: string, after: string, caret: number): IEdit {
    let suffix = after.length - caret;
    if (suffix > before.length || !before.endsWith(after.slice(caret)))
        suffix = 0;
    const limit = Math.min(before.length, after.length) - suffix;
    let prefix = 0;
    while (prefix < limit && before[prefix] === after[prefix])
        prefix++;
    return { from: prefix, to: before.length - suffix, insert: after.slice(prefix, after.length - suffix) };
}

/**
 * Tab stops of the current block. Each group holds mirrored ranges; `current`
 * is the group being edited.
 */
export class TabstopSession {
    private constructor(public groups: IRange[][], public current: number) {}

    /** `stops` carry absolute offsets. Null when there is nothing left to visit. */
    static create(stops: ITabstop[]): TabstopSession | null {
        const groups = TabstopSession._group(stops);
        const session = new TabstopSession(groups, 0);
        return groups.length && !session.finished ? session : null;
    }

    private static _group(stops: ITabstop[]): IRange[][] {
        const byIndex = new Map<number, IRange[]>();
        for (const { index, from, to } of stops) {
            if (!byIndex.has(index))
                byIndex.set(index, []);
            byIndex.get(index)!.push({ from, to });
        }
        return [...byIndex.keys()].sort((a, b) => a - b).map(i => byIndex.get(i)!);
    }

    /** On the last stop with nothing to mirror, Tab is free again. */
    get finished() {
        return this.current >= this.groups.length - 1 && (this.groups[this.current]?.length ?? 0) < 2;
    }

    get selection(): IRange {
        return this.groups[this.current][0];
    }

    contains(from: number, to: number) {
        const all = this.groups.flat();
        return from >= Math.min(...all.map(r => r.from)) && to <= Math.max(...all.map(r => r.to));
    }

    move(step: 1 | -1): IRange | null {
        const next = this.current + step;
        if (next < 0 || next >= this.groups.length)
            return null;
        this.current = next;
        return this.selection;
    }

    /** Moves every range across an edit made in the current group. */
    apply({ from, to, insert }: IEdit) {
        const delta = insert.length - (to - from);
        const active = this.groups[this.current]?.find(r => r.from <= from && to <= r.to);
        this.groups.forEach((group, i) => {
            for (const range of group) {
                if (range === active || (range.from < from && to < range.to)) {
                    range.to += delta;
                }
                else if (to < range.from || (to === range.from && (from < to || range.to > range.from || i > this.current))) {
                    range.from += delta;
                    range.to += delta;
                }
                else if (from < range.to && to > range.from) {
                    range.from = Math.min(range.from, from);
                    range.to = Math.max(from, range.to + delta);
                }
            }
        });
    }

    /** Copies the current range onto its mirrors. Returns the new text and caret. */
    mirror(text: string, caret: number): { text: string; caret: number } {
        const group = this.groups[this.current];
        const source = group?.find(r => r.from <= caret && caret <= r.to);
        if (!source || group.length < 2)
            return { text, caret };
        const content = text.slice(source.from, source.to);
        const offsetInSource = caret - source.from;
        for (const mirror of group) {
            if (mirror === source || text.slice(mirror.from, mirror.to) === content)
                continue;
            const edit = { from: mirror.from, to: mirror.to, insert: content };
            text = text.slice(0, edit.from) + content + text.slice(edit.to);
            const delta = content.length - (edit.to - edit.from);
            for (const range of this.groups.flat()) {
                if (range === mirror) {
                    range.to += delta;
                }
                else if (range.from >= edit.to) {
                    range.from += delta;
                    range.to += delta;
                }
                else if (range.from <= edit.from && range.to >= edit.to) {
                    range.to += delta;
                }
            }
        }
        return { text, caret: source.from + offsetInSource };
    }

    /** Visits the stops of a snippet expanded inside this one before the remaining ones. */
    nest(stops: ITabstop[]) {
        const groups = TabstopSession._group(stops);
        if (!groups.length)
            return;
        this.groups.splice(this.current + 1, 0, ...groups);
        this.current++;
    }
}
