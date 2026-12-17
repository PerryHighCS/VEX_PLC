import type { AnyProgram } from '../ir/types';
import { decodeUtf8 } from '../ir/strict';

// Packaged slot layout, all integers little-endian. Keep in step with vex/src/embedded_program.S.
// V1: marker, capacity, program size, program.
// V2: marker, capacity, program size, project size, program, project.
const prefix = new TextEncoder().encode('VEXPLC_PAYLOAD_V');
const capacity = 1048576;

interface Slot { version: 1 | 2; header: number; data: number; programSize: number; projectSize: number }

function findPayloadSlot(bytes: Uint8Array): Slot {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let slot: Slot | null = null;
  for (let i = 0; i + prefix.length < bytes.length; i++) {
    if (!prefix.every((byte, index) => bytes[i + index] === byte)) continue;
    const version = bytes[i + prefix.length] - 0x30;
    if (version !== 1 && version !== 2) continue;
    const header = i + prefix.length + 1;
    const data = header + (version === 1 ? 8 : 12);
    if (data + capacity > bytes.length || view.getUint32(header, true) !== capacity) continue;
    const programSize = view.getUint32(header + 4, true);
    const projectSize = version === 1 ? 0 : view.getUint32(header + 8, true);
    if (programSize + projectSize > capacity) continue;
    if (slot) throw new Error('The VEX PLC package has multiple program slots.');
    slot = { version, header, data, programSize, projectSize };
  }
  if (!slot) throw new Error('This binary has no VEX PLC program slot.');
  return slot;
}

/** The compiled program and, when the slot came from the ladder editor, its project. */
export interface SlotPayload { program: string; project: string | null }
export function extractV5Payload(bytes: Uint8Array): SlotPayload {
  const { data, programSize, projectSize } = findPayloadSlot(bytes);
  const decode = (start: number, size: number) => decodeUtf8(bytes.subarray(start, start + size), 'The slot');
  const json = decode(data, programSize);
  const program = JSON.parse(json);
  if (program?.format !== 'vex-plc' || ![1, 2].includes(program.version) || typeof program.name !== 'string') {
    throw new Error('The slot does not contain a supported VEX PLC program.');
  }
  return { program: json, project: projectSize ? decode(data + programSize, projectSize) : null };
}

export const programJson = (program: AnyProgram) => `${JSON.stringify(program, null, 2)}\n`;
export const isV5Binary = (file: File) => /\.bin$/i.test(file.name);
/** Unpack a file exported from the editor or downloaded from the converter. */
export async function readV5File(file: File): Promise<SlotPayload> {
  if (file.size > 2 * capacity) throw new Error('The file is too large to be a VEX PLC binary.');
  return extractV5Payload(new Uint8Array(await file.arrayBuffer()));
}

export function extractV5Program(bytes: Uint8Array): string {
  return extractV5Payload(bytes).program;
}

const size = (text: string) => new TextEncoder().encode(text).length;
/** Whether a slot can hold the program and its project together. */
export const fitsSlot = (json: string, project = '') => size(json) + size(project) <= capacity;

export function packageV5(template: ArrayBuffer, json: string, project = ''): ArrayBuffer {
  const slot = findPayloadSlot(new Uint8Array(template));
  if (slot.version !== 2) throw new Error('The VEX application template is out of date.');
  const payload = new TextEncoder().encode(json);
  const source = new TextEncoder().encode(project);
  if (payload.length === 0 || !fitsSlot(json, project)) {
    throw new Error(source.length ? 'The compiled program and its project must fit within 1 MiB together.' :
      'The compiled program must fit within 1 MiB.');
  }
  const result = template.slice(0);
  const view = new DataView(result);
  view.setUint32(slot.header + 4, payload.length, true);
  view.setUint32(slot.header + 8, source.length, true);
  const output = new Uint8Array(result);
  output.fill(0, slot.data, slot.data + capacity);
  output.set(payload, slot.data);
  output.set(source, slot.data + payload.length);
  return result;
}
