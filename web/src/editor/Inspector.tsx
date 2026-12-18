import type { RefObject } from 'react';
import { isCoilType, type LeafType, type Project } from '../project/types';
import { addBranchPath, addTag, canResize, inBranch, resize, selectedLeaf, setRungComment, updateLeaf,
  type Edit, type Selection, type Side } from './edit';
import { LeafSymbol, leafNames } from './LadderCanvas';
import TagPicker from './TagPicker';

export default function Inspector({ project, sel, problems, warnings, editField, onChange }: {
  project: Project;
  sel: Selection;
  problems: ReadonlyMap<number, string[]>;
  warnings: ReadonlyMap<number, string[]>;
  /** The main field for the selection, focused by Enter or a double-click on the drawing. */
  editField: RefObject<HTMLInputElement | HTMLTextAreaElement | null>;
  onChange: (change: (project: Project, sel: Selection) => Edit | Project, merge?: string) => void;
}) {
  const rung = sel && project.rungs[sel.rung];
  if (!sel || !rung) return <p className="note">Select a rung or an element to edit it.</p>;
  const leaf = selectedLeaf(project, sel);
  const whole = sel.trail.length === 0;
  const trouble = problems.get(leaf?.id ?? rung.id) ?? [];
  const caution = warnings.get(leaf?.id ?? rung.id) ?? [];
  const mover = (side: Side, by: 1 | -1, label: string) => <button type="button" className="secondary" aria-label={label} title={label}
    disabled={!canResize(project, sel, side, by)} onClick={() => onChange((current, at) => resize(current, at!, side, by))}>
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d={(side === 'left') === (by === 1) ? 'M19 12H5M11 6L5 12L11 18' : 'M5 12H19M13 6L19 12L13 18'} /></svg></button>;

  return <div className="inspector">
    <h3>{leaf ? <><LeafSymbol type={leaf.type} /> {leafNames[leaf.type]}</> : whole ? `Rung ${sel.rung + 1}` : 'Branch'}</h3>
    {trouble.map(message => <p key={message} className="field-error">{message}</p>)}
    {caution.map(message => <p key={message} className="field-warning"><span className="problem-kind">Warning: </span>{message}</p>)}
    {leaf && <>
      <TagPicker key={leaf.id} project={project} value={leaf.tag} inputRef={editField as RefObject<HTMLInputElement>}
        roles={isCoilType(leaf.type) ? ['output', 'internal'] : ['input', 'output', 'internal']}
        onPick={tag => onChange(current => updateLeaf(current, leaf.id, { tag }))}
        onCreate={(name, role) => onChange(current => updateLeaf(addTag(current, name, role), leaf.id, { tag: name }))} />
      <label htmlFor="element-type">{isCoilType(leaf.type) ? 'Coil type' : 'Contact type'}</label>
      <select id="element-type" value={leaf.type} onChange={event => onChange(current => updateLeaf(current, leaf.id, { type: event.target.value as LeafType }))}>
        {isCoilType(leaf.type) ? <>
          <option value="coil">Coil (on while the rung is on)</option>
          <option value="set">Set (turns the tag on and leaves it on)</option>
          <option value="reset">Reset (turns the tag off and leaves it off)</option>
        </> : <>
          <option value="no">Normally open (on when the tag is on)</option>
          <option value="nc">Normally closed (on when the tag is off)</option>
          <option value="rising">Rising edge (on for one scan when the tag turns on)</option>
          <option value="falling">Falling edge (on for one scan when the tag turns off)</option>
        </>}
      </select>
    </>}
    {whole && <>
      <label htmlFor="rung-comment">Comment</label>
      <textarea id="rung-comment" ref={editField as RefObject<HTMLTextAreaElement>} rows={3} maxLength={500} value={rung.comment}
        onChange={event => onChange(current => setRungComment(current, sel.rung, event.target.value), `rung-comment:${rung.id}`)} />
    </>}
    {inBranch(project, sel) && <fieldset className={`branch-tools${leaf ? '' : ' is-plain'}`}>
      <legend className={leaf ? undefined : 'visually-hidden'}>{leaf ? 'Branch around this element' : 'Branch options'}</legend>
      <button type="button" className="secondary add-path" onClick={() => onChange((current, at) => addBranchPath(current, at!))}><span aria-hidden="true">＋ </span>Add path</button>
      <div className="branch-ends">
        <div role="group" aria-label="Left end"><span aria-hidden="true">Left end</span>
          {mover('left', 1, 'Extend left')}{mover('left', -1, 'Shrink from left')}</div>
        <div role="group" aria-label="Right end"><span aria-hidden="true">Right end</span>
          {mover('right', -1, 'Shrink from right')}{mover('right', 1, 'Extend right')}</div>
      </div>
    </fieldset>}
  </div>;
}
