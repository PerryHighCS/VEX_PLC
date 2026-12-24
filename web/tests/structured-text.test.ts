import { describe, expect, it } from 'vitest';
import { structuredText } from '../src/compiler/structuredText';
import { exampleGroups } from '../src/editor/example';
import { valueFields, type Element, type Leaf, type LeafType } from '../src/project/types';
import { branch, latchProject, leaf, project, valued } from '../test-support/project';

const types = { Total: 0, Limit: 9, Delay: 'timer', Hits: 'counter', Down: 'counter' } as const;
const names = ['I0', 'I1', 'I2', 'Q0', 'Q1', 'Q2', 'M0', 'Total', 'Limit', 'Delay', 'Hits', 'Down'];
/** The statements of the given rungs, without the declarations and rung comments. */
const statements = (...rungs: Element[][]) => {
  const result = structuredText(project(rungs, names, types));
  if (!result) throw new Error('Expected the ladder to compile.');
  return result.text.slice(result.text.indexOf('(* Rung 1')).split('\n').filter(line => line && !line.startsWith('(*') && line !== 'END_PROGRAM');
};
const no = (tag: string) => leaf('no', 1, tag), nc = (tag: string) => leaf('nc', 1, tag), coil = (tag: string) => leaf('coil', 1, tag);
const values = (type: LeafType, tag: string, ...list: (number | string)[]): Leaf =>
  ({ type, id: 1, tag, ...Object.fromEntries(valueFields(type).map((key, index) => [key, list[index]])) });

