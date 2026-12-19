import type { Program } from '../ir/types';
import { decodeUtf8 } from '../ir/strict';

// Packaged slot layout, all integers little-endian. Keep in step with vex/src/embedded_program.S:
// marker, capacity, program size, project size, program, project.
const marker = new TextEncoder().encode('VEXPLC_PAYLOAD_V2');
const capacity = 1048576;

interface Slot { header: number; data: number; programSize: number; projectSize: number }

function findPayloadSlot(bytes: Uint8Array): Slot {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let slot: Slot | null = null;
  for (let i = 0; i + marker.length < bytes.length; i++) {
    if (!marker.every((byte, index) => bytes[i + index] === byte)) continue;
    const header = i + marker.length;
    const data = header + 12;
    if (data + capacity > bytes.length || view.getUint32(header, true) !== capacity) continue;
    const programSize = view.getUint32(header + 4, true);
    const projectSize = view.getUint32(header + 8, true);
    if (programSize + projectSize > capacity) continue;
    if (slot) throw new Error('The VEX PLC package has multiple program slots.');
    slot = { header, data, programSize, projectSize };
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
  if (program?.format !== 'vex-plc' || program.version !== 2 || typeof program.name !== 'string') {
    throw new Error('The slot does not contain a supported VEX PLC program.');
  }
  return { program: json, project: projectSize ? decode(data + programSize, projectSize) : null };
}

export const programJson = (program: Program) => `${JSON.stringify(program, null, 2)}\n`;
export const isV5Binary = (file: File) => /\.bin$/i.test(file.name);
/** Unpack a file exported from the editor. */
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

const opcodeMarker = 'VEXPLC_OPCODES ';
/**
 * The Brain application's version, as runtime/include/plc/loader.hpp marks it in the binary. Uploads stamp
 * the version of the application they used into the slot's .ini file; a slot with an older stamp, or none,
 * can be upgraded. Programs from before version 2 have no stamp.
 */
export const runtimeVersion = 11;
/** The application version marked in a Brain binary, or null without a mark. */
export function runtimeOf(binary: ArrayBuffer | Uint8Array): number | null {
  const bytes = binary instanceof Uint8Array ? binary : new Uint8Array(binary);
  const [version] = [...listed(new TextDecoder('latin1').decode(bytes), 'VEXPLC_RUNTIME ')];
  return version && /^\d+$/.test(version) ? Number(version) : null;
}
/** The words after a marker in the binary, up to its semicolon. */
function listed(text: string, marker: string): Set<string> {
  const at = text.indexOf(marker);
  const end = at < 0 ? -1 : text.indexOf(';', at);
  return new Set(end < 0 ? [] : text.slice(at + marker.length, end).split(' '));
}
/**
 * Refuse a program the Brain application would reject when it starts. The binary lists the opcodes its
 * loader accepts; a cached or older binary can lag behind the editor after a deploy or a rollback.
 */
export function checkTemplateSupports(template: ArrayBuffer, json: string) {
  const text = new TextDecoder('latin1').decode(new Uint8Array(template));
  const supported = listed(text, opcodeMarker);
  const used = new Set<string>();
  for (const network of (JSON.parse(json) as { networks: { evaluate: [string, ...unknown[]][] }[] }).networks) {
    for (const [op] of network.evaluate) used.add(op);
  }
  // Features: a direction or stop mode from a tag, two motor tags sharing one port, integer, timer, and counter tags, which a
  // program may declare without any instruction that uses them, a speed, target, or servo position from an integer tag,
  // analog sensors, a Smart Motor's position or speed, zeroing its position, and Distance, Optical, and Rotation Sensors.
  const features = listed(text, 'VEXPLC_FEATURES ');
  const parsed = JSON.parse(json) as { tags?: { type?: unknown }[]; hardware?: Record<string, { device: string; port: unknown } & Record<string, unknown>> };
  const hardware = Object.values(parsed.hardware ?? {});
  const needs = new Set<string>();
  if (parsed.tags?.some(tag => tag.type === 'int')) needs.add('INT_TAG');
  if (parsed.tags?.some(tag => tag.type === 'timer' || tag.type === 'counter')) needs.add('TIMER_COUNTER');
  const ports = new Set<string>();
  for (const binding of hardware) {
    if (typeof binding.direction === 'object' && binding.direction !== null) needs.add('DIRECTION_TAG');
    if (typeof binding.stopMode === 'object' && binding.stopMode !== null) needs.add('STOP_TAG');
    if (['potentiometer', 'lightSensor', 'lineTracker'].includes(binding.device)) needs.add('ANALOG_INPUT');
    if (['motorPosition', 'motorSpeed'].includes(binding.device)) {
      // A reading shares its motor's port, so it makes no pair.
      needs.add('MOTOR_FEEDBACK');
      continue;
    }
    if (['distance', 'opticalBrightness', 'opticalHue', 'rotationAngle', 'rotationPosition'].includes(binding.device)) {
      // Readings of one sensor share its port without making a pair.
      needs.add('SMART_SENSOR');
      continue;
    }
    if (binding.device === 'motorZero') {
      // Like a reading, it shares the motor's port without making a pair.
      needs.add('MOTOR_ZERO');
      continue;
    }
    if (['velocityPct', 'targetPositionDeg', 'onPositionPct', 'offPositionPct'].some(key => typeof binding[key] === 'object' && binding[key] !== null)) {
      needs.add('NUMBER_TAG');
    }
    const port = `${binding.device === 'motor' ? 'smart' : 'threeWire'}:${String(binding.port)}`;
    if (ports.has(port)) needs.add('MOTOR_PAIR');
    ports.add(port);
  }
  const missing = [...used].filter(op => !supported.has(op)).concat([...needs].filter(feature => !features.has(feature)));
  if (missing.length) {
    throw new Error(`The VEX application file this page loaded is older than the editor and cannot run ${missing.join(', ')}. ` +
      'Reload the page and try again.');
  }
}
