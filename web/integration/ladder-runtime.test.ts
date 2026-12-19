import { expect, it } from 'vitest';
import { bindHardware } from '../src/compiler/bind';
import { addTag, dropRung } from '../src/editor/edit';
import { brakeExample, directionExample, edgeExample, faultExample, integerExample, motorPairExample, rungOrderExample, setResetExample, timedRunsExample, timerTestExample, toggleExample, boxesExample, mathTestExample, speedExample, fanExample, speedKnobExample, analogTestExample, motorFeedbackExample, quarterTurnsExample, smartSensorExample, wallExample, middleExample, slowWallExample } from '../src/editor/example';
import { compileProject } from '../src/compiler/ladder';
import { digitalPorts, validateAssignments } from '../src/hardware/assignments';
import type { AssignmentDraft } from '../src/hardware/types';
import type { Project } from '../src/project/types';
import { branch, latchProject, leaf, project, valued } from '../test-support/project';
import { latchOutputs, latchScans, runNative } from '../test-support/native';

/** Compile, map every physical tag, and run the resulting JSON in the production C++ runtime. */
function run(source: Project, scans: Record<string, boolean>[], output: Partial<AssignmentDraft> = { device: 'led' }, times?: number[]) {
  const compiled = compileProject(source);
  if (!compiled.ok) throw new Error(compiled.diagnostics.map(d => d.message).join(' '));
  const assignments = structuredClone(source.hardware);
  compiled.hardwareTags.forEach(({ name, role }, index) => {
    assignments[name] = { ...assignments[name], port: digitalPorts[index], ...(role === 'output' ? output : {}) };
  });
  const bindings = validateAssignments(compiled.hardwareTags, assignments);
  if (!bindings.ok) throw new Error('Invalid test hardware assignments.');
  const bound = bindHardware(compiled.program, bindings.hardware);
  if (!bound.ok) throw new Error(bound.message);
  return runNative(`${JSON.stringify(bound.program, null, 2)}\n`, scans, times);
}
const inputs = (count: number) => Array.from({ length: 2 ** count }, (_, bits) =>
  Object.fromEntries(Array.from({ length: count }, (_, i) => [`I${i}`, Boolean(bits & (1 << i))])));

it.each<[string, Partial<AssignmentDraft>]>([
  ['LED', { device: 'led' }],
  ['digital output', { device: 'digitalOutput' }],
  ['Smart Motor', { device: 'motor', port: '1' }],
])('runs the latch sequence from the editor with a %s', (_name, output) => {
  expect(run(latchProject(), latchScans, output).map(scan => scan.Q0)).toEqual(latchOutputs);
});

// Every output setting the editor offers, as the strict production loader sees it.
it.each<[string, Partial<AssignmentDraft>, object]>([
  ['an MC29 motor in reverse', { device: 'threeWireMotor', velocityPct: '75', direction: 'reverse' },
    { device: 'threeWireMotor', port: 'C', velocityPct: 75, direction: 'reverse' }],
  ['a servo at fractional positions', { device: 'servo', onPositionPct: '62.5', offPositionPct: '12.25' },
    { device: 'servo', port: 'C', onPositionPct: 62.5, offPositionPct: 12.25 }],
  ['a Smart Motor running in reverse with brake', { device: 'motor', port: '7', direction: 'reverse', stopMode: 'brake', velocityPct: '33.5' },
    { device: 'motor', port: 7, velocityPct: 33.5, stopMode: 'brake', mode: 'run', direction: 'reverse' }],
  ['a Smart Motor moving to a position with hold', { device: 'motor', port: '21', mode: 'position', targetPositionDeg: '-90.5', stopMode: 'hold' },
    { device: 'motor', port: 21, velocityPct: 50, stopMode: 'hold', mode: 'position', targetPositionDeg: -90.5 }],
])('generates and runs the settings for %s', (_name, output, expected) => {
  const compiled = compileProject(latchProject());
  if (!compiled.ok) throw new Error('The latch must compile.');
  const assignments = structuredClone(latchProject().hardware);
  compiled.hardwareTags.forEach(({ name, role }, index) => {
    assignments[name] = { ...assignments[name], port: digitalPorts[index], ...(role === 'output' ? output : {}) };
  });
  const bindings = validateAssignments(compiled.hardwareTags, assignments);
  if (!bindings.ok) throw new Error(JSON.stringify(bindings.errors));
  expect(bindings.hardware.Q0).toEqual(expected);
  const bound = bindHardware(compiled.program, bindings.hardware);
  if (!bound.ok) throw new Error(bound.message);
  expect(runNative(`${JSON.stringify(bound.program, null, 2)}\n`, latchScans).map(scan => scan.Q0)).toEqual(latchOutputs);
});

it('passes a value down the rungs in one scan, and up the rungs on the next', () => {
  const copy = (id: number, from: string, to: string) => [leaf('no', id, from), leaf('coil', id + 1, to)];
  const scans = [{ I0: true }, { I0: true }, { I0: true }];
  const down = project([copy(1, 'I0', 'M0'), copy(3, 'M0', 'M1'), copy(5, 'M1', 'Q0')], ['I0', 'M0', 'M1', 'Q0']);
  expect(run(down, scans).map(scan => scan.Q0)).toEqual([true, true, true]);
  const up = project([copy(1, 'M1', 'Q0'), copy(3, 'M0', 'M1'), copy(5, 'I0', 'M0')], ['I0', 'M0', 'M1', 'Q0']);
  expect(run(up, scans).map(scan => scan.Q0)).toEqual([false, false, true]);
});

