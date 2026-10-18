import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { compileLadder } from '../src/compiler/compile';
import { runNative, latchScans, latchOutputs } from '../test-support/native';

it('executes compiler-generated latch instructions in the real C++ core', () => {
  const result = compileLadder(readFileSync(new URL('../../samples/motorLatch.json', import.meta.url), 'utf8'));
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.message);
  expect(runNative(result.program, latchScans).map(scan => scan.Q0)).toEqual(latchOutputs);
});
