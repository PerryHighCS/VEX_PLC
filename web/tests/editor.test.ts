import { describe, expect, it, vi } from 'vitest';
import { compileProject } from '../src/compiler/ladder';
import { browserLocks, discardKept, listOthers, listSetAside, loadDraft, openTab, pruneKept, rereadKept, storeDraft, tabKey, withCopy, type Locks } from '../src/editor/draft';
import { createAssignments } from '../src/hardware/assignments';
import { addBranchPath, addTag, blankProject, branchSelected, canResize, resizeRange, deleteTag, dropRung, insertCoil, insertContact, insertRung, locate,
  kindsOf, moveTo, remove, renameTag, resize, setHardware, setInitial, setTagKind, shiftRung, tagNameProblem, tagUses, updateLeaf, updateTag, type Edit, selectedLeaf } from '../src/editor/edit';
import { brakeExample, directionExample, edgeExample, exampleGroups, motorPairExample, faultExample, latchExample, neededHardware, rungOrderExample, setResetExample, timedRunsExample, boxesExample, mathTestExample, timerTestExample, toggleExample, motorFeedbackExample, smartSensorExample } from '../src/editor/example';
import { editorReducer, startEditor } from '../src/editor/history';
import { hardwareErrors } from '../src/editor/Tags';
import { openProject, saveProject } from '../src/project/file';
import { projectLimits, type Element, type Project } from '../src/project/types';
import { branch, latchProject, leaf, project, valued } from '../test-support/project';

const marks = { no: '', nc: '/', rising: 'P ', falling: 'N ', eq: '= ', ne: '≠ ', gt: '> ', ge: '≥ ', lt: '< ', le: '≤ ', inrange: 'IN ', outrange: 'OUT ',
  coil: '(', set: '(S ', reset: '(R ', move: '(MOVE ', add: '(ADD ', sub: '(SUB ', mul: '(MUL ', div: '(DIV ', mod: '(MOD ', abs: '(ABS ', limit: '(LIMIT ', scale: '(SCALE ', ton: '(TON ', tof: '(TOF ', tp: '(TP ', ctu: '(CTU ', ctd: '(CTD ', res: '(RES ' } as const;
const draw = (series: Element[]): string => series.map(element => element.type === 'branch' ?
  `[${element.paths.map(draw).join(', ')}]` : `${marks[element.type]}${element.tag}${marks[element.type].startsWith('(') ? ')' : ''}`).join(' ');
const text = (edit: Edit | Project) => ('project' in edit ? edit.project : edit).rungs.map(rung => draw(rung.elements));
const names = ['A', 'B', 'C', 'Q0', 'Q1', 'Q2'];
const one = (...elements: Element[]) => project([elements], names);
const A = () => leaf('no', 1, 'A'), B = () => leaf('no', 2, 'B'), C = () => leaf('no', 3, 'C'), Q = () => leaf('coil', 4, 'Q0');
const at = (...trail: number[]) => ({ rung: 0, trail });

