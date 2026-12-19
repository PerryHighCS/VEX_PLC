import { describe, expect, it } from 'vitest';
import { compileProject } from '../src/compiler/ladder';
import { tagUses } from '../src/editor/edit';
import { createAssignments } from '../src/hardware/assignments';
import { limits } from '../src/ir/types';
import type { Element, Leaf, Value } from '../src/project/types';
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
  it('keeps undrawn physical tags whose setup is finished, so the Brain shows them', () => {
    const source = project([[leaf('no', 1, 'I0'), leaf('coil', 2, 'Q0')]], ['I0', 'I9', 'Q0', 'Q9', 'M9', 'Level'], { M9: 0 });
    const tags = source.tags.map(tag => tag.name === 'Level' ? { name: 'Level', role: 'input' as const, comment: '', type: 'int' as const } : tag);
    const drafts = { ...source.hardware, ...createAssignments([{ name: 'Level', role: 'input', analog: true }]) };
    const set = (hardware: Record<string, object>) => compileProject({ ...source, tags, hardware: Object.fromEntries(Object.entries(drafts)
      .map(([name, draft]) => [name, { ...draft, ...hardware[name] }])) });
    const names = (result: ReturnType<typeof compileProject>) => result.ok ? result.program.tags.map(tag => tag.name) : result.diagnostics;
    const drawn = { I0: { port: 'A' }, Q0: { device: 'motor', port: '1' } };
    // Unfinished, as a new tag is: left out, and no port asked for.
    expect(names(set(drawn))).toEqual(['I0', 'Q0']);
    // Finished: a button, an output, and a reading go to the Brain, and still need no rung.
    const finished = set({ ...drawn, I9: { port: 'B' }, Q9: { device: 'led', port: 'H' }, Level: { device: 'potentiometer', port: 'C' } });
    expect(names(finished)).toEqual(['I0', 'I9', 'Q0', 'Q9', 'Level']);
    // The core needs a writer for every output, so a last network, from no element, holds Q9 OFF.
    expect(finished.ok && finished.program.networks.at(-1)).toEqual({ sourceNodeId: 0, evaluate: [['CONST', false], ['WRITE', 'Q9']],
      instructionSourceNodeIds: [0, 0] });
    // An unused input needs no writer, so no network is added for it.
    const button = set({ ...drawn, I9: { port: 'B' } });
    expect(names(button)).toEqual(['I0', 'I9', 'Q0']);
    expect(button.ok && button.program.networks).toHaveLength(1);
    // A setting may come from an unused tag included before it.
    expect(names(set({ ...drawn, I9: { port: 'B' }, Q9: { device: 'motor', port: '2', direction: 'tag', directionTag: 'I9' } })))
      .toEqual(['I0', 'I9', 'Q0', 'Q9']);
    expect(finished.ok && finished.hardwareTags).toEqual([{ name: 'I0', role: 'input' }, { name: 'I9', role: 'input' }, { name: 'Q0', role: 'output' },
      { name: 'Q9', role: 'output' }, { name: 'Level', role: 'input', analog: true }]);
    // One that would clash with the program, such as on a port in use, stays out.
    expect(names(set({ ...drawn, I9: { port: 'A' }, Q9: { device: 'motor', port: '1' } }))).toEqual(['I0', 'Q0']);
    // So does one whose setting comes from a tag that is not in the program.
    const speed = { device: 'motor', port: '2', velocitySource: 'tag', velocityTag: 'M9' };
    expect(names(set({ ...drawn, Q9: speed }))).toEqual(['I0', 'Q0']);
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
      { message: 'I0 is a bit. A compare needs an integer, timer, or counter tag.', sourceId: 1 });
    expect(diagnostics([[leaf('no', 1, 'I0'), valued('move', 2, 'M0', 1)]])).toContainEqual(
      { message: 'M0 is a bit. A Move coil needs an integer or counter tag.', sourceId: 2 });
    expect(diagnostics([[valued('gt', 1, 'Count', 'I1'), leaf('coil', 2, 'Q0')]])).toContainEqual(
      { message: 'I1 is a bit. The value needs an integer, timer, or counter tag, or a number.', sourceId: 1 });
  });
  it('asks for unfinished compares and Moves', () => {
    expect(diagnostics([[valued('eq', 1, '', 1), leaf('coil', 2, 'Q0')]])).toContainEqual(
      { message: 'Choose an integer, timer, or counter tag for this contact.', sourceId: 1 });
    expect(diagnostics([[leaf('no', 1, 'I0'), valued('move', 2, '', 1)]])).toContainEqual(
      { message: 'Choose an integer or counter tag for this coil.', sourceId: 2 });
    expect(diagnostics([[valued('eq', 1, 'Count', ''), leaf('coil', 2, 'Q0')]])).toContainEqual(
      { message: 'Choose an integer, timer, or counter tag for the value, or use a number.', sourceId: 1 });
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
  it('declares an integer tag that sets a speed, and refuses a bit there', () => {
    const source = project([[leaf('no', 1, 'I0'), leaf('coil', 2, 'Q0')]], ['I0', 'Q0', 'Speed', 'M0'], { Speed: 40 });
    const speed = (tag: string) => compileProject({ ...source, hardware: { ...source.hardware,
      Q0: { ...source.hardware.Q0, device: 'motor', port: '1', velocitySource: 'tag', velocityTag: tag } } });
    // No coil or MOVE sets Speed; its start value does.
    const declared = speed('Speed');
    expect(declared.ok && declared.program.tags.map(tag => tag.name)).toEqual(['I0', 'Q0', 'Speed']);
    expect(declared.ok && declared.program.tags[2]).toMatchObject({ type: 'int', role: 'internal', initial: 40 });
    const bit = speed('M0');
    expect(bit.ok ? [] : bit.diagnostics).toContainEqual({ message: 'M0 is a bit. A speed, target, or servo position needs an integer tag.' });
  });
  it('declares an analog input without a start value, and refuses = and ≠ on it, and storing into it', () => {
    const source = project([[valued('gt', 1, 'Level', 60), leaf('coil', 2, 'Q0')]], ['Q0', 'Level', 'Count'], { Count: 0 });
    const analog = { ...source, tags: source.tags.map(tag => tag.name === 'Level' ? { name: 'Level', role: 'input' as const, comment: '', type: 'int' as const } : tag) };
    const compiled = compileProject(analog);
    expect(compiled.ok && compiled.program.tags).toEqual([{ name: 'Q0', type: 'bool', role: 'output' }, { name: 'Level', type: 'int', role: 'input' }]);
    expect(compiled.ok && compiled.hardwareTags).toEqual([{ name: 'Q0', role: 'output' }, { name: 'Level', role: 'input', analog: true }]);
    const withRungs = (rungs: Element[][]) => compileProject({ ...analog, rungs: rungs.map((elements, index) => ({ id: 1000 + index, comment: '', elements })) });
    const equals = withRungs([[valued('eq', 1, 'Level', 60), leaf('coil', 2, 'Q0')]]);
    expect(equals.ok ? [] : equals.diagnostics).toContainEqual({ message: 'Level is an analog input, whose readings waver.', sourceId: 1 });
    // On the value side too.
    const unequal = withRungs([[valued('ne', 1, 'Count', 'Level'), leaf('coil', 2, 'Q0')]]);
    expect(unequal.ok ? [] : unequal.diagnostics.map(d => d.message)).toContain('Level is an analog input, whose readings waver.');
    const stored = withRungs([[valued('gt', 1, 'Level', 1), leaf('coil', 2, 'Q0')], [valued('move', 3, 'Level', 5)]]);
    expect(stored.ok ? [] : stored.diagnostics).toContainEqual({ message: 'Level is an analog input, which its sensor sets. Store into an integer tag or a counter.', sourceId: 3 });
    // Its reading can be moved into an integer tag.
    expect(withRungs([[valued('gt', 1, 'Count', 1), leaf('coil', 2, 'Q0')], [valued('move', 3, 'Count', 'Level')]]).ok).toBe(true);
  });
  it("declares the bit lighting an Optical reading that sets a motor's speed, though nothing else uses either", () => {
    const source = project([[leaf('no', 1, 'I0'), leaf('coil', 2, 'Q0')]], ['I0', 'Q0', 'Shine', 'Bright']);
    const tags = source.tags.map(tag => tag.name === 'Bright' ? { name: 'Bright', role: 'input' as const, comment: '', type: 'int' as const } :
      tag.name === 'Shine' ? { ...tag, role: 'input' as const } : tag);
    const hardware = { ...source.hardware, Q0: { ...source.hardware.Q0, device: 'motor' as const, velocitySource: 'tag' as const, velocityTag: 'Bright' },
      Bright: { ...source.hardware.Q0, device: 'opticalBrightness' as const, light: 'tag' as const, lightTag: 'Shine' } };
    const compiled = compileProject({ ...source, tags, hardware });
    expect(compiled.ok && compiled.hardwareTags.map(tag => tag.name)).toEqual(['I0', 'Q0', 'Shine', 'Bright']);
    // Each setting is one use: Q0's speed uses Bright, and Bright's light uses Shine, once each.
    expect([tagUses({ ...source, tags, hardware }).get('Bright'), tagUses({ ...source, tags, hardware }).get('Shine')]).toEqual([1, 1]);
    // The light needs a bit, even this far from the ladder.
    const counted = compileProject({ ...source, tags: tags.map(tag => tag.name === 'Shine' ? { ...tag, role: 'internal' as const, type: 'counter' as const } : tag), hardware });
    expect(counted.ok ? [] : counted.diagnostics).toContainEqual({ message: 'Shine is a counter. A direction, stop mode, or Optical light needs a bit.' });
  });
  it('refuses an integer tag as a motor direction', () => {
    const source = project([[valued('gt', 1, 'Count', 0), leaf('coil', 2, 'Q0')]], [...names, 'Count'], integers);
    const result = compileProject({ ...source, hardware: { ...source.hardware, Q0: { ...source.hardware.Q0, device: 'motor', direction: 'tag', directionTag: 'Count' } } });
    expect(result.ok ? [] : result.diagnostics).toContainEqual({ message: "Count is an integer tag. A direction, stop mode, or Optical light needs a bit." });
  });
});

