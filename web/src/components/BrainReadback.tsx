import { useState } from 'react';
import type { ZerobaseSlotNumber } from '@v5x/serial';
import { readV5 } from '../transfer/v5';
import { save } from '../packaging/save';

export default function BrainReadback() {
  const [slot, setSlot] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  if (!window.isSecureContext || !('serial' in navigator)) return null;

  async function download() {
    if (busy || slot === '') return;
    setError('');
    setStatus('');
    setBusy(true);
    try {
      const json = await readV5(navigator.serial, Number(slot) as ZerobaseSlotNumber, setStatus);
      if (json === null) {
        setStatus('');
        return;
      }
      const number = Number(slot) + 1;
      save(new Blob([json], { type: 'application/json' }), `slot-${number}.vex-plc.json`);
      setStatus(`PLC program downloaded from slot ${number}.`);
    } catch (cause) {
      setStatus('');
      setError(`Could not read the PLC program. ${cause instanceof Error ? cause.message : ''}`);
    } finally {
      setBusy(false);
    }
  }

  return <details className="brain-readback">
    <summary>Download from Brain</summary>
    <label htmlFor="read-slot">Slot to read</label>
    <select id="read-slot" disabled={busy} value={slot} onChange={event => setSlot(event.target.value)}>
      <option value="">Choose a slot</option>
      {Array.from({ length: 8 }, (_, index) => <option key={index} value={index}>Slot {index + 1}</option>)}
    </select>
    <button onClick={download} disabled={busy || slot === ''}>Download PLC JSON</button>
    {status && <p role="status">{status}</p>}
    {error && <p role="alert" className="error">{error}</p>}
  </details>;
}
