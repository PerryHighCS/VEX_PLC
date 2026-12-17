import { useEffect, useState } from 'react';

/** A new object for each event, so repeating the same text shows it again. */
export type Notice = { text: string };
const shownFor = 5000;

/** A short message that leaves by itself, but waits while the pointer or focus is on it. */
export default function Toast({ notice, onDone }: { notice: Notice | null; onDone: () => void }) {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!notice || held) return;
    const timer = setTimeout(onDone, shownFor);
    return () => clearTimeout(timer);
  }, [notice, held, onDone]);
  function close() { setHeld(false); onDone(); }
  // The region stays on the page, because screen readers only announce changes inside one they already know.
  return <div className="toast-region" role="status">
    {notice && <div className="toast" onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
      <span>{notice.text}</span>
      <button type="button" aria-label="Dismiss message" onClick={close}>
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 6L18 18M18 6L6 18" /></svg></button>
    </div>}
  </div>;
}
