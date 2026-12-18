import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Program } from '../src/ir/types';

// Send unchanged JSON to the production C++ loader; only scan inputs use a test transport. Each scan's result has
// Boolean tags as true or false and integer tags as numbers.
export function runNative(program: Program | string, scans: Record<string, boolean>[]): Record<string, boolean | number>[] {
  const binary = process.platform === 'win32' ? 'plc_contract_runner.exe' : 'plc_contract_runner';
  const paths = [`../../build/runtime/${binary}`, `../../build/runtime/Debug/${binary}`]
    .map(path => fileURLToPath(new URL(path, import.meta.url)));
  const executable = paths.find(existsSync);
  if (!executable) throw new Error('Native contract runner missing. Run npm run build:runtime first.');
  const bytes = typeof program === 'string' ? program : JSON.stringify(program);
  // These names only label scan I/O. Program roles, opcodes, sources, and bindings
  // are parsed and resolved by the C++ loader, not by this helper.
  const metadata = (typeof program === 'string' ? JSON.parse(program) : program) as Program;
  const rows = [String(Buffer.byteLength(bytes, 'utf8')), bytes, String(scans.length)];
  scans.forEach((inputs, step) => rows.push(`${step * 20} ${metadata.tags.map(tag => Object.hasOwn(inputs, tag.name) && inputs[tag.name] ? 1 : 0).join(' ')}`));
  // Up to 256 tags of 12 characters each for 1,000 scans: about 3 MB, above Node's 1 MiB default.
  const result = spawnSync(executable, [], { input: `${rows.join('\n')}\n`, encoding: 'utf8', timeout: 10_000, maxBuffer: 16 * 1024 * 1024 });
  if (result.error || result.status !== 0) throw new Error(`Native evaluation failed: ${result.error?.message ?? result.stderr}`);
  const lines = result.stdout.trim() ? result.stdout.trim().split('\n') : [];
  if (lines.length !== scans.length) throw new Error('Invalid native scan count.');
  return lines.map(row => {
    const values = row.trim().split(/\s+/);
    const valid = (value: string, i: number) => metadata.tags[i].type === 'int' ? /^-?\d+$/.test(value) : value === '0' || value === '1';
    if (values.length !== metadata.tags.length || !values.every(valid)) throw new Error('Invalid native response.');
    return Object.fromEntries(metadata.tags.map((tag, i) => [tag.name, tag.type === 'int' ? Number(values[i]) : values[i] === '1']));
  });
}

export const latchScans = [
  { I0: false, I1: false }, { I0: true, I1: false }, { I0: false, I1: false },
  { I0: false, I1: true }, { I0: false, I1: false }, { I0: true, I1: false },
  { I0: true, I1: true },
];
export const latchOutputs = [false, true, true, false, false, true, false];
