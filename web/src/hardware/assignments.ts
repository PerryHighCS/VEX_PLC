import { isAnalogSensor, isMotorLink, isMotorReading, isOptical, isSmartSensor } from './types';
import type {
  AssignmentDraft, Assignments, Binding, DirectionSetting, HardwareTag, LightSetting, NumberSetting, StopMode, StopSetting, ThreeWirePort,
} from './types';

export const digitalPorts: ThreeWirePort[] = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
export const motorPorts = Array.from({ length: 21 }, (_, index) => String(index + 1));
export interface AssignmentErrors {
  device?: string; port?: string; velocityPct?: string; mode?: string; direction?: string; stopMode?: string;
  targetPositionDeg?: string; onPositionPct?: string; offPositionPct?: string; light?: string;
}
export type AssignmentValidation = {
  ok: false;
  errors: Record<string, AssignmentErrors>;
  assigned: number;
} | {
  ok: true;
  errors: Record<string, AssignmentErrors>;
  assigned: number;
  hardware: Record<string, Binding>;
};

/** Settings that are a number or an integer tag: the number's draft field, the choice between them, the tag, and what it sets. */
export const numberSettings = [
  { field: 'velocityPct', source: 'velocitySource', tag: 'velocityTag', what: 'speed' },
  { field: 'targetPositionDeg', source: 'targetSource', tag: 'targetTag', what: 'target' },
  { field: 'onPositionPct', source: 'onPositionSource', tag: 'onPositionTag', what: 'ON position' },
  { field: 'offPositionPct', source: 'offPositionSource', tag: 'offPositionTag', what: 'OFF position' },
] as const;
export type NumberField = typeof numberSettings[number]['field'];

/** The number settings a draft uses. */
function numbersOf(draft: AssignmentDraft): (typeof numberSettings)[number][] {
  const used: NumberField[] = draft.device === 'threeWireMotor' ? ['velocityPct'] :
    draft.device === 'motor' ? (draft.mode === 'position' ? ['velocityPct', 'targetPositionDeg'] : ['velocityPct']) :
    draft.device === 'servo' ? ['onPositionPct', 'offPositionPct'] : [];
  return numberSettings.filter(setting => used.includes(setting.field));
}

export function createAssignments(tags: HardwareTag[]): Assignments {
  return Object.fromEntries(tags.map(tag => [tag.name, {
    // A button is the only digital input; an analog input needs its sensor chosen.
    device: tag.role === 'input' && !tag.analog ? 'digitalInput' : '',
    port: '',
    motorTag: '',
    velocityPct: '50',
    mode: 'run',
    direction: 'forward',
    directionTag: '',
    stopMode: 'coast',
    stopTag: '',
    targetPositionDeg: '',
    onPositionPct: '',
    offPositionPct: '',
    velocitySource: 'number',
    velocityTag: '',
    targetSource: 'number',
    targetTag: '',
    onPositionSource: 'number',
    onPositionTag: '',
    offPositionSource: 'number',
    offPositionTag: '',
    light: 'off',
    lightTag: '',
  }]));
}

/** Whether a draft runs a motor (rather than moving it to a position), so it has a direction. */
const runs = (draft: AssignmentDraft | undefined) =>
  draft?.device === 'threeWireMotor' || (draft?.device === 'motor' && draft.mode === 'run');

/**
 * Tags that set the given tags' devices: bits for a motor's direction or stop mode or an Optical Sensor's light, and
 * integer tags for a speed, target, or servo position. They are in use as much as the tags they set are. A source may
 * have settings of its own, such as an Optical reading that sets a motor's speed and takes its light from a bit, so the
 * sources' sources are listed too, unless `direct` asks for the given tags' own settings only.
 */
export function settingSources(names: Iterable<string>, assignments: Assignments, direct = false): { tag: string; integer: boolean }[] {
  const found = new Map<string, { tag: string; integer: boolean }>();
  const pending = [...names];
  const visited = new Set(pending);
  const add = (tag: string, integer: boolean) => {
    if (!tag) return;
    found.set(`${integer}:${tag}`, { tag, integer });
    if (!direct && !visited.has(tag)) { visited.add(tag); pending.push(tag); }
  };
  for (let index = 0; index < pending.length; index++) {
    const name = pending[index];
    const draft = Object.hasOwn(assignments, name) ? assignments[name] : undefined;
    if (!draft) continue;
    for (const setting of numbersOf(draft)) if (draft[setting.source] === 'tag') add(draft[setting.tag], true);
    if (isOptical(draft.device) && draft.light === 'tag') add(draft.lightTag, false);
    if (!runs(draft)) continue;
    if (draft.direction === 'tag') add(draft.directionTag, false);
    if (draft.device === 'motor' && draft.stopMode === 'tag') add(draft.stopTag, false);
  }
  return [...found.values()];
}

