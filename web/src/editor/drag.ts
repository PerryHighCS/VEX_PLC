// Pointer hit testing for the ladder drawing. Adapted from Open Industry Project's
// useLadderDrags.tsx (MIT; see ../third_party/open-industry-project). Changes: reads the
// slots from this editor's markup, drops multi-routine and wrapped-rung handling, and
// leaves pointer state and edits to the view.
import type { DropSlot } from '../third_party/open-industry-project/ladderEdit';

const center = (element: globalThis.Element) => {
  const { left, width } = element.getBoundingClientRect();
  return left + width / 2;
};
const cells = (series: globalThis.Element | null) => [...series?.querySelectorAll(':scope > [data-cell]') ?? []];

/** The series under the pointer and the place in it the pointer is nearest. */
export function dropSlotAt(x: number, y: number): DropSlot | null {
  const under = document.elementFromPoint(x, y);
  const series = under?.closest<HTMLElement>('[data-series]') ?? under?.closest('.rung')?.querySelector<HTMLElement>('[data-series]');
  if (!series) return null;
  const [rung, home] = series.dataset.series!.split('/');
  return { rung: Number(rung), home: home ? home.split('.').map(Number) : [],
    index: cells(series).filter(cell => center(cell) < x).length };
}

/** The gap between rungs nearest the pointer: 0 is above the first rung. */
export function rungSlotAt(ladder: HTMLElement, y: number): number {
  return [...ladder.querySelectorAll(':scope > .rung')].filter(rung => {
    const { top, height } = rung.getBoundingClientRect();
    return top + height / 2 < y;
  }).length;
}

/**
 * The middles of a branch's neighbours and of its own first-path cells, taken when an end's drag begins, from
 * `origin`: the start of the rung's scrolled content, so scrolling while dragging does not move them.
 */
export type StretchCells = { outside: number[]; span: number[] };
export function stretchCells(branch: HTMLElement, side: 'left' | 'right', origin: number): StretchCells {
  const siblings = cells(branch.parentElement);
  const at = siblings.indexOf(branch);
  const right = side === 'right';
  const middle = (cell: globalThis.Element) => center(cell) - origin;
  return { outside: (right ? siblings.slice(at + 1) : siblings.slice(0, at)).map(middle),
    span: cells(branch.querySelector('[data-series]')).map(middle) };
}
/**
 * How many neighbours a branch end dragged to x takes in (> 0) or gives back (< 0), by where the cells were when
 * the drag began: the drawing shows the result while dragging, and must not move what the pointer is over.
 */
export function stretchBy({ outside, span }: StretchCells, side: 'left' | 'right', x: number): number {
  const right = side === 'right';
  const taken = outside.filter(middle => right ? middle < x : middle > x).length;
  return taken || -span.filter(middle => right ? middle > x : middle < x).length;
}
