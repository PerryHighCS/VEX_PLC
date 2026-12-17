import { useEffect, useRef, type ReactNode } from 'react';
import BrainReadback from '../components/BrainReadback';
import ProgramDownload from '../components/ProgramDownload';
import type { AnyProgram } from '../ir/types';
import type { SlotPayload } from '../packaging/v5';

export type BrainTask = 'upload' | 'download';
/** Side panel for everything that touches a Brain. It stays mounted, so transfers survive closing it. */
export default function BrainPanel({ open, task, onClose, program, project, blocked, onRead }: {
  open: boolean;
  task: BrainTask;
  onClose: () => void;
  program: AnyProgram | null;
  project: string;
  /** What the student still has to do before uploading. */
  blocked: ReactNode;
  onRead: (payload: SlotPayload, slot: number) => string;
}) {
  const serialAvailable = window.isSecureContext && 'serial' in navigator;
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open && !dialog.current!.open) dialog.current!.showModal();
    if (!open && dialog.current!.open) dialog.current!.close();
  }, [open]);
  return <dialog ref={dialog} id="brain-panel" className="brain-panel" aria-labelledby="brain-title" onCancel={onClose}
    onClose={() => { if (!dialog.current!.open) onClose(); }}
    onClick={event => { if (event.target === dialog.current) onClose(); }}>
    <div className="brain-panel-body">
      <div className="section-heading">
        <h2 id="brain-title">{task === 'upload' ? 'Upload to Brain' : 'Download from Brain'}</h2>
        <button type="button" className="secondary" onClick={onClose}>Close</button>
      </div>
      <div hidden={task !== 'upload'}>
        {blocked}
        <ProgramDownload program={program} project={project} />
      </div>
      <div hidden={task !== 'download'}>
        <p className="note">Opens a slot's diagram here in place of the current program.</p>
        {!serialAvailable && <p>Use Chrome or Edge to download over USB.</p>}
        <BrainReadback title="Download from Brain" button="Download program" collapsible={false} onRead={onRead} />
      </div>
    </div>
  </dialog>;
}
