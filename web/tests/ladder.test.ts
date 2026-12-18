import { describe, expect, it } from 'vitest';
import { compileProject } from '../src/compiler/ladder';
import { limits } from '../src/ir/types';
import type { Element } from '../src/project/types';
import { branch, latchProject, leaf, project, valued } from '../test-support/project';

const problems = (rungs: Element[][], names: string[]) => {
  const result = compileProject(project(rungs, names));
  if (result.ok) throw new Error('Expected compilation to fail.');
  return result.diagnostics;
};

describe('compileProject', () => {
  it("declares a motor's direction tag, and needs a coil for one that is not an input", () => {
    const withDirection = (source: ReturnType<typeof project>, tag: string) =>
      ({ ...source, hardware: { ...source.hardware, Q0: { ...source.hardware.Q0, device: 'motor' as const, direction: 'tag' as const, directionTag: tag } } });
    const input = compileProject(withDirection(project([[leaf('no', 1, 'I0'), leaf('coil', 2, 'Q0')]], ['I0', 'I1', 'Q0']), 'I1'));
    expect(input.ok && input.program.tags.map(tag => tag.name)).toEqual(['I0', 'I1', 'Q0']);
    expect(input.ok && input.hardwareTags.map(tag => tag.name)).toEqual(['I0', 'I1', 'Q0']);
    const bit = compileProject(withDirection(project([[leaf('no', 1, 'I0'), leaf('coil', 2, 'Q0')]], ['I0', 'M0', 'Q0']), 'M0'));
    expect(bit.ok ? [] : bit.diagnostics).toContainEqual({ message: "No coil controls M0, which a motor's setup reads." });
    const written = compileProject(withDirection(project([[leaf('no', 1, 'I0'), leaf('coil', 2, 'Q0')], [leaf('no', 3, 'I0'), leaf('coil', 4, 'M0')]], ['I0', 'M0', 'Q0']), 'M0'));
    expect(written.ok).toBe(true);
    const stop = project([[leaf('no', 1, 'I0'), leaf('coil', 2, 'Q0')]], ['I0', 'I1', 'Q0']);
    const stopping = compileProject({ ...stop, hardware: { ...stop.hardware, Q0: { ...stop.hardware.Q0, device: 'motor', stopMode: 'tag', stopTag: 'I1' } } });
    expect(stopping.ok && stopping.program.tags.map(tag => tag.name)).toEqual(['I0', 'I1', 'Q0']);
  });
  it('asks for a new program name when it has half of a surrogate pair', () => {
    const result = compileProject({ ...latchProject(), name: 'Latch\uD800' });
    expect(result.ok ? [] : result.diagnostics).toContainEqual({ message: 'Give the program a name of 1–128 UTF-8 bytes.' });
  });
  it('emits ordered IR with element IDs as sources', () => {
    const result = compileProject(latchProject());
    expect(result).toMatchObject({ ok: true, program: {
      format: 'vex-plc', version: 2, scanIntervalMs: 20,
      tags: [{ name: 'I0', role: 'input' }, { name: 'I1', role: 'input' }, { name: 'Q0', role: 'output' }],
    } });
    if (!result.ok) return;
    const [network] = result.program.networks;
    expect(network.sourceNodeId).toBe(1000);
    expect(network.evaluate.at(-1)).toEqual(['WRITE', 'Q0']);
    expect(network.instructionSourceNodeIds).toHaveLength(network.evaluate.length);
    const read = network.evaluate.findIndex(instruction => instruction[0] === 'READ' && instruction[1] === 'I1');
    expect(network.instructionSourceNodeIds[read]).toBe(3);
  });
  it('leaves out undrawn tags and asks for ports only on physical ones', () => {
    const result = compileProject(project([
      [leaf('no', 1, 'I0'), leaf('coil', 2, 'M0')], [leaf('no', 3, 'M0'), leaf('coil', 4, 'Q0')],
    ], ['I0', 'I9', 'M0', 'Q0', 'Q9']));
    expect(result.ok && result.program.tags.map(tag => tag.name)).toEqual(['I0', 'M0', 'Q0']);
    expect(result.ok && result.hardwareTags.map(tag => tag.name)).toEqual(['I0', 'Q0']);
  });
  it.each<[string, Element[][], string, number | undefined]>([
    ['an empty program', [], 'Add a rung', undefined],
    ['a rung without a coil', [[leaf('no', 1, 'I0')]], 'Add a coil', 1000],
    ['an empty rung', [[]], 'Add a coil', 1000],
    ['an unassigned contact', [[leaf('no', 1, ''), leaf('coil', 2, 'Q0')]], 'Choose a tag for this contact', 1],
    ['an unassigned coil', [[leaf('coil', 2, '')]], 'Choose a tag for this coil', 2],
    ['a deleted tag', [[leaf('no', 1, 'I8'), leaf('coil', 2, 'Q0')]], 'I8 does not exist', 1],
    ['a coil on an input', [[leaf('coil', 2, 'I0')]], 'I0 is an input', 2],
    ['two coils on one tag', [[leaf('coil', 1, 'Q0')], [leaf('coil', 2, 'Q0')]], 'Another coil already controls Q0', 2],
    ['a contact after a coil', [[leaf('coil', 1, 'Q0'), leaf('no', 2, 'I0')]], 'Nothing can follow a coil', 1],
    ['an element after coil branches', [[branch([leaf('coil', 1, 'Q0')], [leaf('coil', 2, 'M0')]), leaf('no', 3, 'I0')]], 'Nothing can follow a coil', 1000],
    ['an empty parallel path', [[branch([leaf('no', 1, 'I0')], []), leaf('coil', 2, 'Q0')]], 'empty branch', 1000],
    ['a coil branch path without a coil', [[branch([leaf('coil', 1, 'Q0')], [leaf('no', 2, 'I0')])]], 'End this branch with a coil', 1000],
    ['a bit nothing controls', [[leaf('no', 1, 'M0'), leaf('coil', 2, 'Q0')]], 'No coil controls M0', 1],
    ['a set coil on an input', [[leaf('set', 2, 'I0')]], 'I0 is an input', 2],
    ['a coil after a set coil', [[leaf('set', 1, 'Q0')], [leaf('coil', 2, 'Q0')]], 'Q0 has both a coil and set or reset coils', 2],
    ['a reset coil after a coil', [[leaf('coil', 1, 'Q0')], [leaf('reset', 2, 'Q0')]], 'Q0 has both a coil and set or reset coils', 2],
    ['an unassigned edge contact', [[leaf('rising', 1, ''), leaf('coil', 2, 'Q0')]], 'Choose a tag for this contact', 1],
    ['an unassigned reset coil', [[leaf('reset', 2, '')]], 'Choose a tag for this coil', 2],
    ['a contact after a set coil', [[leaf('set', 1, 'Q0'), leaf('falling', 2, 'I0')]], 'Nothing can follow a coil', 1],
  ])('explains %s', (_label, rungs, message, sourceId) => {
    const found = problems(rungs, ['I0', 'M0', 'Q0']);
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain(message);
    expect(found[0].sourceId).toBe(sourceId);
  });
  it('emits edges and set and reset coils, which may share a tag', () => {
    const result = compileProject(project([
      [leaf('rising', 1, 'I0'), leaf('set', 2, 'Q0')],
      [leaf('falling', 3, 'I0'), branch([leaf('reset', 4, 'Q0')], [leaf('set', 5, 'M0')])],
      [leaf('no', 6, 'M0'), leaf('reset', 7, 'Q0')],
    ], ['I0', 'M0', 'Q0']));
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    expect(result.program.networks.map(network => network.evaluate)).toEqual([
      [['CONST', true], ['READ', 'I0'], ['RISE'], ['AND'], ['SET', 'Q0']],
      [['CONST', true], ['READ', 'I0'], ['FALL'], ['AND'], ['DUP'], ['RESET', 'Q0'], ['SET', 'M0']],
      [['CONST', true], ['READ', 'M0'], ['AND'], ['RESET', 'Q0']],
    ]);
    expect(result.program.networks[0].instructionSourceNodeIds).toEqual([1000, 1, 1, 1, 2]);
  });
  it('warns, without blocking, when a contact reads a bit that only a later rung sets', () => {
    const warnings = (rungs: Element[][]) => {
      const result = compileProject(project(rungs, ['I0', 'M0', 'Q0']));
      expect(result.ok).toBe(true);
      return result.warnings.map(({ message, sourceId }) => [sourceId, message]);
    };
    // M0 is read in rung 1 but set in rung 2, so rung 1 sees the last scan's value.
    expect(warnings([[leaf('no', 1, 'M0'), leaf('coil', 2, 'Q0')], [leaf('no', 3, 'I0'), leaf('coil', 4, 'M0')]])).toEqual([[1,
      'M0 is read here before rung 2 sets it, so it sees the value from the scan before. To use this scan\'s value, move the rung that sets M0 above this one.']]);
    // An edge contact counts too, and a later set coil does not help when no coil comes first.
    expect(warnings([[leaf('rising', 1, 'M0'), leaf('coil', 2, 'Q0')], [leaf('no', 3, 'I0'), leaf('set', 4, 'M0')],
      [leaf('no', 5, 'I0'), leaf('reset', 6, 'M0')]]).map(([id]) => id)).toEqual([1]);
    // A seal-in on its own rung, a bit set in an earlier rung, and an input are fine.
    expect(warnings([[branch([leaf('no', 1, 'I0')], [leaf('no', 2, 'Q0')]), leaf('coil', 3, 'Q0')]])).toEqual([]);
    expect(warnings([[leaf('no', 1, 'I0'), leaf('coil', 2, 'M0')], [leaf('no', 3, 'M0'), leaf('coil', 4, 'Q0')]])).toEqual([]);
    expect(warnings([[leaf('no', 1, 'I0'), leaf('set', 2, 'M0')], [leaf('nc', 3, 'M0'), leaf('coil', 4, 'Q0')], [leaf('no', 5, 'I0'), leaf('reset', 6, 'M0')]])).toEqual([]);
    // Warnings come with errors too, so both can show.
    const both = compileProject(project([[leaf('no', 1, 'M0'), leaf('coil', 2, '')], [leaf('no', 3, 'I0'), leaf('coil', 4, 'M0')]], ['I0', 'M0', 'Q0']));
    expect(both.ok).toBe(false);
    expect(both.warnings.map(warning => warning.sourceId)).toEqual([1]);
  });
  it('accepts a tag that is only ever set', () => {
    expect(compileProject(project([[leaf('no', 1, 'I0'), leaf('set', 2, 'M0')], [leaf('no', 3, 'M0'), leaf('coil', 4, 'Q0')]],
      ['I0', 'M0', 'Q0'])).ok).toBe(true);
  });
  it('reports every problem at once', () => {
    expect(problems([[leaf('no', 1, ''), leaf('coil', 2, '')], [leaf('no', 3, 'I0')]], ['I0']).map(d => d.sourceId)).toEqual([1, 2, 1001]);
  });
  it('finds missing tags on contacts that do not lead to a coil', () => {
    const found = (elements: Element[]) => problems([elements], ['I0', 'M0', 'Q0']).map(d => [d.message.split(' ', 3).join(' '), d.sourceId]);
    expect(found([leaf('no', 1, ''), branch([leaf('nc', 2, '')], [])])).toEqual(
      [['Add a coil', 1000], ['Choose a tag', 1], ['Choose a tag', 2], ['Add a contact', 1000]]);
    expect(found([branch([leaf('coil', 1, 'Q0')], [leaf('no', 2, '')])])).toEqual([['End this branch', 1000], ['Choose a tag', 2]]);
    expect(found([leaf('coil', 1, 'Q0'), leaf('no', 2, '')])).toEqual([['Nothing can follow', 1], ['Choose a tag', 2]]);
  });
  it('enforces the instruction and stack limits', () => {
    const contacts = Array.from({ length: limits.instructions / 2 }, (_, id) => leaf('no', id + 1, 'I0'));
    expect(problems([[...contacts, leaf('coil', 9000, 'Q0')]], ['I0', 'Q0'])[0].message).toContain('instructions');
    let nested: Element[] = [leaf('no', 1, 'I0')];
    for (let i = 0; i < limits.stackDepth; ++i) nested = [branch([leaf('no', i + 2, 'I0')], nested)];
    expect(problems([[...nested, leaf('coil', 9000, 'Q0')]], ['I0', 'Q0'])).toEqual([{ message: 'This rung is nested too deeply.', sourceId: 1000 }]);
  });
});

