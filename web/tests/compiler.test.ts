import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { bindHardware, compileLadder } from '../src/compiler/compile';
const latch = () => JSON.parse(readFileSync(new URL('../../samples/motorLatch.json', import.meta.url), 'utf8'));
const compile = (data: unknown) => compileLadder(JSON.stringify(data));
type Node = { id: number; kind: string; tag?: string };
function synthetic(nodes: Node[], edges: [number, number][]) {
  return { format: 'plc.v1', language: 'ladder', programName: 'Synthetic test', program: {
    version: 4, nodes, wires: edges.map(([from, to], id) => ({ id,
      from: { nodeId: from, name: 'out' }, to: { nodeId: to, name: 'in' },
    })),
  } };
}
describe('Boolean ladder compiler', () => {
  it('refuses names with half of a surrogate pair, which the Brain cannot read', () => {
    expect(compile({ ...latch(), programName: 'Latch\uD800' })).toMatchObject({ ok: false, message: expect.stringContaining('valid text') });
    const broken = synthetic([{ id: 0, kind: 'rail' }, { id: 1, kind: 'COIL', tag: '\uDC00Q' }], [[0, 1]]);
    expect(compile(broken)).toMatchObject({ ok: false, message: 'Node 1: tag names may contain at most 128 UTF-8 bytes of valid text.' });
  });
  it('compiles real exports and preserves node sources', () => {
    const result = compile(latch());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.program).toMatchObject({ format: 'vex-plc', version: 1, scanIntervalMs: 20 });
    expect(result.program.networks[0].write).toBe('Q0');
    expect(result.program.networks[0].instructionSourceNodeIds).toHaveLength(result.program.networks[0].evaluate.length);
    expect(result.program.tags).toEqual([
      { name: 'I0', role: 'input', type: 'bool' }, { name: 'I1', role: 'input', type: 'bool' },
      { name: 'Q0', role: 'output', type: 'bool', initial: false },
    ]);
  });
  it('compiles series NO/NC contacts from a powered rail', () => {
    const result = compile(synthetic([
      { id: 0, kind: 'rail' }, { id: 1, kind: 'NO', tag: 'Start' },
      { id: 2, kind: 'NC', tag: 'Stop' }, { id: 3, kind: 'COIL', tag: 'Motor' },
    ], [[0, 1], [1, 2], [2, 3]]));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.program.networks[0].evaluate).toEqual([
      ['CONST', true], ['READ', 'Start'], ['AND'], ['READ', 'Stop'], ['NOT'], ['AND'],
    ]);
  });
  it('ORs incoming parallel branches', () => {
    const result = compile(synthetic([
      { id: 0, kind: 'rail' }, { id: 1, kind: 'NO', tag: 'I0' },
      { id: 2, kind: 'NO', tag: 'I1' }, { id: 3, kind: 'COIL', tag: 'Q0' },
    ], [[0, 1], [0, 2], [1, 3], [2, 3]]));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.program.networks[0].evaluate).toEqual([
      ['CONST', true], ['READ', 'I0'], ['AND'], ['CONST', true], ['READ', 'I1'], ['AND'], ['OR'],
    ]);
  });
  it('allows direct rail coils and shared contacts feeding separate coils', () => {
    expect(compile(synthetic([{ id: 0, kind: 'rail' }, { id: 1, kind: 'COIL', tag: 'Q0' }], [[0, 1]])).ok).toBe(true);
    const result = compile(synthetic([{ id: 0, kind: 'rail' }, { id: 1, kind: 'NO', tag: 'I0' },
      { id: 2, kind: 'COIL', tag: 'Q0' }, { id: 3, kind: 'COIL', tag: 'Q1' }], [[0, 1], [1, 2], [1, 3]]));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.program.networks).toHaveLength(2);
  });
  it('is independent of coordinates, routing, and array order', () => {
    const data = latch();
    const original = compile(data);
    data.program.nodes.reverse().forEach((node: Record<string, unknown>) => { node.x = -999; node.y = 999; });
    data.program.wires.reverse().forEach((wire: Record<string, unknown>) => { wire.routing = [{ x: 99, y: -12 }]; });
    expect(compile(data)).toEqual(original);
  });
  it.each([
    ['duplicate node', (d: ReturnType<typeof latch>) => d.program.nodes.push(d.program.nodes[0])],
    ['duplicate wire', (d: ReturnType<typeof latch>) => d.program.wires.push(d.program.wires[0])],
    ['duplicate connection', (d: ReturnType<typeof latch>) => d.program.wires.push({ ...d.program.wires[0], id: 99 })],
    ['unknown node', (d: ReturnType<typeof latch>) => { d.program.wires[0].from.nodeId = 99; }],
    ['invalid terminal', (d: ReturnType<typeof latch>) => { d.program.wires[0].to.name = 'CU'; }],
    ['coil as source', (d: ReturnType<typeof latch>) => { d.program.wires[0].from.nodeId = 36189; }],
    ['rail as destination', (d: ReturnType<typeof latch>) => { d.program.wires[0].to.nodeId = 36188; }],
    ['cycle', (d: ReturnType<typeof latch>) => d.program.wires.push({ id: 99, from: { nodeId: 36191, name: 'out' }, to: { nodeId: 36190, name: 'in' } })],
    ['multiple writers', (d: ReturnType<typeof latch>) => d.program.nodes.push({ id: 99, kind: 'COIL', tag: 'Q0' })],
    ['disconnected', (d: ReturnType<typeof latch>) => { d.program.wires = []; }],
    ['multiple rails', (d: ReturnType<typeof latch>) => d.program.nodes.push({ id: 99, kind: 'rail' })],
    ['no coils', (d: ReturnType<typeof latch>) => { d.program.nodes = [d.program.nodes[0]]; }],
    ['malformed wire', (d: ReturnType<typeof latch>) => { d.program.wires[0] = {}; }],
    ['tag whitespace', (d: ReturnType<typeof latch>) => { d.program.nodes[1].tag = ' Q0'; }],
    ['tagged rail', (d: ReturnType<typeof latch>) => { d.program.nodes[0].tag = 42; }],
  ])('rejects %s', (_name, mutate) => {
    const data = latch(); mutate(data); expect(compile(data).ok).toBe(false);
  });
  it('rejects a powered branch that never reaches a coil', () => {
    const data = latch();
    data.program.nodes.push({ id: 99, kind: 'NO', tag: 'I2' });
    data.program.wires.push({ id: 99, from: { nodeId: 36188, name: 'out' }, to: { nodeId: 99, name: 'in' } });
    expect(compile(data)).toMatchObject({ ok: false, message: expect.stringContaining('Node 99') });
  });
  it('bounds expression expansion in a shared DAG', () => {
    const nodes: Node[] = [{ id: 0, kind: 'rail' }];
    const edges: [number, number][] = [];
    let previous = [0];
    for (let i = 0; i < 15; ++i) {
      const next = [i * 2 + 1, i * 2 + 2];
      for (const id of next) { nodes.push({ id, kind: 'NO', tag: 'I0' }); for (const from of previous) edges.push([from, id]); }
      previous = next;
    }
    nodes.push({ id: 99, kind: 'COIL', tag: 'Q0' });
    previous.forEach(from => edges.push([from, 99]));
    expect(compile(synthetic(nodes, edges))).toMatchObject({ ok: false, message: expect.stringContaining('instruction limit') });
  });
  it('bounds stack depth', () => {
    const nodes: Node[] = [{ id: 0, kind: 'rail' }];
    const edges: [number, number][] = [];
    for (let id = 1; id <= 130; ++id) {
      nodes.push({ id, kind: 'NO', tag: 'I0' }); edges.push([0, id]);
      if (id > 1) edges.push([id - 1, id]);
    }
    nodes.push({ id: 131, kind: 'COIL', tag: 'Q0' }); edges.push([130, 131]);
    expect(compile(synthetic(nodes, edges))).toMatchObject({ ok: false, message: expect.stringContaining('stack depth') });
  });
  it('bounds UTF-8 names before expanding expressions', () => {
    const data = latch(); data.program.nodes[1].tag = 'x'.repeat(129);
    expect(compile(data)).toMatchObject({ ok: false, message: expect.stringContaining('128 UTF-8 bytes') });
    data.program.nodes[1].tag = 'Q0'; data.programName = '🚀'.repeat(33);
    expect(compile(data).ok).toBe(false);
  });
  it('bounds the final serialized file including hardware', () => {
    const result = compile(latch());
    if (!result.ok) throw new Error(result.message);
    expect(bindHardware(result.program, {}).ok).toBe(true);
    expect(bindHardware({ ...result.program, name: 'x'.repeat(1_048_576) }, {})).toMatchObject({ ok: false });
  });
});
