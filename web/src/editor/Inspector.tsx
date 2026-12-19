import { useId, type RefObject } from 'react';
import { groupOf, hasValue, hasValue2, integerRange, isCoilType, isMathType, isTimerType, isCounterType, tagClassesFor, valueClasses, type Leaf, type LeafType, type Project } from '../project/types';
import AutoTextarea from './AutoTextarea';
import CommitField from './CommitField';
import { addBranchPath, addTag, canResize, inBranch, resize, selectedLeaf, setRungComment, updateLeaf,
  kindsOf, type Edit, type Selection, type Side, type TagKind } from './edit';
import { LeafSymbol, leafNames } from './LadderCanvas';
import SetupPopup from './SetupPopup';
import TagPicker from './TagPicker';
import { describeType, typeNames } from './typeHelp';
import { readWhole, wholeProblem } from './Tags';

type Change = (change: (project: Project, sel: Selection) => Edit | Project, merge?: string) => void;

/** The kinds of tag an element's own tag can be. A coil cannot write an input. */
const kindsFor = (type: LeafType): TagKind[] =>
  kindsOf(tagClassesFor(type)).filter(kind => !(isCoilType(type) && kind === 'input'));

/** What each value of a math coil is called. */
const mathLabels: Record<string, [string, string]> = {
  add: ['Add', 'and'], sub: ['Start with', 'Subtract'], mul: ['Multiply', 'by'], div: ['Divide', 'by'], mod: ['Remainder of', 'divided by'],
};
/**
 * A compare's other side, what a Move copies, a math coil's values, or a timer's or counter's preset: a whole number,
 * or a tag with one. `field` is the value, or a math coil's second value.
 */
function ValueField({ project, leaf, field = 'value', onChange }: { project: Project; leaf: Leaf; field?: 'value' | 'value2'; onChange: Change }) {
  const label = leaf.type === 'move' ? 'Value to move' : leaf.type === 'abs' ? 'Absolute value of' :
    isMathType(leaf.type) ? mathLabels[leaf.type][field === 'value' ? 0 : 1] : isTimerType(leaf.type) ? 'Preset (milliseconds)' :
    isCounterType(leaf.type) ? 'Preset' : 'Compared with';
  const current = leaf[field];
  const fromTag = typeof current === 'string';
  const id = useId();
  const set = (value: number | string) => onChange(project => updateLeaf(project, leaf.id, { [field]: value }));
  // A two-way switch, # or a tag, then the number or the tag. Native radios give arrow-key switching.
  return <fieldset className="value-field">
    <legend>{label}</legend>
    <div className="value-row">
      <span className="value-kind">
        <label title="A number"><input type="radio" name={id} checked={!fromTag} onChange={() => set(0)} />
          <span aria-hidden="true">#</span><span className="visually-hidden">A number</span></label>
        <label title="A tag"><input type="radio" name={id} checked={fromTag} onChange={() => set('')} />
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M3.5 11.5V3.5H11.5L20.5 12.5L12.5 20.5Z" /><circle cx="7.5" cy="7.5" r="1.5" /></svg>
          <span className="visually-hidden">A tag</span></label>
      </span>
      {fromTag ? <TagPicker key={`${leaf.id}:${field}`} project={project} value={current} kinds={kindsOf(valueClasses)} label={`${label} tag`} hideLabel
        onPick={set} onCreate={(name, kind) => onChange(project => updateLeaf(addTag(project, name, kind), leaf.id, { [field]: name }))} /> :
        <CommitField key={`${leaf.id}:${field}:number`} label={`${label}, number`} hideLabel value={String(current ?? 0)} onCommit={text => {
          const number = readWhole(text);
          if (number === null) return wholeProblem;
          set(number);
          return null;
        }} />}
    </div>
  </fieldset>;
}

export default function Inspector({ project, sel, problems, warnings, editField, onChange }: {
  project: Project;
  sel: Selection;
  problems: ReadonlyMap<number, string[]>;
  warnings: ReadonlyMap<number, string[]>;
  /** The main field for the selection, focused by Enter or a double-click on the drawing. */
  editField: RefObject<HTMLInputElement | HTMLTextAreaElement | null>;
  onChange: Change;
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
    {/* What the type does sits behind an information button by the title; the type select still reads it as its description. */}
    <div className="inspector-head">
      <h3>{leaf ? <><LeafSymbol type={leaf.type} /> {leafNames[leaf.type]}</> : whole ? `Rung ${sel.rung + 1}` : 'Branch'}</h3>
      {leaf && <SetupPopup label={`About ${typeNames[leaf.type]}`} className="info-button"
        button={<><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11V17M12 7.5V7.6" /></svg>
          <span className="visually-hidden">About {typeNames[leaf.type]}</span></>}>
        <p id="element-type-help">{describeType(leaf.type)}</p>
      </SetupPopup>}
    </div>
    {trouble.map(message => <p key={message} className="field-error">{message}</p>)}
    {caution.map(message => <p key={message} className="field-warning"><span className="problem-kind">Warning: </span>{message}</p>)}
    {leaf && <>
      <TagPicker key={leaf.id} project={project} value={leaf.tag} inputRef={editField as RefObject<HTMLInputElement>}
        kinds={kindsFor(leaf.type)}
        onPick={tag => onChange(current => updateLeaf(current, leaf.id, { tag }))}
        onCreate={(name, role) => onChange(current => updateLeaf(addTag(current, name, role), leaf.id, { tag: name }))} />
      <label htmlFor="element-type">{groupOf(leaf.type).label} type</label>
      <select id="element-type" aria-describedby="element-type-help" value={leaf.type}
        onChange={event => onChange(current => updateLeaf(current, leaf.id, { type: event.target.value as LeafType }))}>
        {groupOf(leaf.type).types.map(type => <option key={type} value={type}>{typeNames[type]}</option>)}
      </select>
      {hasValue(leaf.type) && <ValueField project={project} leaf={leaf} onChange={onChange} />}
      {hasValue2(leaf.type) && <ValueField project={project} leaf={leaf} field="value2" onChange={onChange} />}
    </>}
    {whole && <>
      <label htmlFor="rung-comment">Comment</label>
      <AutoTextarea id="rung-comment" ref={editField as RefObject<HTMLTextAreaElement>} rows={2} maxLength={500} value={rung.comment}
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
