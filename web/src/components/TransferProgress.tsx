import { useLayoutEffect, useRef, type FocusEvent, type Ref } from 'react';

/** A bar with the current step written on it. Without a percentage it only shows that work is under way. */
export default function TransferProgress({ label, message, percent, holder }: {
  label: string; message: string; percent?: number;
  /** From useSwapFocus, when the bar takes a button's place. */
  holder?: SwapHolder<HTMLDivElement>;
}) {
  // Focusable only from code, to keep focus when it replaces the button that started the transfer.
  return <div className="transfer-progress" tabIndex={holder ? -1 : undefined} {...holder}>
    <progress aria-label={label} aria-valuetext={message} max={100} value={percent} />
    <span role="status">{message}</span>
  </div>;
}

export interface SwapHolder<T extends HTMLElement> { ref: Ref<T>; onFocus: () => void; onBlur: (event: FocusEvent<T>) => void }

/**
 * Keeps keyboard focus when a progress bar and a button take turns in one place: removing the focused one would
 * otherwise drop focus to the page. `shown` says whether the bar is showing.
 */
export function useSwapFocus(shown: boolean) {
  const bar = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  /** Which of the two last had focus, while it still does. */
  const focused = useRef<'bar' | 'button' | null>(null);
  const hold = <T extends HTMLElement>(ref: Ref<T>, which: 'bar' | 'button'): SwapHolder<T> => ({
    ref, onFocus: () => { focused.current = which; },
    // Leaving the page as it is removed is not leaving it by choice.
    onBlur: event => { if (event.currentTarget.isConnected) focused.current = null; },
  });
  useLayoutEffect(() => {
    const was = shown ? 'button' : 'bar';
    if (focused.current !== was) return;
    focused.current = null;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    (shown ? bar : button).current?.focus();
  }, [shown]);
  return { bar: hold(bar, 'bar'), button: hold(button, 'button') };
}
