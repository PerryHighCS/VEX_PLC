import { useEffect, useRef, useState } from 'react';
import BrainConnectionStatus from '../components/BrainConnection';
import BrainReadback from '../components/BrainReadback';
import ProgramDownload from '../components/ProgramDownload';
import type { Program } from '../ir/types';
import type { SlotPayload } from '../packaging/v5';

export type BrainTask = 'upload' | 'download';
/** Side panel for everything that touches a Brain. It stays mounted, so transfers survive closing it. */
export default function BrainPanel({ open, task, onClose, program, project, description, onReadStart, onRead }: {
  open: boolean;
  task: BrainTask;
  onClose: () => void;
  program: Program | null;
  project: string;
  /** The program's description, which an upload writes to the Brain. */
  description: string;
  onReadStart: () => void;
  onRead: (payload: SlotPayload, slot: number) => string;
}) {
  const serialAvailable = window.isSecureContext && 'serial' in navigator;
  const dialog = useRef<HTMLDialogElement>(null);
  // Counts openings, so each starts without the last one's finished results.
  const [opened, setOpened] = useState(0);
  useEffect(() => {
    if (open) setOpened(count => count + 1);
  }, [open]);
  useEffect(() => {
    if (open && !dialog.current!.open) dialog.current!.showModal();
    if (!open && dialog.current!.open) dialog.current!.close();
  }, [open]);
  return <dialog ref={dialog} id="brain-panel" className="brain-panel" aria-labelledby="brain-title"
    // A confirmation inside the panel sends its own cancel and close up the React tree: ignore those.
    onCancel={event => { if (event.target === dialog.current) onClose(); }}
    onClose={event => { if (event.target === dialog.current && !dialog.current!.open) onClose(); }}
    onClick={event => { if (event.target === dialog.current) onClose(); }}>
    <div className="brain-panel-body">
      <div className="section-heading">
        <h2 id="brain-title">{task === 'upload' ? 'Upload to Brain' : 'Download from Brain'}</h2>
        <button type="button" className="secondary close-button" aria-label="Close" title="Close" onClick={onClose}>
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 6L18 18M18 6L6 18" /></svg>
        </button>
      </div>
      {serialAvailable && <BrainConnectionStatus />}
      <div hidden={task !== 'upload'}>
        <ProgramDownload program={program} project={project} opened={opened} description={description} />
      </div>
      <div hidden={task !== 'download'}>
        {!serialAvailable && <p>Use Chrome or Edge to download over USB.</p>}
        <BrainReadback title="Download from Brain" button="Download program" collapsible={false} opened={opened} onStart={onReadStart} onRead={onRead} />
      </div>
    </div>
  </dialog>;
}
