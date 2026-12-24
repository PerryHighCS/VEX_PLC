import { useEffect, useRef, useState } from 'react';

const icons = {
  new: 'M6 3H14L19 8V21H6ZM14 3V8H19M12.5 11.5V17.5M9.5 14.5H15.5',
  open: 'M3 19V5H9L11 8H20V11M3 19L6 11H22L19 19Z',
  save: 'M4 4H16L20 8V20H4ZM8 4V9H15V4M7 20V13H17V20',
  link: 'M10 14L14 10M8.5 11.5L6 14A3.5 3.5 0 0 0 11 19L13.5 16.5M15.5 12.5L18 10A3.5 3.5 0 0 0 13 5L10.5 7.5',
  upload: 'M12 16V4M7 9L12 4L17 9M4 16V20H20V16',
  download: 'M12 4V16M7 11L12 16L17 11M4 16V20H20V16',
  import: 'M14 3H6V21H19V8ZM14 3V8H19M12.5 11V17.5M9.5 14.5L12.5 17.5L15.5 14.5',
  export: 'M14 3H6V21H19V8ZM14 3V8H19M12.5 17.5V11M9.5 14L12.5 11L15.5 14',
  disconnect: 'M8 3V8M16 3V8M6 8H18V12A6 6 0 0 1 6 12ZM12 18V21M4 4L20 20',
  text: 'M8 7L3 12L8 17M16 7L21 12L16 17M14 4L10 20',
  example: 'M9 18H15M10 21H14M8.5 15C6.5 13.5 6 12 6 10A6 6 0 0 1 18 10C18 12 17.5 13.5 15.5 15Z',
};
export interface MenuItem {
  label: string;
  icon: keyof typeof icons;
  shortcut?: { shown: string; keys: string };
  /** Why the item cannot be used yet. It is disabled while this is set. */
  blocked?: string;
  /** A short line under the label, such as what the item applies to. */
  detail?: string;
  onSelect: () => void;
}

const Icon = ({ name }: { name: keyof typeof icons }) =>
  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d={icons[name]} /></svg>;

/** Hamburger button with short groups of actions. */
export default function ProgramMenu({ groups }: { groups: { label: string; items: MenuItem[] }[] }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!root.current!.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  function choose(action: () => void) {
    // Return focus first, so a panel opened from here gives it back to the menu button.
    button.current!.focus();
    setOpen(false);
    action();
  }
  return <div className="program-menu" ref={root}
    onBlur={event => { if (event.relatedTarget && !root.current!.contains(event.relatedTarget)) setOpen(false); }}
    onKeyDown={event => { if (event.key === 'Escape' && open) { setOpen(false); button.current!.focus(); } }}>
    <button ref={button} type="button" className="secondary menu-button" aria-label="Program menu" title="Program menu"
      aria-expanded={open} aria-controls="program-menu" onClick={() => setOpen(current => !current)}>
      <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M4 6H20M4 12H20M4 18H20" /></svg>
    </button>
    <div id="program-menu" className="menu-panel" hidden={!open}>
      {open && groups.map(group => <ul key={group.label} aria-label={group.label}>
        {group.items.map(item => {
          const { label, icon, shortcut, blocked, detail, onSelect } = item;
          return <li key={label}>
            <button type="button" aria-label={label} aria-keyshortcuts={shortcut?.keys} disabled={Boolean(blocked)} aria-description={blocked ?? detail} onClick={() => choose(onSelect)}>
              <Icon name={icon} />
              <span>{label}{(blocked ?? detail) && <small>{blocked ?? detail}</small>}</span>
              {shortcut && <kbd aria-hidden="true">{shortcut.shown}</kbd>}
            </button></li>;
        })}
      </ul>)}
    </div>
  </div>;
}
