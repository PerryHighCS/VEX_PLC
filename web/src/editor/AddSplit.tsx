import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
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
  /** What the choice pointed at or focused does, beside the list. Placed once drawn, when its height is known. */
  const [hint, setHint] = useState<{ type: T; item: HTMLElement } | null>(null);
  const hintBox = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const box = hintBox.current;
    if (!hint || !box) return;
    const edge = 8, gap = 6;
    const { width, height } = box.getBoundingClientRect();
    const at = hint.item.getBoundingClientRect(), panel = list.current!.getBoundingClientRect();
    const [roomX, roomY] = [document.documentElement.clientWidth - edge, window.innerHeight - edge];
    const clampTop = (top: number) => Math.max(edge, Math.min(top, roomY - height));
    let left: number, top: number;
    if (panel.right + gap + width <= roomX) [left, top] = [panel.right + gap, clampTop(at.top)];
    else if (panel.left - gap - width >= edge) [left, top] = [panel.left - gap - width, clampTop(at.top)];
    else {
      // No room at either side, as on a phone: below the list, or else above it, never over the choices.
      left = Math.max(edge, Math.min(panel.left, roomX - width));
      top = panel.bottom + gap + height <= roomY ? panel.bottom + gap : clampTop(panel.top - gap - height);
    }
    box.style.left = `${left}px`;
    box.style.top = `${top}px`;
  }, [hint]);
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
            onPointerEnter={event => setHint({ type, item: event.currentTarget })} onPointerLeave={() => setHint(null)}
            onFocus={event => setHint({ type, item: event.currentTarget })} onBlur={() => setHint(null)}
            onClick={() => {
              list.current!.hidePopover();
              main.current!.focus();
              onChoose(type);
            }}><LeafSymbol type={type} />{shortNames[type]}</button>
          <span id={`${id}-${type}`} hidden>{describeType(type)}</span>
        </li>)}
      </ul>
      {/* Fixed, so the list's scrolling does not clip it. Screen readers hear it as each choice's description. */}
      {hint && <p ref={hintBox} className="split-hint" aria-hidden="true">{describeType(hint.type)}</p>}
    </div>
  </div>;
}
