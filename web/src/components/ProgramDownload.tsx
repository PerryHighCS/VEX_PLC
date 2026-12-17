import { useState } from 'react';
import type { Program } from '../ir/types';
import { buildV5Binary, uploadV5 } from '../transfer/v5';
import type { ZerobaseSlotNumber } from '@v5x/serial';

import { save } from '../packaging/save';

export default function ProgramDownload({ program }: { program: Program }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<{ message: string; percent?: number } | null>(null);
  const [slot, setSlot] = useState<ZerobaseSlotNumber | null>(null);
  const serialAvailable = window.isSecureContext && 'serial' in navigator;
  const name = program.name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80) || 'program';
  const json = `${JSON.stringify(program, null, 2)}\n`;

  async function downloadBinary() {
    setError('');
    setBusy(true);
    try {
      const binary = await buildV5Binary(json);
      save(new Blob([binary], { type: 'application/octet-stream' }), `${name}.bin`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The VEX download failed. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function upload() {
    if (slot === null || busy) return;
    setError('');
    setUploadStatus({ message: 'Choose a VEX device…' });
    setBusy(true);
    try {
      const uploaded = await uploadV5(navigator.serial, slot, name, json, (message, percent) => setUploadStatus({ message, percent }));
      setUploadStatus(uploaded ? { message: `Uploaded to slot ${slot + 1}. Start it on the Brain.`, percent: 100 } : null);
    } catch (cause) {
      setUploadStatus(null);
      const detail = cause instanceof Error ? cause.message : 'Unknown transfer error.';
      setError(`Upload failed. Check the selected slot before retrying. ${detail}`);
    } finally {
      setBusy(false);
    }
  }

  function downloadJson() {
    setError('');
    try {
      save(new Blob([json], { type: 'application/json' }), `${name}.vex-plc.json`);
    } catch {
      setError('The JSON file could not be downloaded. Try again.');
    }
  }

  return <div className="program-download">
    <button onClick={downloadBinary} disabled={busy}>{busy ? 'Packaging VEX binary…' : 'Download VEX binary'}</button>
    <button onClick={downloadJson} disabled={busy} aria-label="Download VEX PLC program">Download JSON</button>
    {serialAvailable ? <>
      <label htmlFor="upload-slot">Brain slot (replaces its program)</label>
      <select id="upload-slot" disabled={busy} value={slot ?? ''} onChange={event => {
        setSlot(event.target.value === '' ? null : Number(event.target.value) as ZerobaseSlotNumber);
        setUploadStatus(null);
      }}>
        <option value="">Choose a slot</option>
        {Array.from({ length: 8 }, (_, index) => <option key={index} value={index}>Slot {index + 1}</option>)}
      </select>
      <button onClick={upload} disabled={busy || slot === null}>Upload to VEX</button>
    </> : <p>Use Chrome or Edge to upload over USB.</p>}
    {uploadStatus && <div className="upload-progress">
      <progress aria-label="VEX upload" aria-valuetext={uploadStatus.message} max={100} value={uploadStatus.percent} />
      <span role="status">{uploadStatus.message}</span>
    </div>}
    {error && <p role="alert" className="error">{error}</p>}
  </div>;
}
