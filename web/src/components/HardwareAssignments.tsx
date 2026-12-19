import { useId } from 'react';
import { digitalPorts, motorPorts, numberSettings, type AssignmentErrors, type AssignmentValidation, type NumberField } from '../hardware/assignments';
import { isMotorLink, isOptical, isSmartSensor, type AssignmentDraft, type Assignments, type HardwareTag, type SmartSensor } from '../hardware/types';
import ValueKind from './ValueKind';

/** What each Smart Port sensor reading gives, shown under its port. */
const sensorNotes: Record<SmartSensor, string> = {
  distance: 'Reads the distance in millimeters each scan, about 20 to 2000. Nothing in view reads 9999.',
  opticalBrightness: 'Reads the brightness each scan, 0–100%.',
  opticalHue: 'Reads the color each scan, 0–359° around the color wheel: red 0, green 120, blue 240.',
  rotationAngle: 'Reads the angle each scan, 0–359°. It wraps every turn.',
  rotationPosition: 'Reads the position in degrees each scan, from 0 at start. Forward counts up.',
};

export function Assignment({ tag, draft, errors, tagNames = [], integerNames, motors, onChange }: {
  tag: HardwareTag;
  draft: AssignmentDraft;
  errors: AssignmentErrors;
  /** Every bit in the project, to choose one that sets a direction, stop mode, or light. */
  tagNames?: readonly string[];
  /** The project's integer tags, to set a speed, target, or position. Leave out to offer numbers only. */
  integerNames?: readonly string[];
  /** The Smart Motor tags and their ports, for a motor's position or speed. Leave out to offer Smart Ports only. */
  motors?: readonly { name: string; port: string }[];
  onChange: (draft: AssignmentDraft) => void;
}) {
  const id = useId();
  const smartMotor = draft.device === 'motor';
  /** A Distance, Optical, or Rotation Sensor, on a Smart Port of its own. */
  const sensor = isSmartSensor(draft.device);
  /** The light's tag list, shown only for an Optical Sensor lit from a tag. While hidden, the light select carries its error. */
  const lightTagShown = isOptical(draft.device) && draft.light === 'tag';
  /** A motor's position, speed, or zero, which names a Smart Motor tag or a Smart Port. */
  const linked = isMotorLink(draft.device);
  const reading = linked && draft.device !== 'motorZero';
  /** A motor reading's source, as one select's value: a Smart Motor tag, or a Smart Port. */
  const source = draft.motorTag ? `tag:${draft.motorTag}` : draft.port ? `port:${draft.port}` : '';
  /** The stop-mode tag list, shown only in run mode. While hidden, the stop-mode select carries its error. */
  const stopTagShown = draft.stopMode === 'tag' && draft.mode === 'run';
  const motor = smartMotor || draft.device === 'threeWireMotor';
  /** A number setting: typed, or, with integer tags offered, read from one each scan. `fromTag` says what the tag's value does. */
  function numeric(field: NumberField, label: string, min: number | undefined, max: number | undefined, fromTagHelp: string) {
    const setting = numberSettings.find(item => item.field === field)!;
    const fromTag = draft[setting.source] === 'tag';
    const name = `${tag.name} ${label.replace(/ \(.*\)$/, '').toLowerCase()}`;
    const error = errors[field] ? `${id}-${field}-error` : '';
    const control = fromTag ? <select id={`${id}-${field}`} aria-label={`${name} tag`} value={draft[setting.tag]}
      aria-invalid={Boolean(errors[field])} aria-describedby={`${id}-${field}-help ${error}`.trim()}
      onChange={event => onChange({ ...draft, [setting.tag]: event.target.value })}>
      <option value="">Choose a tag</option>
      {draft[setting.tag] && !integerNames?.includes(draft[setting.tag]) && <option value={draft[setting.tag]}>{draft[setting.tag]}</option>}
      {integerNames?.map(item => <option key={item} value={item}>{item}</option>)}
    </select> : <input id={`${id}-${field}`} type="number" min={min} max={max} step="any"
      aria-label={`${tag.name} ${label.toLowerCase()}`} value={draft[field]}
      aria-invalid={Boolean(errors[field])} aria-describedby={error || undefined}
      onChange={event => onChange({ ...draft, [field]: event.target.value })} />;
    return <div className="number-setting">
      <label htmlFor={`${id}-${field}`}>{label}</label>
      {integerNames || fromTag ? <div className="value-row">
        <ValueKind name={`${id}-${field}-kind`} fromTag={fromTag} label={`${name} from`} tagTitle="An integer tag"
          onNumber={() => onChange({ ...draft, [setting.source]: 'number' })} onTag={() => onChange({ ...draft, [setting.source]: 'tag' })} />
        {control}
      </div> : control}
      {fromTag && <p id={`${id}-${field}-help`} className="note">{fromTagHelp}</p>}
      {errors[field] && <p id={error} className="field-error">{errors[field]}</p>}
    </div>;
  }
  return <fieldset className="assignment">
    <legend><code>{tag.name}</code>{tag.label && <span> · {tag.label}</span>}</legend>
    <label htmlFor={`${id}-device`}>Device</label>
    <select id={`${id}-device`} aria-label={`${tag.name} device`} value={draft.device}
      aria-invalid={Boolean(errors.device)} aria-describedby={errors.device ? `${id}-device-error` : undefined}
      onChange={event => onChange({ ...draft, device: event.target.value as AssignmentDraft['device'], port: '', motorTag: '' })}>
      {tag.analog ? <>
        <option value="">Choose a sensor</option>
        <option value="potentiometer">Potentiometer</option>
        <option value="lightSensor">Light sensor</option>
        <option value="lineTracker">Line tracker</option>
        <option value="motorPosition">Smart motor position</option>
        <option value="motorSpeed">Smart motor speed</option>
        <option value="distance">Distance sensor (mm)</option>
        <option value="opticalBrightness">Optical brightness</option>
        <option value="opticalHue">Optical hue</option>
        <option value="rotationAngle">Rotation angle</option>
        <option value="rotationPosition">Rotation position</option>
      </> : tag.role === 'input' ? <option value="digitalInput">Digital input</option> : <>
        <option value="">Choose a device</option>
        <option value="motor">Smart motor</option>
        <option value="led">VEX LED</option>
        <option value="digitalOutput">Digital output</option>
        <option value="threeWireMotor">3-wire motor (MC29)</option>
        <option value="servo">3-wire servo</option>
        <option value="motorZero">Zero motor position</option>
      </>}
    </select>
    {errors.device && <p id={`${id}-device-error`} className="field-error">{errors.device}</p>}
    {linked ? <>
      <label htmlFor={`${id}-port`}>{reading ? 'Read from' : 'Motor'}</label>
      <select id={`${id}-port`} aria-label={`${tag.name} motor`} value={source}
        aria-invalid={Boolean(errors.port)} aria-describedby={`${id}-port-help${errors.port ? ` ${id}-port-error` : ''}`}
        onChange={event => {
          const [kind, value] = [event.target.value.slice(0, event.target.value.indexOf(':')), event.target.value.slice(event.target.value.indexOf(':') + 1)];
          onChange({ ...draft, motorTag: kind === 'tag' ? value : '', port: kind === 'port' ? value : '' });
        }}>
        <option value="">Choose a motor</option>
        {draft.motorTag && !motors?.some(motor => motor.name === draft.motorTag) && <option value={source}>{draft.motorTag}</option>}
        {motors?.length ? <optgroup label="Smart Motor tags">
          {motors.map(motor => <option key={motor.name} value={`tag:${motor.name}`}>{motor.name}{motor.port && ` (port ${motor.port})`}</option>)}
        </optgroup> : null}
        <optgroup label={reading ? 'A motor nothing drives, on Smart Port' : 'A motor no tag drives, on Smart Port'}>
          {motorPorts.map(port => <option key={port} value={`port:${port}`}>Port {port}</option>)}
        </optgroup>
      </select>
      <p id={`${id}-port-help`} className="note">{draft.device === 'motorPosition' ?
        'Reads the motor\'s position in degrees each scan, from 0 at start. Forward counts up.' :
        draft.device === 'motorSpeed' ? 'Reads the motor\'s speed in rpm each scan, below 0 in reverse.' :
        'Each time this tag turns ON, the motor\'s position becomes 0. A position move that is ON starts again from there.'}</p>
    </> : <>
      <label htmlFor={`${id}-port`}>{!draft.device ? 'Port' : smartMotor || sensor ? 'Smart Port' : 'Three-wire port'}</label>
      <select id={`${id}-port`} aria-label={`${tag.name} port`} value={draft.port} disabled={!draft.device}
        aria-invalid={Boolean(errors.port)} aria-describedby={errors.port ? `${id}-port-error` : undefined}
        onChange={event => onChange({ ...draft, port: event.target.value })}>
        <option value="">Choose a port</option>
        {(smartMotor || sensor ? motorPorts : digitalPorts).map(port => <option key={port} value={port}>{port}</option>)}
      </select>
    </>}
    {errors.port && <p id={`${id}-port-error`} className="field-error">{errors.port}</p>}
    {tag.analog && !reading && !sensor && <p className="note">Reads 0–100% each scan.</p>}
    {isSmartSensor(draft.device) && <p className="note">{sensorNotes[draft.device]}</p>}
    {isOptical(draft.device) && <>
      <label htmlFor={`${id}-light`}>Light</label>
      <select id={`${id}-light`} aria-label={`${tag.name} light`} value={draft.light}
        aria-invalid={Boolean(errors.light) && !lightTagShown}
        aria-describedby={errors.light && !lightTagShown ? `${id}-light-error` : undefined}
        onChange={event => onChange({ ...draft, light: event.target.value as AssignmentDraft['light'] })}>
        <option value="off">Off</option><option value="on">On</option><option value="tag">From tag</option>
      </select>
      {lightTagShown && <>
        <label htmlFor={`${id}-light-tag`}>Light tag</label>
        <select id={`${id}-light-tag`} aria-label={`${tag.name} light tag`} value={draft.lightTag}
          aria-invalid={Boolean(errors.light)} aria-describedby={`${id}-light-help${errors.light ? ` ${id}-light-error` : ''}`}
          onChange={event => onChange({ ...draft, lightTag: event.target.value })}>
          <option value="">Choose a tag</option>
          {draft.lightTag && !tagNames.includes(draft.lightTag) && <option value={draft.lightTag}>{draft.lightTag}</option>}
          {tagNames.map(name => <option key={name} value={name}>{name}</option>)}
        </select>
        <p id={`${id}-light-help`} className="note">Lit while this tag is ON.</p>
      </>}
      {errors.light && <p id={`${id}-light-error`} className="field-error">{errors.light}</p>}
    </>}
    {smartMotor && <>
      <label htmlFor={`${id}-mode`}>Action</label>
      <select id={`${id}-mode`} aria-label={`${tag.name} action`} value={draft.mode}
        onChange={event => onChange({ ...draft, mode: event.target.value as AssignmentDraft['mode'] })}>
        <option value="run">Run / stop</option>
        <option value="position">Go to position</option>
      </select>
    </>}
    {motor && numeric('velocityPct', 'Velocity (%)', 0, 100, smartMotor && draft.mode === 'position' ?
      'Read each scan, up to 100. A new speed starts the move again.' : 'Read each scan, from −100 to 100. Below 0 runs the other way.')}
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
      {numeric('targetPositionDeg', 'Target position (°)', undefined, undefined, 'Read each scan, in degrees. A new target starts a new move.')}
      <p className="note">Absolute position from the most recent zero: program start, or a Zero motor position tag turning ON. ON moves to the target; OFF stops.</p>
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
      {numeric('onPositionPct', 'ON position (%)', 0, 100, 'Read each scan, from 0 to 100.')}
      {numeric('offPositionPct', 'OFF position (%)', 0, 100, 'Read each scan, from 0 to 100.')}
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
