import { useEffect, useId, useRef } from 'react';
import type { LeafType } from '../project/types';
import { LeafSymbol, shortNames } from './LadderCanvas';

/**
 * A split button: the main part adds the type it shows, and the arrow lists
 * the other types. Choosing one adds it and makes it the main part's type.
 */
export default function AddSplit<T extends LeafType>({ kind, types, current, onAdd, onChoose }: {
  kind: 'contact' | 'coil';
  types: readonly T[];
  current: T;
  onAdd: (type: T) => void;
  onChoose: (type: T) => void;
}) {
  const id = useId();
  const main = useRef<HTMLButtonElement>(null);
  const arrow = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const panel = list.current!;
    // The list sits in the top layer, so it follows the arrow and closes when anything scrolls.
    // Scrolling inside the list keeps it open; any other scroll, and every resize, closes it.
    const close = (event: Event) => { if (!(event.target instanceof Node && panel.contains(event.target))) panel.hidePopover(); };
    const place = (event: Event) => {
      if ((event as ToggleEvent).newState !== 'open') {
        window.removeEventListener('scroll', close, true);
        window.removeEventListener('resize', close);
        return;
      }
      // Open below the button, or above it when there is more room there; scroll inside when neither fits.
      const at = arrow.current!.closest('.split')!.getBoundingClientRect();
      const below = window.innerHeight - at.bottom - 8, above = at.top - 8;
      panel.style.maxHeight = '';
      const room = panel.offsetHeight <= below || below >= above ? below : above;
      panel.style.maxHeight = `${Math.max(room, 80)}px`;
      panel.style.top = room === below ? `${at.bottom + 4}px` : `${Math.max(4, at.top - 4 - panel.offsetHeight)}px`;
      panel.style.left = `${Math.max(4, Math.min(at.left, window.innerWidth - panel.offsetWidth - 4))}px`;
      window.addEventListener('scroll', close, true);
      window.addEventListener('resize', close);
    };
    panel.addEventListener('toggle', place);
    return () => {
      panel.removeEventListener('toggle', place);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, []);
  return <div className="split" role="group" aria-label={kind === 'contact' ? 'Contact' : 'Coil'}>
    <button ref={main} type="button" className="secondary split-main" title={`Add a ${shortNames[current].toLowerCase()} ${kind}`}
      onClick={() => onAdd(current)}><LeafSymbol type={current} />{shortNames[current]}</button>
    <button ref={arrow} type="button" className="secondary split-arrow" aria-label={`Choose ${kind} type`} title={`Choose ${kind} type`}
      popoverTarget={id}>
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M6 9L12 15L18 9" /></svg>
    </button>
    <div ref={list} id={id} popover="auto" className="split-list">
      <ul aria-label={`${kind === 'contact' ? 'Contact' : 'Coil'} types`}>
        {types.map(type => <li key={type}>
          <button type="button" aria-current={type === current || undefined} onClick={() => {
            list.current!.hidePopover();
            main.current!.focus();
            onChoose(type);
          }}><LeafSymbol type={type} />{shortNames[type]}</button>
        </li>)}
      </ul>
    </div>
  </div>;
}