describe('timers, counters, and Reset coils', () => {
  const names = ['I0', 'I1', 'Q0', 'M0', 'Count', 'Delay', 'Hits'];
  const types = { Count: 4, Delay: 'timer', Hits: 'counter' } as const;
  const compile = (rungs: Element[][], hardware = {}) => {
    const source = project(rungs, names, types);
    return compileProject({ ...source, hardware: { ...source.hardware, ...hardware } });
  };
  const diagnostics = (rungs: Element[][]) => {
    const result = compile(rungs);
    return result.ok ? [] : result.diagnostics;
  };
  const running = [[leaf('no', 1, 'I0'), valued('ton', 2, 'Delay', 1500)], [leaf('no', 3, 'I1'), valued('ctu', 4, 'Hits', 'Count')]];
  it('emits each timer and counter coil, Reset, and their declarations', () => {
    const coils = (['ton', 'tof', 'tp'] as const).map((type, i) => {
      const one = compile([[leaf('no', 1, 'I0'), valued(type, 2, 'Delay', 100 * i)], running[1]]);
      return one.ok ? one.program.networks[0].evaluate.at(-1) : null;
    });
    expect(coils).toEqual([['TON', 'Delay', 0], ['TOF', 'Delay', 100], ['TP', 'Delay', 200]]);
    const down = compile([running[0], [leaf('no', 3, 'I1'), valued('ctd', 4, 'Hits', -1)]]);
    expect(down.ok && down.program.networks[1].evaluate.at(-1)).toEqual(['CTD', 'Hits', -1]);
    const result = compile([
      ...running,
      [leaf('nc', 5, 'I1'), branch([leaf('res', 6, 'Delay')], [leaf('res', 7, 'Hits')])],
      [leaf('no', 8, 'Delay'), valued('gt', 9, 'Hits', 'Delay'), leaf('coil', 10, 'Q0')],
      [leaf('rising', 11, 'Hits'), valued('move', 12, 'Hits', 'Delay')],
    ]);
    expect(result.ok ? [] : result.diagnostics).toEqual([]);
    if (!result.ok) return;
    expect(result.program.tags.filter(tag => tag.type !== 'bool')).toEqual([
      { name: 'Count', type: 'int', role: 'internal', initial: 4 },
      { name: 'Delay', type: 'timer', role: 'internal' }, { name: 'Hits', type: 'counter', role: 'internal' },
    ]);
    expect(result.program.networks.map(network => network.evaluate)).toEqual([
      [['CONST', true], ['READ', 'I0'], ['AND'], ['TON', 'Delay', 1500]],
      [['CONST', true], ['READ', 'I1'], ['AND'], ['CTU', 'Hits', 'Count']],
      [['CONST', true], ['READ', 'I1'], ['NOT'], ['AND'], ['DUP'], ['RES', 'Delay'], ['RES', 'Hits']],
      [['CONST', true], ['READ', 'Delay'], ['AND'], ['GT', 'Hits', 'Delay'], ['AND'], ['WRITE', 'Q0']],
      [['CONST', true], ['READ', 'Hits'], ['RISE'], ['AND'], ['MOVE', 'Delay', 'Hits']],
    ]);
    expect(result.warnings).toEqual([]);
  });
  it('does not warn when a done bit or count is read above the rung that runs it', () => {
    const result = compile([
      [leaf('no', 1, 'Delay'), valued('lt', 2, 'Hits', 3), leaf('coil', 3, 'Q0')],
      ...running,
      [leaf('no', 5, 'M0'), valued('move', 6, 'Hits', 0)],
      [leaf('no', 7, 'I0'), leaf('coil', 8, 'M0')],
    ]);
    // Only the bit M0, read above its coil, warns.
    expect(result.warnings.map(warning => warning.sourceId)).toEqual([5]);
  });
  it('needs exactly one coil to run each timer and counter', () => {
    expect(diagnostics([[leaf('no', 1, 'Delay'), leaf('coil', 2, 'Q0')], running[1]])).toContainEqual(
      { message: 'No timer coil runs Delay.', sourceId: 1 });
    expect(diagnostics([running[0], [leaf('no', 3, 'I1'), leaf('res', 4, 'Hits')]])).toContainEqual(
      { message: 'No counter coil counts Hits.', sourceId: 4 });
    expect(diagnostics([...running, [leaf('no', 5, 'I1'), valued('tof', 6, 'Delay', 1)]])).toContainEqual(
      { message: 'Another timer coil already runs Delay. A timer has one timer coil.', sourceId: 6 });
    expect(diagnostics([...running, [leaf('no', 5, 'I1'), valued('ctd', 6, 'Hits', 1)]])).toContainEqual(
      { message: 'Another counter coil already counts Hits. A counter has one counter coil.', sourceId: 6 });
  });
  it('names a tag used with the wrong type', () => {
    const wrong = (rungs: Element[][], message: string, sourceId: number) => expect(diagnostics([...running, ...rungs])).toContainEqual({ message, sourceId });
    wrong([[leaf('no', 5, 'I0'), leaf('coil', 6, 'Delay')]], 'Delay is a timer. Run it with a timer coil, or reset it with a Reset coil.', 6);
    wrong([[leaf('no', 5, 'I0'), leaf('set', 6, 'Hits')]], 'Hits is a counter. Run it with a counter coil, reset it with a Reset coil, or set its count with a Move coil.', 6);
    wrong([[leaf('no', 5, 'I0'), valued('ton', 6, 'Hits', 1)]], 'Hits is a counter. A timer coil needs a timer tag.', 6);
    wrong([[leaf('no', 5, 'I0'), valued('ctu', 6, 'Count', 1)]], 'Count is an integer tag. A counter coil needs a counter tag.', 6);
    wrong([[leaf('no', 5, 'I0'), leaf('res', 6, 'Count')]], 'Count is an integer tag. A Reset coil needs a timer or counter tag.', 6);
    wrong([[leaf('no', 5, 'I0'), valued('move', 6, 'Delay', 1)]], 'Delay is a timer. A Move coil needs an integer or counter tag.', 6);
    wrong([[leaf('no', 5, 'I0'), valued('ton', 6, 'Delay', 'M0')]], 'M0 is a bit. The preset needs an integer, timer, or counter tag, or a number.', 6);
  });
  it('asks for unfinished timer, counter, and Reset coils', () => {
    expect(diagnostics([[leaf('no', 1, 'I0'), valued('ton', 2, '', 1)]])).toContainEqual({ message: 'Choose a timer tag for this coil.', sourceId: 2 });
    expect(diagnostics([[leaf('no', 1, 'I0'), valued('ctu', 2, '', 1)]])).toContainEqual({ message: 'Choose a counter tag for this coil.', sourceId: 2 });
    expect(diagnostics([[leaf('no', 1, 'I0'), leaf('res', 2, '')]])).toContainEqual({ message: 'Choose a timer or counter tag for this coil.', sourceId: 2 });
    expect(diagnostics([[leaf('no', 1, 'I0'), valued('ton', 2, 'Delay', '')]])).toContainEqual(
      { message: 'Choose an integer, timer, or counter tag for the preset, or use a number.', sourceId: 2 });
  });
  it('refuses a timer or counter as a motor direction or stop mode', () => {
    const motor = (setting: object) => ({ Q0: { ...project([], ['Q0']).hardware.Q0, device: 'motor', ...setting } });
    const direction = compile([...running, [leaf('no', 5, 'Delay'), leaf('coil', 6, 'Q0')]], motor({ direction: 'tag', directionTag: 'Delay' }));
    expect(direction.ok ? [] : direction.diagnostics).toContainEqual({ message: "Delay is a timer. A direction, stop mode, or Optical light needs a bit." });
    const stop = compile([...running, [leaf('no', 5, 'Hits'), leaf('coil', 6, 'Q0')]], motor({ stopMode: 'tag', stopTag: 'Hits' }));
    expect(stop.ok ? [] : stop.diagnostics).toContainEqual({ message: "Hits is a counter. A direction, stop mode, or Optical light needs a bit." });
  });
});

