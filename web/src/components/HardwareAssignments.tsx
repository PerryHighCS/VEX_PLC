import { useId } from 'react';
import { digitalPorts, motorPorts, type AssignmentErrors, type AssignmentValidation } from '../hardware/assignments';
import type { AssignmentDraft, Assignments, HardwareTag } from '../hardware/types';

type NumericField = 'velocityPct' | 'targetPositionDeg' | 'onPositionPct' | 'offPositionPct';
export function Assignment({ tag, draft, errors, tagNames = [], onChange }: {
  tag: HardwareTag;
  draft: AssignmentDraft;
  errors: AssignmentErrors;
  /** Every tag in the project, to choose one that sets the direction. */
  tagNames?: readonly string[];
  onChange: (draft: AssignmentDraft) => void;
}) {
  const id = useId();
  const smartMotor = draft.device === 'motor';
  /** The stop-mode tag list, shown only in run mode. While hidden, the stop-mode select carries its error. */
  const stopTagShown = draft.stopMode === 'tag' && draft.mode === 'run';
  const motor = smartMotor || draft.device === 'threeWireMotor';
  function numeric(field: NumericField, label: string, min?: number, max?: number) {
    return <div>
      <label htmlFor={`${id}-${field}`}>{label}</label>
      <input id={`${id}-${field}`} type="number" min={min} max={max} step="any"
        aria-label={`${tag.name} ${label.toLowerCase()}`} value={draft[field]}
        aria-invalid={Boolean(errors[field])} aria-describedby={errors[field] ? `${id}-${field}-error` : undefined}
        onChange={event => onChange({ ...draft, [field]: event.target.value })} />
      {errors[field] && <p id={`${id}-${field}-error`} className="field-error">{errors[field]}</p>}
    </div>;
  }
  return <fieldset className="assignment">
    <legend><code>{tag.name}</code>{tag.label && <span> · {tag.label}</span>}</legend>
    <label htmlFor={`${id}-device`}>Device</label>
    <select id={`${id}-device`} aria-label={`${tag.name} device`} value={draft.device}
      aria-invalid={Boolean(errors.device)} aria-describedby={errors.device ? `${id}-device-error` : undefined}
      onChange={event => onChange({ ...draft, device: event.target.value as AssignmentDraft['device'], port: '' })}>
      {tag.role === 'input' ? <option value="digitalInput">Digital input</option> : <>
        <option value="">Choose a device</option>
        <option value="motor">Smart motor</option>
        <option value="led">VEX LED</option>
        <option value="digitalOutput">Digital output</option>
        <option value="threeWireMotor">3-wire motor (MC29)</option>
        <option value="servo">3-wire servo</option>
      </>}
    </select>
    {errors.device && <p id={`${id}-device-error`} className="field-error">{errors.device}</p>}
    <label htmlFor={`${id}-port`}>{!draft.device ? 'Port' : smartMotor ? 'Smart Port' : 'Three-wire port'}</label>
    <select id={`${id}-port`} aria-label={`${tag.name} port`} value={draft.port} disabled={!draft.device}
      aria-invalid={Boolean(errors.port)} aria-describedby={errors.port ? `${id}-port-error` : undefined}
      onChange={event => onChange({ ...draft, port: event.target.value })}>
      <option value="">Choose a port</option>
      {(smartMotor ? motorPorts : digitalPorts).map(port => <option key={port} value={port}>{port}</option>)}
    </select>
    {errors.port && <p id={`${id}-port-error`} className="field-error">{errors.port}</p>}
    {smartMotor && <>
      <label htmlFor={`${id}-mode`}>Action</label>
      <select id={`${id}-mode`} aria-label={`${tag.name} action`} value={draft.mode}
        onChange={event => onChange({ ...draft, mode: event.target.value as AssignmentDraft['mode'] })}>
        <option value="run">Run / stop</option>
        <option value="position">Go to position</option>
      </select>
    </>}
    {motor && numeric('velocityPct', 'Velocity (%)', 0, 100)}
    {motor && (!smartMotor || draft.mode === 'run') && <>
      <label htmlFor={`${id}-direction`}>Direction</label>
      <select id={`${id}-direction`} aria-label={`${tag.name} direction`} value={draft.direction}
        aria-invalid={Boolean(errors.direction) && draft.direction !== 'tag'}
        onChange={event => onChange({ ...draft, direction: event.target.value as AssignmentDraft['direction'] })}>
        <option value="forward">Forward</option><option value="reverse">Reverse</option><option value="tag">From tag</option>
      </select>
      {draft.direction === 'tag' && <>
        <label htmlFor={`${id}-direction-tag`}>Direction tag</label>
        <select id={`${id}-direction-tag`} aria-label={`${tag.name} direction tag`} value={draft.directionTag}
          aria-invalid={Boolean(errors.direction)} aria-describedby={`${id}-direction-help${errors.direction ? ` ${id}-direction-error` : ''}`}
          onChange={event => onChange({ ...draft, directionTag: event.target.value })}>
          <option value="">Choose a tag</option>
          {draft.directionTag && !tagNames.includes(draft.directionTag) && <option value={draft.directionTag}>{draft.directionTag}</option>}
          {tagNames.filter(name => name !== tag.name).map(name => <option key={name} value={name}>{name}</option>)}
        </select>
        <p id={`${id}-direction-help`} className="note">Reverse while this tag is ON. {tag.name} runs the motor.</p>
      </>}
      {errors.direction && <p id={`${id}-direction-error`} className="field-error">{errors.direction}</p>}
    </>}
    {smartMotor && draft.mode === 'position' && <>
      {numeric('targetPositionDeg', 'Target position (°)')}
      <p className="note">Absolute position from startup zero. ON moves to the target; OFF stops.</p>
    </>}
    {smartMotor && <>
      <label htmlFor={`${id}-stop`}>When OFF</label>
      <select id={`${id}-stop`} aria-label={`${tag.name} stop mode`} value={draft.stopMode}
        aria-invalid={Boolean(errors.stopMode) && !stopTagShown}
        aria-describedby={errors.stopMode && !stopTagShown ? `${id}-stop-error` : undefined}
        onChange={event => onChange({ ...draft, stopMode: event.target.value as AssignmentDraft['stopMode'] })}>
        <option value="coast">Coast</option><option value="brake">Brake</option><option value="hold">Hold position</option>
        {(draft.mode === 'run' || draft.stopMode === 'tag') && <option value="tag">From tag</option>}
      </select>
      {stopTagShown && <>
        <label htmlFor={`${id}-stop-tag`}>Stop tag</label>
        <select id={`${id}-stop-tag`} aria-label={`${tag.name} stop tag`} value={draft.stopTag}
          aria-invalid={Boolean(errors.stopMode)} aria-describedby={`${id}-stop-help${errors.stopMode ? ` ${id}-stop-error` : ''}`}
          onChange={event => onChange({ ...draft, stopTag: event.target.value })}>
          <option value="">Choose a tag</option>
          {draft.stopTag && !tagNames.includes(draft.stopTag) && <option value={draft.stopTag}>{draft.stopTag}</option>}
          {tagNames.filter(name => name !== tag.name).map(name => <option key={name} value={name}>{name}</option>)}
        </select>
        <p id={`${id}-stop-help`} className="note">Brakes while this tag is ON, and coasts while it is OFF.</p>
      </>}
      {errors.stopMode && <p id={`${id}-stop-error`} className="field-error">{errors.stopMode}</p>}
    </>}
    {draft.device === 'servo' && <>
      {numeric('onPositionPct', 'ON position (%)', 0, 100)}
      {numeric('offPositionPct', 'OFF position (%)', 0, 100)}
    </>}
  </fieldset>;
}

export default function HardwareAssignments({ tags, assignments, validation, onChange }: {
  tags: HardwareTag[];
  assignments: Assignments;
  validation: AssignmentValidation;
  onChange: (name: string, draft: AssignmentDraft) => void;
}) {
  return <>
    <p className="assignment-count" role="status">{validation.assigned} of {tags.length} tags assigned</p>
    <div className="assignment-grid">
      {tags.map(tag => <Assignment key={tag.name} tag={tag} draft={assignments[tag.name]}
        errors={validation.errors[tag.name]} onChange={draft => onChange(tag.name, draft)} />)}
    </div>
  </>;
}