describe('inserting', () => {
  it('adds a parallel path beside an element alone on its path, instead of nesting a branch', () => {
    // A coil on its own path: Branch adds a path to the same branch, below it, and selects it.
    let edit = branchSelected(one(A(), branch([Q()], [leaf('coil', 5, 'Q1')])), at(1, 1, 0));
    expect(text(edit)).toEqual(['A [(Q0), (Q1), ]']);
    expect(edit.sel).toEqual(at(1, 2));
    edit = insertCoil(edit.project, edit.sel, 'Q2');
    expect(text(edit)).toEqual(['A [(Q0), (Q1), (Q2)]']);
    // The same for a contact alone on its path.
    edit = branchSelected(one(branch([A()], [B()]), Q()), at(0, 0, 0));
    expect(text(edit)).toEqual(['[A, , B] (Q0)']);
    expect(edit.sel).toEqual(at(0, 1));
  });
  it('merges a branch drawn alone inside another path at the next edit, keeping the selection', () => {
    // Saved by an earlier editor: Q1, Q2 nested inside the second path of the coil branch.
    const nested = one(A(), branch([Q()], [branch([leaf('coil', 5, 'Q1')], [leaf('coil', 6, 'Q2')])]));
    expect(text(insertContact(nested, at(0), 'no', 'B'))).toEqual(['A B [(Q0), (Q1), (Q2)]']);
    // A selection inside the merged branch follows its element; one on the merged branch moves to the outer one.
    const renamed = insertContact(nested, at(1, 1, 0, 1, 0), 'no', 'B');
    expect(text(renamed)).toEqual(['A [(Q0), (Q1), B (Q2)]']);
    expect(renamed.sel).toEqual(at(1, 2, 0));
  });
  it('opens a project saved with a branch nested alone inside another path as one level', () => {
    const nested = one(A(), branch([Q()], [branch([leaf('coil', 5, 'Q1')], [leaf('coil', 6, 'Q2')])]));
    const opened = openProject(saveProject(nested));
    expect(opened.ok && text(opened.project)).toEqual(['A [(Q0), (Q1), (Q2)]']);
    // A branch after a contact on its path is a real nesting, and stays.
    const gated = one(A(), branch([Q()], [B(), branch([leaf('coil', 5, 'Q1')], [leaf('coil', 6, 'Q2')])]));
    const kept = openProject(saveProject(gated));
    expect(kept.ok && text(kept.project)).toEqual(['A [(Q0), B [(Q1), (Q2)]]']);
  });
  it('keeps a nested branch when merging it would exceed the paths a branch may have', () => {
    const contacts = (count: number, first = 100) => Array.from({ length: count }, (_, i) => [leaf('no', first + i, 'A')]);
    const lone = () => [branch([leaf('no', 98, 'B')], [leaf('no', 99, 'C')])];
    // 63 paths and a lone two-path branch: 64 when merged, the limit, so it merges.
    const fits = openProject(saveProject(one(branch(...contacts(63), lone()), Q())));
    expect(fits.ok && (fits.project.rungs[0].elements[0] as { paths: unknown[] }).paths).toHaveLength(projectLimits.branchPaths);
    // 64 paths, one of them the lone branch: merging would make 65, so the nesting stays, and the project round-trips.
    const full = openProject(saveProject(one(branch(...contacts(31), lone(), ...contacts(32, 200)), Q())));
    expect(full.ok).toBe(true);
    const outer = full.ok ? full.project.rungs[0].elements[0] as { paths: Element[][] } : null;
    expect(outer?.paths).toHaveLength(projectLimits.branchPaths);
    expect(outer?.paths[31][0].type).toBe('branch');
    expect(full.ok && openProject(saveProject(full.project)).ok).toBe(true);
  });
  it('builds the latch the way a student would, and it compiles', () => {
    expect(text(latchExample())).toEqual(['[Start, Motor] /Stop (Motor)']);
    expect(compileProject(latchExample()).ok).toBe(true);
    expect(openProject(saveProject(latchExample())).ok).toBe(true);
  });
  it('builds the rung order test, and it compiles', () => {
    const order = rungOrderExample();
    expect(text(order)).toEqual(['Button /Pressed (Before)', 'Button (Pressed)', 'Button /Pressed (After)',
      'Button [Before, InOrder] (InOrder)', 'Button [After, OutOfOrder] (OutOfOrder)']);
    const compiled = compileProject(order);
    expect(compiled.ok).toBe(true);
    // Before reads Pressed above the rung that sets it, which is the point of the example.
    expect(compiled.warnings).toHaveLength(1);
    expect(openProject(saveProject(order)).ok).toBe(true);
  });
  it('builds Find the fault with its planted fault, and it compiles', () => {
    expect(text(faultExample())).toEqual(['[Start, Start] /Stop (Belt)']);
    expect(compileProject(faultExample()).ok).toBe(true);
    expect(openProject(saveProject(faultExample())).ok).toBe(true);
  });
  it('lists every example once, with the hardware its tags need', () => {
    const all = exampleGroups.flatMap(group => group.examples);
    expect(new Set(all.map(example => example.name)).size).toBe(all.length);
    for (const example of all) expect(example.build().name).toBe(example.name);
    // Each one has a description short enough for the Brain's two lines, which saves unchanged.
    for (const example of all) {
      const built = example.build();
      expect(built.description).toBe(example.description);
      expect(Array.from(example.description).length).toBeLessThanOrEqual(40);
      expect(openProject(saveProject(built))).toEqual({ ok: true, project: built });
    }
    const needs = Object.fromEntries(all.map(example => [example.name, neededHardware(example)]));
    expect(needs['Motor latch']).toEqual([{ device: 'button', count: 2 }, { device: 'motor', count: 1 }]);
    expect(needs['Rung order test']).toEqual([{ device: 'button', count: 1 }, { device: 'led', count: 2 }]);
    expect(needs['Forward and reverse pair']).toEqual([{ device: 'button', count: 2 }, { device: 'motor', count: 1 }]);
    expect(needs['Motor direction']).toEqual([{ device: 'button', count: 2 }, { device: 'motor', count: 1 }]);
    expect(needs['Brake or coast']).toEqual([{ device: 'button', count: 2 }, { device: 'motor', count: 1 }]);
    expect(needs['Timed runs']).toEqual([{ device: 'button', count: 2 }, { device: 'motor', count: 1 }]);
    expect(needs['Timer and counter test']).toEqual([{ device: 'button', count: 2 }, { device: 'led', count: 2 }]);
    expect(needs['Boxes of six']).toEqual([{ device: 'button', count: 2 }, { device: 'led', count: 1 }]);
    expect(needs['Math test']).toEqual([{ device: 'button', count: 2 }, { device: 'led', count: 2 }]);
    expect(needs['Analog sensor test']).toEqual([{ device: 'sensor', count: 3 }, { device: 'led', count: 3 }]);
    // Reading the driven motor needs nothing more; the motor turned by hand is one more.
    expect(needs['Motor feedback test']).toEqual([{ device: 'button', count: 2 }, { device: 'motor', count: 2 }]);
    // Zeroing the motor needs no device of its own.
    expect(needs['Quarter turns']).toEqual([{ device: 'button', count: 2 }, { device: 'motor', count: 1 }]);
    // Two readings of one sensor need one sensor; a sensor with no port yet counts as its own.
    expect(needs['Stop short of a wall']).toEqual([{ device: 'button', count: 2 }, { device: 'sensor', count: 1 }, { device: 'motor', count: 1 }]);
    expect(needs['Smart sensor test']).toEqual([{ device: 'button', count: 1 }, { device: 'sensor', count: 3 }, { device: 'led', count: 4 }]);
    const unported = smartSensorExample();
    for (const name of ['Far', 'Bright', 'Hue', 'Angle', 'Turns']) unported.hardware[name] = { ...unported.hardware[name], port: '' };
    expect(neededHardware({ ...all.find(example => example.name === 'Smart sensor test')!, build: () => unported })[1]).toEqual({ device: 'sensor', count: 5 });
  });
  it('builds the math examples, and they compile', () => {
    expect(text(boxesExample())).toEqual(['P Part (ADD Parts)', 'Clear (MOVE Parts)', '[(DIV Boxes), (MOD Left)]', '= Left > Parts (Full)']);
    expect(text(mathTestExample())).toEqual(['(Running)', 'P Press (ADD Total)',
      '[(SUB Negative), (MUL Double), (DIV Quotient), (MOD Rest), (ABS Size)]', '= Total (AtLimit)', 'Hold (DIV Quotient)']);
    for (const example of [boxesExample(), mathTestExample()]) expect(compileProject(example)).toMatchObject({ ok: true, warnings: [] });
  });
  it('builds the timer and counter examples, and they compile', () => {
    expect(text(timedRunsExample())).toEqual(['[Start, Motor] /Stop /RunTime /Runs (Motor)', 'Motor (TON RunTime)', 'RunTime (CTU Runs)', 'Stop (RES Runs)']);
    expect(text(timerTestExample())).toEqual(['Hold (TON OnDelay)', 'Hold (TOF OffDelay)', 'Hold (TP Pulse)', 'Press (CTU Up)', 'Press (CTD Down)',
      'Hold Press [(RES Up), (RES Down)]', 'OnDelay (OnLight)', 'Pulse (PulseLight)']);
    for (const example of [timedRunsExample(), timerTestExample()]) expect(compileProject(example)).toMatchObject({ ok: true, warnings: [] });
  });
  it('builds the set, reset, and edge examples, and they compile', () => {
    expect(text(setResetExample())).toEqual(['Start (S Motor)', 'Stop (R Motor)']);
    expect(text(toggleExample())).toEqual(['P Button (Pressed)', '[Pressed /Light, /Pressed Light] (Light)']);
    expect(text(edgeExample())).toEqual(['P Button (S Light)', 'N Button (R Light)']);
    expect(text(directionExample())).toEqual(['Run (Motor)', 'Reverse (Backward)']);
    expect(text(motorPairExample())).toEqual(['Forward (Ahead)', 'Back (Astern)']);
    expect(text(brakeExample())).toEqual(['Run (Motor)', 'Brake (Braking)']);
    for (const example of [setResetExample(), toggleExample(), edgeExample(), directionExample(), motorPairExample(), brakeExample()]) {
      expect(compileProject(example).ok).toBe(true);
      expect(openProject(saveProject(example))).toEqual({ ok: true, project: example });
    }
  });
  it('keeps contacts left of the coil wherever the selection is', () => {
    const rung = one(A(), Q());
    for (const sel of [at(), at(0), at(1), null]) expect(text(insertContact(rung, sel, 'nc', 'B'))).toEqual(['A /B (Q0)']);
    const outputs = one(A(), branch([Q()], [B(), leaf('coil', 5, 'Q1')]));
    expect(text(insertContact(outputs, at(1, 1, 1), 'no', 'C'))).toEqual(['A [(Q0), B C (Q1)]']);
    expect(text(insertContact(outputs, at(1), 'no', 'C'))).toEqual(['A C [(Q0), B (Q1)]']);
  });
  it('puts a coil at the end of the rung, outside contact branches', () => {
    expect(text(insertCoil(one(branch([A()], [B()]), C()), at(0, 1, 0), 'Q0'))).toEqual(['[A, B] C (Q0)']);
    expect(text(insertCoil(one(branch([A()], [B()])), at(0, 1, 0), 'Q0'))).toEqual(['[A, B] (Q0)']);
  });
  it('gives each further coil its own path', () => {
    let edit = insertCoil(one(A(), Q()), at(1), 'Q1');
    expect(text(edit)).toEqual(['A [(Q0), (Q1)]']);
    edit = insertCoil(edit.project, edit.sel, 'Q2');
    expect(text(edit)).toEqual(['A [(Q0), (Q1), (Q2)]']);
    expect(compileProject(edit.project).ok).toBe(false); // A is an internal bit nothing writes.
    const gated = one(A(), branch([Q()], [B(), leaf('coil', 5, 'Q1')]));
    expect(text(insertCoil(gated, at(1, 1, 1), 'Q2'))).toEqual(['A [(Q0), B [(Q1), (Q2)]]']);
  });
  it('places edge contacts and set and reset coils like the plain ones', () => {
    let edit = insertContact(one(A(), Q()), at(1), 'rising', 'B');
    expect(text(edit)).toEqual(['A P B (Q0)']);
    edit = insertCoil(edit.project, edit.sel, 'Q1', 'set');
    expect(text(edit)).toEqual(['A P B [(Q0), (S Q1)]']);
    edit = insertContact(edit.project, edit.sel, 'falling', 'C');
    expect(text(edit)).toEqual(['A P B [(Q0), N C (S Q1)]']);
    edit = insertCoil(edit.project, edit.sel, 'Q1', 'reset');
    expect(text(edit)).toEqual(['A P B [(Q0), N C [(S Q1), (R Q1)]]']);
    expect(text(updateLeaf(edit.project, 1, { type: 'nc' }))).toEqual(['/A P B [(Q0), N C [(S Q1), (R Q1)]]']);
  });
  it('creates a rung when there is none, and never reuses a live ID', () => {
    const edit = insertContact({ ...blankProject(), rungs: [] }, null, 'no');
    expect(edit.project.rungs).toEqual([{ id: 1, comment: '', elements: [{ type: 'no', id: 2, tag: '' }] }]);
    const more = insertRung(insertContact(latchProject(), at(), 'no').project, at()).project;
    const ids = JSON.stringify(more.rungs).match(/"id":\d+/g)!;
    expect(new Set(ids).size).toBe(ids.length);
    expect(more.rungs[0].id).toBe(1000);
  });
});

