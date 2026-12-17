import type { Assignments, Binding, HardwareTag, ThreeWirePort } from './types';

export const digitalPorts: ThreeWirePort[] = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
export const motorPorts = Array.from({ length: 21 }, (_, index) => String(index + 1));
export interface AssignmentErrors {
  device?: string; port?: string; velocityPct?: string; mode?: string; direction?: string; stopMode?: string;
  targetPositionDeg?: string; onPositionPct?: string; offPositionPct?: string;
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

export function createAssignments(tags: HardwareTag[]): Assignments {
  return Object.fromEntries(tags.map(tag => [tag.name, {
    device: tag.role === 'input' ? 'digitalInput' : '',
    port: '',
    velocityPct: '50',
    mode: 'run',
    direction: 'forward',
    stopMode: 'coast',
    targetPositionDeg: '',
    onPositionPct: '',
    offPositionPct: '',
  }]));
}

export function validateAssignments(tags: HardwareTag[], assignments: Assignments): AssignmentValidation {
  const errors: Record<string, AssignmentErrors> = Object.fromEntries(tags.map(tag => [tag.name, {}]));
  const resources = new Map<string, string[]>();
  const bindings: [string, Binding][] = [];
  for (const tag of tags) {
    const draft = Object.hasOwn(assignments, tag.name) ? assignments[tag.name] : undefined;
    const error = errors[tag.name];
    if (!draft) { error.port = 'Choose a port.'; continue; }
    const device = draft.device;
    if (!device) { error.device = 'Choose a device.'; continue; }
    if (tag.role === 'input' ? device !== 'digitalInput' :
        !['motor', 'digitalOutput', 'led', 'threeWireMotor', 'servo'].includes(device)) {
      error.device = tag.role === 'input' ? 'Inputs require a digital input.' : 'Choose a supported output device.';
      continue;
    }
    const allowed: readonly string[] = device === 'motor' ? motorPorts : digitalPorts;
    if (!draft.port) error.port = 'Choose a port.';
    else if (!allowed.includes(draft.port)) error.port = 'Choose a valid port.';
    else {
      const key = `${device === 'motor' ? 'smart' : 'threeWire'}:${draft.port}`;
      resources.set(key, [...(resources.get(key) ?? []), tag.name]);
    }
    if (device === 'motor' || device === 'threeWireMotor') {
      const velocity = Number(draft.velocityPct);
      if (!draft.velocityPct.trim() || !Number.isFinite(velocity) || velocity < 0 || velocity > 100) {
        error.velocityPct = 'Enter a velocity from 0 to 100%.';
      }
      if ((device === 'threeWireMotor' || draft.mode === 'run') &&
          !['forward', 'reverse'].includes(draft.direction)) error.direction = 'Choose a direction.';
      if (device === 'motor') {
        if (!['run', 'position'].includes(draft.mode)) error.mode = 'Choose a motor action.';
        if (!['coast', 'brake', 'hold'].includes(draft.stopMode)) error.stopMode = 'Choose a stop mode.';
        const target = Number(draft.targetPositionDeg);
        if (draft.mode === 'position' && (!draft.targetPositionDeg.trim() || !Number.isFinite(target))) {
          error.targetPositionDeg = 'Enter a finite target position in degrees.';
        }
        if (!Object.keys(error).length) bindings.push([tag.name, {
          device, port: Number(draft.port), velocityPct: velocity, stopMode: draft.stopMode,
          ...(draft.mode === 'position' ? { mode: 'position' as const, targetPositionDeg: target } :
            { mode: 'run' as const, direction: draft.direction }),
        }]);
      } else if (!Object.keys(error).length) {
        bindings.push([tag.name, { device, port: draft.port as ThreeWirePort, velocityPct: velocity, direction: draft.direction }]);
      }
    } else if (device === 'servo') {
      for (const field of ['onPositionPct', 'offPositionPct'] as const) {
        const value = Number(draft[field]);
        if (!draft[field].trim() || !Number.isFinite(value) || value < 0 || value > 100) {
          error[field] = 'Enter a servo position from 0 to 100%.';
        }
      }
      if (!Object.keys(error).length) bindings.push([tag.name, { device, port: draft.port as ThreeWirePort,
        onPositionPct: Number(draft.onPositionPct), offPositionPct: Number(draft.offPositionPct) }]);
    } else if (!error.port) {
      bindings.push([tag.name, { device, port: draft.port as ThreeWirePort }]);
    }
  }
  for (const names of resources.values()) {
    if (names.length > 1) for (const name of names) errors[name].port = `Port is also assigned to ${names.filter(other => other !== name).join(', ')}.`;
  }
  const assigned = tags.filter(tag => Object.keys(errors[tag.name]).length === 0).length;
  if (assigned !== tags.length) return { ok: false, errors, assigned };
  return { ok: true, errors, assigned, hardware: Object.fromEntries(bindings) };
}
