import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Program } from '../src/ir/types';

// Resolve names and transport instructions; all PLC evaluation happens in C++.
export function runNative(program: Pick<Program, 'version' | 'tags' | 'networks'>, scans: Record<string, boolean>[]) {
  const binary = process.platform === 'win32' ? 'plc_contract_runner.exe' : 'plc_contract_runner';
  const paths = [`../../build/runtime/${binary}`, `../../build/runtime/Debug/${binary}`]
    .map(path => fileURLToPath(new URL(path, import.meta.url)));
  const executable = paths.find(existsSync);
  if (!executable) throw new Error('Native contract runner missing. Run npm run build:runtime first.');
  const index = (name: string) => {
    const value = program.tags.findIndex(tag => tag.name === name);
    if (value < 0) throw new Error(`Undeclared tag: ${name}`);
    return value;
  };
  const roles = { input: 0, output: 1, internal: 2 };
  const opcodes = { READ: 0, CONST: 1, NOT: 2, AND: 3, OR: 4 };
  const rows = [`${program.version} ${program.tags.length} ${program.networks.length}`,
    program.tags.map(tag => roles[tag.role]).join(' ')];
  for (const network of program.networks) {
    if (network.evaluate.length !== network.instructionSourceNodeIds.length) throw new Error('Missing instruction source references.');
    rows.push(`${index(network.write)} ${network.sourceNodeId} ${network.evaluate.length}`);
    network.evaluate.forEach((instruction, position) => {
      const opcode = opcodes[instruction[0]];
      if (opcode === undefined) throw new Error('Unknown opcode.');
      const operand = instruction[0] === 'READ' ? index(instruction[1]) : instruction[0] === 'CONST' ? Number(instruction[1]) : 0;
      rows.push(`${opcode} ${operand} ${network.instructionSourceNodeIds[position]}`);
    });
  }
  rows.push(String(scans.length));
  scans.forEach((inputs, step) => rows.push(`${step * 20} ${program.tags.map(tag => inputs[tag.name] ? 1 : 0).join(' ')}`));
  const result = spawnSync(executable, [], { input: `${rows.join('\n')}\n`, encoding: 'utf8', timeout: 10_000 });
  if (result.error || result.status !== 0) throw new Error(`Native evaluation failed: ${result.error?.message ?? result.stderr}`);
  return result.stdout.trim().split('\n').map(row => {
    const values = row.trim().split(/\s+/).map(value => value === '1');
    if (values.length !== program.tags.length) throw new Error('Invalid native response.');
    return Object.fromEntries(program.tags.map((tag, i) => [tag.name, values[i]]));
  });
}

export const latchScans = [
  { I0: false, I1: false }, { I0: true, I1: false }, { I0: false, I1: false },
  { I0: false, I1: true }, { I0: false, I1: false }, { I0: true, I1: false },
  { I0: true, I1: true },
];
export const latchOutputs = [false, true, true, false, false, true, false];
