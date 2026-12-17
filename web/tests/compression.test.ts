import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { expect, test } from 'vitest';
import { compressV5Binary } from '../src/packaging/compression';
import { extractV5Program, packageV5 } from '../src/packaging/v5';

test('compresses the packaged V5 application and preserves its exact bytes', async () => {
  const file = readFileSync(new URL('../public/vex/plc-template.bin', import.meta.url));
  const template = Uint8Array.from(file).buffer;
  const json = extractV5Program(file);
  const binary = packageV5(template, json);
  const compressed = await compressV5Binary(binary);
  expect(compressed.length).toBeLessThan(binary.byteLength / 10);
  expect(gunzipSync(compressed)).toEqual(Buffer.from(binary));
});
