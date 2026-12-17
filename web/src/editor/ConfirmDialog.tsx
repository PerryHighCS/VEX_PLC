import { useEffect, useId, useRef, type ReactNode } from 'react';

/** Asks before removing work. Cancel comes first, so it has the focus. */
export default function ConfirmDialog({ open, title, confirm, onConfirm, onCancel, children }: {
  open: boolean;
  title: string;
  confirm: string;
  onConfirm: () => void;
  onCancel: () => void;
  children: ReactNode;
}) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open && !dialog.current!.open) dialog.current!.showModal();
    if (!open && dialog.current!.open) dialog.current!.close();
  }, [open]);
  // The browser reports a close late, when the dialog may already be open again.
  const closed = () => { if (!dialog.current!.open) onCancel(); };
  return <dialog ref={dialog} className="confirm-dialog" aria-labelledby={titleId} onCancel={onCancel} onClose={closed}>
    <h2 id={titleId}>{title}</h2>
    <p>{children}</p>
    <div className="button-row">
      <button type="button" className="secondary" onClick={onCancel}>Cancel</button>
      <button type="button" className="danger" onClick={onConfirm}>{confirm}</button>
    </div>
  </dialog>;
}
