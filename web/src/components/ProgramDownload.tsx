import { useEffect, useState } from 'react';
import type { Program } from '../ir/types';
import { brainConnection, buildV5Binary, uploadV5 } from '../transfer/v5';
import type { ZerobaseSlotNumber } from '@v5x/serial';

import { fileName, save } from '../packaging/save';
import { programJson } from '../packaging/v5';
import { useBrainConnection } from './BrainConnection';
import SlotPicker from './SlotPicker';
import TransferProgress, { useSwapFocus } from './TransferProgress';

const DownloadIcon = () => <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 4V15M7 10L12 15L17 10M5 20H19" /></svg>;

export default function ProgramDownload({ program, project, opened, description = '' }: {
  /** Null keeps the controls visible but disabled. */
  program: Program | null;
  /** The ladder editor's project, to store beside the program. */
  project?: string;
  /** Changes each time the surrounding panel opens, which clears a finished upload's result. */
  opened?: number;
  /** The description an upload writes to the Brain. */
  description?: string;
}) {
  const [failure, setFailure] = useState<{ message: string; content: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [packaging, setPackaging] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<{ message: string; percent?: number; content?: string } | null>(null);
  const [slot, setSlot] = useState<ZerobaseSlotNumber | null>(null);
  const serialAvailable = window.isSecureContext && 'serial' in navigator;
  const brain = useBrainConnection();
  useEffect(() => {
    if (busy) return;
    setUploadStatus(null);
    setFailure(null);
  }, [opened]); // Only on opening, never as a transfer ends.
  useEffect(() => {
    // Another Brain action, such as a delete or refresh, makes the last upload's result out of date.
    if (!brain.busy || busy) return;
    setUploadStatus(null);
    setFailure(null);
  }, [brain.busy]);
  useEffect(() => {
    // A new connection starts over with the Upload button.
    if (!brain.connected || busy) return;
    setUploadStatus(null);
  }, [brain.connected]);
  const name = fileName(program?.name ?? '');
  const json = program && programJson(program);
  // Results describe the exact program they were for, so any later change hides them,
  // including a change made while the transfer was still running.
  const content = `${json}\n${project ?? ''}`;
  const error = failure?.content === content ? failure.message : '';
  const setError = (message: string) => setFailure(message ? { message, content } : null);
  const shownStatus = uploadStatus && (uploadStatus.content === undefined || uploadStatus.content === content) ? uploadStatus : null;
  const swap = useSwapFocus(Boolean(shownStatus));

  async function downloadBinary() {
    if (!json) return;
    setError('');
    setBusy(true);
    setPackaging(true);
    try {
      const binary = await buildV5Binary(json);
      save(new Blob([binary], { type: 'application/octet-stream' }), `${name}.bin`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The VEX download failed. Try again.');
    } finally {
      setBusy(false);
      setPackaging(false);
    }
  }

  async function upload() {
    if (slot === null || busy || !json || !brainConnection().connected) return;
    setError('');
    setUploadStatus({ message: 'Connecting to VEX…' });
    setBusy(true);
    try {
      const uploaded = await uploadV5(navigator.serial, slot, name, json, (message, percent) => setUploadStatus({ message, percent }), project, description);
      setUploadStatus(uploaded ? { message: `Uploaded to slot ${slot + 1}. Start it on the Brain.`, percent: 100, content } : null);
    } catch (cause) {
      setUploadStatus(null);
      const detail = cause instanceof Error ? cause.message : 'Unknown transfer error.';
      setError(`Upload failed. Check the selected slot before retrying. ${detail}`);
    } finally {
      setBusy(false);
    }
  }

  function downloadJson() {
    if (!json) return;
    setError('');
    try {
      save(new Blob([json], { type: 'application/json' }), `${name}.vex-plc.json`);
    } catch {
      setError('The JSON file could not be downloaded. Try again.');
    }
  }

  return <div className="program-download">
    {serialAvailable ? <div>
      <div className={brain.connected ? undefined : 'needs-connection'}>
        <SlotPicker legend="Choose a slot to save in" slots={brain.slots} value={slot} disabled={busy || !brain.connected} onChange={index => {
          setSlot(index as ZerobaseSlotNumber);
          setUploadStatus(null);
        }} />
      </div>
      {/* The bar takes the button's place until another slot, a new connection, or reopening brings it back. */}
      {shownStatus ? <TransferProgress label="VEX upload" message={shownStatus.message} percent={shownStatus.percent} holder={swap.bar} /> :
        <button {...swap.button} className={brain.connected ? undefined : 'needs-connection'} onClick={upload}
          disabled={busy || brain.busy || !brain.connected || slot === null || !json}>Upload to VEX</button>}
    </div> : <p>Use Chrome or Edge to upload over USB.{project !== undefined && ' Or export a VEX binary from the menu and upload it with another tool.'}</p>}
    {error && <p role="alert" className="error">{error}</p>}
    {/* The editor exports from its menu instead. */}
    {project === undefined && <div className="download-files">
      <button type="button" className="secondary" aria-describedby="binary-use" onClick={downloadBinary} disabled={busy || !json}><DownloadIcon />{packaging ? 'Packaging VEX binary…' : 'Download VEX binary'}</button>
      <p id="binary-use" className="note">For manual upload to a VEX Brain</p>
      <button type="button" className="secondary" onClick={downloadJson} disabled={busy || !json} aria-label="Download VEX PLC program"><DownloadIcon />Download JSON</button>
    </div>}
  </div>;
}
