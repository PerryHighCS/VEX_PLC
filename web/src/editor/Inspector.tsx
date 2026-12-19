import type { RefObject } from 'react';
import { hasValue, hasValue2, integerRange, isCoilType, isMathType, isTimerType, isCounterType, tagClassesFor, valueClasses, type Leaf, type LeafType, type Project } from '../project/types';
import CommitField from './CommitField';
import { addBranchPath, addTag, canResize, inBranch, resize, selectedLeaf, setRungComment, updateLeaf,
  kindsOf, type Edit, type Selection, type Side, type TagKind } from './edit';
import { LeafSymbol, leafNames } from './LadderCanvas';
import TagPicker from './TagPicker';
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
  const set = (value: number | string) => onChange(project => updateLeaf(project, leaf.id, { [field]: value }));
  return <fieldset className="value-field">
    <legend>{label}</legend>
    <select aria-label={`${label}: a number or a tag`} value={fromTag ? 'tag' : 'number'} onChange={event => set(event.target.value === 'tag' ? '' : 0)}>
      <option value="number">A number</option>
      <option value="tag">A tag</option>
    </select>
    {fromTag ? <TagPicker key={`${leaf.id}:${field}`} project={project} value={current} kinds={kindsOf(valueClasses)} label={`${label} tag`}
      onPick={set} onCreate={(name, kind) => onChange(project => updateLeaf(addTag(project, name, kind), leaf.id, { [field]: name }))} /> :
      <CommitField key={`${leaf.id}:${field}:number`} label={`${label}, number`} value={String(current ?? 0)} onCommit={text => {
        const number = readWhole(text);
        if (number === null) return wholeProblem;
        set(number);
        return null;
      }} />}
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
    <h3>{leaf ? <><LeafSymbol type={leaf.type} /> {leafNames[leaf.type]}</> : whole ? `Rung ${sel.rung + 1}` : 'Branch'}</h3>
    {trouble.map(message => <p key={message} className="field-error">{message}</p>)}
    {caution.map(message => <p key={message} className="field-warning"><span className="problem-kind">Warning: </span>{message}</p>)}
    {leaf && <>
      <TagPicker key={leaf.id} project={project} value={leaf.tag} inputRef={editField as RefObject<HTMLInputElement>}
        kinds={kindsFor(leaf.type)}
        onPick={tag => onChange(current => updateLeaf(current, leaf.id, { tag }))}
        onCreate={(name, role) => onChange(current => updateLeaf(addTag(current, name, role), leaf.id, { tag: name }))} />
      <label htmlFor="element-type">{isCoilType(leaf.type) ? 'Coil type' : 'Contact type'}</label>
      <select id="element-type" value={leaf.type} onChange={event => onChange(current => updateLeaf(current, leaf.id, { type: event.target.value as LeafType }))}>
        {isCoilType(leaf.type) ? <>
          <option value="coil">Coil (on while the rung is on)</option>
          <option value="set">Set (turns the tag on and leaves it on)</option>
          <option value="reset">Reset (turns the tag off and leaves it off)</option>
          <option value="move">Move (copies a value into an integer tag or a counter's count while the rung is on)</option>
          <optgroup label="Math (stores the result while the rung is on)">
            <option value="add">Add, ADD (a + b)</option>
            <option value="sub">Subtract, SUB (a − b)</option>
            <option value="mul">Multiply, MUL (a × b)</option>
            <option value="div">Divide, DIV (a ÷ b, rounded toward zero; dividing by 0 stops the program)</option>
            <option value="mod">Modulo, MOD (the remainder of a ÷ b, with a's sign; dividing by 0 stops the program)</option>
            <option value="abs">Absolute value, ABS (a without its minus sign)</option>
          </optgroup>
          <optgroup label="Timers (the rung is the timer's input)">
            <option value="ton">On-delay, TON (on once the rung has been on for the preset)</option>
            <option value="tof">Off-delay, TOF (stays on for the preset after the rung turns off)</option>
            <option value="tp">Pulse, TP (on for the preset when the rung turns on)</option>
          </optgroup>
          <optgroup label="Counters (count each time the rung turns on)">
            <option value="ctu">Count up, CTU (done once the count reaches the preset)</option>
            <option value="ctd">Count down, CTD (done once the count reaches 0)</option>
          </optgroup>
          <option value="res">Reset, RES (resets a timer, or a counter to 0, or a down counter to its preset)</option>
        </> : <>
          <option value="no">Normally open (on when the tag is on)</option>
          <option value="nc">Normally closed (on when the tag is off)</option>
          <option value="rising">Rising edge (on for one scan when the tag turns on)</option>
          <option value="falling">Falling edge (on for one scan when the tag turns off)</option>
          <optgroup label="Compare a number">
            <option value="eq">Equal (=)</option>
            <option value="ne">Not equal (≠)</option>
            <option value="gt">Greater than (&gt;)</option>
            <option value="ge">Greater or equal (≥)</option>
            <option value="lt">Less than (&lt;)</option>
            <option value="le">Less or equal (≤)</option>
          </optgroup>
        </>}
      </select>
      {hasValue(leaf.type) && <ValueField project={project} leaf={leaf} onChange={onChange} />}
      {hasValue2(leaf.type) && <ValueField project={project} leaf={leaf} field="value2" onChange={onChange} />}
      {isMathType(leaf.type) && <p className="note">Results stop at the limits, {integerRange.min.toLocaleString('en-US')} and {integerRange.max.toLocaleString('en-US')}.</p>}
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
