import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { structuredText } from '../compiler/structuredText';
import type { Project } from '../project/types';
import InfoButton from './InfoButton';
import { notSetUp, tagSetups } from './Print';

/** Shows the ladder as Structured Text, to read or copy. The ladder stays the only thing to edit. */
export default function StructuredTextDialog({ open, onClose, project }: { open: boolean; onClose: () => void; project: Project }) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const reader = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState('');
  const shown = useMemo(() => {
    if (!open) return null;
    const setup = tagSetups(project);
    return structuredText(project, tag => setup(tag) === notSetUp ? '' : setup(tag));
  }, [open, project]);
  useEffect(() => {
    if (open && !dialog.current!.open) {
      setCopied('');
      dialog.current!.showModal();
      // Start on the text, so the arrow keys scroll it, rather than on the information button.
      reader.current?.focus();
    }
    if (!open && dialog.current!.open) dialog.current!.close();
  }, [open]);
  // A share link can replace the ladder while this is open. With errors, it has no text to show; its problems are behind this.
  useEffect(() => { if (open && !shown) onClose(); }, [open, shown, onClose]);
  async function copy() {
    try { await navigator.clipboard.writeText(shown!.text); setCopied('Copied.'); }
    catch { setCopied('The text could not be copied. Select it and copy it instead.'); }
  }
  return <dialog ref={dialog} className="text-dialog" aria-labelledby={`${id}-title`} onCancel={onClose}
    onClose={() => { if (!dialog.current!.open) onClose(); }}
    onClick={event => { if (event.target === dialog.current) onClose(); }}>
    <div className="section-heading">
      <div className="text-title">
        <h2 id={`${id}-title`}>Structured text</h2>
        <InfoButton about="structured text">
          <p>Structured Text is a standard language for programming PLCs by typing instead of drawing, and many PLCs accept both.
            This is the structured text version of your ladder.</p>
        </InfoButton>
      </div>
      <div className="button-row">
        <button type="button" className="secondary" onClick={() => void copy()}>Copy text</button>
        <button type="button" className="secondary" onClick={onClose}>Close</button>
      </div>
    </div>
    <p role="status" className="file-status">{copied}</p>
    {shown && <div ref={reader} className="text-scroll" tabIndex={0} role="region" aria-label="Program as structured text">
      <pre><code>{shown.text}</code></pre>
      {shown.notes.length > 0 && <section aria-labelledby={`${id}-notes`}>
        <h3 id={`${id}-notes`}>Differences from a standard PLC</h3>
        <ul>{shown.notes.map(note => <li key={note}>{note}</li>)}</ul>
      </section>}
    </div>}
  </dialog>;
}
