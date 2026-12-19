import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { checkTemplateSupports, extractV5Payload, packageV5, readV5File } from '../src/packaging/v5';
import { saveProject } from '../src/project/file';
import { latchProject } from '../test-support/project';

const file = readFileSync(new URL('../public/vex/plc-template.bin', import.meta.url));
const template = Uint8Array.from(file).buffer;
const capacity = 1_048_576;
const program = (version: number, size = 0) => {
  const json = JSON.stringify({ format: 'vex-plc', version, name: 'é' });
  return json + ' '.repeat(Math.max(0, size - Buffer.byteLength(json)));
};

test('stores a program and its project side by side', () => {
  const project = saveProject(latchProject());
  const binary = packageV5(template, program(2), project);
  expect(binary.byteLength).toBe(template.byteLength);
  expect(extractV5Payload(new Uint8Array(binary))).toEqual({ program: program(2), project });
  // Repackaging without a project must not leave the old one behind.
  const replaced = packageV5(binary, program(2));
  expect(extractV5Payload(new Uint8Array(replaced))).toEqual({ program: program(2), project: null });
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
  expect(() => packageV5(template, program(2, capacity + 1))).toThrow('must fit within 1 MiB');
  expect(() => packageV5(template, '')).toThrow('must fit within 1 MiB');
});
test('refuses unknown programs, absent slots, and duplicate slots', () => {
  // Only the editor's version 2 programs, which the Brain runs.
  for (const version of [1, 3]) {
    expect(() => extractV5Payload(new Uint8Array(packageV5(template, program(version))))).toThrow('supported VEX PLC program');
  }
  expect(() => extractV5Payload(new Uint8Array(64))).toThrow('no VEX PLC program slot');
  expect(() => extractV5Payload(Buffer.concat([file, file]))).toThrow('multiple program slots');
});

test('reads a downloaded binary file, and refuses an oversized one', async () => {
  const project = saveProject(latchProject());
  const binary = packageV5(template, program(2), project);
  await expect(readV5File(new File([binary], 'latch.bin'))).resolves.toEqual({ program: program(2), project });
  await expect(readV5File(new File([new Uint8Array(2 * capacity + 1)], 'big.bin'))).rejects.toThrow('too large');
});

test('refuses a program the Brain application file cannot run', () => {
  const uses = (...ops: string[]) => JSON.stringify({ networks: [{ evaluate: ops.map(op => [op]) }] });
  const all = ['READ', 'CONST', 'NOT', 'AND', 'OR', 'DUP', 'WRITE', 'SET', 'RESET', 'RISE', 'FALL', 'EQ', 'NE', 'GT', 'GE', 'LT', 'LE', 'MOVE'];
  expect(() => checkTemplateSupports(template, uses(...all))).not.toThrow();
  const older = new TextEncoder().encode('\0VEXPLC_OPCODES READ CONST NOT AND OR DUP WRITE;\0').buffer;
  expect(() => checkTemplateSupports(older, uses('READ', 'WRITE'))).not.toThrow();
  expect(() => checkTemplateSupports(older, uses('READ', 'RISE', 'SET'))).toThrow('cannot run RISE, SET. Reload the page');
  expect(() => checkTemplateSupports(new ArrayBuffer(64), uses('READ'))).toThrow('older than the editor');
});