describe('branches', () => {
  it('wraps a contact, and adds paths to a branch', () => {
    const edit = branchSelected(one(A(), Q()), at(0));
    expect(text(edit)).toEqual(['[A, ] (Q0)']);
    expect(edit.sel).toEqual(at(0, 1));
    expect(text(branchSelected(edit.project, edit.sel))).toEqual(['[A, , ] (Q0)']);
    expect(text(addBranchPath(edit.project, at(0, 0, 0)))).toEqual(['[A, , ] (Q0)']);
    expect(text(branchSelected(one(A()), at()))).toEqual(['A']);
  });
  it('widens and narrows without taking in a coil or emptying the path', () => {
    const rung = one(A(), branch([B()], [C()]), leaf('nc', 5, 'A'), Q());
    expect(text(resize(rung, at(1, 1, 0), 'right', 9))).toEqual(['A [B /A, C] (Q0)']);
    const left = resize(rung, at(1), 'left', 1);
    expect(text(left)).toEqual(['[A B, C] /A (Q0)']);
    expect(text(resize(left.project, left.sel!, 'left', -5))).toEqual(['A [B, C] /A (Q0)']);
    expect(canResize(rung, at(1), 'right', -1)).toBe(false);
    expect(canResize(one(A(), branch([Q()], [leaf('coil', 5, 'Q1')])), at(1), 'right', 1)).toBe(false);
  });
  it('gives the places each branch end can reach', () => {
    const rung = one(A(), branch([B(), C()], [C()]), leaf('nc', 5, 'A'), Q());
    expect(resizeRange(rung, at(1), 'left')).toEqual({ min: -1, max: 1 });
    expect(resizeRange(rung, at(1, 1, 0), 'right')).toEqual({ min: -1, max: 1 });
    expect(resizeRange(one(A(), branch([Q()], [leaf('coil', 5, 'Q1')])), at(1), 'right')).toEqual({ min: 0, max: 0 });
    expect(resizeRange(rung, at(0), 'right')).toEqual({ min: 0, max: 0 });
    expect(resizeRange(one(A(), branch([], [B()]), Q()), at(1), 'right')).toEqual({ min: 0, max: 0 });
    // Giving E back leaves a lone nested branch, which merges and frees B and C to give back too.
    const nested = one(branch([branch([A(), B(), C()], [leaf('no', 6, 'D')]), leaf('no', 7, 'E')], [leaf('no', 8, 'F')]), Q());
    expect(resizeRange(nested, at(0), 'right')).toEqual({ min: -3, max: 0 });
    expect(text(resize(nested, at(0), 'right', -3))).toEqual(['[A, D, F] B C E (Q0)']);
  });
  it('moves elements, stopping contacts before the coil, and deletes them', () => {
    const rung = one(A(), B(), Q());
    expect(text(moveTo(rung, at(0), { rung: 0, home: [], index: 3 }))).toEqual(['B A (Q0)']);
    expect(text(remove(rung, at(1)))).toEqual(['A (Q0)']);
    expect(remove(rung, at()).project.rungs).toEqual([]);
    expect(text(shiftRung(project([[A()], [Q()]], names), 1, -1))).toEqual(['(Q0)', 'A']);
  });
  it('keeps a moved element selected wherever it goes', () => {
    // From the review of PR 2: the branch moves left when A leaves the series before it.
    const before = one(A(), branch([B()], [C()]), Q());
    const into = moveTo(before, at(0), { rung: 0, home: [1, 1], index: 1 });
    expect(text(into)).toEqual(['[B, C A] (Q0)']);
    expect(into.sel).toEqual(at(0, 1, 1));

    const nested = one(A(), branch([B(), branch([C()], [leaf('nc', 5, 'A')])], [leaf('nc', 6, 'B')]), Q());
    const series = (elements: Element[], home: number[]): { home: number[]; length: number }[] => [{ home, length: elements.length },
      ...elements.flatMap((element, i) => element.type === 'branch' ? element.paths.flatMap((path, j) => series(path, [...home, i, j])) : [])];
    const homes = series(nested.rungs[0].elements, []);
    for (const id of [1, 2, 3, 5, 6]) for (const { home, length } of homes) for (let index = 0; index <= length; ++index) {
      const edit = moveTo(nested, locate(nested, id)!, { rung: 0, home, index });
      expect(selectedLeaf(edit.project, edit.sel)?.id).toBe(id);
    }
  });
  it('deletes a branch but keeps what it was drawn around', () => {
    const rung = one(branch([A(), B()], [C()], [leaf('no', 9, 'A')]), Q());
    expect(text(remove(rung, at(0)))).toEqual(['A B (Q0)']);
    expect(text(remove(rung, at(0, 2)))).toEqual(text(one(branch([A(), B()], [C()]), Q())));
    const nested = one(branch([A()], [branch([B()], [C()])]), Q());
    expect(text(remove(nested, at(0, 1, 0)))).toEqual(text(one(branch([A()], [B()]), Q())));
  });
  it('drops a rung into the gap it was dragged to', () => {
    const three = project([[A()], [B()], [C()]], names);
    const moved = [0, 1, 2, 3].map(slot => text(dropRung(three, 1, slot)).join(''));
    expect(moved).toEqual(['BAC', 'ABC', 'ABC', 'ACB']);
    expect(dropRung(three, 0, 3).sel).toEqual({ rung: 2, trail: [] });
  });
  it('finds a diagnostic by ID', () => {
    const rung = one(A(), branch([B()], [C()]), Q());
    expect(locate(rung, 3)).toEqual(at(1, 1, 0));
    expect(locate(rung, 1000)).toEqual(at());
    expect(locate(rung, 99)).toBeNull();
  });
});

