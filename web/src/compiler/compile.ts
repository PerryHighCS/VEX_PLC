import { inspectExport, type Summary } from './inspect';
import { wellFormed } from '../ir/strict';
import { limits, type Instruction, type Network, type Program, type ProgramV2 } from '../ir/types';

export type UnboundProgram = Omit<Program, 'hardware'>;
export type Compilation = { ok: true; summary: Summary; program: UnboundProgram } |
  { ok: false; message: string };
interface Node { id: number; kind: 'rail' | 'NO' | 'NC' | 'COIL'; tag?: string }
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

// Resolve topology before emitting any instruction; coordinates are never consulted.
export function compileLadder(text: string): Compilation {
  const inspection = inspectExport(text);
  if (!inspection.ok) return inspection;
  const fail = (message: string): Compilation => ({ ok: false, message });
  const encoder = new TextEncoder();
  if (!inspection.summary.name.trim() || !wellFormed(inspection.summary.name) || encoder.encode(inspection.summary.name).length > limits.nameBytes) {
    return fail('Program names must contain 1–128 UTF-8 bytes of valid text.');
  }
  // Intake has checked the supported kinds, node fields, and envelope.
  const source = JSON.parse(text) as { program: { nodes: Node[]; wires: unknown[] } };
  const nodes = new Map<number, Node>();
  for (const node of source.program.nodes) {
    if (node.id < 0 || nodes.has(node.id)) return fail(`Node ${node.id}: IDs must be unique nonnegative integers.`);
    if (node.kind === 'rail' && node.tag !== undefined) return fail(`Node ${node.id}: power rails cannot declare tags.`);
    if (node.tag !== undefined && (node.tag !== node.tag.trim() || !node.tag.length)) {
      return fail(`Node ${node.id}: tag names cannot be blank or have surrounding whitespace.`);
    }
    if (node.tag !== undefined && (!wellFormed(node.tag) || encoder.encode(node.tag).length > limits.nameBytes)) {
      return fail(`Node ${node.id}: tag names may contain at most 128 UTF-8 bytes of valid text.`);
    }
    nodes.set(node.id, node);
  }
  const ordered = [...nodes.values()].sort((a, b) => a.id - b.id);
  const rails = ordered.filter(node => node.kind === 'rail');
  const coils = ordered.filter(node => node.kind === 'COIL');
  if (rails.length !== 1) return fail('The diagram requires exactly one power rail.');
  if (!coils.length) return fail('The diagram requires at least one output coil.');
  if (coils.length > limits.networks || inspection.summary.tags.length > limits.tags) return fail('The program exceeds the tag or network limit.');
  const writers = new Set<string>();
  for (const coil of coils) {
    if (writers.has(coil.tag!)) return fail(`Node ${coil.id}: multiple coils write ${coil.tag}.`);
    writers.add(coil.tag!);
  }
  const incoming = new Map(ordered.map(node => [node.id, [] as number[]]));
  const outgoing = new Map(ordered.map(node => [node.id, [] as number[]]));
  const wireIds = new Set<number>();
  const connections = new Set<string>();
  for (const wire of source.program.wires) {
    if (!record(wire) || !Number.isSafeInteger(wire.id) || (wire.id as number) < 0 ||
        !record(wire.from) || !record(wire.to) || !Number.isSafeInteger(wire.from.nodeId) || !Number.isSafeInteger(wire.to.nodeId)) {
      return fail('Each wire requires a nonnegative integer ID and explicit source/destination node IDs.');
    }
    if (wireIds.has(wire.id as number)) return fail(`Wire ${wire.id}: duplicate ID.`);
    wireIds.add(wire.id as number);
    const from = nodes.get(wire.from.nodeId as number);
    const to = nodes.get(wire.to.nodeId as number);
    if (!from || !to) return fail(`Wire ${wire.id}: references an unknown node.`);
    if (wire.from.name !== 'out' || wire.to.name !== 'in' || from.kind === 'COIL' || to.kind === 'rail') {
      return fail(`Wire ${wire.id}: invalid terminals on nodes ${from.id} and ${to.id}.`);
    }
    const key = `${from.id}:${to.id}`;
    if (connections.has(key)) return fail(`Wire ${wire.id}: duplicate connection from node ${from.id} to ${to.id}.`);
    connections.add(key);
    incoming.get(to.id)!.push(from.id);
    outgoing.get(from.id)!.push(to.id);
  }
  for (const ids of incoming.values()) ids.sort((a, b) => a - b);

  // Kahn ordering detects all structural cycles, including disconnected cycles.
  const degrees = new Map(ordered.map(node => [node.id, incoming.get(node.id)!.length]));
  const queue = ordered.filter(node => degrees.get(node.id) === 0).map(node => node.id);
  for (let i = 0; i < queue.length; ++i) {
    for (const next of outgoing.get(queue[i])!) {
      degrees.set(next, degrees.get(next)! - 1);
      if (degrees.get(next) === 0) queue.push(next);
    }
  }
  if (queue.length !== nodes.size) return fail(`Node ${ordered.find(node => degrees.get(node.id)! > 0)!.id}: structural cycle detected.`);
  for (const node of ordered) {
    if (node.kind !== 'rail' && !incoming.get(node.id)!.length) return fail(`Node ${node.id}: disconnected from the power rail.`);
    if (node.kind !== 'COIL' && !outgoing.get(node.id)!.length) return fail(`Node ${node.id}: does not lead to an output coil.`);
  }

  // Each predecessor contributes power; joins are OR, contacts gate that power.
  // Expansion is bounded as instructions are emitted, even for shared DAGs.
  let total = 0;
  const networks: Network[] = [];
  try {
    for (const coil of coils) {
      const evaluate: Instruction[] = [];
      const sourceIds: number[] = [];
      let depth = 0;
      function emit(instruction: Instruction, id: number) {
        if (++total > limits.instructions) throw new Error(`Node ${id}: expanded program exceeds the instruction limit.`);
        depth += instruction[0] === 'READ' || instruction[0] === 'CONST' ? 1 : instruction[0] === 'NOT' ? 0 : -1;
        if (depth > limits.stackDepth) throw new Error(`Node ${id}: expression exceeds the stack depth limit.`);
        evaluate.push(instruction);
        sourceIds.push(id);
      }
      function power(id: number) {
        const node = nodes.get(id)!;
        if (node.kind === 'rail') { emit(['CONST', true], id); return; }
        incoming.get(id)!.forEach((previous, index) => {
          power(previous);
          if (index) emit(['OR'], id);
        });
        if (node.kind === 'NO' || node.kind === 'NC') {
          emit(['READ', node.tag!], id);
          if (node.kind === 'NC') emit(['NOT'], id);
          emit(['AND'], id);
        }
      }
      power(coil.id);
      if (depth !== 1) return fail(`Node ${coil.id}: expression must produce one Boolean result.`);
      networks.push({ sourceNodeId: coil.id, evaluate, instructionSourceNodeIds: sourceIds, write: coil.tag! });
    }
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'The diagram could not be compiled.');
  }
  const program: UnboundProgram = {
    format: 'vex-plc', version: 1, name: inspection.summary.name, scanIntervalMs: 20,
    tags: inspection.summary.hardwareTags.map(tag => ({ name: tag.name, type: 'bool', role: tag.role,
      ...(tag.role === 'output' ? { initial: false as const } : {}) })),
    networks,
  };
  if (encoder.encode(JSON.stringify(program)).length > limits.programBytes) return fail('The compiled program exceeds the 1 MiB file limit.');
  return { ok: true, summary: inspection.summary, program };
}

export function bindHardware<T extends UnboundProgram | Omit<ProgramV2, 'hardware'>>(program: T, hardware: Program['hardware']):
  { ok: true; program: T & Pick<Program, 'hardware'> } | { ok: false; message: string } {
  const bound = { ...program, hardware };
  // Match the pretty-printed download, including its final newline.
  if (new TextEncoder().encode(`${JSON.stringify(bound, null, 2)}\n`).length > limits.programBytes) {
    return { ok: false, message: 'The compiled program exceeds the 1 MiB file limit. Reduce the diagram size.' };
  }
  return { ok: true, program: bound };
}
