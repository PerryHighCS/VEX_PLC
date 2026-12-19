/**
 * A two-way switch between a number and a tag, drawn as # and a tag icon. Native radios in one group give
 * arrow-key switching. The caller draws the number field or the tag list beside it.
 */
export default function ValueKind({ name, fromTag, label, onNumber, onTag, tagTitle = 'A tag' }: {
  /** The radio group's name, unique on the page. */
  name: string;
  fromTag: boolean;
  /** Names the group, such as "Motor speed from"; leave out where a legend already names it. */
  label?: string;
  onNumber: () => void;
  onTag: () => void;
  tagTitle?: string;
}) {
  return <span className="value-kind" role={label ? 'radiogroup' : undefined} aria-label={label}>
    <label title="A number"><input type="radio" name={name} checked={!fromTag} onChange={onNumber} />
      <span aria-hidden="true">#</span><span className="visually-hidden">A number</span></label>
    <label title={tagTitle}><input type="radio" name={name} checked={fromTag} onChange={onTag} />
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M3.5 11.5V3.5H11.5L20.5 12.5L12.5 20.5Z" /><circle cx="7.5" cy="7.5" r="1.5" /></svg>
      <span className="visually-hidden">{tagTitle}</span></label>
  </span>;
}