describe('tags', () => {
  it('renames everywhere and keeps the port', () => {
    const source = latchProject();
    const mapped = setHardware(source, 'Q0', { ...source.hardware.Q0, device: 'led', port: 'H' });
    const renamed = renameTag(mapped, 'Q0', 'Lamp');
    expect(text(renamed)).toEqual(['[I0, Lamp] /I1 (Lamp)']);
    expect(renamed.hardware.Lamp).toEqual(mapped.hardware.Q0);
    expect(renamed.hardware).not.toHaveProperty('Q0');
  });
  it('changes role, deletes, and checks names', () => {
    const source = latchProject();
    expect(setTagKind(source, 'Q0', 'internal').hardware).not.toHaveProperty('Q0');
    expect(updateTag(source, 'Q0', { comment: 'Lamp' }).hardware.Q0).toBe(source.hardware.Q0);
    const deleted = deleteTag(source, 'I1');
    expect(text(deleted)).toEqual(['[I0, Q0] / (Q0)']);
    expect(openProject(saveProject(deleted)).ok).toBe(true);
    expect(tagNameProblem(source, 'I0')).toContain('already exists');
    expect(tagNameProblem(source, 'I0', 'I0')).toBeNull();
    expect(tagNameProblem(source, '')).toContain('Enter');
  });
  it("counts, renames, and clears a motor's direction tag", () => {
    const source = directionExample();
    // A coil on the ladder, and the motor's setup.
    expect(tagUses(source).get('Backward')).toBe(2);
    expect(tagUses({ ...source, rungs: [source.rungs[1]] }).get('Backward')).toBe(1);
    const renamed = renameTag(source, 'Backward', 'Back');
    expect(renamed.hardware.Motor).toMatchObject({ direction: 'tag', directionTag: 'Back' });
    const braking = brakeExample();
    expect(tagUses(braking).get('Braking')).toBe(2);
    expect(renameTag(braking, 'Braking', 'Hold').hardware.Motor).toMatchObject({ stopMode: 'tag', stopTag: 'Hold' });
    expect(deleteTag(braking, 'Braking').hardware.Motor).toMatchObject({ stopMode: 'tag', stopTag: '' });
    expect(deleteTag(source, 'Backward').hardware.Motor).toMatchObject({ direction: 'tag', directionTag: '' });
    // A motor's position or speed follows its motor tag's name, and reads no motor once the tag is gone.
    const feedback = motorFeedbackExample();
    expect(renameTag(feedback, 'Motor', 'Arm').hardware.Spin).toMatchObject({ device: 'motorSpeed', motorTag: 'Arm' });
    expect(deleteTag(feedback, 'Motor').hardware.Turned).toMatchObject({ device: 'motorPosition', motorTag: '' });
    expect(renameTag(feedback, 'Motor', 'Arm').hardware.Zero).toMatchObject({ device: 'motorZero', motorTag: 'Arm' });
    // An Optical Sensor's light tag is a use, and follows its name.
    const seeing = smartSensorExample();
    expect(tagUses(seeing).get('Shine')).toBe(2);
    expect(renameTag(seeing, 'Shine', 'Glow').hardware.Hue).toMatchObject({ light: 'tag', lightTag: 'Glow' });
    expect(deleteTag(seeing, 'Shine').hardware.Bright).toMatchObject({ light: 'tag', lightTag: '' });
    const long = 'D'.repeat(100);
    expect(setHardware(source, 'Motor', { ...source.hardware.Motor, directionTag: long }).hardware.Motor.directionTag).toBe(long);
  });
});

describe('history', () => {
  const run = (state = startEditor(latchProject())) => ({
    edit: (change: (p: Project) => Project, merge?: string) => run(editorReducer(state, { type: 'edit', change, merge })),
    do: (type: 'undo' | 'redo') => run(editorReducer(state, { type })), state });
  it('undoes and redoes, joining edits to one field', () => {
    const start = run();
    const typed = start.edit(p => ({ ...p, name: 'a' }), 'name').edit(p => ({ ...p, name: 'ab' }), 'name').edit(p => addTag(p, 'M', 'internal'));
    expect(typed.state.past).toHaveLength(2);
    const back = typed.do('undo').do('undo');
    expect(back.state.text).toBe(start.state.text);
    expect(back.do('undo').state).toBe(back.state);
    expect(back.do('redo').do('redo').state.text).toBe(typed.state.text);
    expect(back.edit(p => ({ ...p, name: 'new' })).state.future).toEqual([]);
  });
  it('ignores edits that change nothing, and bounds history', () => {
    expect(run().edit(p => ({ ...p })).state.past).toEqual([]);
    let editor = run();
    for (let i = 0; i < 120; ++i) editor = editor.edit(p => ({ ...p, name: `n${i}` }));
    expect(editor.state.past).toHaveLength(100);
  });
  it('refuses an edit that could not be opened again', () => {
    const full = run().edit(p => ({ ...p, rungs: Array.from({ length: projectLimits.rungs }, (_, i) => ({ id: i + 1, comment: '', elements: [] })) }));
    const over = editorReducer(full.state, { type: 'edit', change: insertRung });
    expect(over.refused).toContain('too many rungs');
    expect(over.text).toBe(full.state.text);
  });
});

