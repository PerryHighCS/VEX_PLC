import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { isCoilType, type Element, type Leaf, type LeafType, type Project } from '../project/types';
import { branchOf, isBranch, type DropSlot, type LadderSel } from '../third_party/open-industry-project/ladderEdit';
import ConfirmDialog from './ConfirmDialog';
import { dropSlotAt, rungSlotAt, stretchBy } from './drag';
import { dropRung, remove, resize, resizeRange, shiftRung, type Edit, type Selection, type Side } from './edit';

export const leafNames: Record<LeafType, string> = {
  no: 'Normally open contact', nc: 'Normally closed contact', rising: 'Rising edge contact', falling: 'Falling edge contact',
  coil: 'Coil', set: 'Set coil', reset: 'Reset coil',
};
export const shortNames: Record<LeafType, string> = {
  no: 'Normally open', nc: 'Normally closed', rising: 'Rising edge', falling: 'Falling edge', coil: 'Coil', set: 'Set', reset: 'Reset',
};
/** Letters drawn inside the symbol, as in IEC 61131-3: P and N edges, S and R coils. */
const letters: Partial<Record<LeafType, string>> = {
  rising: 'M28.5 23V9H33A3.5 3.5 0 0 1 33 16H28.5',
  falling: 'M28 23V9L36 23V9',
  set: 'M35.5 11.5C35 10 33.6 9 32 9C29.8 9 28.5 10.3 28.5 12.1C28.5 16.3 35.5 15 35.5 19.6C35.5 21.6 34 23 31.9 23C30.1 23 28.8 22 28.3 20.5',
  reset: 'M28.5 23V9H33A3.5 3.5 0 0 1 33 16H28.5M32.5 16L36 23',
};
export function LeafSymbol({ type }: { type: LeafType }) {
  return <svg className="leaf-symbol" viewBox="0 0 64 32" width="64" height="32" aria-hidden="true">
    {isCoilType(type) ? <path d="M0 16H21M43 16H64M27 4C19 11 19 21 27 28M37 4C45 11 45 21 37 28" /> :
      <path d="M0 16H24M40 16H64M24 4V28M40 4V28" />}
    {type === 'nc' && <path d="M20 28L44 4" />}
    {letters[type] && <path className="leaf-letter" d={letters[type]} />}
  </svg>;
}

const keyOf = (sel: LadderSel) => `${sel.rung}/${sel.trail.join('.')}`;
const hasCoil = (element: Element): boolean =>
  isBranch(element) ? element.paths.some(path => path.some(hasCoil)) : isCoilType(element.type);

