import { bindHardware, compileLadder, type Compilation } from '../compiler/compile';
import { createAssignments, validateAssignments } from '../hardware/assignments';
import type { Assignments, HardwareTag } from '../hardware/types';
import { onlyFields, record, rejectDuplicateKeys, requireValid, wellFormed } from './strict';
import { limits, type Program } from './types';

const sourceId = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const encoder = new TextEncoder();
const validName = (value: unknown): value is string =>
  typeof value === 'string' && !!value.trim() && wellFormed(value) && encoder.encode(value).length <= limits.nameBytes;

export function importProgram(text: string): { result: Compilation; assignments: Assignments; compiled: boolean } {
  let data: unknown;
  try { data = JSON.parse(text); } catch { /* The MakersDeck importer provides the syntax diagnostic. */ }
  if (!record(data) || data.format !== 'vex-plc') {
    const result = compileLadder(text);
    return { result, assignments: result.ok ? createAssignments(result.summary.hardwareTags) : {}, compiled: false };
  }
  try {
    rejectDuplicateKeys(text);
    return importCompiled(data);
  } catch (error) {
    return { result: { ok: false, message: error instanceof Error ? error.message : 'Invalid VEX PLC program.' }, assignments: {}, compiled: true };
  }
}

/** The fields each device takes. A motor's depend on its action. */
function bindingFields(binding: Record<string, unknown>): string[] {
  switch (binding.device) {
    case 'threeWireMotor': return ['device', 'port', 'velocityPct', 'direction'];
    case 'servo': return ['device', 'port', 'onPositionPct', 'offPositionPct'];
    case 'motor': return ['device', 'port', 'mode', 'velocityPct', 'stopMode', binding.mode === 'position' ? 'targetPositionDeg' : 'direction'];
    default: return ['device', 'port'];
  }
}

