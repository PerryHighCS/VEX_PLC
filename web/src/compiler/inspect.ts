import { limits } from '../ir/types';
import type { HardwareTag } from '../hardware/types';

export interface Summary {
  name: string;
  nodes: number;
  wires: number;
  tags: string[];
  hardwareTags: HardwareTag[];
}
export type Inspection =
  | { ok: true; summary: Summary }
  | { ok: false; message: string };

const supported = new Set(['rail', 'NO', 'NC', 'COIL']);
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// Intake checks only. Graph validation and IR compilation are not yet implemented.
export function inspectExport(text: string): Inspection {
  if (new TextEncoder().encode(text).length > limits.importBytes) {
    return { ok: false, message: 'The file exceeds the 1 MiB import limit.' };
  }
  let data: unknown;
  try { data = JSON.parse(text); }
  catch { return { ok: false, message: 'This file is not valid JSON.' }; }
  if (!record(data) || data.format !== 'plc.v1') {
    return { ok: false, message: 'Expected a MakersDeck plc.v1 export.' };
  }
  if (data.language !== 'ladder') {
    return { ok: false, message: 'FBD programs are not supported. Choose a Ladder export.' };
  }
  const program = data.program;
  if (!record(program) || program.version !== 4 ||
      !Array.isArray(program.nodes) || !Array.isArray(program.wires)) {
    return { ok: false, message: 'Expected a version 4 program with nodes and wires.' };
  }
  if (program.nodes.length > limits.nodes || program.wires.length > limits.wires) {
    return { ok: false, message: 'The diagram exceeds the node or wire limit.' };
  }
  const tags = new Set<string>();
  const outputs = new Set<string>();
  for (const node of program.nodes) {
    if (!record(node) || !Number.isSafeInteger(node.id) || typeof node.kind !== 'string') {
      return { ok: false, message: 'Each node needs an integer ID and a block kind.' };
    }
    if (!supported.has(node.kind)) {
      return { ok: false, message: `Node ${node.id}: ${node.kind} is not supported.` };
    }
    if (node.kind !== 'rail' && (typeof node.tag !== 'string' || !node.tag.trim())) {
      return { ok: false, message: `Node ${node.id}: a contact or coil requires a tag.` };
    }
    if (typeof node.tag === 'string') tags.add(node.tag);
    if (node.kind === 'COIL' && typeof node.tag === 'string') outputs.add(node.tag);
  }
  return {
    ok: true,
    summary: {
      name: typeof data.programName === 'string' ? data.programName : 'Untitled program',
      nodes: program.nodes.length,
      wires: program.wires.length,
      tags: [...tags].sort(),
      hardwareTags: [...tags].sort().map(name => ({
        name,
        role: outputs.has(name) ? 'output' : 'input',
        label: record(program.signalNames) && Object.hasOwn(program.signalNames, name) &&
          typeof program.signalNames[name] === 'string' ? program.signalNames[name] : undefined,
      })),
    },
  };
}
