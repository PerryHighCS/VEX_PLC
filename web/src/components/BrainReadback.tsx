import { useState } from 'react';
import type { ZerobaseSlotNumber } from '@v5x/serial';
import { readV5 } from '../transfer/v5';
import type { SlotPayload } from '../packaging/v5';

export default function BrainReadback({ title, button, onRead, collapsible = true }: {
  title: string;
  button: string;
  /** Use the slot contents and return a status message. Errors are shown to the student. */
  onRead: (payload: SlotPayload, slot: number) => string;
  /** Without it the controls are always shown, and the surrounding panel supplies the title. */
  collapsible?: boolean;
}) {
  const [slot, setSlot] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  if (!window.isSecureContext || !('serial' in navigator)) return null;

  async function read() {
    if (busy || slot === '') return;
    setError('');
    setStatus('');
    setBusy(true);
    try {
      const payload = await readV5(navigator.serial, Number(slot) as ZerobaseSlotNumber, setStatus);
      if (payload === null) {
        setStatus('');
        return;
      }
      setStatus(onRead(payload, Number(slot) + 1));
    } catch (cause) {
      setStatus('');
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
    {status && <p role="status">{status}</p>}
    {error && <p role="alert" className="error">{error}</p>}
  </>;
  return collapsible ? <details className="brain-readback"><summary>{title}</summary>{controls}</details> :
    <div className="brain-readback">{controls}</div>;
}