function importCompiled(data: Record<string, unknown>): { result: Compilation; assignments: Assignments; compiled: true } {
  requireValid(data.version === 1, 'Only VEX PLC program version 1 is supported.');
  onlyFields(data, ['format', 'version', 'name', 'scanIntervalMs', 'tags', 'networks', 'hardware'], 'Program');
  requireValid(validName(data.name), 'The VEX PLC program name is invalid.');
  const interval = data.scanIntervalMs;
  requireValid(typeof interval === 'number' && Number.isInteger(interval) && interval >= 20 && interval <= 1000,
    'Scan interval must be a whole number from 20 to 1000 ms.');
  requireValid(Array.isArray(data.tags) && data.tags.length > 0 && data.tags.length <= limits.tags, 'Invalid tag count.');
  const roles = new Map<string, string>();
  const hardwareTags: HardwareTag[] = [];
  for (const tag of data.tags as unknown[]) {
    requireValid(record(tag) && validName(tag.name) && tag.name.trim() === tag.name && tag.type === 'bool' &&
      (tag.role === 'input' || tag.role === 'output' || tag.role === 'internal') &&
      (!Object.hasOwn(tag, 'initial') || tag.initial === false), 'Invalid Boolean tag in the VEX PLC program.');
    onlyFields(tag, ['name', 'type', 'role', 'initial'], `Tag ${tag.name}`);
    requireValid(!roles.has(tag.name), `Duplicate tag: ${tag.name}.`);
    roles.set(tag.name, tag.role);
    if (tag.role !== 'internal') hardwareTags.push({ name: tag.name, role: tag.role });
  }
  requireValid(Array.isArray(data.networks) && data.networks.length > 0 && data.networks.length <= limits.networks, 'Invalid network count.');
  const writers = new Set<string>();
  let instructions = 0;
  for (const network of data.networks as unknown[]) {
    requireValid(record(network) && sourceId(network.sourceNodeId) && typeof network.write === 'string' &&
      roles.has(network.write) && roles.get(network.write) !== 'input' && !writers.has(network.write),
    'Invalid network source or write tag.');
    onlyFields(network, ['sourceNodeId', 'evaluate', 'instructionSourceNodeIds', 'write'], `Network for ${network.write}`);
    requireValid(Array.isArray(network.evaluate) && Array.isArray(network.instructionSourceNodeIds) &&
      network.instructionSourceNodeIds.length === network.evaluate.length && network.instructionSourceNodeIds.every(sourceId),
    `Invalid instruction sources for ${network.write}.`);
    instructions += network.evaluate.length;
    requireValid(instructions <= limits.instructions, 'The program exceeds the instruction limit.');
    let depth = 0;
    for (const instruction of network.evaluate as unknown[]) {
      requireValid(Array.isArray(instruction), 'Invalid PLC instruction.');
      const [op, operand] = instruction;
      if (op === 'READ' || op === 'CONST') {
        requireValid(instruction.length === 2 && (op === 'READ' ? typeof operand === 'string' && roles.has(operand) :
          typeof operand === 'boolean'), `Invalid ${op} operand.`);
        depth++;
      } else if (op === 'NOT') {
        requireValid(instruction.length === 1 && depth >= 1, 'Invalid NOT instruction.');
      } else {
        requireValid((op === 'AND' || op === 'OR') && instruction.length === 1 && depth >= 2, 'Invalid PLC opcode or stack operands.');
        depth--;
      }
      requireValid(depth <= limits.stackDepth, 'The program exceeds the stack depth limit.');
    }
    requireValid(depth === 1, `Network for ${network.write} must leave one Boolean result.`);
    writers.add(network.write);
  }
  for (const [tag, role] of roles) requireValid(role === 'input' || writers.has(tag), `Tag ${tag} has no writer.`);

  const assignments = createAssignments(hardwareTags);
  const hardware = data.hardware;
  requireValid(record(hardware), 'The VEX PLC program is missing hardware mappings.');
  requireValid(Object.keys(hardware).every(tag => roles.has(tag) && roles.get(tag) !== 'internal'), 'A hardware mapping refers to an unknown or internal tag.');
  for (const tag of hardwareTags) {
    const binding = Object.hasOwn(hardware, tag.name) ? hardware[tag.name] : undefined;
    requireValid(record(binding), `Missing hardware mapping for ${tag.name}.`);
    const draft = assignments[tag.name];
    const device = binding.device;
    requireValid(device === 'digitalInput' || device === 'digitalOutput' || device === 'led' || device === 'threeWireMotor' ||
      device === 'servo' || device === 'motor', `Unsupported device for ${tag.name}.`);
    onlyFields(binding, bindingFields(binding), `Hardware mapping for ${tag.name}`);
    draft.device = device;
    draft.port = (device === 'motor' ? typeof binding.port === 'number' : typeof binding.port === 'string') ? String(binding.port) : '';
    if (device === 'motor' || device === 'threeWireMotor') {
      draft.velocityPct = typeof binding.velocityPct === 'number' ? String(binding.velocityPct) : '';
      if (device === 'threeWireMotor' || binding.mode === 'run') {
        requireValid(binding.direction === 'forward' || binding.direction === 'reverse', `Invalid direction for ${tag.name}.`);
        draft.direction = binding.direction;
      }
    }
    if (device === 'motor') {
      requireValid(binding.mode === 'run' || binding.mode === 'position', `Invalid motor action for ${tag.name}.`);
      requireValid(binding.stopMode === 'coast' || binding.stopMode === 'brake' || binding.stopMode === 'hold', `Invalid stop mode for ${tag.name}.`);
      draft.mode = binding.mode;
      draft.stopMode = binding.stopMode;
      draft.targetPositionDeg = typeof binding.targetPositionDeg === 'number' ? String(binding.targetPositionDeg) : '';
    }
    if (device === 'servo') {
      draft.onPositionPct = typeof binding.onPositionPct === 'number' ? String(binding.onPositionPct) : '';
      draft.offPositionPct = typeof binding.offPositionPct === 'number' ? String(binding.offPositionPct) : '';
    }
  }
  const validation = validateAssignments(hardwareTags, assignments);
  requireValid(validation.ok, 'The VEX PLC program contains invalid or conflicting hardware mappings.');
  const program = {
    format: 'vex-plc' as const, version: 1 as const, name: data.name,
    scanIntervalMs: interval,
    tags: (data.tags as Program['tags']).map(({ name, type, role, initial }) => ({ name, type, role, initial })),
    networks: (data.networks as Program['networks']).map(({ sourceNodeId, evaluate, instructionSourceNodeIds, write }) =>
      ({ sourceNodeId, evaluate, instructionSourceNodeIds, write })),
  };
  const bound = bindHardware(program, validation.hardware);
  requireValid(bound.ok, bound.ok ? '' : bound.message);
  return {
    result: { ok: true, program, summary: { name: program.name, nodes: 0, wires: 0, tags: [...roles.keys()], hardwareTags } },
    assignments,
    compiled: true,
  };
}
