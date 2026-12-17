import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

/** A button with a pop-up attached to it. The browser closes it on Escape or a press elsewhere. */
export default function SetupPopup({ label, className, button, children }: {
  label: string;
  className: string;
  button: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  const pill = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  /** Below the button if it fits there, else above it, and always within the window. */
  function place() {
    if (!popup.current?.matches(':popover-open')) return;
    const gap = 4, edge = 8;
    const at = pill.current!.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height } = popup.current;
    const below = at.bottom + gap;
    const above = at.top - gap - height;
    const lowest = window.innerHeight - edge - height;
    // The button itself may be scrolled out of view, so either choice can need moving.
    popup.current.style.top = `${Math.max(edge, Math.min(below <= lowest ? below : above, lowest))}px`;
    popup.current.style.left = `${Math.max(edge, Math.min(at.left, document.documentElement.clientWidth - edge - width))}px`;
  }
  useEffect(() => {
    if (!open) return;
    // Scrolling moves the button, and choosing a device changes the height.
    const resized = new ResizeObserver(place);
    resized.observe(popup.current!);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      resized.disconnect();
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open]);

  return <>
    <button ref={pill} type="button" className={className} popoverTarget={id} aria-haspopup="dialog" aria-expanded={open}>{button}</button>
    <div ref={popup} id={id} popover="auto" role="dialog" aria-label={label} className="setup-popup"
      // The frame after this one is the first to show the pop-up, so it never appears out of place.
      onBeforeToggle={event => { if (event.newState === 'open') requestAnimationFrame(place); }}
      onToggle={event => setOpen(event.newState === 'open')}>{children}</div>
  </>;
}