type Drag = ({ kind: 'element'; from: LadderSel; x: number; y: number; moved: boolean } |
  { kind: 'branch'; branch: LadderSel; side: Side; x: number; moved: boolean; ends?: Map<number, number> } |
  { kind: 'rung'; from: number; x: number; y: number; moved: boolean }) & { pointer?: number; last?: { x: number; y: number } };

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
  useEffect(() => () => unwatch.current?.(), []);
  const suppressClick = useRef(false);
  const refocus = useRef(false);
  const [drop, setDrop] = useState<DropSlot | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);
  const [rungDrop, setRungDrop] = useState<number | null>(null);
  const [pull, setPull] = useState<{ side: Side; dx: number } | null>(null);
  const selected = sel ? keyOf(sel) : '';
  const branchTrail = sel && branchOf(project.rungs, sel);
  const activeBranch = sel && branchTrail ? keyOf({ rung: sel.rung, trail: branchTrail }) : '';

  // One tab stop for the drawing; arrow keys move within it.
  useEffect(() => {
    const stops = [...root.current!.querySelectorAll<HTMLElement>('[data-stop]')];
    const current = stops.find(stop => stop.dataset.stop === selected) ??
      stops.find(stop => stop.dataset.stop === `${sel?.rung ?? 0}/`) ?? stops[0];
    for (const stop of stops) stop.tabIndex = stop === current ? 0 : -1;
    if (refocus.current) { refocus.current = false; current?.focus(); }
  }, [project, selected, sel]);

  function removeAt(at: LadderSel) {
    refocus.current = true;
    onChange(current => remove(current, at));
  }
  /** Ask first when a rung has something on it. */
  function removeRung(index: number) {
    const { comment, elements } = project.rungs[index];
    if (comment || elements.length) setDeleting(index);
    else removeAt({ rung: index, trail: [] });
  }
  function choose(trail: LadderSel) {
    if (!suppressClick.current) onSelect(trail);
  }
  function stopAt(stop: HTMLElement): LadderSel {
    const [rung, trail] = stop.dataset.stop!.split('/');
    return { rung: Number(rung), trail: trail ? trail.split('.').map(Number) : [] };
  }
  const selectStop = (stop: HTMLElement) => onSelect(stopAt(stop));
  function onKeyDown(event: KeyboardEvent<HTMLOListElement>) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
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
    drag.current = { ...next, pointer };
    event.currentTarget.setPointerCapture(pointer);
    // A drag always ends, even when its own element misses the release: it drops where it last showed.
    // Only its own pointer ends it; losing the window's focus cancels it.
    const missed = (event: globalThis.PointerEvent) => {
      if (event.pointerId === pointer && (event.type === 'pointerup' || event.buttons === 0)) finish(false, drag.current?.last);
    };
    const cancelled = (event: globalThis.PointerEvent) => { if (event.pointerId === pointer) finish(true); };
    const cancel = () => finish(true);
    window.addEventListener('pointerup', missed);
    window.addEventListener('pointermove', missed);
    window.addEventListener('pointercancel', cancelled);
    window.addEventListener('blur', cancel);
    unwatch.current = () => {
      window.removeEventListener('pointerup', missed);
      window.removeEventListener('pointermove', missed);
      window.removeEventListener('pointercancel', cancelled);
      window.removeEventListener('blur', cancel);
      unwatch.current = null;
    };
  }
  function onPointerMove(event: PointerEvent<HTMLElement>) {
    const active = drag.current;
    // A move with no button down is a missed release: the window's listener drops it where it last showed.
    if (!active || event.pointerId !== active.pointer || event.buttons === 0) return;
    const distance = active.kind === 'branch' ? Math.abs(event.clientX - active.x) : Math.hypot(event.clientX - active.x, event.clientY - active.y);
    if (!active.moved && distance < 6) return;
    active.moved = true;
    active.last = { x: event.clientX, y: event.clientY };
    if (active.kind === 'element') setDrop(dropSlotAt(event.clientX, event.clientY));
    else if (active.kind === 'rung') setRungDrop(rungSlotAt(root.current!, event.clientY));
    else {
      // The end jumps to the nearest place it can go, so the drop shows where the branch will end.
      const stretch = stretchTo(active, event.clientX);
      if (stretch) setPull({ side: active.side, dx: stretch.dx });
    }
  }
  /** The allowed stretch for a branch end dragged to x, and how far its handle moves to show it. */
  function stretchTo(active: Extract<Drag, { kind: 'branch' }>, x: number) {
    const element = root.current?.querySelector<HTMLElement>(`[data-cell="${keyOf(active.branch)}"]`);
    if (!element) return null;
    active.ends ??= measureEnds(active.branch, active.side);
    const reach = [...active.ends.keys()];
    const by = Math.max(Math.min(0, ...reach), Math.min(Math.max(0, ...reach), stretchBy(element, active.side, x)));
    return { by, dx: (active.ends.get(by) ?? 0) - (active.ends.get(0) ?? 0) };
  }
  /**
   * Where the branch end lands for each stretch it can make, from the rung's start. Each result is laid out
   * off screen by this same drawing, so wires, coils at the rail, merged branches, and placeholders all count.
   */
  function measureEnds(branch: LadderSel, side: Side): Map<number, number> {
    const ends = new Map<number, number>();
    const ladder = root.current;
    if (!ladder?.parentElement) return ends;
    const { min, max } = resizeRange(project, branch, side);
    const host = document.createElement('div');
    host.className = 'ladder-measure';
    host.setAttribute('aria-hidden', 'true');
    host.style.width = `${ladder.offsetWidth}px`;
    ladder.parentElement.append(host);
    const measuring = createRoot(host);
    const none = new Map<number, string[]>();
    const ignore = () => {};
    try {
      for (let by = min; by <= max; ++by) {
        const edit = by ? resize(project, branch, side, by) : { project, sel: branch };
        const trail = edit.sel && branchOf(edit.project.rungs, edit.sel);
        if (!trail) continue;
        const alone = { ...edit.project, rungs: [edit.project.rungs[branch.rung]] };
        flushSync(() => measuring.render(<LadderCanvas project={alone} sel={null} problems={none} warnings={none}
          onSelect={ignore} onMove={ignore} onResize={ignore} onEdit={ignore} onChange={ignore} />));
        const cell = host.querySelector(`[data-cell="${keyOf({ rung: 0, trail })}"]`);
        const line = host.querySelector('.rung-line > .series');
        if (!cell || !line) continue;
        const box = cell.getBoundingClientRect();
        ends.set(by, (side === 'right' ? box.right : box.left) - line.getBoundingClientRect().left);
      }
    } finally {
      measuring.unmount();
      host.remove();
    }
    return ends;
  }
  /** End the drag: dropped at `at`, or cancelled. */
  function finish(cancelled: boolean, at?: { x: number; y: number }) {
    const active = drag.current;
    drag.current = null;
    unwatch.current?.();
    setDrop(null);
    setRungDrop(null);
    setPull(null);
    if (!active?.moved || cancelled || !at) return;
    const event = { clientX: at.x, clientY: at.y };
    // The click that ends a drag must not change the selection.
    suppressClick.current = true;
    setTimeout(() => { suppressClick.current = false; }, 0);
    if (active.kind === 'element') {
      const slot = dropSlotAt(event.clientX, event.clientY);
      if (slot) onMove(active.from, slot);
      return;
    }
    if (active.kind === 'rung') {
      const slot = rungSlotAt(root.current!, event.clientY);
      onChange(current => dropRung(current, active.from, slot));
      return;
    }
    const by = stretchTo(active, event.clientX)?.by;
    if (by) onResize(active.branch, active.side, by);
  }
  const ours = (event: PointerEvent<HTMLElement>) => !!drag.current && event.pointerId === drag.current.pointer;
  const dragging = {
    onPointerMove,
    onPointerUp: (event: PointerEvent<HTMLElement>) => { if (ours(event)) finish(false, { x: event.clientX, y: event.clientY }); },
    onPointerCancel: (event: PointerEvent<HTMLElement>) => { if (ours(event)) finish(true); },
    onLostPointerCapture: (event: PointerEvent<HTMLElement>) => { if (ours(event)) finish(false, drag.current!.last); },
  };

  function drawLeaf(leaf: Leaf, at: LadderSel) {
    const key = keyOf(at);
    const trouble = problems.get(leaf.id);
    const caution = warnings.get(leaf.id);
    const comment = project.tags.find(tag => tag.name === leaf.tag)?.comment;
    return <span className="leaf-cell" data-cell={key}><button type="button"
      className={`leaf${trouble ? ' has-problem' : caution ? ' has-warning' : ''}`} data-stop={key}
      aria-pressed={key === selected} title={[leaf.tag, comment, ...(trouble ?? []), ...(caution ?? []).map(text => `Warning: ${text}`)].filter(Boolean).join('\n')}
      aria-label={`${leafNames[leaf.type]}, ${leaf.tag || 'no tag'}${trouble ? `. Problem: ${trouble.join(' ')}` : ''}${caution ? `. Warning: ${caution.join(' ')}` : ''}`}
      onClick={event => { event.stopPropagation(); choose(at); }} onDoubleClick={onEdit}
      onPointerDown={event => begin(event, { kind: 'element', from: at, x: event.clientX, y: event.clientY, moved: false })} {...dragging}>
      <span className="leaf-tag">{leaf.tag || '?'}</span>
      <LeafSymbol type={leaf.type} />
    </button>
    {key === selected && <DeleteHere label="Delete selected element" onClick={() => removeAt(at)} />}</span>;
  }
  function drawBranch(paths: Element[][], at: LadderSel) {
    const key = keyOf(at);
    const handle = (side: Side) => <span className={`branch-handle ${side}${pull?.side === side ? ' is-pulled' : ''}`} aria-hidden="true" title="Drag to resize the branch"
      style={pull?.side === side ? { transform: `translateX(${pull.dx}px)` } : undefined}
      onClick={event => event.stopPropagation()}
      onPointerDown={event => { event.preventDefault(); begin(event, { kind: 'branch', branch: at, side, x: event.clientX, moved: false }); }} {...dragging} />;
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
    {project.rungs.map((rung, index) => {
      const at = { rung: index, trail: [] };
      const trouble = problems.get(rung.id);
      const last = project.rungs.length - 1;
      const tool = { focusable: (sel?.rung ?? 0) === index };
      // A tool that disables or removes itself hands focus to the rung it acted on.
      const act = (change: (project: Project) => Edit, leaves = false) => { refocus.current = leaves; onChange(change); };
      const grip = <span className="rung-handle" aria-hidden="true" title="Drag to move this rung"
        onPointerDown={event => { event.preventDefault(); begin(event, { kind: 'rung', from: index, x: event.clientX, y: event.clientY, moved: false }); }} {...dragging}>
        <svg viewBox="0 0 18 8" width="18" height="8"><path d="M3 2h.01M9 2h.01M15 2h.01M3 6h.01M9 6h.01M15 6h.01" /></svg></span>;
      return <li key={rung.id} className={`rung${sel?.rung === index ? ' is-current' : ''}${rungDrop === index ? ' drop-above' : ''}${index === last && rungDrop === last + 1 ? ' drop-below' : ''}`}>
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
