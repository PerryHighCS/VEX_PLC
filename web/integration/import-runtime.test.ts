import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { importProgram } from '../src/ir/import';
import { runNative } from '../test-support/native';

const latch = readFileSync(new URL('../../vex/tests/fixtures/latch.vex-plc.json', import.meta.url), 'utf8');
const input = { device: 'digitalInput', port: 'A' };
const program = (output: object, extra: object = {}) => ({
  format: 'vex-plc', version: 1, name: 'Test', scanIntervalMs: 20,
  tags: [{ name: 'I', type: 'bool', role: 'input' }, { name: 'Q', type: 'bool', role: 'output' }],
  networks: [{ sourceNodeId: 1, evaluate: [['READ', 'I']], instructionSourceNodeIds: [1], write: 'Q' }],
  hardware: { I: input, Q: output }, ...extra,
});
const run = { device: 'motor', port: 1, mode: 'run', direction: 'forward', stopMode: 'coast', velocityPct: 50 };
const position = { device: 'motor', port: 1, mode: 'position', targetPositionDeg: 90, stopMode: 'coast', velocityPct: 50 };
const threeWire = { device: 'threeWireMotor', port: 'B', velocityPct: 50, direction: 'forward' };
const servo = { device: 'servo', port: 'B', onPositionPct: 100, offPositionPct: 0 };
const led = { device: 'led', port: 'B' }, digital = { device: 'digitalOutput', port: 'B' };
const good = program(led);
const twice = (json: string, field: string, again: string) => {
  expect(json).toContain(field);
  return json.replace(field, `${field},${again}`);
};

it.each<[string, string]>([
  ['the latch fixture', latch],
  ...[run, position, threeWire, servo, led, digital].map((output): [string, string] =>
    [`${output.device} ${'mode' in output ? output.mode : ''}`, JSON.stringify(program(output))]),
  // Equal keys in different objects, and text that only looks like a key, are fine.
  ['text that looks like a key', JSON.stringify(program(led, { name: '"name": {"name": \\' }))],
])('web and Brain loaders accept %s', (_name, json) => {
  expect(importProgram(json).result).toMatchObject({ ok: true });
  expect(() => runNative(json, [{}])).not.toThrow();
});

it.each<[string, string, string]>([
  ['an unknown program field', JSON.stringify({ ...good, author: 'x' }), 'unknown field author'],
  ['an unknown tag field', JSON.stringify({ ...good, tags: [{ ...good.tags[0], comment: '' }, good.tags[1]] }), 'unknown field comment'],
  ['an unknown network field', JSON.stringify({ ...good, networks: [{ ...good.networks[0], label: '' }] }), 'unknown field label'],
  ['a target on a running motor', JSON.stringify(program({ ...run, targetPositionDeg: 90 })), 'unknown field targetPositionDeg'],
  ['a direction on a positioned motor', JSON.stringify(program({ ...position, direction: 'forward' })), 'unknown field direction'],
  ['a stop mode on a 3-wire motor', JSON.stringify(program({ ...threeWire, stopMode: 'coast' })), 'unknown field stopMode'],
  ['a speed on a servo', JSON.stringify(program({ ...servo, velocityPct: 1 })), 'unknown field velocityPct'],
  ['a speed on an LED', JSON.stringify(program({ ...led, velocityPct: 1 })), 'unknown field velocityPct'],
  ['two speeds', twice(JSON.stringify(program(run)), '"velocityPct":50', '"velocityPct" : 100'), 'Duplicate field: velocityPct'],
  ['two names, one escaped', twice(JSON.stringify(good), '"name":"Test"', '"n\\u0061me":"Test"'), 'Duplicate field: name'],
  ['two mappings for a tag', twice(JSON.stringify(good), `"I":${JSON.stringify(input)}`, `"I":${JSON.stringify(input)}`), 'Duplicate field: I'],
  ['half of a surrogate pair in the name', JSON.stringify(program(led, { name: 'Test\uD800' })), 'program name is invalid'],
  ['half of a surrogate pair in a tag', JSON.stringify(program(led)).replaceAll('"Q"', '"Q\\udc00"'), 'Invalid Boolean tag'],
])('web and Brain loaders refuse %s', (_name, json, message) => {
  const { result } = importProgram(json);
  expect(result.ok ? '' : result.message).toContain(message);
  expect(() => runNative(json, [{}])).toThrow('Native evaluation failed');
});
