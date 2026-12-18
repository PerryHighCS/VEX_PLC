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

const width = (element: globalThis.Element) => element.getBoundingClientRect().width;
/** A path's own width: its cells, and its wires at their basis rather than stretched to the widest path. */
const natural = (series: globalThis.Element) => [...series.children].reduce((sum, child) =>
  sum + (child.classList.contains('wire') ? parseFloat(getComputedStyle(child).flexBasis) || 0 : width(child)), 0);

/**
 * Where a branch end lands after taking in `by` neighbours (> 0) or giving back `-by` of its own (< 0).
 * The branch is as wide as its widest path, wires included; cells moved in or out change only the first.
 */
export function stretchEdge(branch: HTMLElement, side: 'left' | 'right', by: number): number {
  const siblings = cells(branch.parentElement);
  const at = siblings.indexOf(branch);
  const paths = [...branch.querySelectorAll(':scope > .branch-path > [data-series]')];
  const span = cells(paths[0] ?? null);
  const moved = by > 0 ? (side === 'right' ? siblings.slice(at + 1, at + 1 + by) : siblings.slice(at - by, at))
    : by < 0 ? (side === 'right' ? span.slice(span.length + by) : span.slice(0, -by)) : [];
  const change = Math.sign(by) * moved.reduce((sum, cell) => sum + width(cell), 0);
  const { left } = branch.getBoundingClientRect();
  // Cells taken from, or given back to, the left move the branch's start by their width.
  if (side === 'left') return left - change;
  return left + Math.max(...paths.map((path, index) => natural(path) + (index === 0 ? change : 0)));
}

/** How many neighbours a branch end dragged to x takes in (> 0) or gives back (< 0). */
export function stretchBy(branch: HTMLElement, side: 'left' | 'right', x: number): number {
  const siblings = cells(branch.parentElement);
  const at = siblings.indexOf(branch);
  const span = cells(branch.querySelector('[data-series]'));
  const right = side === 'right';
  const outside = right ? siblings.slice(at + 1) : siblings.slice(0, at);
  const taken = outside.filter(cell => right ? center(cell) < x : center(cell) > x).length;
  return taken || -span.filter(cell => right ? center(cell) > x : center(cell) < x).length;
}