describe('math coils', () => {
  const names = ['I0', 'Q0', 'M0', 'Total', 'Limit', 'Delay', 'Hits'];
  const types = { Total: 0, Limit: 9, Delay: 'timer', Hits: 'counter' } as const;
  const compile = (rungs: Element[][]) => compileProject(project(rungs, names, types));
  const diagnostics = (rungs: Element[][]) => {
    const result = compile(rungs);
    return result.ok ? [] : result.diagnostics;
  };
  const math = (type: Leaf['type'], id: number, tag: string, value: Value, value2?: Value): Leaf =>
    value2 === undefined ? { type, id, tag, value } : { type, id, tag, value, value2 };
  const running = [[leaf('no', 90, 'I0'), valued('ton', 91, 'Delay', 100)], [leaf('no', 92, 'I0'), valued('ctu', 93, 'Hits', 3)]];
  it('emits each math coil with its values and destination', () => {
    const result = compile([
      ...running,
      [leaf('no', 1, 'I0'), branch([math('add', 2, 'Total', 'Total', 1)], [math('sub', 3, 'Total', 0, 'Limit')], [math('mul', 4, 'Total', 'Delay', -2)],
        [math('div', 5, 'Total', 'Hits', 'Limit')], [math('mod', 6, 'Hits', 'Total', 7)], [math('abs', 7, 'Total', 'Total')])],
      [valued('gt', 8, 'Total', 'Limit'), leaf('coil', 9, 'Q0')],
    ]);
    expect(result.ok ? [] : result.diagnostics).toEqual([]);
    if (!result.ok) return;
    expect(result.program.networks[2].evaluate.filter(instruction => !['CONST', 'READ', 'AND', 'DUP'].includes(instruction[0]))).toEqual([
      ['ADD', 'Total', 1, 'Total'], ['SUB', 0, 'Limit', 'Total'], ['MUL', 'Delay', -2, 'Total'], ['DIV', 'Hits', 'Limit', 'Total'],
      ['MOD', 'Total', 7, 'Hits'], ['ABS', 'Total', 'Total']]);
    expect(result.warnings).toEqual([]);
  });
  it('names tags of the wrong type and unfinished values', () => {
    const wrong = (rungs: Element[][], message: string) => expect(diagnostics([...running, ...rungs])).toContainEqual({ message, sourceId: 2 });
    wrong([[leaf('no', 1, 'I0'), math('add', 2, 'M0', 1, 1)]], 'M0 is a bit. A math coil needs an integer or counter tag.');
    wrong([[leaf('no', 1, 'I0'), math('add', 2, 'Delay', 1, 1)]], 'Delay is a timer. A math coil needs an integer or counter tag.');
    wrong([[leaf('no', 1, 'I0'), math('div', 2, 'Total', 1, 'M0')]], 'M0 is a bit. The second value needs an integer, timer, or counter tag, or a number.');
    wrong([[leaf('no', 1, 'I0'), math('sub', 2, 'Total', '', 1)]], 'Choose an integer, timer, or counter tag for the first value, or use a number.');
    wrong([[leaf('no', 1, 'I0'), math('mul', 2, 'Total', 1, 'Gone')]], 'Tag Gone does not exist.');
    wrong([[leaf('no', 1, 'I0'), math('abs', 2, 'Total', 'M0')]], 'M0 is a bit. The value needs an integer, timer, or counter tag, or a number.');
    wrong([[leaf('no', 1, 'I0'), math('add', 2, '', 1, 1)]], 'Choose an integer or counter tag for this coil.');
    expect(diagnostics([[leaf('no', 1, 'Total'), leaf('coil', 2, 'Q0')]])).toContainEqual(
      { message: 'Total is an integer tag. Test it with a compare contact, or set it with a Move coil.', sourceId: 1 });
  });
  it('emits Limit and Scale with every value, and checks their ranges', () => {
    const limit = (id: number, values: Value[]): Leaf => ({ type: 'limit', id, tag: 'Total', value: values[0], value2: values[1], value3: values[2] });
    const scale = (id: number, values: Value[]): Leaf =>
      ({ type: 'scale', id, tag: 'Total', value: values[0], value2: values[1], value3: values[2], value4: values[3], value5: values[4] });
    const result = compile([...running, [leaf('no', 1, 'I0'), branch([limit(2, ['Total', 0, 'Limit'])], [scale(3, ['Delay', 0, 'Limit', -100, 'Hits'])])]]);
    expect(result.ok ? [] : result.diagnostics).toEqual([]);
    if (!result.ok) return;
    expect(result.program.networks[2].evaluate.filter(instruction => ['LIMIT', 'SCALE'].includes(instruction[0]))).toEqual([
      ['LIMIT', 'Total', 0, 'Limit', 'Total'], ['SCALE', 'Delay', 0, 'Limit', -100, 'Hits', 'Total']]);
    const wrong = (element: Leaf, message: string) =>
      expect(diagnostics([...running, [leaf('no', 1, 'I0'), element]])).toContainEqual({ message, sourceId: element.id });
    wrong(limit(2, ['Total', 10, 0]), 'The low limit, 10, is above the high limit, 0.');
    wrong(scale(2, ['Total', 5, 5, 0, 10]), 'The input range is empty: it runs from 5 to 5. Give it two different ends.');
    wrong(scale(2, ['Total', 'Limit', 'Limit', 0, 10]), 'The input range is empty: it runs from Limit to Limit. Give it two different ends.');
    wrong(scale(2, ['Total', 0, 10, 0, 'M0']), 'M0 is a bit. The output high needs an integer, timer, or counter tag, or a number.');
    wrong(limit(2, ['Total', 0, '']), 'Choose an integer, timer, or counter tag for the high limit, or use a number.');
    // A reversed output range is allowed: it turns the scale around.
    expect(diagnostics([...running, [leaf('no', 1, 'I0'), scale(2, ['Total', 0, 10, 100, 0])]])).toEqual([]);
  });
  it('emits In range and Out of range contacts as two compares', () => {
    const range = (type: 'inrange' | 'outrange', id: number, value: Value, value2: Value): Leaf => ({ type, id, tag: 'Total', value, value2 });
    const result = compile([[range('inrange', 1, 40, 'Limit'), leaf('coil', 2, 'Q0')], [range('outrange', 3, -5, 5), leaf('coil', 4, 'M0')]]);
    expect(result.ok ? [] : result.diagnostics).toEqual([]);
    if (!result.ok) return;
    expect(result.program.networks.map(network => network.evaluate)).toEqual([
      [['CONST', true], ['GE', 'Total', 40], ['LE', 'Total', 'Limit'], ['AND'], ['AND'], ['WRITE', 'Q0']],
      [['CONST', true], ['GE', 'Total', -5], ['LE', 'Total', 5], ['AND'], ['NOT'], ['AND'], ['WRITE', 'M0']],
    ]);
    expect(diagnostics([[range('inrange', 1, 60, 40), leaf('coil', 2, 'Q0')]])).toContainEqual({ message: 'The low limit, 60, is above the high limit, 40.', sourceId: 1 });
    expect(diagnostics([[{ type: 'outrange', id: 1, tag: 'M0', value: 0, value2: 1 }, leaf('coil', 2, 'Q0')]])).toContainEqual(
      { message: 'M0 is a bit. A compare needs an integer, timer, or counter tag.', sourceId: 1 });
    // Equal limits are allowed: In range is then an equal compare.
    expect(diagnostics([[range('inrange', 1, 5, 5), leaf('coil', 2, 'Q0')]])).toEqual([]);
  });
  it('warns when a compare reads a tag before a later rung does math into it', () => {
    const result = compile([[valued('gt', 1, 'Total', 0), leaf('coil', 2, 'Q0')], [leaf('no', 3, 'I0'), math('add', 4, 'Total', 'Total', 1)]]);
    expect(result.warnings.map(warning => warning.sourceId)).toEqual([1]);
  });
});
