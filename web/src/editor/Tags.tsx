import { useId, useState, type FormEvent } from 'react';
import { Assignment } from '../components/HardwareAssignments';
import { validateAssignments } from '../hardware/assignments';
import type { AssignmentDraft, HardwareTag } from '../hardware/types';
import { hardwareTags } from '../project/file';
import type { Project, ProjectTag } from '../project/types';
import CommitField from './CommitField';
import ConfirmDialog from './ConfirmDialog';
import { icons } from './LadderCanvas';
import SetupPopup from './SetupPopup';
import { addTag, deleteTag, kindOf, renameTag, setHardware, setInitial, setTagKind, tagNameProblem, tagUses, updateTag, type TagKind } from './edit';
import { integerRange, tagClass, type ProjectTag as Tag } from '../project/types';
import { classNames } from '../compiler/ladder';

/** Bits are inputs, outputs, or internal; integers, timers, and counters are internal. */
export const kindNames: Record<TagKind, string> = {
  input: 'Input', output: 'Output', internal: 'Internal bit', integer: 'Integer', timer: 'Timer', counter: 'Counter',
};
/** What each tag that is not a bit is, for motor settings, which need a bit. */
export const notBits = (tags: readonly Tag[]) =>
  new Map(tags.flatMap(tag => tagClass(tag) === 'bit' ? [] : [[tag.name, classNames[tagClass(tag)]] as const]));

/** A whole number an integer tag can hold, typed with an optional minus sign; null for anything else. */
export function readWhole(text: string): number | null {
  if (!/^[-−]?\d+$/.test(text)) return null;
  const number = Number(text.replace('−', '-'));
  return number >= integerRange.min && number <= integerRange.max ? number : null;
}
export const wholeProblem = `Enter a whole number from ${integerRange.min.toLocaleString('en-US')} to ${integerRange.max.toLocaleString('en-US')}.`;

