import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Assignment } from '../components/HardwareAssignments';
import { portOf, validateAssignments } from '../hardware/assignments';
import type { AssignmentDraft, HardwareTag } from '../hardware/types';
import { hardwareTags } from '../project/file';
import type { Project, ProjectTag } from '../project/types';
import AutoTextarea from './AutoTextarea';
import CommitField from './CommitField';
import ConfirmDialog from './ConfirmDialog';
import { icons } from './LadderCanvas';
import { addTag, deleteTag, kindOf, renameTag, setHardware, setInitial, setTagKind, tagNameProblem, tagUses, updateTag, type TagKind } from './edit';
import { integerRange, type ProjectTag as Tag } from '../project/types';

/** Bits are inputs, outputs, or internal; integers, timers, and counters are internal. */
export const kindNames: Record<TagKind, string> = {
  input: 'Input', analog: 'Analog input', output: 'Output', internal: 'Internal bit', integer: 'Integer', timer: 'Timer', counter: 'Counter',
};
import { compileProject, integerTags, notBits, setUpTags } from '../compiler/ladder';
export { integerTags, notBits };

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
  potentiometer: 'Potentiometer', lightSensor: 'Light sensor', lineTracker: 'Line tracker',
  motorPosition: 'Smart motor position', motorSpeed: 'Smart motor speed', motorZero: 'Zero motor position',
  distance: 'Distance sensor', opticalBrightness: 'Optical brightness', opticalHue: 'Optical hue',
  rotationAngle: 'Rotation angle', rotationPosition: 'Rotation position',
};

/**
 * Tags on the ladder are checked together. A tag that is not on it yet is checked against them and against the other
 * unused tags the program takes to the Brain, so a tag left out for a conflict, such as a port another one has, says why.
 * Its problems never block export. A program that compiles says which tags it takes, which at the network or
 * instruction limit leaves out unused outputs; an unfinished one is checked as the compiler would choose.
 */
export function hardwareErrors(project: Project) {
  const uses = tagUses(project);
  const used = hardwareTags(project.tags.filter(tag => uses.has(tag.name)));
  const names = project.tags.map(tag => tag.name);
  const others = notBits(project.tags), integers = integerTags(project.tags);
  const onLadder = validateAssignments(used, project.hardware, names, others, integers);
  const compiled = compileProject(project);
  const added = new Set(compiled.ok ? compiled.hardwareTags.map(tag => tag.name).filter(name => !uses.has(name)) :
    setUpTags(project, new Set(uses.keys())));
  const taken = hardwareTags(project.tags.filter(tag => added.has(tag.name)));
  return (tag: HardwareTag) => uses.has(tag.name) ? onLadder.errors[tag.name] :
    validateAssignments([...used, ...taken.filter(other => other.name !== tag.name), tag], project.hardware, names, others, integers).errors[tag.name];
}

/** The sidebar's groups, in order. Empty groups are left out. */
const groups: { kind: TagKind; label: string }[] = [
  { kind: 'input', label: 'Inputs' }, { kind: 'analog', label: 'Analog inputs' }, { kind: 'output', label: 'Outputs' }, { kind: 'internal', label: 'Internal bits' },
  { kind: 'integer', label: 'Integers' }, { kind: 'timer', label: 'Timers' }, { kind: 'counter', label: 'Counters' },
];
const tagIcon = 'M3.5 11.5V3.5H11.5L20.5 12.5L12.5 20.5Z';

/**
 * The tags, grouped by type, beside the ladder. Each opens in place to edit it, one at a time,
 * and the whole list folds away to a narrow strip.
 */