describe('browser draft', () => {
  // A store like localStorage; a full one refuses new keys.
  const store = (entries: [string, string][] = [], full = false) => {
    const data = new Map(entries);
    return { data, get length() { return data.size; }, key: (n: number) => [...data.keys()][n] ?? null,
      getItem: (key: string) => data.get(key) ?? null, removeItem: (key: string) => { data.delete(key); },
      setItem: (key: string, value: string) => { if (full && !data.has(key)) throw new DOMException('full', 'QuotaExceededError'); data.set(key, value); } };
  };
  const session = () => { const data = new Map<string, string>(); return { data, getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } }; };
  // Locks shared by every tab in one browser; `others` are held by tabs this test does not run.
  const locks = (others: string[] = []) => {
    const held = new Set(others);
    return { held, tab: (): Locks => ({ held: async () => new Set(held), take: async name => held.has(name) ? false : (held.add(name), true),
      attempt: async (name, act) => held.has(name) ? null : act() }) };
  };
  const ids = (...names: string[]) => () => names.shift()!;
  const now = new Date('2026-12-19T12:00:00Z');
  const later = new Date('2026-12-19T13:00:00Z');
  const mine = saveProject(latchProject());
  const setAsideKey = expect.stringMatching(/^base:set-aside:\d+-[a-z0-9]+$/);

  it('keeps a tab on its own draft through a reload, and gives a new tab its own', async () => {
    const drafts = store();
    const browser = locks();
    const first = session();
    const opened = await openTab(drafts, first, browser.tab(), 'base', { makeId: ids('a') });
    expect(opened).toEqual({ key: tabKey('base', 'a'), others: [] });
    storeDraft(drafts, opened.key, mine, true, now);
    // A second tab, while the first is open, starts its own draft.
    const second = await openTab(drafts, session(), browser.tab(), 'base', { makeId: ids('b') });
    expect(second).toEqual({ key: tabKey('base', 'b'), others: [] });
    // The first tab reloads: the page before lets go of its lock, and it keeps its draft.
    browser.held.delete(opened.key);
    expect((await openTab(drafts, first, browser.tab(), 'base', { makeId: ids('c') })).key).toBe(tabKey('base', 'a'));
    expect(loadDraft(drafts, 'base', tabKey('base', 'a'))).toEqual({ project: latchProject(), unreadable: null, kept: true, unsaved: true, setAside: [] });
  });
  it('gives a new tab the latest draft no open tab holds, and lists the rest', async () => {
    const drafts = store();
    for (const [id, name, at] of [['old', 'Old', now], ['new', 'New', later], ['open', 'Open', later]] as const)
      storeDraft(drafts, tabKey('base', id), saveProject({ ...latchProject(), name }), false, at);
    const browser = locks([tabKey('base', 'open')]);
    const tab = session();
    const opened = await openTab(drafts, tab, browser.tab(), 'base', { makeId: ids('x') });
    expect(opened.key).toBe(tabKey('base', 'new'));
    expect(opened.others.map(other => [other.key, other.project?.name, other.changed])).toEqual([[tabKey('base', 'old'), 'Old', now.toISOString()]]);
    expect(tab.data.get('base:tab')).toBe('new');
    // Another new tab finds the old one; one after that starts its own.
    expect((await openTab(drafts, session(), browser.tab(), 'base', { makeId: ids('y') })).key).toBe(tabKey('base', 'old'));
    expect((await openTab(drafts, session(), browser.tab(), 'base', { makeId: ids('z') })).key).toBe(tabKey('base', 'z'));
  });
  it('passes over a draft discarded before its lock was taken, and counts a draft without its mark as unsaved', async () => {
    const drafts = store();
    storeDraft(drafts, tabKey('base', 'older'), mine, true, now);
    storeDraft(drafts, tabKey('base', 'newer'), mine, true, later);
    // Another tab discards the newer one just as this tab takes its lock.
    const browser = locks().tab();
    const take = browser.take;
    browser.take = async (name, waitMs) => { if (name === tabKey('base', 'newer')) drafts.data.delete(name); return take(name, waitMs); };
    expect((await openTab(drafts, session(), browser, 'base', { makeId: ids('x') })).key).toBe(tabKey('base', 'older'));
    drafts.data.delete(`${tabKey('base', 'older')}:unsaved`);
    expect(loadDraft(drafts, 'base', tabKey('base', 'older')).unsaved).toBe(true);
  });
  it('starts each tab as a new one when session storage is refused', async () => {
    const drafts = store();
    const refused = { getItem: () => { throw new DOMException('denied', 'SecurityError'); }, setItem: () => { throw new DOMException('denied', 'SecurityError'); } };
    const browser = locks();
    const first = await openTab(drafts, refused, browser.tab(), 'base', { makeId: ids('a') });
    storeDraft(drafts, first.key, mine, true, now);
    const second = await openTab(drafts, refused, browser.tab(), 'base', { makeId: ids('b') });
    expect([first.key, second.key]).toEqual([tabKey('base', 'a'), tabKey('base', 'b')]);
  });
  it('passes over drafts that keep nothing', async () => {
    const drafts = store();
    storeDraft(drafts, tabKey('base', 'mine'), mine, true, now);
    storeDraft(drafts, tabKey('base', 'example'), saveProject(blankProject()), false, later);
    const opened = await openTab(drafts, session(), locks().tab(), 'base', { untouched: [saveProject(blankProject())], makeId: ids('x') });
    expect(opened).toEqual({ key: tabKey('base', 'mine'), others: [] });
    expect(drafts.data.has(tabKey('base', 'example'))).toBe(false);
  });
  it('starts a copied tab from a copy of the draft it came from', async () => {
    const drafts = store();
    const browser = locks();
    const parent = session();
    const { key } = await openTab(drafts, parent, browser.tab(), 'base', { makeId: ids('a') });
    storeDraft(drafts, key, mine, true, now);
    const copied = session();
    copied.data.set('base:tab', parent.data.get('base:tab')!);
    const copy = await openTab(drafts, copied, browser.tab(), 'base', { makeId: ids('b') });
    expect(copy).toMatchObject({ key: tabKey('base', 'b'), copied: mine });
    // Only a reload waits for the page before to let go of the lock; a duplicated tab does not.
    const waits: number[] = [];
    const watched = browser.tab();
    const take = watched.take;
    watched.take = (name, waitMs) => { waits.push(waitMs); return take(name, waitMs); };
    const duplicate = session();
    duplicate.data.set('base:tab', 'a');
    await openTab(drafts, duplicate, watched, 'base', { makeId: ids('w'), reloading: false });
    expect(waits[0]).toBe(0);
    expect(loadDraft(drafts, 'base', copy.key)).toMatchObject({ project: latchProject(), unsaved: true });
    expect(copied.data.get('base:tab')).toBe('b');
    // Saved to a file or not, a copy counts as unsaved: its mark cannot be read together with its text.
    storeDraft(drafts, key, mine, false, later);
    const again = session();
    again.data.set('base:tab', 'a');
    expect(loadDraft(drafts, 'base', (await openTab(drafts, again, browser.tab(), 'base', { makeId: ids('c') })).key).unsaved).toBe(true);
    // Without room for the copy, the tab still has the ladder to open.
    const full = store([], true);
    full.data.set(tabKey('base', 'a'), mine);
    const crowded = session();
    crowded.data.set('base:tab', 'a');
    const squeezed = await openTab(full, crowded, locks([tabKey('base', 'a')]).tab(), 'base', { makeId: ids('d') });
    expect(squeezed).toMatchObject({ key: tabKey('base', 'd'), copied: mine });
    expect(full.data.has(tabKey('base', 'd'))).toBe(false);
  });
  it('stores a draft\'s time first, so a failed write changes nothing', () => {
    const drafts = store([], true);
    expect(() => storeDraft(drafts, 'base:tab:a', mine, true, now)).toThrow();
    expect(drafts.data.size).toBe(0);
  });
  it('sets an unreadable draft aside, once', () => {
    const drafts = store([['base:tab:a', '{']]);
    const loaded = loadDraft(drafts, 'base', 'base:tab:a', now);
    expect(loaded).toEqual({ project: null, unreadable: '{', kept: true, unsaved: false,
      setAside: [{ key: setAsideKey, stored: JSON.stringify({ text: '{', keptAt: now.toISOString() }), text: '{', keptAt: now.toISOString(), project: null }] });
    expect(loadDraft(drafts, 'base', 'base:tab:a', later).setAside).toEqual(loaded.setAside);
    // Without room, it stays where it is, and autosave must wait.
    expect(loadDraft(store([['base:tab:a', '{']], true), 'base', 'base:tab:a', now)).toMatchObject({ unreadable: '{', kept: false, setAside: [] });
  });
  it('discards only the draft that was listed', async () => {
    const drafts = store([['base:tab:a', '{']]);
    const [kept] = loadDraft(drafts, 'base', 'base:tab:a', now).setAside;
    // Another tab discarded it, and a different draft was set aside under a new key.
    drafts.data.delete(kept.key);
    drafts.data.set('base:tab:b', '{"different"');
    const browser = locks().tab();
    expect(await discardKept(drafts, browser, kept)).toBe(false);
    const [replacement] = loadDraft(drafts, 'base', 'base:tab:b', later).setAside;
    expect(replacement.key).not.toBe(kept.key);
    expect(await discardKept(drafts, browser, kept)).toBe(false);
    expect(await discardKept(drafts, browser, replacement)).toBe(true);
    // A closed tab's draft goes with its flags, unless it changed since it was listed.
    storeDraft(drafts, 'base:tab:c', mine, true, now);
    storeDraft(drafts, 'base:tab:e', mine, true, later);
    const [other] = (await openTab(drafts, session(), locks().tab(), 'base', { makeId: ids('d') })).others.filter(item => item.key === 'base:tab:c');
    expect(other).toBeDefined();
    storeDraft(drafts, 'base:tab:c', '{"changed": true}', true, later);
    expect(await discardKept(drafts, browser, other)).toBe(false);
    const current = { ...other, stored: drafts.data.get('base:tab:c')! };
    // Nor while a tab has taken it up since it was listed.
    expect(await discardKept(drafts, locks(['base:tab:c']).tab(), current)).toBe(false);
    expect(drafts.data.has('base:tab:c')).toBe(true);
    expect(await discardKept(drafts, browser, current)).toBe(true);
    expect([...drafts.data.keys()].filter(name => name.startsWith('base:tab:c'))).toEqual([]);
  });
  it('opens a copied tab\'s ladder whatever the browser kept of it', () => {
    const empty = { project: null, unreadable: null, kept: true, unsaved: false, setAside: [] };
    expect(withCopy(empty, undefined)).toBe(empty);
    // Readable: it opens, unsaved, even when its unsaved mark was not stored.
    expect(withCopy({ ...empty, project: latchProject(), unsaved: false }, mine)).toMatchObject({ project: latchProject(), unsaved: true });
    expect(withCopy(empty, mine)).toMatchObject({ project: latchProject(), unsaved: true });
    // Unreadable and not stored: it stays, to download or discard, and autosave waits unless a copy is set aside.
    expect(withCopy(empty, '{')).toMatchObject({ project: null, unreadable: '{', kept: false });
    const aside = { key: 'base:set-aside:1-a', stored: '', text: '{', keptAt: now.toISOString(), project: null };
    expect(withCopy({ ...empty, setAside: [aside] }, '{')).toMatchObject({ unreadable: '{', kept: true });
  });
  it('leaves no marks behind a draft the browser would not take', async () => {
    // A store with room for small values only.
    const tight = store();
    const set = tight.setItem;
    tight.setItem = (key: string, value: string) => { if (value.length > 100) throw new DOMException('full', 'QuotaExceededError'); set(key, value); };
    expect(() => storeDraft(tight, 'base:tab:a', mine, true, now)).toThrow();
    expect(tight.data.size).toBe(0);
    // An existing draft keeps its text, and is still this tab's latest.
    storeDraft(tight, 'base:tab:b', '{}', false, now);
    expect(() => storeDraft(tight, 'base:tab:b', mine, true, later)).toThrow();
    expect(tight.data.get('base:tab:b')).toBe('{}');
    // New text stored without room left for its mark counts as unsaved, whatever the old mark said.
    const roomy = store();
    storeDraft(roomy, 'base:tab:c', mine, false, now);
    const setRoomy = roomy.setItem;
    roomy.setItem = (key: string, value: string) => { if (key.endsWith(':unsaved')) throw new DOMException('full', 'QuotaExceededError'); setRoomy(key, value); };
    const edited = saveProject({ ...latchProject(), name: 'Edited' });
    expect(() => storeDraft(roomy, 'base:tab:c', edited, true, later)).toThrow();
    expect(loadDraft(roomy, 'base', 'base:tab:c')).toMatchObject({ project: { name: 'Edited' }, unsaved: true });
    // Marks left without a draft go when a tab starts, unless a tab holds that draft.
    const drafts = store([['base:tab:gone:changed', now.toISOString()], ['base:tab:gone:unsaved', 'yes'], ['base:tab:held:changed', now.toISOString()]]);
    await openTab(drafts, session(), locks(['base:tab:held']).tab(), 'base', { makeId: ids('x') });
    expect([...drafts.data.keys()].filter(name => name.includes('gone') || name.includes('held'))).toEqual(['base:tab:held:changed']);
  });
  it('reads a closed tab\'s draft again after a refused discard', async () => {
    const drafts = store();
    storeDraft(drafts, 'base:tab:c', mine, true, now);
    const listed = { key: 'base:tab:c', stored: mine, text: mine, project: latchProject(), changed: now.toISOString() };
    storeDraft(drafts, 'base:tab:c', '{"changed": true}', true, later);
    expect(await rereadKept(drafts, locks().tab(), listed)).toMatchObject({ key: 'base:tab:c', text: '{"changed": true}', changed: later.toISOString(), project: null });
    expect(await rereadKept(drafts, locks(['base:tab:c']).tab(), listed)).toBeNull();
    drafts.data.delete('base:tab:c');
    expect(await rereadKept(drafts, locks().tab(), listed)).toBeNull();
  });
  it('drops a closed draft only while this tab\'s draft still holds its ladder', async () => {
    const drafts = store();
    storeDraft(drafts, 'base:tab:mine', mine, true, later);
    storeDraft(drafts, 'base:tab:c', mine, true, now);
    const closed = { key: 'base:tab:c', stored: mine, text: mine, project: latchProject(), changed: now.toISOString() };
    // A later autosave replaced this tab's copy before the removal ran: the closed draft stays.
    storeDraft(drafts, 'base:tab:mine', '{"later": true}', true, later);
    expect(await pruneKept(drafts, locks().tab(), [closed], [mine], { key: 'base:tab:mine', text: mine })).toHaveLength(1);
    expect(drafts.data.has('base:tab:c')).toBe(true);
    storeDraft(drafts, 'base:tab:mine', mine, true, later);
    expect(await pruneKept(drafts, locks().tab(), [closed], [mine], { key: 'base:tab:mine', text: mine })).toHaveLength(0);
  });
  it('lists the drafts no open tab holds, and without locks removes none of them', async () => {
    const drafts = store();
    for (const id of ['mine', 'open', 'closed']) storeDraft(drafts, tabKey('base', id), mine, true, now);
    expect((await listOthers(drafts, locks([tabKey('base', 'open')]).tab(), 'base', tabKey('base', 'mine'))).map(item => item.key)).toEqual([tabKey('base', 'closed')]);
    // A browser without Web Locks.
    vi.stubGlobal('navigator', {});
    const without = browserLocks();
    vi.unstubAllGlobals();
    expect(without.shared).toBe(true);
    const [closed] = (await listOthers(drafts, without, 'base', tabKey('base', 'mine'))).filter(item => item.key === tabKey('base', 'closed'));
    expect(await discardKept(drafts, without, closed)).toBe(false);
    expect(await pruneKept(drafts, without, [closed], [mine])).toHaveLength(1);
    expect(drafts.data.has(tabKey('base', 'closed'))).toBe(true);
  });
  it('drops kept drafts of a ladder kept elsewhere', async () => {
    const drafts = store();
    // The same ladder, written another way, and a different one.
    drafts.data.set('base:set-aside:1-a', JSON.stringify({ text: JSON.stringify(JSON.parse(mine)), keptAt: now.toISOString() }));
    drafts.data.set('base:set-aside:2-b', JSON.stringify({ text: '{', keptAt: later.toISOString() }));
    const kept = listSetAside(drafts, 'base');
    const browser = locks().tab();
    expect((await pruneKept(drafts, browser, kept, [mine])).map(item => item.text)).toEqual(['{']);
    expect(listSetAside(drafts, 'base').map(item => item.text)).toEqual(['{']);
    // One another tab changed stays.
    expect(await pruneKept(store(), browser, [{ ...kept[0], project: latchProject() }], [mine])).toHaveLength(1);
    // A closed tab's draft that a tab has taken up stays.
    storeDraft(drafts, 'base:tab:c', mine, false, now);
    const closed = { key: 'base:tab:c', stored: mine, text: mine, project: latchProject(), changed: now.toISOString() };
    expect(await pruneKept(drafts, locks(['base:tab:c']).tab(), [closed], [mine])).toHaveLength(1);
    expect(await pruneKept(drafts, browser, [closed], [mine])).toHaveLength(0);
    expect(drafts.data.has('base:tab:c')).toBe(false);
  });
});

