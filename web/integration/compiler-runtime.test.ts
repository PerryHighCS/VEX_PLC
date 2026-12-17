import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { bindHardware, compileLadder } from '../src/compiler/compile';
import { createAssignments, validateAssignments } from '../src/hardware/assignments';
import type { AssignmentDraft } from '../src/hardware/types';
import { runNative, latchScans, latchOutputs } from '../test-support/native';

function programFor(output: Partial<AssignmentDraft>) {
  const compiled = compileLadder(readFileSync(new URL('../../samples/motorLatch.json', import.meta.url), 'utf8'));
  if (!compiled.ok) throw new Error(compiled.message);
  const assignments = createAssignments(compiled.summary.hardwareTags);
  assignments.I0.port = 'A'; assignments.I1.port = 'B';
  assignments.Q0 = { ...assignments.Q0, ...output };
  const bindings = validateAssignments(compiled.summary.hardwareTags, assignments);
  if (!bindings.ok) throw new Error('Invalid test hardware assignments.');
  const bound = bindHardware(compiled.program, bindings.hardware);
  if (!bound.ok) throw new Error(bound.message);
  return bound.program;
}

const devices: [string, Partial<AssignmentDraft>][] = [
  ['VEX LED', { device: 'led', port: 'H' }],
  ['digital output', { device: 'digitalOutput', port: 'H' }],
  ['MC29 reverse', { device: 'threeWireMotor', port: 'H', velocityPct: '100', direction: 'reverse' }],
  ['MC29 stopped', { device: 'threeWireMotor', port: 'H', velocityPct: '0' }],
  ['servo endpoints', { device: 'servo', port: 'H', onPositionPct: '100', offPositionPct: '0' }],
  ['servo fractions', { device: 'servo', port: 'H', onPositionPct: '25.5', offPositionPct: '75.5' }],
  ['Smart Motor coast', { device: 'motor', port: '21', velocityPct: '0', stopMode: 'coast' }],
  ['Smart Motor brake', { device: 'motor', port: '1', velocityPct: '100', direction: 'reverse', stopMode: 'brake' }],
  ['Smart Motor hold', { device: 'motor', port: '1', stopMode: 'hold' }],
  ['position negative', { device: 'motor', port: '21', mode: 'position', targetPositionDeg: '-360.5', stopMode: 'hold' }],
  ['position zero', { device: 'motor', port: '1', mode: 'position', targetPositionDeg: '0', stopMode: 'brake' }],
];
it.each(devices)('loads actual compiler/mapping JSON through C++ for %s', (_name, settings) => {
  const program = programFor(settings);
  expect(runNative(`${JSON.stringify(program, null, 2)}\n`, latchScans).map(scan => scan.Q0)).toEqual(latchOutputs);
});

it('rejects a tampered downloaded binding in C++', () => {
  const program = programFor({ device: 'digitalOutput', port: 'H' });
  program.hardware.I0.port = 'B';
  expect(() => runNative(program, latchScans)).toThrow('port is assigned more than once');
});
it('rejects duplicate JSON fields instead of silently replacing them', () => {
  const program = programFor({ device: 'digitalOutput', port: 'H' });
  const bytes = `{"version":1,${JSON.stringify(program).slice(1)}`;
  expect(() => runNative(bytes, latchScans)).toThrow('Duplicate JSON object key');
});
it('resolves and rejects undeclared instruction tags in C++, not JavaScript', () => {
  const program = programFor({ device: 'digitalOutput', port: 'H' });
  program.networks[0].evaluate[0] = ['READ', 'missing'];
  expect(() => runNative(program, latchScans)).toThrow('READ: undeclared tag');
});
