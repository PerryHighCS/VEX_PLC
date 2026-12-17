import { describe, expect, it } from 'vitest';
import { openProject, saveProject } from '../src/project/file';
import { projectLimits, type Element } from '../src/project/types';
import { branch, latchProject, leaf, project } from '../test-support/project';

const rejected = (value: unknown) => {
  const result = openProject(typeof value === 'string' ? value : JSON.stringify(value));
  if (result.ok) throw new Error('Expected the project to be refused.');
  return result.message;
};
// Loosely typed so tests can break the file.
const changed = (edit: (data: any) => void) => {
  const data = JSON.parse(saveProject(latchProject()));
  edit(data);
  return data;
};

describe('project files', () => {
  it('saves and opens the same project, byte for byte', () => {
    const original = latchProject();
    original.rungs[0].comment = 'Démarrage — motor latch';
    original.hardware.Q0 = { ...original.hardware.Q0, device: 'led', port: 'H' };
    const text = saveProject(original);
    const opened = openProject(text);
    expect(opened).toEqual({ ok: true, project: original });
    if (opened.ok) expect(saveProject(opened.project)).toBe(text);
  });
  it('keeps unfinished work', () => {
    const draft = project([[leaf('no', 1, ''), branch([], [])], []], ['I0', 'Q0']);
    draft.hardware.Q0 = { ...draft.hardware.Q0, device: 'motor', velocityPct: 'abc' };
    expect(openProject(saveProject(draft))).toEqual({ ok: true, project: draft });
  });
  it('supplies default settings for a physical tag without any', () => {
    const opened = openProject(JSON.stringify(changed(data => { delete data.hardware.I1; })));
    expect(opened).toEqual({ ok: true, project: latchProject() });
  });
  it('handles tag names that match object properties', () => {
    const odd = project([[leaf('coil', 1, '__proto__')]], ['__proto__', 'Iconstructor']);
    expect(openProject(saveProject(odd))).toEqual({ ok: true, project: odd });
  });
  it.each([
    ['syntax', '{', 'not valid JSON'],
    ['a MakersDeck export', { format: 'plc.v1' }, 'Expected a VEX PLC ladder project'],
    ['a repeated field', '{"format":"vex-plc-project","version":1,"version":1}', 'Duplicate field: version'],
    ['a newer version', changed(d => { d.version = 2; }), 'newer version'],
    ['an unknown field', changed(d => { d.rungs[0].label = 'x'; }), 'unknown field label'],
    ['a missing field', changed(d => { delete d.tags; }), 'missing tags'],
    ['a blank name', changed(d => { d.name = ' '; }), 'project name'],
    ['duplicate tags', changed(d => { d.tags.push(d.tags[0]); }), 'Duplicate tag: I0'],
    ['an unknown role', changed(d => { d.tags[0].role = 'sensor'; }), 'invalid role'],
    ['an unsupported element', changed(d => { d.rungs[0].elements[1].type = 'ton'; }), 'unsupported element ton'],
    ['an unknown element tag', changed(d => { d.rungs[0].elements[1].tag = 'X9'; }), 'Element 3: unknown tag'],
    ['duplicate IDs', changed(d => { d.rungs[0].elements[1].id = 4; }), 'Duplicate element ID: 4'],
    ['a rung ID reused by an element', changed(d => { d.rungs[0].id = 4; }), 'Duplicate element ID: 4'],
    ['a fractional ID', changed(d => { d.rungs[0].id = 1.5; }), 'positive integers'],
    ['a one-path branch', changed(d => { d.rungs[0].elements[0].paths.pop(); }), 'a branch needs 2'],
    ['an oversized comment', changed(d => { d.rungs[0].comment = 'x'.repeat(projectLimits.commentBytes + 1); }), 'invalid comment'],
    ['settings for an unknown tag', changed(d => { d.hardware.X9 = d.hardware.Q0; }), 'unknown or internal tag: X9'],
    ['an unknown device', changed(d => { d.hardware.Q0.device = 'laser'; }), 'invalid device'],
    ['a numeric setting', changed(d => { d.hardware.Q0.velocityPct = 50; }), 'invalid velocityPct'],
  ])('refuses %s', (_label, value, message) => expect(rejected(value)).toContain(message));
  it('bounds size, element count, and nesting', () => {
    expect(rejected(' '.repeat(projectLimits.bytes + 1))).toContain('1 MiB');
    const many = Array.from({ length: projectLimits.elements + 1 }, (_, id) => leaf('no', id + 5000, 'I0'));
    expect(rejected(project([many], ['I0']))).toContain('too many ladder elements');
    let nested: Element[] = [];
    for (let i = 0; i <= projectLimits.branchDepth; ++i) nested = [branch(nested, [])];
    expect(rejected(project([nested], []))).toContain('nested too deeply');
  });
});