describe('integer tags, compares, and Move', () => {
  const counting = () => project([[valued('gt', 1, 'Count', 'Limit'), leaf('coil', 2, 'Q0')], [leaf('no', 3, 'A'), valued('move', 4, 'Limit', 5)]],
    ['A', 'Q0', 'Count', 'Limit'], { Count: 0, Limit: 9 });
  it('starts new compares and Moves at 0, and keeps a value only on them', () => {
    const contact = insertContact(one(Q()), at(0), 'ge', 'Count');
    expect(selectedLeaf(contact.project, contact.sel)).toMatchObject({ type: 'ge', tag: 'Count', value: 0 });
    const coil = insertCoil(one(A()), at(0), 'Count', 'move');
    expect(selectedLeaf(coil.project, coil.sel)).toMatchObject({ type: 'move', tag: 'Count', value: 0 });
    const plain = updateLeaf(counting(), 1, { type: 'no' });
    expect(selectedLeaf(plain, at(0))).toEqual({ type: 'no', id: 1, tag: 'Count' });
    expect(selectedLeaf(updateLeaf(plain, 1, { type: 'eq' }), at(0))).toEqual({ type: 'eq', id: 1, tag: 'Count', value: 0 });
    expect(selectedLeaf(updateLeaf(counting(), 1, { type: 'lt' }), at(0))).toMatchObject({ value: 'Limit' });
  });
  it('renames, deletes, and counts tags used as values', () => {
    expect(tagUses(counting()).get('Limit')).toBe(2);
    const renamed = renameTag(counting(), 'Limit', 'Most');
    expect(selectedLeaf(renamed, at(0))).toMatchObject({ tag: 'Count', value: 'Most' });
    expect(selectedLeaf(renamed, { rung: 1, trail: [1] })).toMatchObject({ tag: 'Most', value: 5 });
    const deleted = deleteTag(counting(), 'Limit');
    expect(selectedLeaf(deleted, at(0))).toMatchObject({ tag: 'Count', value: '' });
    expect(selectedLeaf(deleted, { rung: 1, trail: [1] })).toMatchObject({ tag: '', value: 5 });
    expect(openProject(saveProject(deleted)).ok).toBe(true);
  });
  it('adds integer tags, changes kinds, and sets start values', () => {
    const added = addTag(one(Q()), 'Total', 'integer');
    expect(added.tags.at(-1)).toEqual({ name: 'Total', role: 'internal', comment: '', type: 'int', initial: 0 });
    expect(setInitial(added, 'Total', -12).tags.at(-1)).toMatchObject({ initial: -12 });
    expect(setInitial(added, 'A', 3).tags[0]).toEqual({ name: 'A', role: 'internal', comment: '' });
    const bit = setTagKind(setInitial(added, 'Total', 4), 'Total', 'internal');
    expect(bit.tags.at(-1)).toEqual({ name: 'Total', role: 'internal', comment: '' });
    const output = setTagKind(added, 'Total', 'output');
    expect(output.tags.at(-1)).toEqual({ name: 'Total', role: 'output', comment: '' });
    expect(output.hardware).toHaveProperty('Total');
    const integer = setTagKind(output, 'Total', 'integer');
    expect(integer.tags.at(-1)).toEqual({ name: 'Total', role: 'internal', comment: '', type: 'int', initial: 0 });
    expect(integer.hardware).not.toHaveProperty('Total');
    expect(setTagKind(setInitial(added, 'Total', 4), 'Total', 'integer').tags.at(-1)).toMatchObject({ initial: 4 });
    for (const project of [added, bit, output, integer]) expect(openProject(saveProject(project)).ok).toBe(true);
  });
});