it('lights only InOrder in the rung order test, until its rungs are moved', () => {
  const scans = [false, true, true, true, false, true, false].map(Button => ({ Button }));
  const lights = (source: Project) => run(source, scans).map(scan => [scan.InOrder, scan.OutOfOrder]);
  const on = [true, false], off = [false, false], both = [true, true], wrong = [false, true];
  expect(lights(rungOrderExample())).toEqual([off, on, on, on, off, on, off]);
  // Rung 3 above rung 2 reads Pressed too early. All of the rungs upside down read it the wrong way around.
  expect(lights(dropRung(rungOrderExample(), 2, 1).project)).toEqual([off, both, both, both, off, both, off]);
  const order = rungOrderExample();
  expect(lights({ ...order, rungs: [...order.rungs].reverse() })).toEqual([off, off, wrong, wrong, off, off, off]);
});

it('drops the belt on release in Find the fault, and latches once the fault is fixed', () => {
  const scans: Record<string, boolean>[] = [{ Start: true }, {}, { Stop: true }, {}];
  const belt = (source: Project) => run(source, scans).map(scan => scan.Belt);
  expect(belt(faultExample())).toEqual([true, false, false, false]);
  // The fix: the parallel contact reads Belt, the motor's own output.
  const fixed = faultExample();
  const branch = fixed.rungs[0].elements[0];
  if (branch.type !== 'branch' || branch.paths[1][0].type === 'branch') throw new Error('Unexpected example layout.');
  branch.paths[1][0].tag = 'Belt';
  expect(belt(fixed)).toEqual([true, true, false, false]);
});

it('evaluates series, parallel, and nested branches', () => {
  // (I0 AND (I1 OR NOT I2)) OR (NOT I0 AND I2)
  const source = project([[branch(
    [leaf('no', 1, 'I0'), branch([leaf('no', 2, 'I1')], [leaf('nc', 3, 'I2')])],
    [leaf('nc', 4, 'I0'), leaf('no', 5, 'I2')],
  ), leaf('coil', 6, 'Q0')]], ['I0', 'I1', 'I2', 'Q0']);
  const scans = inputs(3);
  expect(run(source, scans).map(scan => scan.Q0)).toEqual(scans.map(({ I0, I1, I2 }) => (I0 && (I1 || !I2)) || (!I0 && I2)));
});

it('evaluates the shared condition once for every coil branch', () => {
  // M0 toggles each scan. Q0 must match it, not see the changed M0 in the condition.
  const source = project([[leaf('nc', 1, 'M0'), branch(
    [leaf('coil', 2, 'M0')], [leaf('coil', 3, 'Q0')], [leaf('no', 4, 'I0'), leaf('coil', 5, 'Q1')],
  )]], ['I0', 'M0', 'Q0', 'Q1']);
  const result = run(source, [{ I0: true }, { I0: true }, { I0: false }, { I0: true }]);
  expect(result.map(scan => scan.M0)).toEqual([true, false, true, false]);
  expect(result.map(scan => scan.Q0)).toEqual([true, false, true, false]);
  expect(result.map(scan => scan.Q1)).toEqual([true, false, false, false]);
});

it('lets a contact on a later coil branch see an earlier coil', () => {
  const source = project([[leaf('no', 1, 'I0'), branch(
    [leaf('coil', 2, 'M0')], [leaf('no', 3, 'M0'), leaf('coil', 4, 'Q0')],
  )]], ['I0', 'M0', 'Q0']);
  expect(run(source, [{ I0: true }, { I0: false }]).map(scan => scan.Q0)).toEqual([true, false]);
});

it('keeps a coil wired straight to the rail on', () => {
  expect(run(project([[leaf('coil', 1, 'Q0')]], ['Q0']), [{}, {}]).map(scan => scan.Q0)).toEqual([true, true]);
});

it('latches with set and reset coils, and the later rung wins', () => {
  const source = project([[leaf('no', 1, 'I0'), leaf('set', 2, 'Q0')], [leaf('no', 3, 'I1'), leaf('reset', 4, 'Q0')]], ['I0', 'I1', 'Q0']);
  expect(run(source, latchScans).map(scan => scan.Q0)).toEqual(latchOutputs);
  const setLast = project([[leaf('no', 3, 'I1'), leaf('reset', 4, 'Q0')], [leaf('no', 1, 'I0'), leaf('set', 2, 'Q0')]], ['I0', 'I1', 'Q0']);
  expect(run(setLast, [{ I0: true, I1: true }, { I0: false, I1: false }, { I0: false, I1: true }]).map(scan => scan.Q0))
    .toEqual([true, true, false]);
});

it('toggles a light on each press, with no pulse for a button held at start', () => {
  // [P I0] (M0) makes a one-scan pulse; [M0 /Q0, /M0 Q0] (Q0) flips Q0 on each pulse.
  const source = project([
    [leaf('rising', 1, 'I0'), leaf('coil', 2, 'M0')],
    [branch([leaf('no', 3, 'M0'), leaf('nc', 4, 'Q0')], [leaf('nc', 5, 'M0'), leaf('no', 6, 'Q0')]), leaf('coil', 7, 'Q0')],
    [leaf('falling', 8, 'I0'), leaf('coil', 9, 'Q1')],
  ], ['I0', 'M0', 'Q0', 'Q1']);
  const presses = [true, true, false, true, true, false, false, true, false];
  const result = run(source, presses.map(I0 => ({ I0 })));
  expect(result.map(scan => scan.M0)).toEqual([false, false, false, true, false, false, false, true, false]);
  expect(result.map(scan => scan.Q0)).toEqual([false, false, false, true, true, true, true, false, false]);
  expect(result.map(scan => scan.Q1)).toEqual([false, false, true, false, false, true, false, false, true]);
});