export function TagSidebar({ project, open, expanded, unready, onToggle, onExpand, onChange }: {
  project: Project;
  open: boolean;
  /** The tag shown open, if any. */
  expanded: string | null;
  /** Tags on the ladder that still need a device or port. */
  unready: readonly string[];
  onToggle: () => void;
  onExpand: (name: string | null) => void;
  onChange: (change: (project: Project) => Project, merge?: string) => void;
}) {
  const id = useId();
  const sidebar = useRef<HTMLElement>(null);
  // Bring an opened tag entirely on screen: the least scrolling that shows all of it, or its top when it is taller
  // than the room. After layout, since the tag that closed above it may have moved it.
  useEffect(() => {
    if (!open || expanded === null) return;
    const frame = requestAnimationFrame(() => {
      const item = sidebar.current?.querySelector<HTMLElement>('li.is-open');
      if (!item) return;
      // The sidebar scrolls by itself beside the ladder; on a narrow or short screen the page scrolls instead,
      // between its sticky header and, on a narrow one, the side panel along the bottom.
      const own = sidebar.current!.scrollHeight > sidebar.current!.clientHeight;
      const page = getComputedStyle(document.documentElement);
      const room = own ? sidebar.current!.clientHeight :
        window.innerHeight - (parseFloat(page.scrollPaddingTop) || 0) - (parseFloat(page.scrollPaddingBottom) || 0);
      const margins = getComputedStyle(item);
      const height = item.offsetHeight + (parseFloat(margins.scrollMarginTop) || 0) + (parseFloat(margins.scrollMarginBottom) || 0);
      const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      item.scrollIntoView({ block: height > room ? 'start' : 'nearest', behavior: smooth ? 'smooth' : 'auto' });
    });
    return () => cancelAnimationFrame(frame);
  }, [open, expanded]);
  const uses = tagUses(project);
  const [deleting, setDeleting] = useState<string | null>(null);
  const deletingUses = uses.get(deleting ?? '') ?? 0;
  const removeTag = (name: string) => { if (expanded === name) onExpand(null); onChange(current => deleteTag(current, name)); };
  const problemsFor = hardwareErrors(project);
  const toSetUp = unready.length ? `${unready.length} to set up` : '';
  /**
   * A rename the project may still refuse, as when it would make the file too large. The open tag follows it
   * only once the project has the new name; until then the row matches either name, so its editor stays open.
   */
  const renaming = useRef<{ from: string; to: string } | null>(null);
  useEffect(() => {
    const rename = renaming.current;
    renaming.current = null;
    // Only a rename that happened: the new name there and the old one gone. A refused one stays behind until
    // the next change, which may add a tag with that name for other reasons.
    if (rename && expanded === rename.from && project.tags.some(tag => tag.name === rename.to) &&
      !project.tags.some(tag => tag.name === rename.from)) onExpand(rename.to);
  }, [project]);
  const isOpen = (name: string) => expanded === name ||
    (renaming.current?.from === expanded && renaming.current.to === name && !project.tags.some(tag => tag.name === expanded));

  function body(tag: Tag, bodyId: string) {
    const [physical] = hardwareTags([tag]);
    const draft = physical && project.hardware[tag.name];
    const used = uses.get(tag.name) ?? 0;
    return <div id={bodyId} className="tag-body">
      <CommitField label="Name" accessibleName={`Name of ${tag.name}`} value={tag.name} onCommit={name => {
        const problem = tagNameProblem(project, name, tag.name);
        if (!problem) { renaming.current = { from: tag.name, to: name }; onChange(current => renameTag(current, tag.name, name)); }
        return problem;
      }} />
      <label htmlFor={`${bodyId}-type`}>Type</label>
      <select id={`${bodyId}-type`} aria-label={`Type of ${tag.name}`} value={kindOf(tag)}
        onChange={event => {
          onChange(current => setTagKind(current, tag.name, event.target.value as TagKind));
          // A new type moves the tag to another group, which draws the select again; keep the keyboard on it.
          setTimeout(() => document.getElementById(`${bodyId}-type`)?.focus(), 0);
        }}>
        {Object.entries(kindNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      {physical ? <Assignment tag={physical} draft={draft} errors={problemsFor(physical)}
        tagNames={project.tags.filter(item => !item.type).map(item => item.name)}
        integerNames={project.tags.filter(item => item.type === 'int').map(item => item.name)}
        motors={project.tags.flatMap(item => item.role === 'output' && !item.type && project.hardware[item.name]?.device === 'motor' ?
          [{ name: item.name, port: project.hardware[item.name].port }] : [])}
        onChange={next => onChange(current => setHardware(current, tag.name, next), `hardware:${tag.name}`)} /> :
        tag.type === 'int' && <CommitField label="Start value" accessibleName={`Start value of ${tag.name}`} value={String(tag.initial ?? 0)}
          onCommit={text => {
            const number = readWhole(text);
            if (number === null) return wholeProblem;
            onChange(current => setInitial(current, tag.name, number));
            return null;
          }} />}
      {!physical && tag.type !== 'int' && <p className="note">No port needed.</p>}
      <label htmlFor={`${bodyId}-comment`}>Comment</label>
      <AutoTextarea id={`${bodyId}-comment`} aria-label={`Comment for ${tag.name}`} value={tag.comment} maxLength={200}
        onChange={event => onChange(current => updateTag(current, tag.name, { comment: event.target.value }), `tag-comment:${tag.name}`)} />
      <div className="tag-foot">
        <button type="button" className="delete-tag" aria-label={`Delete tag ${tag.name}`} title={`Delete tag ${tag.name}`}
          onClick={() => used ? setDeleting(tag.name) : removeTag(tag.name)}>
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d={icons.remove} /></svg></button>
      </div>
    </div>;
  }

  /** What the row says for one tag: its setup, uses, and port or start value. */
  function facts(tag: Tag) {
    const [physical] = hardwareTags([tag]);
    const draft = physical ? project.hardware[tag.name] : undefined;
    // A motor's position or speed shows the port of the motor tag it reads.
    const port = draft ? portOf(draft, project.hardware) : '';
    return { physical, draft, port, used: uses.get(tag.name) ?? 0, ready: physical && !Object.keys(problemsFor(physical)).length };
  }
  /** The row's name for screen readers, as "Motor: VEX LED, port H, used 2 times on the ladder". */
  function rowName(tag: Tag) {
    const { physical, draft, port, used, ready } = facts(tag);
    // A conflict still names its port, so assignments can be compared without opening each tag.
    const where = port ? `${draft?.device ? `${deviceNames[draft.device]}, ` : ''}port ${port}` : '';
    const said = physical && draft ? `: ${ready ? where : where ? `Needs attention, ${where}` : 'Set up'}` :
      tag.type === 'int' ? `: starts at ${tag.initial ?? 0}` : '';
    return `${tag.name}${said}, ${used ? `used ${used === 1 ? 'once' : `${used} times`} on the ladder` : 'not on the ladder yet'}`;
  }
  /**
   * The row's marks, which rowName says in words: ✓ or ✗ for the setup before the name, and a pill flush
   * right with the uses in parentheses, then the port in a box or the start value underlined, as (2) | [H].
   * Pointing at the row, focusing it, or opening it names them: Used (2) | Port [H].
   */
  function status(tag: Tag) {
    const { physical, port, used, ready } = facts(tag);
    return <>
      <span className={`tag-check${physical && !ready ? ' needs' : ''}`} aria-hidden="true">{physical ? ready ? '✓' : '✗' : ''}</span>
      <span className="tag-name" aria-hidden="true">{tag.name}</span>
      <span className={`tag-pill${physical && !ready ? ' needs' : ''}${used ? '' : ' unused'}`} aria-hidden="true"
        title={[used ? `Used ${used === 1 ? 'once' : `${used} times`}` : 'Not used', physical ? port && `port ${port}` : tag.type === 'int' && `starts at ${tag.initial ?? 0}`]
          .filter(Boolean).join(', ')}>
        <span><span className="pill-label">Used </span>({used})</span>
        {physical ? port && <span><span className="pill-label">Port </span><span className="pill-port">{port}</span></span> :
          tag.type === 'int' && <span><span className="pill-label">Start </span><span className="pill-start">{tag.initial ?? 0}</span></span>}
      </span>
    </>;
  }

  return <section ref={sidebar} className={`tag-sidebar${open ? '' : ' is-closed'}`} aria-labelledby={`${id}-toggle`}>
    <button id={`${id}-toggle`} type="button" className="tag-toggle" aria-expanded={open} aria-controls={`${id}-list`}
      aria-label={toSetUp ? `Tags, ${toSetUp}` : 'Tags'} title={open ? 'Hide tags' : 'Show tags'} onClick={onToggle}>
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d={tagIcon} /><circle cx="7.5" cy="7.5" r="1.5" /></svg>
      <span>Tags</span>
      {toSetUp && <span className="tag-count" aria-hidden="true">⚠ {unready.length}</span>}
      {/* A panel with its side bar and an arrow: in to fold the list, out to open it. */}
      <svg className="panel-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
        <rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4V20" /><path d={open ? 'M16 10L14 12L16 14' : 'M14 10L16 12L14 14'} /></svg>
    </button>
    <div id={`${id}-list`} hidden={!open}>
      {!project.tags.length && <p className="note">No tags yet. Add one below, or type a new name on an element.</p>}
      {groups.map(({ kind, label }) => {
        const tags = project.tags.filter(tag => kindOf(tag) === kind);
        if (!tags.length) return null;
        return <div key={kind} className="tag-group">
          <h3 id={`${id}-${kind}`}>{label}</h3>
          <ul aria-labelledby={`${id}-${kind}`}>
            {tags.map(tag => {
              const shown = isOpen(tag.name);
              // Keyed by place, so renaming a tag keeps the field being typed in.
              const index = project.tags.indexOf(tag);
              const bodyId = `${id}-${index}`;
              return <li key={index} className={shown ? 'is-open' : undefined}>
                <button type="button" className="tag-head" aria-label={rowName(tag)} aria-expanded={shown} aria-controls={bodyId} onClick={() => onExpand(shown ? null : tag.name)}>
                  {status(tag)}
                </button>
                {shown && body(tag, bodyId)}
              </li>;
            })}
          </ul>
        </div>;
      })}
      <NewTag project={project} onAdd={(name, role) => {
        onChange(current => addTag(current, name, role));
        onExpand(name);
        // The new tag may open above the form, out of view; going to its name brings it into view.
        setTimeout(() => document.querySelector<HTMLElement>('.tag-sidebar .tag-body input')?.focus(), 0);
      }} />
    </div>
    <ConfirmDialog open={deleting !== null} title={`Delete tag ${deleting ?? ''}?`} confirm="Delete tag"
      onCancel={() => setDeleting(null)} onConfirm={() => { setDeleting(null); removeTag(deleting!); }}>
      {deletingUses === 1 ? 'The place that uses it' : `The ${deletingUses} places that use it`} will need a new tag.</ConfirmDialog>
  </section>;
}