test('refuses motor settings the Brain application file cannot run', () => {
  const motors = (...bindings: object[]) => JSON.stringify({ networks: [], hardware: Object.fromEntries(bindings.map((b, i) => [`Q${i}`, b])) });
  const forward = { device: 'motor', port: 1, mode: 'run', direction: 'forward' };
  const reverse = { ...forward, direction: 'reverse' };
  const fromTag = { ...forward, direction: { tag: 'Dir' } };
  for (const json of [motors(forward), motors(fromTag), motors(forward, reverse)]) expect(() => checkTemplateSupports(template, json)).not.toThrow();
  const older = new TextEncoder().encode('\0VEXPLC_OPCODES READ;\0').buffer;
  expect(() => checkTemplateSupports(older, motors(forward, { ...reverse, port: 2 }))).not.toThrow();
  expect(() => checkTemplateSupports(older, motors(fromTag))).toThrow('cannot run DIRECTION_TAG');
  expect(() => checkTemplateSupports(older, motors(forward, reverse))).toThrow('cannot run MOTOR_PAIR');
  expect(() => checkTemplateSupports(template, motors({ ...forward, stopMode: { tag: 'Brake' } }))).not.toThrow();
  expect(() => checkTemplateSupports(older, motors({ ...forward, stopMode: { tag: 'Brake' } }))).toThrow('cannot run STOP_TAG');
  // A speed, target, or servo position from an integer tag.
  expect(() => checkTemplateSupports(template, motors({ device: 'lineTracker', port: 'A' }))).not.toThrow();
  expect(() => checkTemplateSupports(older, motors({ device: 'lineTracker', port: 'A' }))).toThrow('cannot run ANALOG_INPUT');
  // A motor's position or speed, which shares the motor's port without making a pair.
  const reading = { device: 'motorPosition', port: 1 };
  expect(() => checkTemplateSupports(template, motors(forward, reading, { ...reading, device: 'motorSpeed' }))).not.toThrow();
  expect(() => checkTemplateSupports(older, motors(forward, reading))).toThrow(/cannot run MOTOR_FEEDBACK\. /);
  // Zeroing a motor's position, which also shares its port.
  const zero = { device: 'motorZero', port: 1 };
  expect(() => checkTemplateSupports(template, motors(forward, zero, reading))).not.toThrow();
  expect(() => checkTemplateSupports(older, motors(forward, zero))).toThrow(/cannot run MOTOR_ZERO\. /);
  // Distance, Optical, and Rotation Sensors, whose readings share a sensor's port without making a pair.
  const hue = { device: 'opticalHue', port: 5, light: { tag: 'Shine' } };
  expect(() => checkTemplateSupports(template, motors(hue, { ...hue, device: 'opticalBrightness' }, { device: 'distance', port: 6 }))).not.toThrow();
  for (const device of ['distance', 'opticalBrightness', 'opticalHue', 'rotationAngle', 'rotationPosition']) {
    expect(() => checkTemplateSupports(older, motors({ device, port: 5, light: 'off' }))).toThrow(/cannot run SMART_SENSOR\. /);
  }
  for (const binding of [{ ...forward, velocityPct: { tag: 'Speed' } }, { device: 'motor', port: 1, mode: 'position', targetPositionDeg: { tag: 'Angle' } },
    { device: 'servo', port: 'A', onPositionPct: 10, offPositionPct: { tag: 'Level' } }]) {
    expect(() => checkTemplateSupports(template, motors(binding))).not.toThrow();
    expect(() => checkTemplateSupports(older, motors(binding))).toThrow('cannot run NUMBER_TAG');
  }
  expect(() => checkTemplateSupports(older, motors({ ...forward, velocityPct: 50 }))).not.toThrow();
  // An integer tag needs a Brain application that knows them, even when no instruction uses it.
  const declares = (type: string) => JSON.stringify({ tags: [{ name: 'N', type, role: 'internal' }], networks: [{ evaluate: [['READ', 'Q']] }] });
  expect(() => checkTemplateSupports(template, declares('int'))).not.toThrow();
  expect(() => checkTemplateSupports(older, declares('bool'))).not.toThrow();
  expect(() => checkTemplateSupports(older, declares('int'))).toThrow('cannot run INT_TAG');
  for (const type of ['timer', 'counter']) {
    expect(() => checkTemplateSupports(template, declares(type))).not.toThrow();
    expect(() => checkTemplateSupports(older, declares(type))).toThrow('cannot run TIMER_COUNTER');
  }
  // A Smart Port and a 3-wire port with the same name are different ports.
  expect(() => checkTemplateSupports(older, motors({ device: 'led', port: 'A' }, { device: 'button', port: 'A' }))).toThrow('MOTOR_PAIR');
});