it('runs the set, reset, and edge examples as their comments say', () => {
  expect(run(setResetExample(), latchScans.map(({ I0, I1 }) => ({ Start: I0, Stop: I1 }))).map(scan => scan.Motor)).toEqual(latchOutputs);
  // Held at start, so the first press does not count; then press, release, press, hold, release.
  const presses = [true, false, true, true, false, true, true, true, false];
  expect(run(toggleExample(), presses.map(Button => ({ Button }))).map(scan => scan.Light))
    .toEqual([false, false, true, true, true, false, false, false, false]);
  expect(run(edgeExample(), presses.map(Button => ({ Button }))).map(scan => scan.Light))
    .toEqual([false, false, true, true, false, true, true, true, false]);
});

/** Compile an example with its preset motor setup, give each tag the named port, and run it in the C++ runtime. */
function runWith(source: Project, ports: Record<string, string>, scans: Record<string, boolean | number>[]) {
  const compiled = compileProject(source);
  if (!compiled.ok) throw new Error(compiled.diagnostics.map(d => d.message).join(' '));
  const assignments = Object.fromEntries(Object.entries(source.hardware).map(([name, draft]) =>
    [name, { ...draft, device: draft.device || 'button', port: ports[name] } as AssignmentDraft]));
  const bindings = validateAssignments(compiled.hardwareTags, assignments, source.tags.map(tag => tag.name), new Map(),
    new Set(source.tags.flatMap(tag => tag.type === 'int' ? [tag.name] : [])));
  if (!bindings.ok) throw new Error(JSON.stringify(bindings.errors));
  const bound = bindHardware(compiled.program, bindings.hardware);
  if (!bound.ok) throw new Error(bound.message);
  return { hardware: bound.program.hardware, scans: runNative(`${JSON.stringify(bound.program, null, 2)}\n`, scans) };
}

it('steps the speed tag of Speed steps up and down, past the limits the Brain clamps to', () => {
  const press = (button: string, times: number) => Array.from({ length: times }, () => [{ Run: true, [button]: true }, { Run: true }]).flat();
  const scans = [{}, ...press('Faster', 3), ...press('Slower', 7)];
  const result = runWith(speedExample(), { Run: 'A', Faster: 'B', Slower: 'C', Motor: '1' }, scans);
  expect(result.hardware.Motor).toEqual({ device: 'motor', port: 1, velocityPct: { tag: 'Speed' }, stopMode: 'coast', mode: 'run', direction: 'forward' });
  const speeds = result.scans.map(scan => scan.Speed);
  expect(speeds[0]).toBe(50);
  // 50 + 3 × 25 = 125, which the Brain runs at 100%; then 7 × 25 lower, to -50, which runs the other way at 50%.
  expect([speeds[6], speeds.at(-1)]).toEqual([125, -50]);
  expect(result.scans.slice(1).every(scan => scan.Motor)).toBe(true);
});

it('loads a motor that takes its direction from a tag', () => {
  const scans: Record<string, boolean>[] = [{ Run: true }, { Run: true, Reverse: true }, { Reverse: true }];
  const result = runWith(directionExample(), { Run: 'A', Reverse: 'B', Motor: '1' }, scans);
  expect(result.hardware.Motor).toEqual({ device: 'motor', port: 1, velocityPct: 50, stopMode: 'coast', mode: 'run', direction: { tag: 'Backward' } });
  expect(result.scans.map(scan => [scan.Motor, scan.Backward])).toEqual([[true, false], [true, true], [false, true]]);
});

