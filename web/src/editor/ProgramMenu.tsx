import { useEffect, useId, useRef, useState } from 'react';

const icons = {
  new: 'M6 3H14L19 8V21H6ZM14 3V8H19M12.5 11.5V17.5M9.5 14.5H15.5',
  open: 'M3 19V5H9L11 8H20V11M3 19L6 11H22L19 19Z',
  save: 'M4 4H16L20 8V20H4ZM8 4V9H15V4M7 20V13H17V20',
  upload: 'M12 16V4M7 9L12 4L17 9M4 16V20H20V16',
  download: 'M12 4V16M7 11L12 16L17 11M4 16V20H20V16',
  import: 'M14 3H6V21H19V8ZM14 3V8H19M12.5 11V17.5M9.5 14.5L12.5 17.5L15.5 14.5',
  export: 'M14 3H6V21H19V8ZM14 3V8H19M12.5 17.5V11M9.5 14L12.5 11L15.5 14',
  example: 'M9 18H15M10 21H14M8.5 15C6.5 13.5 6 12 6 10A6 6 0 0 1 18 10C18 12 17.5 13.5 15.5 15Z',
};
export interface MenuItem {
  label: string;
  icon: keyof typeof icons;
  shortcut?: { shown: string; keys: string };
  /** Why the item cannot be used yet. It is disabled while this is set. */
  blocked?: string;
  onSelect: () => void;
}
/** An item that opens more choices beside it. */
export interface Submenu { label: string; icon: keyof typeof icons; items: { label: string; onSelect: () => void }[] }

const Icon = ({ name }: { name: keyof typeof icons }) =>
  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d={icons[name]} /></svg>;

/** Opens on pointing, or on a press, which also works by touch and keyboard. */
function SubmenuItem({ label, icon, items, onChoose }: Submenu & { onChoose: (action: () => void) => void }) {
  const [hovered, setHovered] = useState(false);
  const [pressed, setPressed] = useState(false);
  const id = useId();
  const open = hovered || pressed;
  return <li className="has-submenu" onPointerEnter={event => { if (event.pointerType === 'mouse') setHovered(true); }}
    onPointerLeave={() => setHovered(false)}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setPressed(false); }}>
    <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setPressed(!pressed)}>
      <Icon name={icon} /><span>{label}</span>
      <svg className="submenu-arrow" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M9 6L15 12L9 18" /></svg>
    </button>
    <ul id={id} aria-label={label} hidden={!open}>
      {items.map(item => <li key={item.label}><button type="button" onClick={() => onChoose(item.onSelect)}>{item.label}</button></li>)}
    </ul>
  </li>;
}

/** Hamburger button with short groups of actions. */
export default function ProgramMenu({ groups }: { groups: { label: string; items: (MenuItem | Submenu)[] }[] }) {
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
          if ('items' in item) return <SubmenuItem key={item.label} {...item} onChoose={choose} />;
          const { label, icon, shortcut, blocked, onSelect } = item;
          return <li key={label}>
            <button type="button" aria-label={label} aria-keyshortcuts={shortcut?.keys} disabled={Boolean(blocked)} aria-description={blocked} onClick={() => choose(onSelect)}>
              <Icon name={icon} />
              <span>{label}{blocked && <small>{blocked}</small>}</span>
              {shortcut && <kbd aria-hidden="true">{shortcut.shown}</kbd>}
            </button></li>;
        })}
      </ul>)}
    </div>
  </div>;
}
