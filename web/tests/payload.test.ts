import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { extractV5Payload, packageV5, readV5File } from '../src/packaging/v5';
import { saveProject } from '../src/project/file';
import { latchProject } from '../test-support/project';

const file = readFileSync(new URL('../public/vex/plc-template.bin', import.meta.url));
const template = Uint8Array.from(file).buffer;
const capacity = 1_048_576;
const program = (version: number, size = 0) => {
  const json = JSON.stringify({ format: 'vex-plc', version, name: 'é' });
  return json + ' '.repeat(Math.max(0, size - Buffer.byteLength(json)));
};

/** The layout written before projects were stored, as found in slots uploaded by earlier pages. */
function legacyBinary(json: string) {
  const marker = Buffer.from('xxxVEXPLC_PAYLOAD_V1');
  const bytes = Buffer.alloc(marker.length + 8 + capacity);
  marker.copy(bytes);
  bytes.writeUInt32LE(capacity, marker.length);
  bytes.writeUInt32LE(Buffer.byteLength(json), marker.length + 4);
  bytes.write(json, marker.length + 8);
  return bytes;
}

test('stores a program and its project side by side', () => {
  const project = saveProject(latchProject());
  const binary = packageV5(template, program(2), project);
  expect(binary.byteLength).toBe(template.byteLength);
  expect(extractV5Payload(new Uint8Array(binary))).toEqual({ program: program(2), project });
  // Repackaging without a project must not leave the old one behind.
  const replaced = packageV5(binary, program(1));
  expect(extractV5Payload(new Uint8Array(replaced))).toEqual({ program: program(1), project: null });
  expect(Buffer.from(replaced).includes('vex-plc-project')).toBe(false);
});
test('the checked-in template holds only its bench program', () => {
  expect(extractV5Payload(file).project).toBeNull();
});
test('limits the combined size', () => {
  const project = ' '.repeat(100);
  const exact = packageV5(template, program(2, capacity - 100), project);
  expect(extractV5Payload(new Uint8Array(exact)).project).toBe(project);
  expect(() => packageV5(template, program(2, capacity - 99), project)).toThrow('1 MiB together');
  expect(() => packageV5(template, program(1, capacity + 1))).toThrow('must fit within 1 MiB');
  expect(() => packageV5(template, '')).toThrow('must fit within 1 MiB');
});
test('reads slots written before projects were stored, but never packages into one', () => {
  const legacy = legacyBinary(program(1));
  expect(extractV5Payload(legacy)).toEqual({ program: program(1), project: null });
  expect(() => packageV5(Uint8Array.from(legacy).buffer, program(1))).toThrow('out of date');
});
test('refuses unknown programs, absent slots, and duplicate slots', () => {
  expect(() => extractV5Payload(legacyBinary(program(3)))).toThrow('supported VEX PLC program');
  expect(() => extractV5Payload(new Uint8Array(64))).toThrow('no VEX PLC program slot');
  expect(() => extractV5Payload(Buffer.concat([legacyBinary(program(1)), file]))).toThrow('multiple program slots');
});

test('reads a downloaded binary file, and refuses an oversized one', async () => {
  const project = saveProject(latchProject());
  const binary = packageV5(template, program(2), project);
  await expect(readV5File(new File([binary], 'latch.bin'))).resolves.toEqual({ program: program(2), project });
  await expect(readV5File(new File([new Uint8Array(2 * capacity + 1)], 'big.bin'))).rejects.toThrow('too large');
});