describe('structuredText', () => {
  it('writes a whole program with its tags, setups, and comments', () => {
    const latch = latchProject();
    const source = { ...latch, name: 'Motor latch', rungs: [{ ...latch.rungs[0], comment: 'Seal-in *) (* rung\nsecond line' }],
      tags: latch.tags.map(tag => tag.name === 'I0' ? { ...tag, comment: 'Start' } : tag) };
    expect(structuredText(source, tag => tag === 'I0' ? 'Digital input, port A' : '')).toEqual({ notes: [], text: `PROGRAM Motor_latch
VAR_INPUT
  I0 : BOOL; (* Digital input, port A. Start *)
  I1 : BOOL;
END_VAR
VAR_OUTPUT
  Q0 : BOOL;
END_VAR

(* Rung 1: Seal-in * ) ( * rung
   second line *)
Q0 := (I0 OR Q0) AND NOT I1;

END_PROGRAM
` });
  });
  it('gives nothing while the ladder has errors', () => {
    expect(structuredText(project([[no('I0')]], ['I0']))).toBeNull();
  });
  it('joins series with AND and paths with OR, keeping what belongs together', () => {
    expect(statements([branch([no('I0'), nc('I1')], [branch([no('I1')], [no('I2')]), no('I0')]), coil('Q0')]))
      .toEqual(['Q0 := (I0 AND NOT I1) OR ((I1 OR I2) AND I0);']);
    expect(statements([coil('Q0')])).toEqual(['Q0 := TRUE;']);
  });
  it('writes compares and ranges, with times for a timer', () => {
    const run = [no('I0'), valued('ton', 2, 'Delay', 1500)];
    expect(statements(run, [valued('eq', 1, 'Total', 'Limit'), coil('Q0')], [valued('ge', 1, 'Delay', 500), values('outrange', 'Total', -5, 'Limit'), coil('Q1')],
      [values('inrange', 'Total', 1, 5), no('I0'), coil('Q2')])).toEqual(['Delay(IN := I0, PT := T#1500ms);', 'Q0 := (Total = Limit);',
      'Q1 := (Delay.ET >= T#500ms) AND ((Total < -5) OR (Total > Limit));', 'Q2 := (Total >= 1) AND (Total <= 5) AND I0;']);
  });
  it('works out the power of several coils once, before the first one changes a tag it reads', () => {
    expect(statements([nc('M0'), branch([coil('M0')], [no('I0'), branch([coil('Q0')], [coil('Q1')])], [leaf('set', 1, 'Q2')])]))
      .toEqual(['rung1 := NOT M0;', 'M0 := rung1;', 'rung1_2 := rung1 AND I0;', 'Q0 := rung1_2;', 'Q1 := rung1_2;', 'IF rung1 THEN', '  Q2 := TRUE;', 'END_IF;']);
    // Without a contact before the branch there is nothing to hold.
    expect(statements([branch([no('I0'), coil('Q0')], [coil('Q1')])])).toEqual(['Q0 := I0;', 'Q1 := TRUE;']);
  });
  it('gives each edge contact its own block, called after the coils above it on its rung', () => {
    expect(statements([branch([no('I0'), coil('M0')], [leaf('rising', 1, 'M0'), coil('Q0')], [leaf('rising', 1, 'M0'), leaf('falling', 1, 'I1'), coil('Q1')])]))
      .toEqual(['M0 := I0;', 'M0_rising(CLK := M0);', 'Q0 := M0_rising.Q;', 'M0_rising_2(CLK := M0);', 'I1_falling(CLK := I1);', 'Q1 := M0_rising_2.Q AND I1_falling.Q;']);
  });
  it('writes Move, math, timers, counters, and Reset', () => {
    const stores = [values('move', 'Hits', 'Limit'), values('sub', 'Total', 'Total', -1), values('div', 'Total', 'Hits', 6), values('mod', 'Total', 'Total', 'Limit'),
      values('abs', 'Total', 'Delay'), values('limit', 'Total', 'Total', 0, 100), values('scale', 'Total', 'Limit', 0, 10, 100, -100)];
    expect(statements([branch(...stores.map(store => [store]))], [no('I0'), valued('tof', 1, 'Delay', 'Limit')], [no('I0'), valued('ctu', 1, 'Hits', 3)],
      [no('I0'), valued('ctd', 1, 'Down', 5)], [no('Hits'), leaf('res', 1, 'Down')], [nc('Delay'), leaf('reset', 1, 'Q0')])).toEqual([
      'Hits.CV := Limit_2;', 'Total := Total - (-1);', 'Total := Hits.CV / 6;', 'Total := Total MOD Limit_2;', 'Total := ABS(Delay.ET);',
      'Total := LIMIT(0, Total, 100);', 'Total := SCALE(Limit_2, 0, 10, 100, -100);', 'Delay(IN := I0, PT := Limit_2);', 'Hits(CU := I0, PV := 3);',
      'Down(CD := I0, PV := 5);', 'IF Hits.Q THEN', '  RES(Down);', 'END_IF;', 'IF NOT Delay.Q THEN', '  Q0 := FALSE;', 'END_IF;']);
  });
  it('turns tag names into identifiers that ignore case, and says the original name', () => {
    const odd = ['Go!', 'go', '2nd light', 'if', 'Größe', '灯'];
    const source = project([odd.slice(0, 5).map(no).concat(coil('灯'))], odd);
    const result = structuredText({ ...source, name: 'Go', tags: source.tags.map(tag => ({ ...tag, role: tag.name === '灯' ? 'output' as const : 'input' as const })) })!;
    expect(result.text).toContain('tag := Go AND go_2 AND T_2nd_light AND if_2 AND Gro_e;');
    expect(result.text).toContain('  T_2nd_light : BOOL; (* 2nd light *)');
    expect(result.text).toMatch(/^PROGRAM Go_3\n/);
  });
  it('renames a tag that is a keyword', () => {
    const words = ['END_FUNCTION', 'End_Function_Block', 'Step', 'LTIME', 'WChar'];
    const source = project([[...words.map(no), coil('Q0')]], [...words, 'Q0']);
    const result = structuredText({ ...source, tags: source.tags.map(tag => tag.name === 'Q0' ? tag : { ...tag, role: 'input' as const }) })!;
    expect(result.text).toContain('Q0 := END_FUNCTION_2 AND End_Function_Block_2 AND Step_2 AND LTIME_2 AND WChar_2;');
    expect(result.text).toContain('END_FUNCTION_2 : BOOL; (* END_FUNCTION *)');
  });
  it('notes only the differences the program can meet', () => {
    const notes = (...rungs: Element[][]) => structuredText(project(rungs, names, types))!.notes.map(note => note.split(' ')[0]);
    expect(notes([no('I0'), coil('Q0')])).toEqual([]);
    expect(notes([no('I0'), valued('ton', 1, 'Delay', 5)])).toEqual(['Times']);
    expect(notes([no('I0'), valued('ctu', 1, 'Hits', -1)])).toEqual(['Edges,', 'Counters', 'A']);
    expect(notes([leaf('rising', 1, 'I0'), values('scale', 'Total', 1, 0, 2, 0, 2)])).toEqual(['Edges,', 'SCALE', 'Math']);
  });
  it('notes a preset from a tag only when the tag can be below 0', () => {
    const noted = (preset: number | string, limit: number, ...rungs: Element[][]) => structuredText(
      project([[no('I0'), valued('ton', 1, 'Delay', preset)], [no('I1'), valued('ctu', 1, 'Hits', 3)], ...rungs], names, { ...types, Limit: limit }))!
      .notes.includes('A preset below 0 counts as 0 here.');
    expect(noted('Limit', 9)).toBe(false);
    expect(noted('Limit', -5)).toBe(true);
    expect(noted('Limit', 9, [no('I2'), values('sub', 'Limit', 'Limit', 1)])).toBe(true);
    expect(noted('Hits', 9)).toBe(true);
  });
  it('says that counters pass their preset and 0, for the kinds the program has', () => {
    const counters = (...rungs: Element[][]) => structuredText(project(rungs, names, types))!.notes.filter(note => note.startsWith('Counters'));
    const up = [no('I0'), valued('ctu', 1, 'Hits', 3)], down = [no('I0'), valued('ctd', 1, 'Down', 3)];
    expect(counters(up)).toEqual(['Counters here go on counting up past the preset. Some PLCs stop there.']);
    expect(counters(down)).toEqual(['Counters here go on counting down below 0. Some PLCs stop there.']);
    expect(counters(up, down)).toEqual(['Counters here go on counting up past the preset and down below 0. Some PLCs stop there.']);
  });
  it('writes every example', () => {
    for (const { name, build } of exampleGroups.flatMap(group => group.examples)) {
      const result = structuredText(build());
      expect(result?.text, name).toMatch(/^PROGRAM [\s\S]*END_PROGRAM\n$/);
      expect(result!.text, name).not.toMatch(/undefined|NaN|null/);
    }
  });
});