describe('timer and counter tags', () => {
  it('adds timers and counters as internal tags with no start value, and changes kinds', () => {
    const timer = addTag(one(Q()), 'Delay', 'timer');
    expect(timer.tags.at(-1)).toEqual({ name: 'Delay', role: 'internal', comment: '', type: 'timer' });
    expect(addTag(one(Q()), 'Hits', 'counter').tags.at(-1)).toEqual({ name: 'Hits', role: 'internal', comment: '', type: 'counter' });
    const counter = setTagKind(setInitial(setTagKind(timer, 'Delay', 'integer'), 'Delay', 5), 'Delay', 'counter');
    expect(counter.tags.at(-1)).toEqual({ name: 'Delay', role: 'internal', comment: '', type: 'counter' });
    expect(setInitial(counter, 'Delay', 3)).toEqual(counter);
    const output = setTagKind(counter, 'Delay', 'output');
    expect(output.tags.at(-1)).toEqual({ name: 'Delay', role: 'output', comment: '' });
    expect(output.hardware).toHaveProperty('Delay');
    expect(setTagKind(output, 'Delay', 'timer').hardware).not.toHaveProperty('Delay');
    for (const project of [timer, counter, output]) expect(openProject(saveProject(project)).ok).toBe(true);
  });
  it('starts over the setup of an input that becomes an analog input, or the reverse, and gives a converted reading a start value', () => {
    let changed = setHardware(addTag(addTag(blankProject(), 'Button', 'input'), 'Level', 'analog'), 'Level',
      { ...createAssignments([{ name: 'Level', role: 'input', analog: true }]).Level, device: 'potentiometer', port: 'C' });
    changed = setHardware(changed, 'Button', { ...changed.hardware.Button, port: 'A' });
    const swapped = setTagKind(setTagKind(changed, 'Level', 'input'), 'Button', 'analog');
    expect(swapped.hardware.Level).toMatchObject({ device: 'digitalInput', port: '' });
    expect(swapped.hardware.Button).toMatchObject({ device: '', port: '' });
    // A rename keeps the setup.
    expect(renameTag(changed, 'Level', 'Knob').hardware.Knob).toMatchObject({ device: 'potentiometer', port: 'C' });
    const integer = setTagKind(changed, 'Level', 'integer');
    expect(integer.tags.find(tag => tag.name === 'Level')).toEqual({ name: 'Level', role: 'internal', comment: '', type: 'int', initial: 0 });
    expect(openProject(saveProject(integer)).ok).toBe(true);
  });
  it('gives the kinds of tag an element can use', () => {
    expect(kindsOf(['bit'])).toEqual(['input', 'output', 'internal']);
    expect(kindsOf(['int', 'timer', 'counter'])).toEqual(['integer', 'analog', 'timer', 'counter']);
  });
  it('starts timer and counter coils with a preset of 0, and Reset coils with none', () => {
    const timer = insertCoil(one(A()), at(0), 'Delay', 'ton');
    expect(selectedLeaf(timer.project, timer.sel)).toMatchObject({ type: 'ton', tag: 'Delay', value: 0 });
    const reset = updateLeaf(timer.project, selectedLeaf(timer.project, timer.sel)!.id, { type: 'res' });
    expect(selectedLeaf(reset, timer.sel)).toEqual({ type: 'res', id: selectedLeaf(timer.project, timer.sel)!.id, tag: 'Delay' });
  });
});

