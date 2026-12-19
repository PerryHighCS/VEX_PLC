import { useEffect, useId, useRef, useState } from 'react';
import type { LeafType } from '../project/types';
import { LeafSymbol, shortNames } from './LadderCanvas';
import { placeList } from './placement';
import { describeType } from './typeHelp';

/**
 * A split button: the main part adds the type it shows, and the arrow lists
 * the other types. Choosing one adds it and makes it the main part's type.
 */
export default function AddSplit<T extends LeafType>({ kind, label, types, current, onAdd, onChoose }: {
  kind: 'contact' | 'coil';
  /** The group's name, as in "Choose math type"; "Contact" or "Coil" by default. */
  label?: string;
  types: readonly T[];
  current: T;
  onAdd: (type: T) => void;
  onChoose: (type: T) => void;
}) {
  const id = useId();
  const main = useRef<HTMLButtonElement>(null);
  const arrow = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  /** What the choice pointed at or focused does, beside the list. */
  const [hint, setHint] = useState<{ type: T; top: number; left: number } | null>(null);
  function showHint(type: T, item: HTMLElement) {
    const width = Math.min(260, window.innerWidth - 16), gap = 6;
    const at = item.getBoundingClientRect(), box = list.current!.getBoundingClientRect();
    // To the right of the list if it fits, else to its left, and always on screen.
    const right = box.right + gap;
    const left = right + width <= window.innerWidth - 8 ? right : Math.max(8, box.left - gap - width);
    setHint({ type, top: at.top, left });
  }
  useEffect(() => {
    const panel = list.current!;
    // The list sits in the top layer, so it follows the arrow and closes when anything scrolls.
    // Scrolling inside the list keeps it open; any other scroll, and every resize, closes it.
    const close = (event: Event) => { if (!(event.target instanceof Node && panel.contains(event.target))) panel.hidePopover(); };
    // The toggle event comes after the list is shown, so it stays transparent until placed.
    const hide = (event: Event) => { if ((event as ToggleEvent).newState === 'open') delete panel.dataset.placed; };
    const place = (event: Event) => {
      if ((event as ToggleEvent).newState !== 'open') {
        setHint(null);
        window.removeEventListener('scroll', close, true);
        window.removeEventListener('resize', close);
        return;
      }
      panel.style.maxHeight = '';
      // Padding, border, and the first choice: the least that is still usable and fits on screen.
      const items = panel.firstElementChild as HTMLElement;
      const smallest = panel.offsetHeight - items.offsetHeight + (items.firstElementChild as HTMLElement).offsetHeight;
      const spot = placeList(arrow.current!.closest('.split')!.getBoundingClientRect(),
        { width: panel.offsetWidth, height: panel.offsetHeight }, { width: window.innerWidth, height: window.innerHeight }, smallest);
      // Too little room for even one choice: stay closed. The main button and the side panel still change the type.
      if (!spot) { panel.hidePopover(); return; }
      panel.style.maxHeight = `${spot.maxHeight}px`;
      panel.style.top = `${spot.top}px`;
      panel.style.left = `${spot.left}px`;
      panel.dataset.placed = '';
      window.addEventListener('scroll', close, true);
      window.addEventListener('resize', close);
    };
    panel.addEventListener('beforetoggle', hide);
    panel.addEventListener('toggle', place);
    return () => {
      panel.removeEventListener('beforetoggle', hide);
      panel.removeEventListener('toggle', place);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, []);
  const name = label ?? (kind === 'contact' ? 'Contact' : 'Coil');
  return <div className="split" role="group" aria-label={name}>
    <button ref={main} type="button" className="secondary split-main" title={`Add ${/^[aeiou]/i.test(shortNames[current]) ? 'an' : 'a'} ${shortNames[current].toLowerCase()} ${kind}`}
      onClick={() => onAdd(current)}><LeafSymbol type={current} />{shortNames[current]}</button>
    <button ref={arrow} type="button" className="secondary split-arrow" aria-label={`Choose ${name.toLowerCase()} type`} title={`Choose ${name.toLowerCase()} type`}
      popoverTarget={id}>
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M6 9L12 15L18 9" /></svg>
    </button>
    <div ref={list} id={id} popover="auto" className="split-list">
      <ul aria-label={`${name} types`}>
        {types.map(type => <li key={type}>
          <button type="button" aria-current={type === current || undefined} aria-describedby={`${id}-${type}`}
            onPointerEnter={event => showHint(type, event.currentTarget)} onPointerLeave={() => setHint(null)}
            onFocus={event => showHint(type, event.currentTarget)} onBlur={() => setHint(null)}
            onClick={() => {
              list.current!.hidePopover();
              main.current!.focus();
              onChoose(type);
            }}><LeafSymbol type={type} />{shortNames[type]}</button>
          <span id={`${id}-${type}`} hidden>{describeType(type)}</span>
        </li>)}
      </ul>
      {/* Fixed, so the list's scrolling does not clip it. Screen readers hear it as each choice's description. */}
      {hint && <p className="split-hint" aria-hidden="true" style={{ top: hint.top, left: hint.left }}>{describeType(hint.type)}</p>}
    </div>
  </div>;
}