it('loads a speed, target, and servo position from integer tags', () => {
  // The latch, with its motor's speed from an integer tag that starts at -40 and a MOVE that sets it to 75 while I0 is ON.
  const source = project([...latchProject().rungs.map(rung => rung.elements), [leaf('no', 5, 'I0'), valued('move', 6, 'Speed', 75)]],
    ['I0', 'I1', 'Q0', 'Speed'], { Speed: -40 });
  const bind = (output: Partial<AssignmentDraft>) => {
    const compiled = compileProject({ ...source, hardware: { ...source.hardware, I0: { ...source.hardware.I0, port: 'A' },
      I1: { ...source.hardware.I1, port: 'B' }, Q0: { ...source.hardware.Q0, ...output } } });
    if (!compiled.ok) throw new Error(compiled.diagnostics.map(d => d.message).join(' '));
    const bindings = validateAssignments(compiled.hardwareTags, { ...source.hardware, I0: { ...source.hardware.I0, port: 'A' },
      I1: { ...source.hardware.I1, port: 'B' }, Q0: { ...source.hardware.Q0, ...output } }, source.tags.map(tag => tag.name), new Map(), new Set(['Speed']));
    if (!bindings.ok) throw new Error(JSON.stringify(bindings.errors));
    const bound = bindHardware(compiled.program, bindings.hardware);
    if (!bound.ok) throw new Error(bound.message);
    return bound.program;
  };
  const motor = bind({ device: 'motor', port: '3', velocitySource: 'tag', velocityTag: 'Speed' });
  expect(motor.hardware.Q0).toEqual({ device: 'motor', port: 3, velocityPct: { tag: 'Speed' }, mode: 'run', direction: 'forward', stopMode: 'coast' });
  expect(runNative(`${JSON.stringify(motor, null, 2)}\n`, latchScans).map(scan => [scan.Q0, scan.Speed]))
    .toEqual(latchScans.map((_, i) => [latchOutputs[i], latchScans.slice(0, i + 1).some(scan => scan.I0) ? 75 : -40]));
  const target = bind({ device: 'motor', port: '3', mode: 'position', targetSource: 'tag', targetTag: 'Speed', stopMode: 'hold' });
  expect(target.hardware.Q0).toEqual({ device: 'motor', port: 3, velocityPct: 50, mode: 'position', targetPositionDeg: { tag: 'Speed' }, stopMode: 'hold' });
  expect(runNative(`${JSON.stringify(target, null, 2)}\n`, latchScans).map(scan => scan.Q0)).toEqual(latchOutputs);
  const servo = bind({ device: 'servo', port: 'C', onPositionSource: 'tag', onPositionTag: 'Speed', offPositionPct: '10' });
  expect(servo.hardware.Q0).toEqual({ device: 'servo', port: 'C', onPositionPct: { tag: 'Speed' }, offPositionPct: 10 });
  expect(runNative(`${JSON.stringify(servo, null, 2)}\n`, latchScans).map(scan => scan.Q0)).toEqual(latchOutputs);
});

it('turns the fan on above 60% and off below 40%, holding between', () => {
  const readings = [0, 61, 50, 41, 39, 50, 60, 61];
  const result = runWith(fanExample(), { Knob: 'A', Fan: '1' }, readings.map(Knob => ({ Knob })));
  expect(result.hardware.Knob).toEqual({ device: 'potentiometer', port: 'A' });
  expect(result.scans.map(scan => scan.Fan)).toEqual([false, true, true, true, false, false, false, true]);
  expect(result.scans.map(scan => scan.Knob)).toEqual(readings);
});

it('sets the motor speed from the knob, and checks each analog sensor', () => {
  const knob = runWith(speedKnobExample(), { Run: 'A', Knob: 'B', Motor: '2' }, [{ Run: true, Knob: 35 }]);
  expect(knob.hardware.Motor).toMatchObject({ velocityPct: { tag: 'Knob' } });
  expect(knob.scans[0]).toMatchObject({ Motor: true, Knob: 35 });
  const test = runWith(analogTestExample(), { Knob: 'A', Light: 'B', Line: 'C', KnobHigh: 'D', LightHigh: 'E', LineHigh: 'F' },
    [{ Knob: 51, Light: 50, Line: 100 }]);
  expect(Object.values(test.hardware).map(binding => binding.device)).toEqual(['potentiometer', 'lightSensor', 'lineTracker', 'led', 'led', 'led']);
  expect([test.scans[0].KnobHigh, test.scans[0].LightHigh, test.scans[0].LineHigh]).toEqual([true, false, true]);
});

it("reads a Smart Motor's position and speed, and a motor that nothing drives", () => {
  const scans = [{ Run: true, Turned: 0, Spin: 0, Dial: 0 }, { Run: true, Turned: 361, Spin: 151, Dial: -91 }, { Run: false, Turned: 361, Spin: -150, Dial: 91 }];
  const result = runWith(motorFeedbackExample(), { Run: 'A', Reset: 'B', Motor: '1', Dial: '2' }, scans);
  expect([result.hardware.Turned, result.hardware.Spin, result.hardware.Dial]).toEqual([
    { device: 'motorPosition', port: 1 }, { device: 'motorSpeed', port: 1 }, { device: 'motorPosition', port: 2 }]);
  expect(result.scans.map(scan => [scan.Motor, scan.TurnedPast, scan.Fast, scan.DialPast])).toEqual([
    [true, false, false, false], [true, true, true, false], [false, true, false, true]]);
  expect(result.scans.map(scan => scan.Dial)).toEqual([0, -91, 91]);
});

it('reads Distance, Optical, and Rotation Sensors, two readings sharing each port', () => {
  const scans: Record<string, boolean | number>[] = [{ Far: 9999, Bright: 50, Hue: 0, Angle: 0, Turns: 0 }, { Shine: true, Far: 199, Bright: 51, Hue: 120, Angle: 181, Turns: 361 },
    { Far: 200, Bright: 10, Hue: 150, Angle: 359, Turns: -400 }];
  const result = runWith(smartSensorExample(), { Shine: 'A', Far: '1', Bright: '2', Hue: '2', Angle: '3', Turns: '3', Near: 'B', Lit: 'C', Green: 'D', Past: 'E' }, scans);
  expect(['Far', 'Bright', 'Hue', 'Angle', 'Turns'].map(name => result.hardware[name])).toEqual([{ device: 'distance', port: 1 },
    { device: 'opticalBrightness', port: 2, light: { tag: 'Shine' } }, { device: 'opticalHue', port: 2, light: { tag: 'Shine' } },
    { device: 'rotationAngle', port: 3 }, { device: 'rotationPosition', port: 3 }]);
  expect(result.scans.map(scan => [scan.Near, scan.Lit, scan.Green, scan.Past, scan.Half])).toEqual([
    [false, false, false, false, false], [true, true, true, true, true], [false, false, false, false, true]]);
});

