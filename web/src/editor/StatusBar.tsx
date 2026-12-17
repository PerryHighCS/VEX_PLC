import { useEffect, useRef, useState, type ComponentProps } from 'react';

export interface Problem { text: string; onGo?: () => void }

/** A pop-up list. Choosing an item that has somewhere to go closes the list and goes there. */
export function ProblemList({ problems, onClose, ...list }: { problems: Problem[]; onClose: () => void } & ComponentProps<'ul'>) {
  return <ul className="problems" {...list}>
    {problems.map(({ text, onGo }, index) => <li key={index}>
      {onGo ? <button type="button" onClick={() => { onClose(); onGo(); }}>{text}</button> : text}</li>)}
  </ul>;
}

/** The result of checking the program. Pointing at it shows the problems; pressing it keeps them open. */
export default function StatusBar({ status, problems }: { status: string; problems: Problem[] }) {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  if (pinned && !problems.length) setPinned(false);
  const open = problems.length > 0 && (hovered || pinned);
  const close = () => { setHovered(false); setPinned(false); };
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!root.current!.contains(event.target as Node)) close(); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') close(); };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  return <div className={`status-bar${problems.length ? ' has-problems' : ''}`} ref={root}
    onPointerEnter={event => { if (event.pointerType === 'mouse') setHovered(true); }} onPointerLeave={() => setHovered(false)}
    onBlur={event => { if (event.relatedTarget && !root.current!.contains(event.relatedTarget)) close(); }}>
    <div role="status">{problems.length ?
      <button type="button" aria-expanded={open} aria-controls="problem-list" onClick={() => pinned ? close() : setPinned(true)}>
        <span aria-hidden="true">⚠ </span>{status}</button> :
      <span><span aria-hidden="true">✓ </span>{status}</span>}</div>
    <ProblemList id="problem-list" aria-label="Ladder problems" hidden={!open} problems={problems} onClose={close} />
  </div>;
}
