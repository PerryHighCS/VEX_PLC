import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { structuredText } from '../compiler/structuredText';
import type { Project } from '../project/types';
import { notSetUp, tagSetups } from './Print';

/** Shows the ladder as Structured Text, to read or copy. The ladder stays the only thing to edit. */
export default function StructuredTextDialog({ open, onClose, project }: { open: boolean; onClose: () => void; project: Project }) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [copied, setCopied] = useState('');
  const shown = useMemo(() => {
    if (!open) return null;
    const setup = tagSetups(project);
    return structuredText(project, tag => setup(tag) === notSetUp ? '' : setup(tag));
  }, [open, project]);
  useEffect(() => {
    if (open && !dialog.current!.open) { setCopied(''); dialog.current!.showModal(); }
    if (!open && dialog.current!.open) dialog.current!.close();
  }, [open]);
  async function copy() {
    try { await navigator.clipboard.writeText(shown!.text); setCopied('Copied.'); }
    catch { setCopied('The text could not be copied. Select it and copy it instead.'); }
  }
  return <dialog ref={dialog} className="text-dialog" aria-labelledby={`${id}-title`} aria-describedby={`${id}-about`} onCancel={onClose}
    onClose={() => { if (!dialog.current!.open) onClose(); }}
    onClick={event => { if (event.target === dialog.current) onClose(); }}>
    <div className="section-heading">
      <h2 id={`${id}-title`}>Structured text</h2>
      <div className="button-row">
        <button type="button" className="secondary" onClick={() => void copy()}>Copy text</button>
        <button type="button" className="secondary" onClick={onClose}>Close</button>
      </div>
    </div>
    <p id={`${id}-about`}>This ladder written as text, for reading only. To change it, edit the ladder.</p>
    <p role="status" className="file-status">{copied}</p>
    {shown && <div className="text-scroll" tabIndex={0} role="region" aria-label="Program as structured text">
      <pre><code>{shown.text}</code></pre>
      {shown.notes.length > 0 && <section aria-labelledby={`${id}-notes`}>
        <h3 id={`${id}-notes`}>Differences from a standard PLC</h3>
        <ul>{shown.notes.map(note => <li key={note}>{note}</li>)}</ul>
      </section>}
    </div>}
  </dialog>;
}
