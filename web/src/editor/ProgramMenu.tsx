import { useEffect, useRef, useState } from 'react';

/** Hamburger button with a short list of actions. */
export default function ProgramMenu({ items }: { items: { label: string; onSelect: () => void }[] }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!root.current!.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  return <div className="program-menu" ref={root}
    onBlur={event => { if (event.relatedTarget && !root.current!.contains(event.relatedTarget)) setOpen(false); }}
    onKeyDown={event => { if (event.key === 'Escape' && open) { setOpen(false); button.current!.focus(); } }}>
    <button ref={button} type="button" className="secondary menu-button" aria-label="Program menu" title="Program menu"
      aria-expanded={open} aria-controls="program-menu" onClick={() => setOpen(current => !current)}>
      <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M4 6H20M4 12H20M4 18H20" /></svg>
    </button>
    <ul id="program-menu" hidden={!open}>
      {items.map(({ label, onSelect }) => <li key={label}><button type="button" onClick={() => {
        // Return focus first, so a panel opened from here gives it back to the menu button.
        button.current!.focus();
        setOpen(false);
        onSelect();
      }}>{label}</button></li>)}
    </ul>
  </div>;
}