describe('math coils', () => {
  const math = () => project([[leaf('no', 1, 'A'), { type: 'sub', id: 2, tag: 'Total', value: 'Limit', value2: 'Limit' }],
    [leaf('no', 3, 'B'), { type: 'abs', id: 4, tag: 'Total', value: 'Limit' }]], ['A', 'B', 'Total', 'Limit'], { Total: 0, Limit: 9 });
  it('starts math coils at 0, with a second value for all but ABS, and keeps values across types', () => {
    const coil = insertCoil(one(A()), at(0), 'Total', 'add');
    expect(selectedLeaf(coil.project, coil.sel)).toMatchObject({ type: 'add', value: 0, value2: 0 });
    const abs = insertCoil(one(A()), at(0), 'Total', 'abs');
    expect(selectedLeaf(abs.project, abs.sel)).toEqual({ type: 'abs', id: expect.any(Number), tag: 'Total', value: 0 });
    expect(selectedLeaf(updateLeaf(math(), 2, { type: 'div' }), at(1))).toMatchObject({ type: 'div', value: 'Limit', value2: 'Limit' });
    expect(selectedLeaf(updateLeaf(math(), 2, { type: 'abs' }), at(1))).toEqual({ type: 'abs', id: 2, tag: 'Total', value: 'Limit' });
    expect(selectedLeaf(updateLeaf(math(), 2, { type: 'move' }), at(1))).toEqual({ type: 'move', id: 2, tag: 'Total', value: 'Limit' });
    expect(selectedLeaf(updateLeaf(math(), 4, { type: 'mul' }), { rung: 1, trail: [1] })).toMatchObject({ value: 'Limit', value2: 0 });
    expect(selectedLeaf(updateLeaf(math(), 2, { value2: 4 }), at(1))).toMatchObject({ value: 'Limit', value2: 4 });
  });
  it('renames, deletes, and counts tags used as second values', () => {
    expect(tagUses(math()).get('Limit')).toBe(3);
    expect(selectedLeaf(renameTag(math(), 'Limit', 'Most'), at(1))).toMatchObject({ value: 'Most', value2: 'Most' });
    const deleted = deleteTag(math(), 'Limit');
    expect(selectedLeaf(deleted, at(1))).toMatchObject({ value: '', value2: '' });
    expect(openProject(saveProject(deleted)).ok).toBe(true);
  });
});

describe('range contacts, Limit, and Scale', () => {
  const scaled = () => project([[{ type: 'inrange', id: 1, tag: 'Total', value: 'Limit', value2: 50 },
    { type: 'scale', id: 2, tag: 'Total', value: 'Limit', value2: 0, value3: 10, value4: 'Limit', value5: 'Limit' }]], ['Total', 'Limit'], { Total: 0, Limit: 9 });
  it('starts each value at 0, and keeps the values a new type shares', () => {
    const coil = insertCoil(one(A()), at(0), 'Total', 'scale');
    expect(selectedLeaf(coil.project, coil.sel)).toEqual({ type: 'scale', id: expect.any(Number), tag: 'Total', value: 0, value2: 0, value3: 0, value4: 0, value5: 0 });
    const contact = insertContact(one(Q()), at(0), 'inrange', 'Total');
    expect(selectedLeaf(contact.project, contact.sel)).toEqual({ type: 'inrange', id: expect.any(Number), tag: 'Total', value: 0, value2: 0 });
    expect(selectedLeaf(updateLeaf(scaled(), 2, { type: 'limit' }), at(1))).toEqual({ type: 'limit', id: 2, tag: 'Total', value: 'Limit', value2: 0, value3: 10 });
    expect(selectedLeaf(updateLeaf(scaled(), 2, { type: 'add' }), at(1))).toEqual({ type: 'add', id: 2, tag: 'Total', value: 'Limit', value2: 0 });
    expect(selectedLeaf(updateLeaf(scaled(), 1, { type: 'ge' }), at(0))).toEqual({ type: 'ge', id: 1, tag: 'Total', value: 'Limit' });
    expect(selectedLeaf(updateLeaf(scaled(), 2, { value5: 4 }), at(1))).toMatchObject({ value4: 'Limit', value5: 4 });
  });
  it('renames, deletes, and counts tags in every value', () => {
    expect(tagUses(scaled()).get('Limit')).toBe(4);
    expect(selectedLeaf(renameTag(scaled(), 'Limit', 'Most'), at(1))).toMatchObject({ value: 'Most', value4: 'Most', value5: 'Most' });
    const deleted = deleteTag(scaled(), 'Limit');
    expect(selectedLeaf(deleted, at(1))).toMatchObject({ value: '', value2: 0, value4: '', value5: '' });
    expect(selectedLeaf(deleted, at(0))).toMatchObject({ value: '', value2: 50 });
    expect(openProject(saveProject(deleted)).ok).toBe(true);
  });
});

describe('setup problems in the tag list', () => {
  it('says why an unused tag is left out of the program, without blocking it', () => {
    let source = latchExample();
    for (const name of ['I9', 'I8']) {
      source = addTag(source, name, 'input');
      source = setHardware(source, name, { ...source.hardware[name], port: 'C' });
    }
    const compiled = compileProject(source);
    expect(compiled.ok && compiled.hardwareTags.map(tag => tag.name)).toContain('I9');
    expect(compiled.ok && compiled.hardwareTags.map(tag => tag.name)).not.toContain('I8');
    const problems = hardwareErrors(source);
    // I9 goes to the Brain; I8, sharing its port, says so.
    expect(problems({ name: 'I9', role: 'input' })).toEqual({});
    expect(problems({ name: 'I8', role: 'input' }).port).toMatch(/^Port is also assigned to I9\./);
  });
  it('follows the compiled choice when the network limit leaves out an unused output', () => {
    let source = project(Array.from({ length: 256 }, (_, index) => [leaf('no', 2 * index + 1, 'I0'), leaf('set', 2 * index + 2, 'Q0')]), ['I0', 'Q0']);
    source = addTag(addTag(source, 'Lamp', 'output'), 'Watch', 'input');
    source = setHardware(setHardware(source, 'Lamp', { ...source.hardware.Lamp, device: 'led', port: 'H' }), 'Watch', { ...source.hardware.Watch, port: 'H' });
    const compiled = compileProject(source);
    expect(compiled.ok && compiled.hardwareTags.map(tag => tag.name)).toEqual(['I0', 'Q0', 'Watch']);
    const problems = hardwareErrors(source);
    expect(problems({ name: 'Watch', role: 'input' })).toEqual({});
    expect(problems({ name: 'Lamp', role: 'output' }).port).toMatch(/^Port is also assigned to Watch\./);
  });
});