describe('integer tags, compares, and Move', () => {
  const names = ['I0', 'I1', 'Q0', 'M0'];
  const integers = { Count: -3, Limit: 10 };
  const compile = (rungs: Element[][]) => compileProject(project(rungs, [...names, 'Count', 'Limit'], integers));
  const diagnostics = (rungs: Element[][]) => {
    const result = compile(rungs);
    return result.ok ? [] : result.diagnostics;
  };
  it('emits compares, Move, and integer declarations with start values', () => {
    const result = compile([
      [leaf('no', 1, 'I0'), valued('move', 2, 'Count', 'Limit')],
      [valued('ge', 3, 'Count', 5), valued('ne', 4, 'Count', 'Limit'), leaf('coil', 5, 'Q0')],
      [leaf('no', 6, 'I1'), valued('move', 7, 'Count', -2147483648)],
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.program.tags).toEqual([
      { name: 'I0', type: 'bool', role: 'input' }, { name: 'I1', type: 'bool', role: 'input' }, { name: 'Q0', type: 'bool', role: 'output' },
      { name: 'Count', type: 'int', role: 'internal', initial: -3 }, { name: 'Limit', type: 'int', role: 'internal', initial: 10 },
    ]);
    expect(result.program.networks.map(network => network.evaluate)).toEqual([
      [['CONST', true], ['READ', 'I0'], ['AND'], ['MOVE', 'Limit', 'Count']],
      [['CONST', true], ['GE', 'Count', 5], ['AND'], ['NE', 'Count', 'Limit'], ['AND'], ['WRITE', 'Q0']],
      [['CONST', true], ['READ', 'I1'], ['AND'], ['MOVE', -2147483648, 'Count']],
    ]);
    expect(result.program.networks[1].instructionSourceNodeIds).toEqual([1001, 3, 3, 4, 4, 5]);
    // Each compare type has its opcode.
    const ops = (['eq', 'ne', 'gt', 'ge', 'lt', 'le'] as const).map((type, i) => {
      const one = compile([[valued(type, 10 + i, 'Count', 1), leaf('coil', 20, 'Q0')]]);
      return one.ok ? one.program.networks[0].evaluate[1][0] : null;
    });
    expect(ops).toEqual(['EQ', 'NE', 'GT', 'GE', 'LT', 'LE']);
  });
  it('lets several Moves set one tag, and an integer that nothing sets keep its start value', () => {
    expect(compile([
      [leaf('no', 1, 'I0'), valued('move', 2, 'Count', 1)],
      [leaf('no', 3, 'I1'), valued('move', 4, 'Count', 2)],
      [valued('gt', 5, 'Limit', 'Count'), leaf('coil', 6, 'Q0')],
    ]).ok).toBe(true);
  });
  it('names a tag used with the wrong type', () => {
    expect(diagnostics([[leaf('no', 1, 'Count'), leaf('coil', 2, 'Q0')]])).toContainEqual(
      { message: 'Count is an integer tag. Test it with a compare contact, or set it with a Move coil.', sourceId: 1 });
    expect(diagnostics([[leaf('no', 1, 'I0'), leaf('coil', 2, 'Count')]])).toContainEqual(
      { message: 'Count is an integer tag. Test it with a compare contact, or set it with a Move coil.', sourceId: 2 });
    expect(diagnostics([[valued('gt', 1, 'I0', 1), leaf('coil', 2, 'Q0')]])).toContainEqual(
      { message: 'I0 is a bit. A compare needs an integer tag.', sourceId: 1 });
    expect(diagnostics([[leaf('no', 1, 'I0'), valued('move', 2, 'M0', 1)]])).toContainEqual(
      { message: 'M0 is a bit. A Move coil needs an integer tag.', sourceId: 2 });
    expect(diagnostics([[valued('gt', 1, 'Count', 'I1'), leaf('coil', 2, 'Q0')]])).toContainEqual(
      { message: 'I1 is a bit. The value needs an integer tag or a number.', sourceId: 1 });
  });
  it('asks for unfinished compares and Moves', () => {
    expect(diagnostics([[valued('eq', 1, '', 1), leaf('coil', 2, 'Q0')]])).toContainEqual(
      { message: 'Choose an integer tag for this contact.', sourceId: 1 });
    expect(diagnostics([[leaf('no', 1, 'I0'), valued('move', 2, '', 1)]])).toContainEqual(
      { message: 'Choose an integer tag for this coil.', sourceId: 2 });
    expect(diagnostics([[valued('eq', 1, 'Count', ''), leaf('coil', 2, 'Q0')]])).toContainEqual(
      { message: 'Choose an integer tag for the value, or use a number.', sourceId: 1 });
    expect(diagnostics([[valued('eq', 1, 'Count', 'Gone'), leaf('coil', 2, 'Q0')]])).toContainEqual(
      { message: 'Tag Gone does not exist.', sourceId: 1 });
  });
  it('warns when a compare reads an integer before a later rung moves into it', () => {
    const result = compile([
      [valued('gt', 1, 'Count', 0), leaf('coil', 2, 'Q0')],
      [leaf('no', 3, 'I0'), valued('move', 4, 'Count', 1)],
    ]);
    expect(result.warnings.map(warning => warning.sourceId)).toEqual([1]);
  });
  it('refuses an integer tag as a motor direction', () => {
    const source = project([[valued('gt', 1, 'Count', 0), leaf('coil', 2, 'Q0')]], [...names, 'Count'], integers);
    const result = compileProject({ ...source, hardware: { ...source.hardware, Q0: { ...source.hardware.Q0, device: 'motor', direction: 'tag', directionTag: 'Count' } } });
    expect(result.ok ? [] : result.diagnostics).toContainEqual({ message: "Count is an integer tag. A motor's direction or stop mode needs a bit." });
  });
});