it('stops the motor short of a wall, and runs it with nothing in view', () => {
  const scans: Record<string, boolean | number>[] = [{ Far: 9999 }, { Start: true, Far: 9999 }, { Far: 500 }, { Far: 199 }, { Start: true, Far: 150 }, { Far: 9999 }, { Start: true, Far: 9999 }, { Stop: true, Far: 9999 }];
  const result = runWith(wallExample(), { Start: 'A', Stop: 'B', Far: '2', Drive: '1' }, scans);
  expect(result.hardware.Far).toEqual({ device: 'distance', port: 2 });
  expect(result.scans.map(scan => scan.Drive)).toEqual([false, true, true, false, false, false, true, false]);
});

it('lights In range from the low limit to the high limit, both included, and Out of range elsewhere', () => {
  const readings = [0, 39, 40, 41, 59, 60, 61, 100];
  const result = runWith(middleExample(), { Knob: 'A', Middle: 'B', Outside: 'C' }, readings.map(Knob => ({ Knob })));
  expect(result.scans.map(scan => scan.Middle)).toEqual([false, false, true, true, true, true, false, false]);
  expect(result.scans.map(scan => scan.Outside)).toEqual([true, true, false, false, false, false, true, true]);
});

it('scales a distance onto a speed, rounding halves away from zero, and limits it', () => {
  // (Far − 200) × 100 ÷ 800: 204 is 0.5 and rounds up; 196 is −0.5 and rounds down, then Limit raises it to 0.
  const readings = [9999, 1001, 1000, 600, 204, 203, 200, 196, 0];
  const result = runWith(slowWallExample(), { Start: 'A', Stop: 'B', Far: '1', Drive: '2' }, readings.map(Far => ({ Start: true, Far })));
  expect(result.hardware.Drive).toMatchObject({ velocityPct: { tag: 'Speed' }, stopMode: 'brake' });
  expect(result.scans.map(scan => scan.Speed)).toEqual([100, 100, 100, 50, 1, 0, 0, 0, 0]);
  expect(result.scans.every(scan => scan.Drive)).toBe(true);
});

it('scales past the ends without Limit, and stops when an input range from tags is empty', () => {
  const scale = { type: 'scale', id: 2, tag: 'Out', value: 'In', value2: 'Low', value3: 'High', value4: 1000, value5: 0 } as const;
  const source = project([[leaf('no', 1, 'I0'), scale], [leaf('no', 3, 'I0'), leaf('coil', 4, 'Q0')]], ['I0', 'Q0', 'In', 'Low', 'High', 'Out'],
    { In: -3, Low: 0, High: 4, Out: 0 });
  const ports = { I0: 'A', Q0: 'B' };
  const lit = { ...source, hardware: { ...source.hardware, Q0: { ...source.hardware.Q0, device: 'led' as const } } };
  const at = (values: Record<string, number>) => runWith({ ...lit, tags: lit.tags.map(tag => tag.name in values ? { ...tag, initial: values[tag.name] } : tag) },
    ports, [{ I0: true }]).scans[0].Out;
  // A reversed output range turns the scale around: −3 of 0–4 is 1750, 750 past 1000; 6 is −500, 500 below 0.
  expect([at({}), at({ In: 6 }), at({ In: 1 })]).toEqual([1750, -500, 750]);
  expect(() => at({ High: 0 })).toThrow('scan 0 failed: error 5 (source 2)');
});

it('zeroes the motor on each press of Step, and keeps it moving to 90° until Stop', () => {
  // The first scan has Step released: a button held at start is not a press.
  const scans: Record<string, boolean>[] = [{}, { Step: true }, { Step: true }, { Step: false }, { Step: true }, { Stop: true }];
  const result = runWith(quarterTurnsExample(), { Step: 'A', Stop: 'B', Turn: '4' }, scans);
  expect([result.hardware.Turn, result.hardware.Zero]).toEqual([
    { device: 'motor', port: 4, velocityPct: 50, mode: 'position', targetPositionDeg: 90, stopMode: 'hold' }, { device: 'motorZero', port: 4 }]);
  // Zero is ON for the one scan of each press; the Brain zeroes as it turns ON, and starts the move that is ON again.
  expect(result.scans.map(scan => [scan.Zero, scan.Turn])).toEqual([[false, false], [true, true], [false, true], [false, true], [true, true], [false, false]]);
});

it('loads a program with a set-up output that no rung uses, and holds it OFF', () => {
  const lamp = addTag(latchProject(), 'Lamp', 'output');
  // Ports are set before compiling, since only a finished setup brings an unused tag into the program.
  const source = { ...lamp, hardware: { ...lamp.hardware, I0: { ...lamp.hardware.I0, device: 'digitalInput' as const, port: 'A' },
    I1: { ...lamp.hardware.I1, device: 'digitalInput' as const, port: 'B' }, Q0: { ...lamp.hardware.Q0, device: 'motor' as const, port: '1' },
    Lamp: { ...lamp.hardware.Lamp, device: 'led' as const, port: 'H' } } };
  const result = runWith(source, { I0: 'A', I1: 'B', Q0: '1', Lamp: 'H' }, latchScans);
  expect(result.hardware.Lamp).toEqual({ device: 'led', port: 'H' });
  expect(result.scans.map(scan => [scan.Q0, scan.Lamp])).toEqual(latchOutputs.map(on => [on, false]));
});

