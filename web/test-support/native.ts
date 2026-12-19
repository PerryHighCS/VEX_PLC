import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Program } from '../src/ir/types';

/** A timer's or counter's value and done bit, after a scan. */
export interface BlockState { value: number; done: boolean }
// Send unchanged JSON to the production C++ loader; only scan inputs use a test transport. Each scan's result has
// Boolean tags as true or false, integer tags as numbers, and timers and counters as their value and done bit.
// Scans are 20 ms apart, unless times gives each scan's timestamp in milliseconds.
// An integer input (an analog sensor) takes a number; a Boolean input true or false. Inputs left out are 0 or false.
export function runNative(program: Program | string, scans: Record<string, boolean | number>[], times?: number[]): Record<string, boolean | number | BlockState>[] {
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
  const input = (inputs: Record<string, boolean | number>, tag: Program['tags'][number]) => {
    const value = Object.hasOwn(inputs, tag.name) ? inputs[tag.name] : 0;
    return tag.type === 'int' ? Math.trunc(Number(value)) : value ? 1 : 0;
  };
  scans.forEach((inputs, step) => rows.push(`${times?.[step] ?? step * 20} ${metadata.tags.map(tag => input(inputs, tag)).join(' ')}`));
  // Up to 256 tags of 12 characters each for 1,000 scans: about 3 MB, above Node's 1 MiB default.
  const result = spawnSync(executable, [], { input: `${rows.join('\n')}\n`, encoding: 'utf8', timeout: 10_000, maxBuffer: 16 * 1024 * 1024 });
  if (result.error || result.status !== 0) throw new Error(`Native evaluation failed: ${result.error?.message ?? result.stderr}`);
  const lines = result.stdout.trim() ? result.stdout.trim().split('\n') : [];
  if (lines.length !== scans.length) throw new Error('Invalid native scan count.');
  return lines.map(row => {
    const values = row.trim().split(/\s+/);
    const valid = (value: string, i: number) => {
      const { type } = metadata.tags[i];
      return type === 'int' ? /^-?\d+$/.test(value) : type === 'bool' ? value === '0' || value === '1' : /^-?\d+:[01]$/.test(value);
    };
    if (values.length !== metadata.tags.length || !values.every(valid)) throw new Error('Invalid native response.');
    return Object.fromEntries(metadata.tags.map((tag, i) => {
      if (tag.type === 'int') return [tag.name, Number(values[i])];
      if (tag.type === 'bool') return [tag.name, values[i] === '1'];
      const [value, done] = values[i].split(':');
      return [tag.name, { value: Number(value), done: done === '1' }];
    }));
  });
}

export const latchScans = [
  { I0: false, I1: false }, { I0: true, I1: false }, { I0: false, I1: false },
  { I0: false, I1: true }, { I0: false, I1: false }, { I0: true, I1: false },
  { I0: true, I1: true },
];
export const latchOutputs = [false, true, true, false, false, true, false];
