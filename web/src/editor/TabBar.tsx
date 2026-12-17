import { useRef, type KeyboardEvent, type ReactNode } from 'react';

/** warning: what needs fixing on that tab, or empty when nothing does. */
export type Tab<Id extends string> = { id: Id; label: string; warning: string };

/** Tabs for panels with the IDs `${id}-panel`. Arrow keys, Home, and End move between them. */
export default function TabBar<Id extends string>({ label, tabs, current, onSelect, children }: {
  label: string;
  tabs: Tab<Id>[];
  current: Id;
  onSelect: (id: Id) => void;
  /** Controls at the end of the row that apply to every tab. */
  children: ReactNode;
}) {
  const list = useRef<HTMLDivElement>(null);
  function onKeyDown(event: KeyboardEvent) {
    const at = tabs.findIndex(tab => tab.id === current);
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: tabs.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const next = (to + tabs.length) % tabs.length;
    onSelect(tabs[next].id);
    (list.current!.children[next] as HTMLElement).focus();
  }
  return <div className="tab-bar">
    <div className="tabs" role="tablist" aria-label={label} ref={list} onKeyDown={onKeyDown}>
      {tabs.map(({ id, label: name, warning }) => <button key={id} type="button" role="tab" id={`${id}-tab`} aria-controls={`${id}-panel`}
        aria-selected={id === current} tabIndex={id === current ? 0 : -1} aria-label={warning ? `${name}, ${warning}` : undefined} title={warning || undefined} onClick={() => onSelect(id)}>
        {name}{warning && <svg className="tab-warning" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 3L22 21H2Z" /><path d="M12 10V14.5M12 17.5V18" /></svg>}
      </button>)}
    </div>
    <div className="button-row">{children}</div>
  </div>;
}