function NewTag({ project, onAdd }: {
  project: Project;
  onAdd: (name: string, kind: TagKind) => void;
}) {
  const id = useId();
  const [name, setName] = useState('');
  const [role, setRole] = useState<TagKind>('input');
  const [error, setError] = useState('');
  function submit(event: FormEvent) {
    event.preventDefault();
    const text = name.trim();
    const problem = tagNameProblem(project, text);
    setError(problem ?? '');
    if (problem) return;
    onAdd(text, role);
    setName('');
  }
  return <form className="new-tag" onSubmit={submit}>
    <div><label htmlFor={`${id}-name`}>New tag name</label>
      <input id={`${id}-name`} value={name} autoComplete="off" spellCheck={false} aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined} onChange={event => { setName(event.target.value); setError(''); }} /></div>
    <div><label htmlFor={`${id}-role`}>New tag type</label>
      <select id={`${id}-role`} value={role} onChange={event => setRole(event.target.value as TagKind)}>
        {Object.entries(kindNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></div>
    <button className="secondary">Add tag</button>
    {error && <p id={`${id}-error`} role="alert" className="field-error">{error}</p>}
  </form>;
}

export const deviceNames: Record<AssignmentDraft['device'], string> = {
  '': '', digitalInput: 'Digital input', digitalOutput: 'Digital output', led: 'VEX LED',
  motor: 'Smart motor', threeWireMotor: '3-wire motor', servo: '3-wire servo',
};

/** Tags on the ladder are checked together. A tag that is not on it yet is checked against them. */
export function hardwareErrors(project: Project) {
  const uses = tagUses(project);
  const used = hardwareTags(project.tags.filter(tag => uses.has(tag.name)));
  const names = project.tags.map(tag => tag.name);
  const others = notBits(project.tags);
  const onLadder = validateAssignments(used, project.hardware, names, others);
  return (tag: HardwareTag) =>
    (uses.has(tag.name) ? onLadder : validateAssignments([...used, tag], project.hardware, names, others)).errors[tag.name];
}

export function TagTable({ project, onChange }: {
  project: Project;
  onChange: (change: (project: Project) => Project, merge?: string) => void;
}) {
  const uses = tagUses(project);
  const [deleting, setDeleting] = useState<string | null>(null);
  const deletingUses = uses.get(deleting ?? '') ?? 0;
  const removeTag = (name: string) => onChange(current => deleteTag(current, name));
  const problemsFor = hardwareErrors(project);
  return <>
    {project.tags.length > 0 && <div className="table-scroll" tabIndex={0} role="region" aria-label="Tag list">
      <table className="tag-table">
        <thead><tr><th scope="col">Name</th><th scope="col">Type</th><th scope="col">Device and port</th><th scope="col">Comment</th><th scope="col">Uses</th><th scope="col"><span className="visually-hidden">Delete</span></th></tr></thead>
        <tbody>{project.tags.map((tag, index) => {
          const [physical] = hardwareTags([tag]);
          const draft = physical && project.hardware[tag.name];
          const errors = physical ? problemsFor(physical) : {};
          const ready = Object.keys(errors).length === 0;
          return <tr key={index}>
            <td><CommitField label={`Name of ${tag.name}`} hideLabel value={tag.name} onCommit={name => {
              const problem = tagNameProblem(project, name, tag.name);
              if (!problem) onChange(current => renameTag(current, tag.name, name));
              return problem;
            }} /></td>
            <td><select aria-label={`Type of ${tag.name}`} value={kindOf(tag)}
              onChange={event => onChange(current => setTagKind(current, tag.name, event.target.value as TagKind))}>
              {Object.entries(kindNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></td>
            <td>{physical ? <SetupPopup label={`Set up ${tag.name}`} className={`secondary setup-button${ready ? ' is-ready' : ''}`} button={<>
              <span className="visually-hidden">{tag.name}: </span>
              {ready ? <><span aria-hidden="true">✓ </span><span className="visually-hidden">Set up, </span>{deviceNames[draft.device]}, port {draft.port}</> :
                draft.port ? 'Needs attention' : 'Set up'}
            </>}>
              <Assignment tag={physical} draft={draft} errors={errors} tagNames={project.tags.filter(item => !item.type).map(item => item.name)}
                onChange={next => onChange(current => setHardware(current, tag.name, next), `hardware:${tag.name}`)} />
            </SetupPopup> : tag.type === 'int' ? <CommitField label={`Start value of ${tag.name}`} prefix="Starts at" value={String(tag.initial ?? 0)}
              onCommit={text => {
                const number = readWhole(text);
                if (number === null) return wholeProblem;
                onChange(current => setInitial(current, tag.name, number));
                return null;
              }} /> : <span className="note">No port needed</span>}</td>
            <td><input aria-label={`Comment for ${tag.name}`} value={tag.comment} maxLength={200}
              onChange={event => onChange(current => updateTag(current, tag.name, { comment: event.target.value }), `tag-comment:${tag.name}`)} /></td>
            <td>{uses.get(tag.name) ?? 0}</td>
            <td><button type="button" className="delete-tag" aria-label={`Delete tag ${tag.name}`} title={`Delete tag ${tag.name}`} onClick={() => uses.has(tag.name) ? setDeleting(tag.name) : removeTag(tag.name)}>
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d={icons.remove} /></svg></button></td>
          </tr>;
        })}</tbody>
      </table>
    </div>}
    <ConfirmDialog open={deleting !== null} title={`Delete tag ${deleting ?? ''}?`} confirm="Delete tag"
      onCancel={() => setDeleting(null)} onConfirm={() => { setDeleting(null); removeTag(deleting!); }}>
      {deletingUses === 1 ? 'The place that uses it' : `The ${deletingUses} places that use it`} will need a new tag.</ConfirmDialog>
    <NewTag project={project} onAdd={(name, role) => onChange(current => addTag(current, name, role))} />
  </>;
}