/** Why a setting cannot come from the chosen bit, or null. */
function sourceProblem(source: string, own: string, tagNames: readonly string[], notBits: ReadonlyMap<string, string>, what: string): string | null {
  if (!source) return `Choose the tag that sets the ${what}.`;
  if (source === own) return `Choose another tag. A ${what === 'light' ? 'sensor' : 'motor'} cannot set its own ${what}.`;
  if (!tagNames.includes(source)) return `Tag ${source} does not exist.`;
  const kind = notBits.get(source);
  if (kind) return `${source} is ${kind}. Choose a bit to set the ${what}.`;
  return null;
}

/** Why a number setting cannot come from the chosen tag, or null. */
function integerProblem(source: string, tagNames: readonly string[], integers: ReadonlySet<string>, what: string): string | null {
  if (!source) return `Choose the integer tag that sets the ${what}.`;
  if (!tagNames.includes(source)) return `Tag ${source} does not exist.`;
  if (!integers.has(source)) return `${source} is not an integer tag. Choose an integer tag to set the ${what}.`;
  return null;
}

const pairRule = 'Two motors can share a port only as a forward and reverse pair: both run, with fixed opposite directions';
/** What may be on a Smart Port: one device, which all the tags naming the port share. */
const smartKinds = { motor: 'a Smart Motor', distance: 'a Distance Sensor', optical: 'an Optical Sensor', rotation: 'a Rotation Sensor' };
function smartKind(device: AssignmentDraft['device']): keyof typeof smartKinds {
  return device === 'distance' ? 'distance' : isOptical(device) ? 'optical' : device === 'rotationAngle' || device === 'rotationPosition' ? 'rotation' : 'motor';
}

/**
 * `tagNames` lists every tag in the project, for choosing a direction tag. It defaults to the tags being checked.
 * `notBits` gives what each tag that is not a bit is, such as "an integer tag": none can set a direction or stop mode.
 * `integers` names the integer tags, which can set a speed, target, or servo position.
 * Two motor tags that run with fixed opposite directions may share a port; exactly one ON runs it, and both ON stop it.
 */
