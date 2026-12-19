import { useId, useState } from 'react';

/** A text field applied on Enter or when leaving it, so half-typed names never reach the program. */
export default function CommitField({ label, accessibleName, hideLabel = false, prefix, placeholder, value, onCommit }: {
  label: string;
  /** A fuller name for screen readers than the visible label, which it should contain. */
  accessibleName?: string;
  hideLabel?: boolean;
  /** Short visible text before the field, standing in for its label. */
  prefix?: string;
  placeholder?: string;
  value: string;
  /** Apply the trimmed text, or return why it cannot be used. */
  onCommit: (value: string) => string | null;
}) {
  const id = useId();
  const [seen, setSeen] = useState(value);
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState('');
  if (seen !== value) { setSeen(value); setDraft(value); setError(''); }
  function commit() {
    const text = draft.trim();
    const problem = text === value ? null : onCommit(text);
    setError(problem ?? '');
    if (!problem) setDraft(text);
  }
  return <div className="commit-field">
    {!hideLabel && !prefix && <label htmlFor={id}>{label}</label>}
    {prefix && <span className="commit-prefix" aria-hidden="true">{prefix}</span>}
    <input id={id} value={draft} placeholder={placeholder} aria-label={accessibleName ?? (hideLabel || prefix ? label : undefined)} aria-invalid={Boolean(error)}
      aria-describedby={error ? `${id}-error` : undefined} autoComplete="off" spellCheck={false}
      onChange={event => setDraft(event.target.value)} onBlur={commit}
      onKeyDown={event => {
        if (event.key === 'Enter') commit();
        if (event.key === 'Escape') { setDraft(value); setError(''); }
      }} />
    {error && <p id={`${id}-error`} role="alert" className="field-error">{error}</p>}
  </div>;
}
