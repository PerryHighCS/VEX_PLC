import { describe, expect, it } from 'vitest';
import { decodeUtf8 } from '../src/ir/strict';
import { openProject, saveProject } from '../src/project/file';
import { projectLimits, type Element } from '../src/project/types';
import { setDescription } from '../src/editor/edit';
import { branch, latchProject, leaf, project, valued } from '../test-support/project';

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
  it('keeps a description after the name, and leaves it out when empty, so older editors can open the file', () => {
    const plain = latchProject();
    expect(JSON.parse(saveProject(plain))).not.toHaveProperty('description');
    const described = setDescription(plain, 'Starts the conveyor');
    expect(Object.keys(JSON.parse(saveProject(described))).slice(0, 4)).toEqual(['format', 'version', 'name', 'description']);
    expect(openProject(saveProject(described))).toEqual({ ok: true, project: described });
    // Save, Open, Save gives the same bytes, and clearing it leaves the file as before.
    const opened = openProject(saveProject(described));
    expect(opened.ok && saveProject(opened.project)).toBe(saveProject(described));
    expect(saveProject(setDescription(described, ''))).toBe(saveProject(plain));
    const saved = JSON.parse(saveProject(plain));
    expect(openProject(JSON.stringify({ ...saved, description: 7 }))).toEqual({ ok: false, message: 'Project description: invalid comment.' });
    expect(openProject(JSON.stringify({ ...saved, description: 'x'.repeat(projectLimits.commentBytes + 1) })).ok).toBe(false);
  });
  it('leaves out setting tags that are not set, so older editors can open the file', () => {
    const plain = JSON.parse(saveProject(latchProject()));
    expect(Object.keys(plain.hardware.Q0)).not.toContain('directionTag');
    expect(Object.keys(plain.hardware.Q0)).not.toContain('stopTag');
    const source = latchProject();
    const tagged = { ...source, hardware: { ...source.hardware, Q0: { ...source.hardware.Q0, direction: 'tag' as const, directionTag: 'I1' } } };
    expect(JSON.parse(saveProject(tagged)).hardware.Q0).toMatchObject({ directionTag: 'I1' });
    expect(JSON.parse(saveProject(tagged)).hardware.Q0).not.toHaveProperty('stopTag');
    expect(openProject(saveProject(tagged))).toEqual({ ok: true, project: tagged });
  });
  it('saves a number setting from a tag only when one is chosen, and reads projects saved before them', () => {
    const plain = JSON.parse(saveProject(latchProject()));
    for (const key of ['velocitySource', 'velocityTag', 'targetSource', 'targetTag', 'onPositionSource', 'onPositionTag', 'offPositionSource', 'offPositionTag']) {
      expect(Object.keys(plain.hardware.Q0)).not.toContain(key);
    }
    const source = latchProject();
    const tagged = { ...source, hardware: { ...source.hardware, Q0: { ...source.hardware.Q0, velocitySource: 'tag' as const, velocityTag: 'Speed' } } };
    const saved = JSON.parse(saveProject(tagged)).hardware.Q0;
    expect(saved).toMatchObject({ velocitySource: 'tag', velocityTag: 'Speed' });
    expect(saved).not.toHaveProperty('targetSource');
    expect(openProject(saveProject(tagged))).toEqual({ ok: true, project: tagged });
    const older = openProject(JSON.stringify(plain));
    expect(older.ok && older.project.hardware.Q0).toMatchObject({ velocitySource: 'number', velocityTag: '', offPositionSource: 'number' });
    expect(openProject(JSON.stringify(changed(d => { d.hardware.Q0 = { ...d.hardware.Q0, velocitySource: 'variable' }; })))).toMatchObject({ ok: false });
  });
  it('reads an analog input: an integer input with a sensor and no start value', () => {
    const analog = changed(d => {
      d.tags.push({ name: 'Level', role: 'input', comment: 'A knob', type: 'int' });
      d.hardware.Level = { ...d.hardware.I0, device: 'potentiometer', port: 'C' };
    });
    const read = openProject(JSON.stringify(analog));
    expect(read.ok && read.project.tags.at(-1)).toEqual({ name: 'Level', role: 'input', comment: 'A knob', type: 'int' });
    expect(read.ok && read.project.hardware.Level.device).toBe('potentiometer');
    expect(read.ok && JSON.parse(saveProject(read.project))).toEqual(analog);
    const started = changed(d => { d.tags.push({ name: 'Level', role: 'input', comment: '', type: 'int', initial: 5 }); });
    expect(openProject(JSON.stringify(started))).toMatchObject({ ok: false });
    const output = changed(d => { d.tags.push({ name: 'Level', role: 'output', comment: '', type: 'int', initial: 0 }); });
    expect(openProject(JSON.stringify(output))).toMatchObject({ ok: false, message: 'Tag Level: integer tags must be internal.' });
  });
  it("reads a Smart Motor's position or speed, from a motor tag or a Smart Port", () => {
    const reading = changed(d => {
      d.tags.push({ name: 'Turned', role: 'input', comment: '', type: 'int' }, { name: 'Dial', role: 'input', comment: '', type: 'int' });
      d.hardware.Turned = { ...d.hardware.I0, device: 'motorPosition', port: '', motorTag: 'Q0' };
      d.hardware.Dial = { ...d.hardware.I0, device: 'motorSpeed', port: '7' };
      d.tags.push({ name: 'Home', role: 'output', comment: '' });
      d.hardware.Home = { ...d.hardware.I0, device: 'motorZero', port: '', motorTag: 'Q0' };
    });
    const read = openProject(JSON.stringify(reading));
    expect(read.ok && read.project.hardware.Turned).toMatchObject({ device: 'motorPosition', motorTag: 'Q0' });
    expect(read.ok && read.project.hardware.Dial).toMatchObject({ device: 'motorSpeed', port: '7', motorTag: '' });
    expect(read.ok && read.project.hardware.Home).toMatchObject({ device: 'motorZero', motorTag: 'Q0' });
    // A reading of a port, like every other setup, saves without the field.
    expect(read.ok && JSON.parse(saveProject(read.project))).toEqual(reading);
    expect(openProject(JSON.stringify(changed(d => { d.hardware.I0 = { ...d.hardware.I0, motorTag: ' Q0' }; })))).toMatchObject({ ok: false });
  });
  it('reads Smart Port sensors and an Optical light, and projects saved before the light', () => {
    const seeing = changed(d => {
      d.tags.push({ name: 'Far', role: 'input', comment: '', type: 'int' }, { name: 'Hue', role: 'input', comment: '', type: 'int' });
      d.hardware.Far = { ...d.hardware.I0, device: 'distance', port: '3' };
      d.hardware.Hue = { ...d.hardware.I0, device: 'opticalHue', port: '4', light: 'tag', lightTag: 'I1' };
    });
    const read = openProject(JSON.stringify(seeing));
    expect(read.ok && read.project.hardware.Far).toMatchObject({ device: 'distance', port: '3', light: 'off', lightTag: '' });
    expect(read.ok && read.project.hardware.Hue).toMatchObject({ device: 'opticalHue', light: 'tag', lightTag: 'I1' });
    // A light that is off, like a project saved before lights, saves without the fields.
    expect(read.ok && JSON.parse(saveProject(read.project))).toEqual(seeing);
    expect(read.ok && JSON.parse(saveProject(read.project)).hardware.Far).not.toHaveProperty('light');
    for (const device of ['opticalBrightness', 'rotationAngle', 'rotationPosition']) {
      expect(openProject(JSON.stringify(changed(d => { d.hardware.I0 = { ...d.hardware.I0, device }; })))).toMatchObject({ ok: true });
    }
    expect(rejected(changed(d => { d.hardware.I0 = { ...d.hardware.I0, light: 'dim' }; }))).toContain('light');
    expect(rejected(changed(d => { d.hardware.I0 = { ...d.hardware.I0, lightTag: ' I1' }; }))).toContain('lightTag');
  });
  it('reads motor direction tags, and projects saved before them', () => {
    const tagged = changed(d => { d.hardware.Q0 = { ...d.hardware.Q0, direction: 'tag', directionTag: 'I1' }; });
    const read = openProject(JSON.stringify(tagged));
    expect(read.ok && read.project.hardware.Q0).toMatchObject({ direction: 'tag', directionTag: 'I1' });
    const older = openProject(JSON.stringify(changed(d => { delete d.hardware.Q0.directionTag; })));
    expect(older.ok && older.project.hardware.Q0.directionTag).toBe('');
    const stopped = openProject(JSON.stringify(changed(d => { d.hardware.Q0 = { ...d.hardware.Q0, stopMode: 'tag', stopTag: 'I0' }; })));
    expect(stopped.ok && stopped.project.hardware.Q0).toMatchObject({ stopMode: 'tag', stopTag: 'I0' });
    const beforeStop = openProject(JSON.stringify(changed(d => { delete d.hardware.Q0.stopTag; })));
    expect(beforeStop.ok && beforeStop.project.hardware.Q0.stopTag).toBe('');
    expect(rejected(changed(d => { d.hardware.Q0.stopTag = 'x'.repeat(129); }))).toContain('stopTag');
    expect(rejected(changed(d => { d.hardware.Q0.directionTag = 7; }))).toContain('directionTag');
    expect(rejected(changed(d => { d.hardware.Q0.directionTag = 'x'.repeat(129); }))).toContain('directionTag');
    expect(rejected(changed(d => { d.hardware.Q0.direction = 'sideways'; }))).toContain('direction');
  });
  it('reads UTF-8 and refuses bytes that are not', () => {
    expect(decodeUtf8(new TextEncoder().encode('Démarrage 🚀'), 'f.json')).toBe('Démarrage 🚀');
    for (const bad of [[0xff], [0xc3], [0xed, 0xa0, 0x80]]) {
      expect(() => decodeUtf8(new Uint8Array([0x41, ...bad]), 'f.json')).toThrow('f.json is not valid UTF-8 text.');
    }
  });
  it('saves and opens the same project, byte for byte', () => {
    const original = latchProject();
    original.rungs[0].comment = 'Démarrage — motor latch';
    original.hardware.Q0 = { ...original.hardware.Q0, device: 'led', port: 'H' };
    const text = saveProject(original);
    const opened = openProject(text);
    expect(opened).toEqual({ ok: true, project: original });
    if (opened.ok) expect(saveProject(opened.project)).toBe(text);
  });
  it('opens every element type, and refuses one it does not know', () => {
    const latches = project([[leaf('rising', 1, 'I0'), leaf('set', 2, 'Q0')], [leaf('falling', 3, 'I0'), leaf('reset', 4, 'Q0')]], ['I0', 'Q0']);
    expect(openProject(saveProject(latches))).toEqual({ ok: true, project: latches });
    const unknown = saveProject(latches).replace('"falling"', '"pulse"');
    expect(openProject(unknown)).toEqual({ ok: false, message: 'Rung 2: unsupported element pulse.' });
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
  it('refuses names with half of a surrogate pair, which the Brain cannot read', () => {
    const broken = project([[leaf('no', 1, 'I0'), leaf('coil', 2, 'Q\uD800')]], ['I0', 'Q\uD800']);
    expect(openProject(saveProject(broken))).toEqual({ ok: false, message: 'A tag name is invalid.' });
    expect(openProject(saveProject({ ...latchProject(), name: '\uDC00Motor' }))).toEqual({ ok: false, message: 'The project name is invalid.' });
    // A whole emoji is fine.
    const emoji = { ...latchProject(), name: 'Motor 🚀' };
    expect(openProject(saveProject(emoji))).toEqual({ ok: true, project: emoji });
  });
  it('refuses a compact file that would exceed the limit once laid out', () => {
    const tags = Array.from({ length: 250 }, (_, i) => ({ name: `T${i}`, role: 'internal', comment: 'c'.repeat(2048) }));
    const rungs = Array.from({ length: 250 }, (_, i) => ({ id: i + 1, comment: 'r'.repeat(2048), elements: [] as Element[] }));
    const data = { format: 'vex-plc-project', version: 1, name: 'Big', tags, rungs, hardware: {} };
    while (new TextEncoder().encode(JSON.stringify(data)).length > projectLimits.bytes) rungs.pop();
    const opened = openProject(JSON.stringify(data));
    expect(opened.ok ? '' : opened.message).toContain('once saved by this editor');
    // Without the comments that push it over, the same file opens.
    rungs.splice(200);
    expect(openProject(JSON.stringify(data))).toMatchObject({ ok: true });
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
    ['an unsupported element', changed(d => { d.rungs[0].elements[1].type = 'timer'; }), 'unsupported element timer'],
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

describe('math coils in project files', () => {
  const math = () => project([
    [leaf('no', 1, 'I0'), branch([{ type: 'mod', id: 2, tag: 'Rest', value: 'Total', value2: -7 }], [{ type: 'abs', id: 3, tag: 'Rest', value: -2147483648 }])],
  ], ['I0', 'Rest', 'Total'], { Rest: 0, Total: 5 });
  const broken = (edit: (data: any) => void) => {
    const data = JSON.parse(saveProject(math()));
    edit(data);
    return rejected(data);
  };
  it('saves and opens math coils, with a second value for all but ABS', () => {
    const saved = JSON.parse(saveProject(math()));
    expect(saved.rungs[0].elements[1].paths).toEqual([[{ type: 'mod', id: 2, tag: 'Rest', value: 'Total', value2: -7 }],
      [{ type: 'abs', id: 3, tag: 'Rest', value: -2147483648 }]]);
    expect(openProject(saveProject(math()))).toEqual({ ok: true, project: math() });
  });
  it('refuses broken math coils', () => {
    expect(broken(data => { delete data.rungs[0].elements[1].paths[0][0].value2; })).toContain('missing value2');
    expect(broken(data => { data.rungs[0].elements[1].paths[1][0].value2 = 1; })).toContain('unknown field value2');
    expect(broken(data => { data.rungs[0].elements[1].paths[0][0].value2 = 1.5; })).toContain('the second value must be a whole number');
    expect(broken(data => { data.rungs[0].elements[1].paths[0][0].value2 = 'Gone'; })).toContain('the second value must be a whole number');
  });
});

describe('range contacts, Limit, and Scale in project files', () => {
  const scale = { type: 'scale', id: 3, tag: 'Rest', value: 'Total', value2: 0, value3: 1023, value4: -100, value5: 'Total' } as const;
  const ranged = () => project([[{ type: 'outrange', id: 1, tag: 'Total', value: -5, value2: 'Rest' },
    branch([{ type: 'limit', id: 2, tag: 'Rest', value: 'Total', value2: 0, value3: 100 }], [scale])]], ['Rest', 'Total'], { Rest: 0, Total: 5 });
  const broken = (edit: (data: any) => void) => {
    const data = JSON.parse(saveProject(ranged()));
    edit(data);
    return rejected(data);
  };
  it('saves and opens every value', () => {
    expect(JSON.parse(saveProject(ranged())).rungs[0].elements[1].paths[1]).toEqual([scale]);
    expect(openProject(saveProject(ranged()))).toEqual({ ok: true, project: ranged() });
  });
  it('refuses missing and extra values', () => {
    expect(broken(data => { delete data.rungs[0].elements[1].paths[1][0].value5; })).toContain('missing value5');
    expect(broken(data => { data.rungs[0].elements[1].paths[0][0].value4 = 1; })).toContain('unknown field value4');
    expect(broken(data => { data.rungs[0].elements[0].value3 = 1; })).toContain('unknown field value3');
    expect(broken(data => { data.rungs[0].elements[1].paths[1][0].value4 = 0.5; })).toContain('the fourth value must be a whole number');
    expect(broken(data => { data.rungs[0].elements[1].paths[0][0].value3 = 'Gone'; })).toContain('the third value must be a whole number');
  });
});

describe('timer and counter tags in project files', () => {
  const timing = () => project([
    [leaf('no', 1, 'I0'), valued('ton', 2, 'Delay', 1500)],
    [leaf('no', 3, 'Delay'), valued('ctu', 4, 'Hits', 'Limit')],
    [leaf('no', 5, 'I1'), branch([leaf('res', 6, 'Delay')], [leaf('res', 7, 'Hits')])],
  ], ['I0', 'I1', 'Delay', 'Hits', 'Limit'], { Delay: 'timer', Hits: 'counter', Limit: 3 });
  it('saves and opens timers, counters, and their coils', () => {
    const saved = JSON.parse(saveProject(timing()));
    expect(saved.tags.slice(2, 4)).toEqual([
      { name: 'Delay', role: 'internal', comment: '', type: 'timer' }, { name: 'Hits', role: 'internal', comment: '', type: 'counter' }]);
    expect(saved.rungs[0].elements[1]).toEqual({ type: 'ton', id: 2, tag: 'Delay', value: 1500 });
    expect(saved.rungs[2].elements[1].paths[0][0]).toEqual({ type: 'res', id: 6, tag: 'Delay' });
    expect(openProject(saveProject(timing()))).toEqual({ ok: true, project: timing() });
  });
  it('refuses broken timer and counter tags and coils', () => {
    const broken = (edit: (data: any) => void) => {
      const data = JSON.parse(saveProject(timing()));
      edit(data);
      return rejected(data);
    };
    expect(broken(data => { data.tags[2].role = 'output'; })).toBe('Tag Delay: timer tags must be internal.');
    expect(broken(data => { data.tags[3].role = 'input'; })).toBe('Tag Hits: counter tags must be internal.');
    expect(broken(data => { data.tags[3].initial = 0; })).toBe('Tag: unknown field initial.');
    expect(broken(data => { delete data.rungs[0].elements[1].value; })).toContain('missing value');
    expect(broken(data => { data.rungs[2].elements[1].paths[0][0].value = 1; })).toContain('unknown field value');
  });
});

describe('integer tags, compares, and Move in project files', () => {
  const counting = () => project([
    [leaf('no', 1, 'I0'), valued('move', 2, 'Count', 'Limit')],
    [valued('le', 3, 'Count', -2147483648), leaf('coil', 4, 'Q0')],
  ], ['I0', 'Q0', 'Count', 'Limit'], { Count: -3, Limit: 2147483647 });
  // Loosely typed so tests can break the file.
  const broken = (edit: (data: any) => void) => {
    const data = JSON.parse(saveProject(counting()));
    edit(data);
    return data;
  };
  it('saves and opens integer tags and valued elements', () => {
    const source = counting();
    const saved = JSON.parse(saveProject(source));
    expect(saved.tags[2]).toEqual({ name: 'Count', role: 'internal', comment: '', type: 'int', initial: -3 });
    expect(saved.rungs[0].elements[1]).toEqual({ type: 'move', id: 2, tag: 'Count', value: 'Limit' });
    expect(openProject(saveProject(source))).toEqual({ ok: true, project: source });
  });
  it('saves bits as before integers existed, so older editors can open them', () => {
    expect(Object.keys(JSON.parse(saveProject(latchProject())).tags[0])).toEqual(['name', 'role', 'comment']);
  });
  it('refuses broken integer tags and values', () => {
    expect(rejected(broken(data => { data.tags[2].type = 'real'; }))).toBe('Tag Count: unsupported type.');
    expect(rejected(broken(data => { data.tags[2].role = 'output'; }))).toBe('Tag Count: integer tags must be internal.');
    expect(rejected(broken(data => { delete data.tags[2].initial; }))).toBe('Tag: missing initial.');
    expect(rejected(broken(data => { data.tags[2].initial = 2147483648; }))).toMatch('start value must be a whole number');
    expect(rejected(broken(data => { data.tags[2].initial = 1.5; }))).toMatch('start value must be a whole number');
    expect(rejected(broken(data => { data.tags[2].type = 'timer'; }))).toBe('Tag: unknown field initial.');
    expect(rejected(broken(data => { data.tags[0].initial = 0; }))).toMatch('unknown field');
    expect(rejected(broken(data => { delete data.rungs[0].elements[1].value; }))).toBe('Rung 1 element: missing value.');
    expect(rejected(broken(data => { data.rungs[0].elements[1].value = 'Gone'; }))).toMatch('the value must be');
    expect(rejected(broken(data => { data.rungs[1].elements[0].value = -2147483649; }))).toMatch('the value must be');
    expect(rejected(broken(data => { data.rungs[1].elements[0].value = true; }))).toMatch('the value must be');
    expect(rejected(broken(data => { data.rungs[0].elements[0].value = 1; }))).toMatch('unknown field');
  });
  it('opens an unfinished value', () => {
    expect(openProject(JSON.stringify(broken(data => { data.rungs[0].elements[1].value = ''; }))).ok).toBe(true);
  });
});