it('loads a forward and reverse motor pair on one port', () => {
  const scans: Record<string, boolean>[] = [{ Forward: true }, { Forward: true, Back: true }, { Back: true }];
  const result = runWith(motorPairExample(), { Forward: 'A', Back: 'B', Ahead: '4', Astern: '4' }, scans);
  expect([result.hardware.Ahead, result.hardware.Astern]).toMatchObject([{ port: 4, direction: 'forward' }, { port: 4, direction: 'reverse' }]);
  // Both tags are ON together; the Brain stops the motor then.
  expect(result.scans.map(scan => [scan.Ahead, scan.Astern])).toEqual([[true, false], [true, true], [false, true]]);
});

it('loads a forward and reverse pair of MC29 motors', () => {
  const pair = motorPairExample();
  const mc29 = { ...pair, hardware: Object.fromEntries(Object.entries(pair.hardware).map(([name, draft]) =>
    [name, draft.device === 'motor' ? { ...draft, device: 'threeWireMotor' as const } : draft])) };
  expect(runWith(mc29, { Forward: 'A', Back: 'B', Ahead: 'H', Astern: 'H' }, [{ Back: true }]).scans).toEqual([
    { Forward: false, Back: true, Ahead: false, Astern: true }]);
});

it('loads a Smart Motor that takes its stop mode from a tag', () => {
  const scans: Record<string, boolean>[] = [{ Run: true }, { Brake: true }, {}];
  const result = runWith(brakeExample(), { Run: 'A', Brake: 'B', Motor: '2' }, scans);
  expect(result.hardware.Motor).toEqual({ device: 'motor', port: 2, velocityPct: 100, mode: 'run', direction: 'forward', stopMode: { tag: 'Braking' } });
  expect(result.scans.map(scan => [scan.Motor, scan.Braking])).toEqual([[true, false], [false, true], [false, false]]);
});

// Integer tags, compares, and MOVE, as the production loader and core run them. The editor does not emit these
// yet, so the program is written out here.
it('runs integer tags, every compare, and MOVE in the production runtime', () => {
  const read = (tag: string) => ['READ', tag];
  const program = {
    format: 'vex-plc', version: 2, name: 'Integers', scanIntervalMs: 20,
    tags: [
      { name: 'I0', type: 'bool', role: 'input' }, { name: 'I1', type: 'bool', role: 'input' },
      { name: 'Count', type: 'int', role: 'internal', initial: -2 }, { name: 'Limit', type: 'int', role: 'internal', initial: 3 },
      { name: 'EQ', type: 'bool', role: 'internal' }, { name: 'NE', type: 'bool', role: 'internal' }, { name: 'GT', type: 'bool', role: 'internal' },
      { name: 'GE', type: 'bool', role: 'internal' }, { name: 'LT', type: 'bool', role: 'internal' }, { name: 'LE', type: 'bool', role: 'internal' },
    ],
    networks: [
      // I0 moves the limit into Count; I1 moves the smallest 32-bit number. Both on: the later rung wins.
      { sourceNodeId: 1, evaluate: [read('I0'), ['MOVE', 'Limit', 'Count']], instructionSourceNodeIds: [2, 3] },
      { sourceNodeId: 4, evaluate: [read('I1'), ['MOVE', -2147483648, 'Count']], instructionSourceNodeIds: [5, 6] },
      ...(['EQ', 'NE', 'GT', 'GE', 'LT', 'LE'] as const).map((op, i) =>
        ({ sourceNodeId: 10 + i, evaluate: [[op, 'Count', 3], ['WRITE', op]], instructionSourceNodeIds: [20 + i, 30 + i] })),
    ],
    hardware: { I0: { device: 'digitalInput', port: 'A' }, I1: { device: 'digitalInput', port: 'B' } },
  };
  const scans = runNative(`${JSON.stringify(program, null, 2)}\n`, [{}, { I0: true }, {}, { I1: true }, { I0: true, I1: true }]);
  const compares = (count: number) => ({ EQ: count === 3, NE: count !== 3, GT: count > 3, GE: count >= 3, LT: count < 3, LE: count <= 3 });
  expect(scans).toEqual([-2, 3, 3, -2147483648, -2147483648].map(count =>
    ({ I0: expect.any(Boolean), I1: expect.any(Boolean), Count: count, Limit: 3, ...compares(count) })));
});

// The editor's own compiler output for compares and Move, run in the production runtime.
it('runs the Integer display test example from the editor', () => {
  const scans = run(integerExample(), [{}, { Small: true }, {}, { Wide: true }, { Clear: true }, {}, { Small: true, Clear: true }]);
  expect(scans.map(scan => scan.Count)).toEqual([7, 1234, 1234, -2147483648, 0, 0, 0]);
  expect(scans.map(scan => scan.NotZero)).toEqual([true, true, true, true, false, false, false]);
});

