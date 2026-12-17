import { useState } from 'react';
import type { ZerobaseSlotNumber } from '@v5x/serial';
import { readV5 } from '../transfer/v5';
import type { SlotPayload } from '../packaging/v5';
import TransferProgress from './TransferProgress';

export default function BrainReadback({ title, button, onStart, onRead, collapsible = true }: {
  title: string;
  button: string;
  onStart?: () => void;
  /** Use the slot contents and return a status message. Errors are shown to the student. */
  onRead: (payload: SlotPayload, slot: number) => string;
  /** Without it the controls are always shown, and the surrounding panel supplies the title. */
  collapsible?: boolean;
}) {
  const [slot, setSlot] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ message: string; percent?: number } | null>(null);
  const [error, setError] = useState('');
  if (!window.isSecureContext || !('serial' in navigator)) return null;

  async function read() {
    if (busy || slot === '') return;
    setError('');
    onStart?.();
    setStatus({ message: 'Choose a VEX device…' });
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

  const controls = <>
    <label htmlFor="read-slot">Slot to read</label>
    <select id="read-slot" disabled={busy} value={slot} onChange={event => setSlot(event.target.value)}>
      <option value="">Choose a slot</option>
      {Array.from({ length: 8 }, (_, index) => <option key={index} value={index}>Slot {index + 1}</option>)}
    </select>
    <button onClick={read} disabled={busy || slot === ''}>{button}</button>
    {status && <TransferProgress label="VEX download" message={status.message} percent={status.percent} />}
    {error && <p role="alert" className="error">{error}</p>}
  </>;
  return collapsible ? <details className="brain-readback"><summary>{title}</summary>{controls}</details> :
    <div className="brain-readback">{controls}</div>;
}
