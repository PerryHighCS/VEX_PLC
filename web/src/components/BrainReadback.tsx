import { useEffect, useState } from 'react';
import type { ZerobaseSlotNumber } from '@v5x/serial';
import { brainConnection, readV5 } from '../transfer/v5';
import type { SlotPayload } from '../packaging/v5';
import { useBrainConnection } from './BrainConnection';
import SlotPicker from './SlotPicker';
import TransferProgress, { useSwapFocus } from './TransferProgress';

export default function BrainReadback({ title, button, onStart, onRead, collapsible = true, opened }: {
  title: string;
  button: string;
  onStart?: () => void;
  /** Use the slot contents and return a status message. Errors are shown to the student. */
  onRead: (payload: SlotPayload, slot: number) => string;
  /** Without it the controls are always shown, and the surrounding panel supplies the title. */
  collapsible?: boolean;
  /** Changes each time the surrounding panel opens, which clears a finished read's result. */
  opened?: number;
}) {
  const [slot, setSlot] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ message: string; percent?: number } | null>(null);
  const [error, setError] = useState('');
  const brain = useBrainConnection();
  const swap = useSwapFocus(Boolean(status));
  // A slot whose program was deleted cannot be read any more.
  const chosen = slot !== '' && brain.slots?.[Number(slot)] === null ? '' : slot;
  useEffect(() => {
    if (busy) return;
    setStatus(null);
    setError('');
  }, [opened]); // Only on opening, never as a transfer ends.
  useEffect(() => {
    // Another Brain action, such as a delete or refresh, makes the last download's result out of date.
    if (!brain.busy || busy) return;
    setStatus(null);
    setError('');
  }, [brain.busy]);
  useEffect(() => {
    // A new connection starts over with the read button.
    if (!brain.connected || busy) return;
    setStatus(null);
  }, [brain.connected]);
  if (!window.isSecureContext || !('serial' in navigator)) return null;

  async function read() {
    if (busy || chosen === '' || !brainConnection().connected) return;
    setError('');
    onStart?.();
    setStatus({ message: 'Connecting to VEX…' });
    setBusy(true);
    try {
      const payload = await readV5(navigator.serial, Number(slot) as ZerobaseSlotNumber, (message, percent) => setStatus({ message, percent }));
      if (payload === null) {
        setStatus(null);
        return;
      }
      const message = onRead(payload, Number(slot) + 1);
      setStatus(message ? { message, percent: 100 } : null);
    } catch (cause) {
      setStatus(null);
      setError(`Could not read the PLC program. ${cause instanceof Error ? cause.message : ''}`);
    } finally {
      setBusy(false);
    }
  }

  const grayed = brain.connected ? undefined : 'needs-connection';
  // The bar takes the button's place until another slot, a new connection, or reopening brings it back. It stays
  // clear of the grayed controls, as when the connection is lost during a read.
  const controls = <div>
    <div className={grayed}>
      <p className="note">Choose a slot to open the program.</p>
      <SlotPicker legend="Slot to read" slots={brain.slots} value={chosen === '' ? null : Number(chosen)} disabled={busy || !brain.connected} requireProgram
        onChange={index => { setSlot(String(index)); setStatus(null); }} />
    </div>
    {status ? <TransferProgress label="VEX download" message={status.message} percent={status.percent} holder={swap.bar} /> :
      <button {...swap.button} className={grayed} onClick={read} disabled={busy || brain.busy || !brain.connected || chosen === ''}>{button}</button>}
  </div>;
  const results = error && <p role="alert" className="error">{error}</p>;
  return collapsible ? <details className="brain-readback"><summary>{title}</summary>{controls}{results}</details> :
    <div className="brain-readback">{controls}{results}</div>;
}