// Hand-written IR: every timer and counter instruction, through the production loader and core, with timestamps from
// the test.
it('runs timers, counters, and RES in the production runtime', () => {
  const read = (tag: string) => ['READ', tag];
  const program = {
    format: 'vex-plc', version: 2, name: 'Timers and counters', scanIntervalMs: 20,
    tags: [
      { name: 'Go', type: 'bool', role: 'input' }, { name: 'Clear', type: 'bool', role: 'input' },
      { name: 'On', type: 'timer', role: 'internal' }, { name: 'Off', type: 'timer', role: 'internal' },
      { name: 'Pulse', type: 'timer', role: 'internal' }, { name: 'Up', type: 'counter', role: 'internal' },
      { name: 'Down', type: 'counter', role: 'internal' }, { name: 'Limit', type: 'int', role: 'internal', initial: 2 },
      { name: 'Done', type: 'bool', role: 'internal' },
    ],
    networks: [
      ...(['TON', 'TOF', 'TP'] as const).map((op, i) =>
        ({ sourceNodeId: 1 + i, evaluate: [read('Go'), [op, ['On', 'Off', 'Pulse'][i], 100]], instructionSourceNodeIds: [10 + i, 20 + i] })),
      { sourceNodeId: 4, evaluate: [read('Go'), ['CTU', 'Up', 2]], instructionSourceNodeIds: [14, 24] },
      { sourceNodeId: 5, evaluate: [read('Go'), ['CTD', 'Down', 'Limit']], instructionSourceNodeIds: [15, 25] },
      // Clear resets both counters: an up counter to 0, a down counter to its preset.
      { sourceNodeId: 6, evaluate: [read('Clear'), ['DUP'], ['RES', 'Up'], ['RES', 'Down']], instructionSourceNodeIds: [16, 6, 26, 36] },
      { sourceNodeId: 7, evaluate: [read('Up'), ['WRITE', 'Done']], instructionSourceNodeIds: [17, 27] },
    ],
    hardware: { Go: { device: 'digitalInput', port: 'A' }, Clear: { device: 'digitalInput', port: 'B' } },
  };
  const scans = runNative(`${JSON.stringify(program, null, 2)}\n`,
    [{}, { Go: true }, { Go: true }, {}, { Go: true }, { Clear: true }], [0, 20, 40, 140, 160, 200]);
  const at = (value: number, done: boolean) => ({ value, done });
  expect(scans.map(({ On, Off, Pulse, Up, Down, Done }) => ({ On, Off, Pulse, Up, Down, Done }))).toEqual([
    { On: at(0, false), Off: at(0, false), Pulse: at(0, false), Up: at(0, false), Down: at(0, true), Done: false },
    { On: at(0, false), Off: at(0, true), Pulse: at(0, true), Up: at(1, false), Down: at(-1, true), Done: false },
    { On: at(20, false), Off: at(0, true), Pulse: at(20, true), Up: at(1, false), Down: at(-1, true), Done: false },
    // Go off: the on-delay rests, the off-delay starts, and the pulse, 120 ms on, has ended.
    { On: at(0, false), Off: at(0, true), Pulse: at(0, false), Up: at(1, false), Down: at(-1, true), Done: false },
    { On: at(0, false), Off: at(0, true), Pulse: at(0, true), Up: at(2, true), Down: at(-2, true), Done: true },
    // Clear: RES runs after the counters, so they end this scan reset, and Done, read later, sees it.
    { On: at(0, false), Off: at(0, true), Pulse: at(40, true), Up: at(0, false), Down: at(2, false), Done: false },
  ]);
});

// The editor's own timer and counter output, run in the production runtime with timestamps from the test.
it('runs the Timed runs example: 3 seconds a run, 3 runs until Stop', () => {
  // A press of Start, then each scan named by its time in milliseconds.
  const runOnce = (from: number) => [[{ Start: true }, from], [{}, from + 20], [{}, from + 3020], [{}, from + 3040], [{}, from + 3060]] as const;
  const steps = [[{}, 0] as const, ...runOnce(20), ...runOnce(4000), ...runOnce(8000), [{ Start: true }, 12000] as const, [{}, 12020] as const,
    [{ Stop: true }, 12040] as const, [{ Start: true }, 12060] as const];
  const scans = run(timedRunsExample(), steps.map(([inputs]) => inputs), { device: 'led' }, steps.map(([, time]) => time));
  const runs = [true, true, true, false, false];
  expect(scans.map(scan => scan.Motor)).toEqual([false, ...runs, ...runs, ...runs, false, false, false, true]);
  expect(scans.map(scan => (scan.Runs as { value: number }).value)).toEqual(
    [0, 0, 0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 0, 0]);
});

it('runs the Timer and counter test example', () => {
  const steps: [Record<string, boolean>, number][] = [
    [{}, 0], [{ Hold: true }, 20], [{ Hold: true }, 5000], [{ Hold: true }, 5020], [{}, 5040], [{}, 10020], [{}, 10040],
    // Both buttons load Down's preset first; the Reset rung comes after the counters, so it wins.
    [{ Hold: true, Press: true }, 10900], [{}, 10920],
    ...Array.from({ length: 5 }, (_, i): [Record<string, boolean>, number][] => [[{ Press: true }, 11000 + i * 40], [{}, 11020 + i * 40]]).flat(),
    [{ Hold: true }, 12000], [{ Hold: true, Press: true }, 12020],
  ];
  const scans = run(timerTestExample(), steps.map(([inputs]) => inputs), { device: 'led' }, steps.map(([, time]) => time));
  const block = (scan: (typeof scans)[number], name: string) => scan[name] as { value: number; done: boolean };
  expect(scans.slice(0, 7).map(scan => [scan.OnLight, block(scan, 'OffDelay').done, scan.PulseLight].map(Number).join(''))).toEqual(
    ['000', '011', '011', '110', '010', '010', '000']);
  expect(scans.slice(7).map(scan => [block(scan, 'Up').value, block(scan, 'Down').value, block(scan, 'Up').done])).toEqual([
    [0, 5, false], [0, 5, false],
    [1, 4, false], [1, 4, false], [2, 3, false], [2, 3, false], [3, 2, false], [3, 2, false], [4, 1, false], [4, 1, false],
    [5, 0, true], [5, 0, true],
    // Hold alone counts nothing; Press added to it is a press, but the Reset rung after the counters wins.
    [5, 0, true], [0, 5, false],
  ]);
});