export function validateAssignments(tags: HardwareTag[], assignments: Assignments,
  tagNames: readonly string[] = tags.map(tag => tag.name), notBits: ReadonlyMap<string, string> = new Map(),
  integers: ReadonlySet<string> = new Set()): AssignmentValidation {
  const errors: Record<string, AssignmentErrors> = Object.fromEntries(tags.map(tag => [tag.name, {}]));
  const resources = new Map<string, string[]>();
  /** Each Smart Port's tags, whose devices must be of one kind. */
  const smartPorts = new Map<number, string[]>();
  const onSmartPort = (port: number, name: string) => smartPorts.set(port, [...(smartPorts.get(port) ?? []), name]);
  const bindings: [string, Binding][] = [];
  for (const tag of tags) {
    const draft = Object.hasOwn(assignments, tag.name) ? assignments[tag.name] : undefined;
    const error = errors[tag.name];
    if (!draft) { error.port = 'Choose a port.'; continue; }
    /** A number setting: the number typed, if it passes the check, or the integer tag chosen. */
    const number = (field: NumberField, valid: (value: number) => boolean, message: string): NumberSetting => {
      const setting = numberSettings.find(item => item.field === field)!;
      if (draft[setting.source] === 'tag') {
        const problem = integerProblem(draft[setting.tag], tagNames, integers, setting.what);
        if (problem) error[field] = problem;
        return { tag: draft[setting.tag] };
      }
      const value = Number(draft[field]);
      if (!draft[field].trim() || !Number.isFinite(value) || !valid(value)) error[field] = message;
      return value;
    };
    const device = draft.device;
    if (!device) { error.device = tag.analog ? 'Choose a sensor.' : 'Choose a device.'; continue; }
    if (tag.role === 'input' ? (tag.analog ? !isAnalogSensor(device) && !isMotorReading(device) && !isSmartSensor(device) : device !== 'digitalInput') :
        !['motor', 'digitalOutput', 'led', 'threeWireMotor', 'servo', 'motorZero'].includes(device)) {
      error.device = tag.role === 'output' ? 'Choose a supported output device.' :
        tag.analog ? 'An analog input needs a sensor.' : 'Inputs require a digital input.';
      continue;
    }
    if (isMotorLink(device)) {
      // A reading or zero shares its Smart Port with the motor's own tags and the others, so it takes no port of its own.
      const port = draft.motorTag ? motorTagPort(draft.motorTag, tagNames, assignments) : !draft.port ? 'Choose a motor tag or a Smart Port.' :
        motorPorts.includes(draft.port) ? Number(draft.port) : 'Choose a valid port.';
      if (typeof port === 'string') error.port = port;
      else { onSmartPort(port, tag.name); bindings.push([tag.name, { device, port }]); }
      continue;
    }
    if (isSmartSensor(device)) {
      if (!draft.port) error.port = 'Choose a Smart Port.';
      else if (!motorPorts.includes(draft.port)) error.port = 'Choose a valid port.';
      else onSmartPort(Number(draft.port), tag.name);
      let light: LightSetting = draft.light === 'on' ? 'on' : 'off';
      if (isOptical(device)) {
        if (draft.light === 'tag') {
          const problem = sourceProblem(draft.lightTag, tag.name, tagNames, notBits, 'light');
          if (problem) error.light = problem;
          else light = { tag: draft.lightTag };
        } else if (!['off', 'on'].includes(draft.light)) error.light = 'Choose a light setting.';
      }
      const port = Number(draft.port);
      if (!Object.keys(error).length) bindings.push([tag.name, isOptical(device) ? { device, port, light } : { device, port }]);
      continue;
    }
    const allowed: readonly string[] = device === 'motor' ? motorPorts : digitalPorts;
    if (!draft.port) error.port = 'Choose a port.';
    else if (!allowed.includes(draft.port)) error.port = 'Choose a valid port.';
    else {
      const key = `${device === 'motor' ? 'smart' : 'threeWire'}:${draft.port}`;
      resources.set(key, [...(resources.get(key) ?? []), tag.name]);
      if (device === 'motor') onSmartPort(Number(draft.port), tag.name);
    }
    if (device === 'motor' || device === 'threeWireMotor') {
      const velocity = number('velocityPct', value => value >= 0 && value <= 100, 'Enter a velocity from 0 to 100%.');
      let direction: DirectionSetting = draft.direction === 'reverse' ? 'reverse' : 'forward';
      if (device === 'threeWireMotor' || draft.mode === 'run') {
        if (draft.direction === 'tag') {
          const problem = sourceProblem(draft.directionTag, tag.name, tagNames, notBits, 'direction');
          if (problem) error.direction = problem;
          else direction = { tag: draft.directionTag };
        } else if (!['forward', 'reverse'].includes(draft.direction)) error.direction = 'Choose a direction.';
      }
      if (device === 'motor') {
        if (!['run', 'position'].includes(draft.mode)) error.mode = 'Choose a motor action.';
        let stopMode: StopSetting = draft.stopMode === 'brake' || draft.stopMode === 'hold' ? draft.stopMode : 'coast';
        if (draft.stopMode === 'tag') {
          const problem = draft.mode === 'position' ? 'A motor moving to a position needs a fixed stop mode.' :
            sourceProblem(draft.stopTag, tag.name, tagNames, notBits, 'stop mode');
          if (problem) error.stopMode = problem;
          else stopMode = { tag: draft.stopTag };
        } else if (!['coast', 'brake', 'hold'].includes(draft.stopMode)) error.stopMode = 'Choose a stop mode.';
        const target = draft.mode === 'position' ? number('targetPositionDeg', () => true, 'Enter a finite target position in degrees.') : 0;
        if (!Object.keys(error).length) bindings.push([tag.name, {
          device, port: Number(draft.port), velocityPct: velocity,
          ...(draft.mode === 'position' ? { mode: 'position' as const, targetPositionDeg: target, stopMode: stopMode as StopMode } :
            { mode: 'run' as const, direction, stopMode }),
        }]);
      } else if (!Object.keys(error).length) {
        bindings.push([tag.name, { device, port: draft.port as ThreeWirePort, velocityPct: velocity, direction }]);
      }
    } else if (device === 'servo') {
      const position = (field: NumberField) => number(field, value => value >= 0 && value <= 100, 'Enter a servo position from 0 to 100%.');
      const onPositionPct = position('onPositionPct'), offPositionPct = position('offPositionPct');
      if (!Object.keys(error).length) bindings.push([tag.name, { device, port: draft.port as ThreeWirePort, onPositionPct, offPositionPct }]);
    } else if (!error.port) {
      // A port alone: each of these devices has the same binding shape, which the union cannot see from `device`.
      bindings.push([tag.name, { device, port: draft.port as ThreeWirePort } as Binding]);
    }
  }
  for (const names of resources.values()) {
    if (names.length < 2) continue;
    const pair = names.length === 2 ? pairProblem(assignments[names[0]], assignments[names[1]]) : 'Only two motors can share a port.';
    if (pair === null) continue;
    for (const name of names) errors[name].port = `Port is also assigned to ${names.filter(other => other !== name).join(', ')}. ${pair}`;
  }
  for (const [port, names] of smartPorts) {
    const kind = (name: string) => smartKind(assignments[name].device);
    for (const name of names) {
      const others = names.filter(other => kind(other) !== kind(name));
      if (others.length) {
        errors[name].port ??= `Smart Port ${port} also has ${others.map(other => `${other}, ${smartKinds[kind(other)]}`).join('; ')}. ` +
          'A Smart Port holds one device.';
        continue;
      }
      // Readings of one Optical Sensor share its light.
      const draft = assignments[name];
      const differ = names.filter(other => {
        const them = assignments[other];
        return isOptical(them.device) && isOptical(draft.device) && (them.light !== draft.light || (draft.light === 'tag' && them.lightTag !== draft.lightTag));
      });
      if (differ.length) {
        errors[name].light ??= `Use the same light setting as ${differ.join(' and ')}, which ${differ.length > 1 ? 'read' : 'reads'} this Optical Sensor too.`;
      }
    }
  }
  const assigned = tags.filter(tag => Object.keys(errors[tag.name]).length === 0).length;
  if (assigned !== tags.length) return { ok: false, errors, assigned };
  return { ok: true, errors, assigned, hardware: Object.fromEntries(bindings) };
}

