import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { inspectExport } from '../src/compiler/inspect';
import { limits } from '../src/ir/types';

const sample = (name: string) => readFileSync(new URL(`../../samples/${name}`, import.meta.url), 'utf8');
describe('MakersDeck intake (not graph validation)', () => {
  it('reads the real latch export and unique tags', () => {
    const result = inspectExport(sample('motorLatch.json'));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.summary.tags).toEqual(['I0', 'I1', 'Q0']);
      expect(result.summary.hardwareTags).toEqual([
        { name: 'I0', role: 'input', label: 'Start' },
        { name: 'I1', role: 'input', label: 'Stop' },
        { name: 'Q0', role: 'output', label: 'Motor' },
      ]);
    }
  });
  it('rejects unsupported blocks with source IDs', () => {
    expect(inspectExport(sample('motorlatch-2.json'))).toMatchObject({
      ok: false, message: expect.stringMatching(/Node \d+: TON/),
    });
  });
  it('rejects FBD explicitly', () => {
    expect(inspectExport(sample('temperature-threshold.plc.json'))).toMatchObject({
      ok: false, message: expect.stringContaining('FBD'),
    });
  });
  it.each(['{', 'null', '[]', '{}'])('rejects malformed input %s', text => {
    expect(inspectExport(text).ok).toBe(false);
  });
  it('bounds import bytes and graph size', () => {
    expect(inspectExport(' '.repeat(limits.importBytes + 1)).ok).toBe(false);
    const data = JSON.parse(sample('motorLatch.json'));
    data.program.nodes = Array(limits.nodes + 1).fill(data.program.nodes[0]);
    expect(inspectExport(JSON.stringify(data)).ok).toBe(false);
  });
  it('rejects missing contact tags', () => {
    const data = JSON.parse(sample('motorLatch.json'));
    delete data.program.nodes.find((node: { kind: string }) => node.kind === 'NO').tag;
    expect(inspectExport(JSON.stringify(data)).ok).toBe(false);
  });
});