// Hand-written IR: math and ABS, clamped at the 32-bit limits, through the production loader and core.
it('runs ADD, SUB, MUL, DIV, and MOD in the production runtime', () => {
  const program = {
    format: 'vex-plc', version: 2, name: 'Math', scanIntervalMs: 20,
    tags: [
      { name: 'Go', type: 'bool', role: 'input' }, { name: 'Lit', type: 'bool', role: 'output' },
      ...['Sum', 'Diff', 'Product', 'Quotient', 'Rest', 'Big', 'Size'].map(name => ({ name, type: 'int', role: 'internal' })),
      { name: 'Seven', type: 'int', role: 'internal', initial: -7 }, { name: 'Divisor', type: 'int', role: 'internal', initial: 2 },
    ],
    networks: [
      { sourceNodeId: 1, evaluate: [['CONST', true], ['WRITE', 'Lit']], instructionSourceNodeIds: [1, 1] },
      { sourceNodeId: 2, evaluate: [['READ', 'Go'], ['DUP'], ['DUP'], ['DUP'], ['DUP'], ['DUP'], ['DUP'],
        ['ADD', 2147483647, 1, 'Sum'], ['SUB', 'Seven', 'Divisor', 'Diff'], ['MUL', -65536, 65536, 'Product'],
        ['DIV', 'Seven', 'Divisor', 'Quotient'], ['MOD', 'Seven', 'Divisor', 'Rest'], ['DIV', -2147483648, -1, 'Big'], ['ABS', 'Seven', 'Size']],
      instructionSourceNodeIds: [2, 2, 2, 2, 2, 2, 2, 3, 4, 5, 6, 7, 8, 11] },
      // Go and I0 together divide by zero.
      { sourceNodeId: 9, evaluate: [['READ', 'Go'], ['READ', 'I0'], ['AND'], ['MOD', 1, 0, 'Rest']], instructionSourceNodeIds: [9, 9, 9, 10] },
    ],
    hardware: { Go: { device: 'digitalInput', port: 'A' }, I0: { device: 'digitalInput', port: 'B' }, Lit: { device: 'led', port: 'H' } },
  };
  program.tags.splice(1, 0, { name: 'I0', type: 'bool', role: 'input' });
  const scans = runNative(`${JSON.stringify(program, null, 2)}\n`, [{}, { Go: true }]);
  const numbers = ({ Sum, Diff, Product, Quotient, Rest, Big, Size }: Record<string, unknown>) => ({ Sum, Diff, Product, Quotient, Rest, Big, Size });
  expect(scans.map(numbers)).toEqual([
    { Sum: 0, Diff: 0, Product: 0, Quotient: 0, Rest: 0, Big: 0, Size: 0 },
    { Sum: 2147483647, Diff: -9, Product: -2147483648, Quotient: -3, Rest: -1, Big: 2147483647, Size: 7 },
  ]);
  expect(() => runNative(`${JSON.stringify(program)}\n`, [{}, { Go: true, I0: true }])).toThrow('scan 1 failed: error 5 (source 10)');
});

// The editor's own math output, run in the production runtime.
it('runs the Boxes of six example', () => {
  const presses = Array.from({ length: 13 }, (): Record<string, boolean>[] => [{ Part: true }, {}]).flat();
  const scans = run(boxesExample(), [{}, ...presses, { Clear: true }]);
  const at = (parts: number) => scans[parts * 2];
  expect([0, 5, 6, 7, 12, 13].map(parts => [at(parts).Parts, at(parts).Boxes, at(parts).Left, at(parts).Full])).toEqual([
    [0, 0, 0, false], [5, 0, 5, false], [6, 1, 0, true], [7, 1, 1, false], [12, 2, 0, true], [13, 2, 1, false]]);
  expect([scans.at(-1)!.Parts, scans.at(-1)!.Boxes, scans.at(-1)!.Left, scans.at(-1)!.Full]).toEqual([0, 0, 0, false]);
});

it('runs the Math test example, up to the limit and then dividing by zero', () => {
  const scans = run(mathTestExample(), [{}, { Press: true }, {}, { Press: true }, {}, { Press: true }, {}]);
  const results = ({ Total, Negative, Double, Quotient, Rest, Size, AtLimit, Running }: Record<string, unknown>) =>
    [Total, Negative, Double, Quotient, Rest, Size, AtLimit, Running];
  expect([0, 2, 4, 6].map(i => results(scans[i]))).toEqual([
    [0, 0, 0, 0, 0, 0, false, true],
    [1_000_000_000, -1_000_000_000, -2_000_000_000, 142_857_142, 6, 1_000_000_000, false, true],
    [2_000_000_000, -2_000_000_000, -2_147_483_648, 285_714_285, 5, 2_000_000_000, false, true],
    [2_147_483_647, -2_147_483_647, -2_147_483_648, 306_783_378, 1, 2_147_483_647, true, true],
  ]);
  const hold = mathTestExample().rungs[4].elements[1] as { id: number };
  expect(() => run(mathTestExample(), [{}, { Hold: true }])).toThrow(`scan 1 failed: error 5 (source ${hold.id})`);
});