/** The port a draft's device is on: for a motor reading of a Smart Motor tag, that motor's port. */
export function portOf(draft: AssignmentDraft, assignments: Assignments): string {
  if (!isMotorLink(draft.device) || !draft.motorTag) return draft.port;
  const motor = Object.hasOwn(assignments, draft.motorTag) ? assignments[draft.motorTag] : undefined;
  return motor?.device === 'motor' ? motor.port : '';
}

/** The Smart Port a motor reading takes from a Smart Motor tag, or why it cannot. */
function motorTagPort(name: string, tagNames: readonly string[], assignments: Assignments): number | string {
  const motor = Object.hasOwn(assignments, name) ? assignments[name] : undefined;
  if (!tagNames.includes(name) || !motor) return `Tag ${name} does not exist.`;
  if (motor.device !== 'motor') return `${name} is not a Smart Motor. Choose a Smart Motor tag or a Smart Port.`;
  if (!motorPorts.includes(motor.port)) return `Choose a Smart Port for ${name}.`;
  return Number(motor.port);
}

/** Null when two drafts on one port form a forward/reverse pair, else what is wrong. */
function pairProblem(a: AssignmentDraft, b: AssignmentDraft): string | null {
  if (!runs(a) || !runs(b) || a.device !== b.device) return `${pairRule}.`;
  if (a.direction === 'tag' || b.direction === 'tag') return `${pairRule}, not directions from a tag.`;
  if (a.direction === b.direction) return `${pairRule}. Make one forward and the other reverse.`;
  if (a.device === 'motor' && (a.stopMode !== b.stopMode || (a.stopMode === 'tag' && a.stopTag !== b.stopTag))) {
    return `${pairRule}, and the same "When OFF" setting.`;
  }
  return null;
}
