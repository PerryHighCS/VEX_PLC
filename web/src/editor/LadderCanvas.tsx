import { Fragment, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { hasValue, isCoilType, isCompareType, isCounterType, isMathType, isRangeType, isTimerType, projectLimits, type BinaryMathType, type CompareType, type MathType, type Element, type Leaf, type LeafType, type Project, type Value } from '../project/types';
import { branchOf, isBranch, type DropSlot, type LadderSel } from '../third_party/open-industry-project/ladderEdit';
import ConfirmDialog from './ConfirmDialog';
import { dropSlotAt, rungSlotAt, stretchBy, stretchCells, type StretchCells } from './drag';
import { canResize, dropRung, remove, resize, shiftRung, type Edit, type Selection, type Side } from './edit';
import { keepable } from './history';

export const leafNames: Record<LeafType, string> = {
  no: 'Normally open contact', nc: 'Normally closed contact', rising: 'Rising edge contact', falling: 'Falling edge contact',
  eq: 'Equal compare contact', ne: 'Not equal compare contact', gt: 'Greater than compare contact',
  ge: 'Greater or equal compare contact', lt: 'Less than compare contact', le: 'Less or equal compare contact',
  inrange: 'In range compare contact', outrange: 'Out of range compare contact',
  coil: 'Coil', set: 'Set coil', reset: 'Reset coil', move: 'Move coil',
  add: 'Add coil', sub: 'Subtract coil', mul: 'Multiply coil', div: 'Divide coil', mod: 'Modulo coil', abs: 'Absolute value coil',
  limit: 'Limit coil', scale: 'Scale coil',
  ton: 'On-delay timer coil', tof: 'Off-delay timer coil', tp: 'Pulse timer coil',
  ctu: 'Count up coil', ctd: 'Count down coil', res: 'Reset timer or counter coil',
};
export const shortNames: Record<LeafType, string> = {
  no: 'Normally open', nc: 'Normally closed', rising: 'Rising edge', falling: 'Falling edge',
  eq: 'Equal', ne: 'Not equal', gt: 'Greater than', ge: 'Greater or equal', lt: 'Less than', le: 'Less or equal',
  inrange: 'In range', outrange: 'Out of range', coil: 'Coil', set: 'Set', reset: 'Reset', move: 'Move',
  add: 'Add', sub: 'Subtract', mul: 'Multiply', div: 'Divide', mod: 'Modulo', abs: 'Absolute value', limit: 'Limit', scale: 'Scale',
  ton: 'On-delay timer', tof: 'Off-delay timer', tp: 'Pulse timer', ctu: 'Count up', ctd: 'Count down', res: 'Reset timer or counter',
};
/** The IEC 61131-3 name written inside a timer, counter, or Reset coil. */
export const blockNames: Partial<Record<LeafType, string>> = {
  add: 'ADD', sub: 'SUB', mul: 'MUL', div: 'DIV', mod: 'MOD', abs: 'ABS', limit: 'LIMIT', scale: 'SCALE', ton: 'TON', tof: 'TOF', tp: 'TP', ctu: 'CTU', ctd: 'CTD', res: 'RES',
};
/** How each math coil reads between its two values. */
export const mathSigns: Record<BinaryMathType, string> = { add: '+', sub: '−', mul: '×', div: '÷', mod: 'mod' };
/** How each compare reads between its two sides. */
export const compareSigns: Record<CompareType, string> = { eq: '=', ne: '≠', gt: '>', ge: '≥', lt: '<', le: '≤' };
const valueText = (value: Value | undefined) => typeof value === 'number' ? String(value) : value || '?';
/** What a math coil works out: "A + B", "|A|" for abs, "A, 0 to 100" for limit, or "A 0 to 100 → 0 to 10" for scale. */
const mathText = (leaf: Leaf & { type: MathType }) => {
  const [a, b, c, d, e] = [leaf.value, leaf.value2, leaf.value3, leaf.value4, leaf.value5].map(valueText);
  return leaf.type === 'abs' ? `|${a}|` : leaf.type === 'limit' ? `${a}, ${b} to ${c}` : leaf.type === 'scale' ? `${a} ${b} to ${c} → ${d} to ${e}` :
    `${a} ${mathSigns[leaf.type]} ${b}`;
};
/** A range contact's limits: "40 to 60". */
const rangeText = (leaf: Leaf) => `${valueText(leaf.value)} to ${valueText(leaf.value2)}`;
/** A timer's preset in milliseconds, or a counter's preset. */
const presetText = (leaf: Leaf) => isTimerType(leaf.type) ? `${valueText(leaf.value)} ms` : `preset ${valueText(leaf.value)}`;
/** The whole statement an element with a value makes, for screen readers and tooltips. */
export function leafLabel(leaf: Leaf): string {
  const tag = leaf.tag || '?';
  if (leaf.type === 'move') return `${valueText(leaf.value)} → ${tag}`;
  if (leaf.type === 'limit') return `${valueText(leaf.value)} limited to ${rangeText({ ...leaf, value: leaf.value2, value2: leaf.value3 })} → ${tag}`;
  if (leaf.type === 'scale') return `${valueText(leaf.value)} scaled from ${rangeText({ ...leaf, value: leaf.value2, value2: leaf.value3 })} ` +
    `onto ${rangeText({ ...leaf, value: leaf.value4, value2: leaf.value5 })} → ${tag}`;
  if (isMathType(leaf.type)) return `${mathText(leaf as Leaf & { type: MathType })} → ${tag}`;
  if (isCompareType(leaf.type)) return `${tag} ${compareSigns[leaf.type]} ${valueText(leaf.value)}`;
  if (isRangeType(leaf.type)) return `${tag} ${leaf.type === 'inrange' ? 'in range' : 'out of range'} ${rangeText(leaf)}`;
  if (isTimerType(leaf.type) || isCounterType(leaf.type)) return `${tag}, ${presetText(leaf)}`;
  return tag;
}
/**
 * What an element with a value shows below its symbol, so its tag above keeps the full width: a compare's sign
 * and value, where a Move's value comes from, or a timer's or counter's preset. Null for other elements.
 */
export function leafDetail(leaf: Leaf): string | null {
  if (leaf.type === 'move') return `from ${valueText(leaf.value)}`;
  if (isMathType(leaf.type)) return mathText(leaf as Leaf & { type: MathType });
  if (isCompareType(leaf.type)) return `${compareSigns[leaf.type]} ${valueText(leaf.value)}`;
  if (isRangeType(leaf.type)) return `${leaf.type === 'inrange' ? 'in' : 'out'} ${rangeText(leaf)}`;
  if (isTimerType(leaf.type) || isCounterType(leaf.type)) return presetText(leaf);
  return null;
}
/** Letters drawn inside the symbol, as in IEC 61131-3: P and N edges, S and R coils. */
const letters: Partial<Record<LeafType, string>> = {
  rising: 'M28.5 23V9H33A3.5 3.5 0 0 1 33 16H28.5',
  falling: 'M28 23V9L36 23V9',
  set: 'M35.5 11.5C35 10 33.6 9 32 9C29.8 9 28.5 10.3 28.5 12.1C28.5 16.3 35.5 15 35.5 19.6C35.5 21.6 34 23 31.9 23C30.1 23 28.8 22 28.3 20.5',
  reset: 'M28.5 23V9H33A3.5 3.5 0 0 1 33 16H28.5M32.5 16L36 23',
  // Compare signs between the contact's bars, and M for MOVE.
  eq: 'M28 13H36M28 19H36',
  ne: 'M28 13H36M28 19H36M34.5 9L29.5 23',
  gt: 'M28 10L36 16L28 22',
  ge: 'M28 9L36 13.5L28 18M28 23H36',
  lt: 'M36 10L28 16L36 22',
  le: 'M36 9L28 13.5L36 18M28 23H36',
  move: 'M28 23V9L32 17L36 9V23',
  // Brackets around a dot for in range, and turned outward for out of range.
  inrange: 'M30 9H27V23H30M34 9H37V23H34M32 15.5V16.5',
  outrange: 'M27 9H30V23H27M37 9H34V23H37',
};
export function LeafSymbol({ type }: { type: LeafType }) {
  return <svg className="leaf-symbol" viewBox="0 0 64 32" width="64" height="32" aria-hidden="true">
    {/* A math, timer, counter, or Reset coil spreads its arcs to fit its name between them. */}
    {blockNames[type] ? <path d="M0 16H11M53 16H64M17 4C9 11 9 21 17 28M47 4C55 11 55 21 47 28" /> :
      isCoilType(type) ? <path d="M0 16H21M43 16H64M27 4C19 11 19 21 27 28M37 4C45 11 45 21 37 28" /> :
      // A contact with a letter or sign inside spreads its plates, so the mark has room on both sides.
      letters[type] ? <path d="M0 16H20M44 16H64M20 4V28M44 4V28" /> : <path d="M0 16H24M40 16H64M24 4V28M40 4V28" />}
    {type === 'nc' && <path d="M20 28L44 4" />}
    {letters[type] && <path className="leaf-letter" d={letters[type]} />}
    {/* A five-letter name is squeezed to fit between the arcs. */}
    {blockNames[type] && <text className="leaf-name" x="32" y="20" textAnchor="middle"
      {...blockNames[type].length > 3 ? { textLength: 30, lengthAdjust: 'spacingAndGlyphs' } : {}}>{blockNames[type]}</text>}
  </svg>;
}

const keyOf = (sel: LadderSel) => `${sel.rung}/${sel.trail.join('.')}`;
const hasCoil = (element: Element): boolean =>
  isBranch(element) ? element.paths.some(path => path.some(hasCoil)) : isCoilType(element.type);

type Drag = ({ kind: 'element'; from: LadderSel; x: number; y: number; moved: boolean; slot?: DropSlot | null } |
  { kind: 'branch'; branch: LadderSel; side: Side; x: number; moved: boolean; cells?: StretchCells; reach?: Reach;
    /** The stretch the rung last showed. */
    by?: number;
    /** The rung's scroll the drag goes by, and the scroll last seen: only the user's scrolling moves the first. */
    scroll?: number; seen?: number } |
  { kind: 'rung'; from: number; x: number; y: number; moved: boolean; gap?: number }) & {
    pointer?: number;
    last?: { x: number; y: number };
    /** The project the drag began on: any other edit meanwhile cancels it. */
    base?: Project;
  };

/** Where a dragged branch end can go: `min` to `max` stretches found so far, built one step at a time. */
type Reach = {
  min: number;
  max: number;
  /** The project and selection a stretch already found leaves. */
  edit: (by: number) => Edit;
  /** One more step (1 widens, -1 narrows) beyond those found; null when the end can go no further. */
  extend: (step: 1 | -1) => number | null;
  /** Where the end lands for a stretch already found, measured once. */
  end: (by: number) => number | undefined;
  /** Clear the off-screen drawing between measurements. */
  idle: () => void;
  close: () => void;
};

export const icons = {
  up: 'M12 19V5M6 11L12 5L18 11', down: 'M12 5V19M6 13L12 19L18 13',
  remove: 'M5 7H19M10 7V4H14V7M7 7L8 20H16L17 7M10.5 11V16M13.5 11V16',
};
/** The red trash can on the selected element or branch path, or on each path of the selected branch. */
function DeleteHere({ label, onClick }: { label: string; onClick: () => void }) {
  return <button type="button" className="delete-here" aria-label={label} title={label}
    onClick={event => { event.stopPropagation(); onClick(); }}>
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d={icons.remove} /></svg>
  </button>;
}
function RungTool({ icon, label, disabled, focusable, onClick }: {
  icon: keyof typeof icons; label: string; disabled?: boolean; focusable: boolean; onClick: () => void;
}) {
  return <button type="button" className="rung-tool" aria-label={label} title={label} disabled={disabled} tabIndex={focusable ? 0 : -1} onClick={onClick}>
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d={icons[icon]} /></svg>
  </button>;
}

export default function LadderCanvas({ project, sel, problems, warnings, onSelect, onMove, onResize, onEdit, onChange }: {
  project: Project;
  sel: Selection;
  problems: ReadonlyMap<number, string[]>;
  /** Likely mistakes that block nothing, by element. */
  warnings: ReadonlyMap<number, string[]>;
  onSelect: (sel: LadderSel) => void;
  onMove: (from: LadderSel, slot: DropSlot) => void;
  onResize: (branch: LadderSel, side: Side, by: number) => void;
  onEdit: () => void;
  onChange: (change: (project: Project) => Edit) => void;
}) {
  const root = useRef<HTMLOListElement>(null);
  const drag = useRef<Drag | null>(null);
  const unwatch = useRef<(() => void) | null>(null);
  // Undo, or any other edit, while dragging leaves the drag's preview and places out of date: cancel it.
  useEffect(() => {
    if (drag.current?.base && drag.current.base !== project) finish(true);
  });
  useEffect(() => () => {
    unwatch.current?.();
    if (drag.current?.kind === 'branch') drag.current.reach?.close();
  }, []);
  const suppressClick = useRef(false);
  const refocus = useRef(false);
  const [drop, setDrop] = useState<DropSlot | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);
  const [rungDrop, setRungDrop] = useState<number | null>(null);
  // While a branch end is dragged, the drawing shows the rung as the drop will leave it.
  const [pull, setPull] = useState<{ side: Side; preview: Edit } | null>(null);
  const shown = pull?.preview ?? { project, sel };
  // A preview that narrows the rung can pull its scroll back. The user did not scroll, so the drag does not follow.
  useLayoutEffect(() => {
    const active = drag.current;
    if (active?.kind === 'branch' && active.seen !== undefined) active.seen = lineOf(active.branch.rung)?.scrollLeft ?? active.seen;
  }, [pull]);
  const selected = shown.sel ? keyOf(shown.sel) : '';
  const branchTrail = shown.sel && branchOf(shown.project.rungs, shown.sel);
  const activeBranch = shown.sel && branchTrail ? keyOf({ rung: shown.sel.rung, trail: branchTrail }) : '';

  // One tab stop for the drawing; arrow keys move within it.
  useEffect(() => {
    const stops = [...root.current!.querySelectorAll<HTMLElement>('[data-stop]')];
    const current = stops.find(stop => stop.dataset.stop === selected) ??
      stops.find(stop => stop.dataset.stop === `${sel?.rung ?? 0}/`) ?? stops[0];
    for (const stop of stops) stop.tabIndex = stop === current ? 0 : -1;
    if (refocus.current) { refocus.current = false; current?.focus(); }
  }, [project, selected, sel]);

  // While a branch end is dragged, the drawing is a preview: its places are not the project's, so it edits nothing.
  const previewing = pull !== null;
  function removeAt(at: LadderSel) {
    if (previewing) return;
    refocus.current = true;
    onChange(current => remove(current, at));
  }
  /** Ask first when a rung has something on it. */
  function removeRung(index: number) {
    if (previewing) return;
    const { comment, elements } = project.rungs[index];
    if (comment || elements.length) setDeleting(index);
    else removeAt({ rung: index, trail: [] });
  }
  function choose(trail: LadderSel) {
    if (!suppressClick.current && !previewing) onSelect(trail);
  }
  function stopAt(stop: HTMLElement): LadderSel {
    const [rung, trail] = stop.dataset.stop!.split('/');
    return { rung: Number(rung), trail: trail ? trail.split('.').map(Number) : [] };
  }
  const selectStop = (stop: HTMLElement) => onSelect(stopAt(stop));
  function onKeyDown(event: KeyboardEvent<HTMLOListElement>) {
    if (event.ctrlKey || event.metaKey || event.altKey || previewing) return;
    const stops = [...root.current!.querySelectorAll<HTMLElement>('[data-stop]')];
    const at = stops.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    const rungs = stops.filter(stop => stop.dataset.stop!.endsWith('/'));
    const rung = Number(stops[at].dataset.stop!.split('/')[0]);
    let next: HTMLElement | undefined;
    switch (event.key) {
      case 'ArrowRight': next = stops[at + 1]; break;
      case 'ArrowLeft': next = stops[at - 1]; break;
      case 'ArrowDown': next = rungs[rung + 1]; break;
      case 'ArrowUp': next = rungs[Math.max(0, stops[at] === rungs[rung] ? rung - 1 : rung)]; break;
      case 'Delete': case 'Backspace': {
        event.preventDefault();
        const target = stopAt(stops[at]);
        if (target.trail.length) removeAt(target); else removeRung(target.rung);
        return;
      }
      case 'Enter':
        event.preventDefault(); selectStop(stops[at]); onEdit(); return;
      default: return;
    }
    event.preventDefault();
    if (next) {
      next.focus();
      selectStop(next);
    }
  }

  function begin(event: PointerEvent<HTMLElement>, next: Drag) {
    // One drag at a time: a second finger or pen does not start another.
    if (event.button !== 0 || drag.current) return;
    unwatch.current?.();
    const pointer = event.pointerId;
    drag.current = { ...next, pointer, base: project };
    event.currentTarget.setPointerCapture(pointer);
    // The window follows the drag, so it goes on when the drawing redraws the element it began on, and ends even
    // when the release is missed: a move with no button down drops it where it last showed. Only its own pointer
    // moves or ends it; losing the window's focus cancels it.
    const moved = (event: globalThis.PointerEvent) => {
      if (event.pointerId !== pointer) return;
      if (event.buttons === 0) finish(false, drag.current?.last);
      else onPointerMove(event);
    };
    const released = (event: globalThis.PointerEvent) => { if (event.pointerId === pointer) finish(false, { x: event.clientX, y: event.clientY }); };
    const cancelled = (event: globalThis.PointerEvent) => { if (event.pointerId === pointer) finish(true); };
    const cancel = () => finish(true);
    // Losing the pointer ends the drag where it last showed. When the preview redraws the element that held it, the
    // browser lets go at the document instead, and the window goes on following the drag.
    const lost = (event: globalThis.PointerEvent) => {
      if (event.pointerId === pointer && event.target instanceof Element && event.target.isConnected) finish(false, drag.current?.last);
    };
    window.addEventListener('lostpointercapture', lost, true);
    window.addEventListener('pointermove', moved);
    window.addEventListener('pointerup', released);
    window.addEventListener('pointercancel', cancelled);
    window.addEventListener('blur', cancel);
    unwatch.current = () => {
      window.removeEventListener('pointermove', moved);
      window.removeEventListener('pointerup', released);
      window.removeEventListener('pointercancel', cancelled);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('lostpointercapture', lost, true);
      unwatch.current = null;
    };
  }
  function onPointerMove(event: globalThis.PointerEvent) {
    const active = drag.current;
    if (!active) return;
    const distance = active.kind === 'branch' ? Math.abs(event.clientX - active.x) : Math.hypot(event.clientX - active.x, event.clientY - active.y);
    if (!active.moved && distance < 6) return;
    active.moved = true;
    active.last = { x: event.clientX, y: event.clientY };
    // Each drag remembers where it showed it would drop, and a release where the pointer last moved drops there.
    if (active.kind === 'element') setDrop(active.slot = dropSlotAt(event.clientX, event.clientY));
    else if (active.kind === 'rung') setRungDrop(active.gap = rungSlotAt(root.current!, event.clientY));
    else {
      if (!active.cells) {
        // The drawing is about to change under the pointer: let go of focus inside the rung, or the browser scrolls
        // it to follow a focused element that moves to another path.
        const line = lineOf(active.branch.rung);
        if (line?.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
      }
      // The rung shows the nearest result the end can reach, so the dot sits where the branch will end.
      const stretch = stretchTo(active, event.clientX);
      if (stretch) {
        active.by = stretch.by;
        setPull({ side: active.side, preview: active.reach!.edit(stretch.by) });
      }
    }
  }
  const lineOf = (rung: number) => root.current?.querySelectorAll(':scope > .rung')[rung]?.querySelector('.rung-line');
  /** The allowed stretch for a branch end dragged to x. */
  function stretchTo(active: Extract<Drag, { kind: 'branch' }>, x: number) {
    const line = lineOf(active.branch.rung);
    if (!line) return null;
    // Positions are in the rung's content, from its start whatever it is scrolled to, so scrolling changes nothing.
    // The scroll followed is the user's: what the preview's own redraw did to it is left out.
    active.scroll = (active.scroll ?? line.scrollLeft) + line.scrollLeft - (active.seen ?? line.scrollLeft);
    active.seen = line.scrollLeft;
    const origin = line.getBoundingClientRect().left - active.scroll;
    if (!active.cells) {
      const element = root.current?.querySelector<HTMLElement>(`[data-cell="${keyOf(active.branch)}"]`);
      if (!element) return null;
      active.cells = stretchCells(element, active.side, origin);
    }
    const reach = active.reach ??= reachOf(active.branch, active.side);
    const at = x - origin;
    // The cells the pointer has passed, where they were when the drag began, decide the stretch. A merged nested
    // branch can free more steps than were drawn, so the stretch goes on while each further step ends nearer the pointer.
    const estimate = stretchBy(active.cells, active.side, at);
    const step = estimate < 0 ? -1 : 1;
    while (step * (step > 0 ? reach.max : reach.min) < step * estimate && reach.extend(step) !== null);
    let by = Math.max(reach.min, Math.min(reach.max, estimate));
    const distance = (stretch: number) => Math.abs(reach.end(stretch)! - at);
    if (estimate) {
      for (;;) {
        if (by === (step > 0 ? reach.max : reach.min) && reach.extend(step) === null) break;
        if (!(distance(by + step) < distance(by) - 0.5)) break;
        by += step;
      }
    }
    // Measured: clear the copy, so nothing of it stays while the pointer moves.
    reach.idle();
    return { by };
  }
  /**
   * The results a branch end can reach, each made by one more resize step from the last, and where each puts the
   * end, from the start of the rung's content. Each is laid out off screen by this same drawing, with the live
   * diagnostics and selection, so wires, coils at the rail, merged branches, placeholders, and bold labels all
   * count. Results are built and measured only as the pointer needs them.
   */
  function reachOf(branch: LadderSel, side: Side): Reach {
    const ladder = root.current!;
    const host = document.createElement('div');
    host.className = 'ladder-measure';
    host.setAttribute('aria-hidden', 'true');
    host.style.width = `${ladder.offsetWidth}px`;
    ladder.parentElement!.append(host);
    const measuring = createRoot(host);
    const ignore = () => {};
    const edits = new Map<number, Edit>([[0, { project, sel }]]);
    const ends = new Map<number, number>();
    let drawn = false;
    const reach: Reach = {
      min: 0, max: 0,
      edit: by => edits.get(by)!,
      extend(step) {
        const last = step > 0 ? reach.max : reach.min;
        const from = edits.get(last)!;
        if (Math.abs(last) >= projectLimits.elements || !canResize(from.project, from.sel, side, step)) return null;
        const next = resize(from.project, from.sel!, side, step);
        // A result the editor would refuse to keep, such as branches nested past the limit, is not offered.
        if (!keepable(next.project)) return null;
        edits.set(last + step, next);
        if (step > 0) reach.max = last + step; else reach.min = last + step;
        return last + step;
      },
      end(by) {
        if (ends.has(by)) return ends.get(by);
        const edit = edits.get(by);
        const trail = edit?.sel && branchOf(edit.project.rungs, edit.sel);
        if (!edit || !trail) return undefined;
        // The selection as it is now, then as each resize leaves it, moved to the one rung drawn.
        const chosen = by === 0 ? (sel?.rung === branch.rung ? sel : null) : edit.sel;
        const alone = { ...edit.project, rungs: [edit.project.rungs[branch.rung]] };
        flushSync(() => measuring.render(<LadderCanvas project={alone} sel={chosen && { rung: 0, trail: chosen.trail }}
          problems={problems} warnings={warnings} onSelect={ignore} onMove={ignore} onResize={ignore} onEdit={ignore} onChange={ignore} />));
        drawn = true;
        const line = host.querySelector('.rung-line');
        const cell = host.querySelector(`[data-cell="${keyOf({ rung: 0, trail })}"]`);
        if (!line || !cell) return undefined;
        // In the rung's content, from its start: the copy is never scrolled.
        const box = cell.getBoundingClientRect();
        ends.set(by, (side === 'right' ? box.right : box.left) - line.getBoundingClientRect().left + line.scrollLeft);
        return ends.get(by);
      },
      idle() {
        if (drawn) flushSync(() => measuring.render(null));
        drawn = false;
      },
      close() {
        measuring.unmount();
        host.remove();
      },
    };
    return reach;
  }
  /** End the drag: dropped at `at`, or cancelled. */
  function finish(cancelled: boolean, at?: { x: number; y: number }) {
    const active = drag.current;
    drag.current = null;
    unwatch.current?.();
    setDrop(null);
    setRungDrop(null);
    setPull(null);
    if (active?.kind === 'branch' && (!active.moved || cancelled || !at)) active.reach?.close();
    if (!active?.moved || cancelled || !at) return;
    const event = { clientX: at.x, clientY: at.y };
    // Released where the pointer last moved, so where the drag last showed it would drop.
    const still = at.x === active.last?.x && at.y === active.last?.y;
    // The click that ends a drag must not change the selection.
    suppressClick.current = true;
    setTimeout(() => { suppressClick.current = false; }, 0);
    if (active.kind === 'element') {
      const slot = still && active.slot !== undefined ? active.slot : dropSlotAt(event.clientX, event.clientY);
      if (slot) onMove(active.from, slot);
      return;
    }
    if (active.kind === 'rung') {
      const slot = still && active.gap !== undefined ? active.gap : rungSlotAt(root.current!, event.clientY);
      onChange(current => dropRung(current, active.from, slot));
      return;
    }
    // Released where the pointer last moved: the stretch the rung showed. Elsewhere, judge it there.
    const by = still && active.by !== undefined ? active.by : stretchTo(active, event.clientX)?.by;
    active.reach?.close();
    if (by) onResize(active.branch, active.side, by);
  }

  function drawLeaf(leaf: Leaf, at: LadderSel) {
    const key = keyOf(at);
    const trouble = problems.get(leaf.id);
    const caution = warnings.get(leaf.id);
    const comment = project.tags.find(tag => tag.name === leaf.tag)?.comment;
    return <span className="leaf-cell" data-cell={key}><button type="button"
      className={`leaf${trouble ? ' has-problem' : caution ? ' has-warning' : ''}`} data-stop={key}
      aria-pressed={key === selected} title={[hasValue(leaf.type) ? leafLabel(leaf) : leaf.tag, comment, ...(trouble ?? []), ...(caution ?? []).map(text => `Warning: ${text}`)].filter(Boolean).join('\n')}
      aria-label={`${leafNames[leaf.type]}, ${hasValue(leaf.type) ? leafLabel(leaf) : leaf.tag || 'no tag'}${trouble ? `. Problem: ${trouble.join(' ')}` : ''}${caution ? `. Warning: ${caution.join(' ')}` : ''}`}
      onClick={event => { event.stopPropagation(); choose(at); }} onDoubleClick={() => { if (!previewing) onEdit(); }}
      onPointerDown={event => begin(event, { kind: 'element', from: at, x: event.clientX, y: event.clientY, moved: false })}>
      <span className="leaf-tag">{leaf.tag || '?'}</span>
      <LeafSymbol type={leaf.type} />
      {hasValue(leaf.type) && <span className={`leaf-detail${typeof leaf.value === 'number' ? ' is-number' : ''}`}>{leafDetail(leaf)}</span>}
    </button>
    {key === selected && <DeleteHere label="Delete selected element" onClick={() => removeAt(at)} />}</span>;
  }
  function drawBranch(paths: Element[][], at: LadderSel) {
    const key = keyOf(at);
    const handle = (side: Side) => <span className={`branch-handle ${side}${pull?.side === side ? ' is-pulled' : ''}`} aria-hidden="true" title="Drag to resize the branch"
      onClick={event => event.stopPropagation()}
      onPointerDown={event => { event.preventDefault(); begin(event, { kind: 'branch', branch: at, side, x: event.clientX, moved: false }); }} />;
    return <div className={`branch${key === selected ? ' is-selected' : ''}`} data-cell={key}>
      {key === activeBranch && <>{handle('left')}{handle('right')}</>}
      {paths.map((path, index) => {
        const trail = { rung: at.rung, trail: [...at.trail, index] };
        const pathKey = keyOf(trail);
        return <div key={index} className={`branch-path${pathKey === selected ? ' is-selected' : ''}`}
          onClick={event => { event.stopPropagation(); choose(trail); }}>
          {drawSeries(path, trail, path.length ? null :
            <button type="button" className="empty-path" data-stop={pathKey} aria-pressed={pathKey === selected}
              onClick={event => { event.stopPropagation(); choose(trail); }}>Empty branch</button>)}
          {/* Each trash can deletes only the line it is on. The first is what the branch goes around, so it has one only when empty. */}
          {(pathKey === selected || key === selected) && (index > 0 || !path.length) &&
            <DeleteHere label={`Delete branch path ${index + 1}`} onClick={() => removeAt(trail)} />}
        </div>;
      })}
    </div>;
  }
  /** Coils, and branches that end in coils, sit against the right rail. */
  function drawSeries(series: Element[], home: LadderSel, empty: ReactNode = null) {
    const marker = (index: number) => drop && drop.index === index && drop.rung === home.rung &&
      drop.home.join('.') === home.trail.join('.') && <span className="drop-marker" />;
    const coil = series.findIndex(hasCoil);
    return <div className="series" data-series={keyOf(home)}>
      <span className="wire" />
      {empty}
      {series.map((element, index) => {
        const at = { rung: home.rung, trail: [...home.trail, index] };
        return <Fragment key={isBranch(element) ? `b${index}` : element.id}>
          {index === coil && <span className="wire grow" />}
          {marker(index)}
          {isBranch(element) ? drawBranch(element.paths, at) : drawLeaf(element, at)}
        </Fragment>;
      })}
      {marker(series.length)}
      <span className={`wire${coil < 0 ? ' grow' : ''}`} />
    </div>;
  }

  return <><ol className="ladder" ref={root} onKeyDown={onKeyDown} aria-label="Ladder rungs">
    {shown.project.rungs.map((rung, index) => {
      const at = { rung: index, trail: [] };
      const trouble = problems.get(rung.id);
      const last = project.rungs.length - 1;
      const tool = { focusable: (sel?.rung ?? 0) === index };
      // A tool that disables or removes itself hands focus to the rung it acted on.
      const act = (change: (project: Project) => Edit, leaves = false) => {
        if (previewing) return;
        refocus.current = leaves;
        onChange(change);
      };
      const grip = <span className="rung-handle" aria-hidden="true" title="Drag to move this rung"
        onPointerDown={event => { event.preventDefault(); begin(event, { kind: 'rung', from: index, x: event.clientX, y: event.clientY, moved: false }); }}>
        <svg viewBox="0 0 18 8" width="18" height="8"><path d="M3 2h.01M9 2h.01M15 2h.01M3 6h.01M9 6h.01M15 6h.01" /></svg></span>;
      return <li key={rung.id} className={`rung${shown.sel?.rung === index ? ' is-current' : ''}${rungDrop === index ? ' drop-above' : ''}${index === last && rungDrop === last + 1 ? ' drop-below' : ''}`}>
        <div className={`rung-bar${keyOf(at) === selected ? ' is-selected' : ''}${trouble ? ' has-problem' : ''}`} role="group" aria-label={`Rung ${index + 1} actions`}
          onClick={event => { if (!(event.target as HTMLElement).closest('button')) choose(at); }}>
          {grip}
          <RungTool {...tool} icon="up" label={`Move rung ${index + 1} up`} disabled={index === 0} onClick={() => act(current => shiftRung(current, index, -1), index === 1)} />
          <button type="button" className="rung-number" data-stop={keyOf(at)} aria-pressed={keyOf(at) === selected}
            aria-label={`Rung ${index + 1}${rung.comment ? `, ${rung.comment}` : ''}${trouble ? `. Problem: ${trouble.join(' ')}` : ''}`}
            title={trouble?.join('\n')} onClick={() => choose(at)}>{index + 1}</button>
          <RungTool {...tool} icon="remove" label={`Delete rung ${index + 1}`} onClick={() => removeRung(index)} />
          <RungTool {...tool} icon="down" label={`Move rung ${index + 1} down`} disabled={index === last} onClick={() => act(current => shiftRung(current, index, 1), index === last - 1)} />
          {grip}
        </div>
        <div className="rung-body">
          {rung.comment && <p className="rung-comment">{rung.comment}</p>}
          <div className="rung-line" onClick={() => choose(at)}>{drawSeries(rung.elements, at)}</div>
        </div>
      </li>;
    })}
  </ol>
  <ConfirmDialog open={deleting !== null} title={`Delete rung ${(deleting ?? 0) + 1}?`} confirm="Delete rung"
    onCancel={() => setDeleting(null)} onConfirm={() => {
      setDeleting(null);
      removeAt({ rung: deleting!, trail: [] });
    }}>Everything on this rung will be removed.</ConfirmDialog></>;
}
