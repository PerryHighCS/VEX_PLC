import { describe, expect, it } from 'vitest';
import { createAssignments, portOf, settingSources, validateAssignments } from '../src/hardware/assignments';
import type { HardwareTag } from '../src/hardware/types';

const tags: HardwareTag[] = [{ name: 'I0', role: 'input' }, { name: 'I1', role: 'input' }, { name: 'Q0', role: 'output' }];
const assigned = () => ({
  I0: { ...createAssignments(tags).I0, device: 'digitalInput' as const, port: 'A', velocityPct: '' },
  I1: { ...createAssignments(tags).I1, device: 'digitalInput' as const, port: 'B', velocityPct: '' },
  Q0: { ...createAssignments(tags).Q0, device: 'motor' as const, port: '1', velocityPct: '50' },
});
describe('hardware assignments', () => {
  it('requires explicit output devices and ports', () => {
    const draft = createAssignments(tags);
    expect(draft.Q0.device).toBe('');
    expect(validateAssignments(tags, draft)).toMatchObject({ ok: false, assigned: 0 });
    expect(validateAssignments(tags, {})).toMatchObject({ ok: false, assigned: 0 });
  });
  it('returns typed bindings only when the whole mapping is valid', () => {
    expect(validateAssignments(tags, assigned())).toMatchObject({ ok: true, assigned: 3, hardware: {
      I0: { device: 'digitalInput', port: 'A' }, I1: { device: 'digitalInput', port: 'B' },
      Q0: { device: 'motor', port: 1, velocityPct: 50 },
    } });
  });
  it('detects shared three-wire ports across input and output devices', () => {
    const draft = { ...assigned(), Q0: { ...assigned().Q0, device: 'digitalOutput' as const, port: 'A', velocityPct: '' } };
    const result = validateAssignments(tags, draft);
    expect(result.ok).toBe(false);
    expect(result.errors.I0.port).toContain('Q0');
    expect(result.errors.Q0.port).toContain('I0');
  });
  it('detects duplicate motor ports', () => {
    const result = validateAssignments([...tags, { name: 'Q1', role: 'output' }], {
      ...assigned(), Q1: { ...assigned().Q0, device: 'motor', port: '1', velocityPct: '25' },
    });
    expect(result.ok).toBe(false);
    expect(result.errors.Q0.port).toContain('Q1');
    expect(result.errors.Q1.port).toContain('Q0');
  });
  it('exports digital outputs without motor-only fields', () => {
    const result = validateAssignments(tags, { ...assigned(), Q0: { ...assigned().Q0, device: 'digitalOutput', port: 'H', velocityPct: 'invalid' } });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.hardware.Q0).toEqual({ device: 'digitalOutput', port: 'H' });
  });
  it.each(['', '0', '22', '1.5', 'A'])('rejects invalid motor port %s', port => {
    const draft = assigned(); draft.Q0.port = port;
    expect(validateAssignments(tags, draft).errors.Q0.port).toBeDefined();
  });
  it.each(['', 'I', '1', 'a'])('rejects invalid digital port %s', port => {
    const draft = assigned(); draft.I0.port = port;
    expect(validateAssignments(tags, draft).errors.I0.port).toBeDefined();
  });
  it.each(['', ' ', '-1', '101', 'NaN', 'Infinity'])('rejects invalid velocity %s', velocity => {
    const draft = assigned(); draft.Q0.velocityPct = velocity;
    expect(validateAssignments(tags, draft).errors.Q0.velocityPct).toBeDefined();
  });
  it.each(['0', '100', '25.5'])('accepts velocity %s', velocity => {
    const draft = assigned(); draft.Q0.velocityPct = velocity; draft.Q0.port = '21';
    expect(validateAssignments(tags, draft).ok).toBe(true);
  });
  it('rejects incompatible device roles', () => {
    expect(validateAssignments(tags, { ...assigned(), I0: { ...assigned().I0, device: 'motor', port: '2', velocityPct: '50' } }).errors.I0.device).toBeDefined();
    expect(validateAssignments(tags, { ...assigned(), Q0: { ...assigned().Q0, device: 'digitalInput', port: 'H', velocityPct: '' } }).errors.Q0.device).toBeDefined();
  });
  it('exports three-wire motors with speed and direction, without position or braking fields', () => {
    const result = validateAssignments(tags, { ...assigned(), Q0: {
      ...assigned().Q0, device: 'threeWireMotor', port: 'H', direction: 'reverse',
    } });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.hardware.Q0).toEqual({ device: 'threeWireMotor', port: 'H', velocityPct: 50, direction: 'reverse' });
  });
  it.each(['threeWireMotor', 'servo'] as const)('shares A–H across inputs and %s', device => {
    const result = validateAssignments(tags, { ...assigned(), Q0: {
      ...assigned().Q0, device, port: 'A', onPositionPct: '0', offPositionPct: '100',
    } });
    expect(result.ok).toBe(false);
    expect(result.errors.Q0.port).toContain('I0');
    expect(result.errors.I0.port).toContain('Q0');
  });
  it('detects conflicts between a three-wire motor and a servo', () => {
    const result = validateAssignments([...tags, { name: 'Q1', role: 'output' }], {
      ...assigned(),
      Q0: { ...assigned().Q0, device: 'threeWireMotor', port: 'H' },
      Q1: { ...assigned().Q0, device: 'servo', port: 'H', onPositionPct: '0', offPositionPct: '100' },
    });
    expect(result.errors.Q0.port).toContain('Q1');
    expect(result.errors.Q1.port).toContain('Q0');
  });
  it('exports servo ON/OFF endpoint positions without velocity', () => {
    const result = validateAssignments(tags, { ...assigned(), Q0: {
      ...assigned().Q0, device: 'servo', port: 'H', onPositionPct: '100', offPositionPct: '0', velocityPct: 'ignored',
    } });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.hardware.Q0).toEqual({ device: 'servo', port: 'H', onPositionPct: 100, offPositionPct: 0 });
  });
  it.each(['', '-1', '101', 'Infinity'])('rejects invalid servo positions %s', value => {
    const result = validateAssignments(tags, { ...assigned(), Q0: {
      ...assigned().Q0, device: 'servo', port: 'H', onPositionPct: value, offPositionPct: value,
    } });
    expect(result.errors.Q0.onPositionPct).toBeDefined();
    expect(result.errors.Q0.offPositionPct).toBeDefined();
  });
  it.each(['0', '-360', '45.5'])('exports absolute Smart Motor target %s', targetPositionDeg => {
    const result = validateAssignments(tags, { ...assigned(), Q0: {
      ...assigned().Q0, mode: 'position', targetPositionDeg, stopMode: 'hold',
    } });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.hardware.Q0).toEqual({ device: 'motor', port: 1, velocityPct: 50,
      mode: 'position', targetPositionDeg: Number(targetPositionDeg), stopMode: 'hold' });
  });
  it.each(['', ' ', 'NaN', 'Infinity'])('rejects invalid Smart Motor target %s', targetPositionDeg => {
    expect(validateAssignments(tags, { ...assigned(), Q0: {
      ...assigned().Q0, mode: 'position', targetPositionDeg,
    } }).errors.Q0.targetPositionDeg).toBeDefined();
  });
  it('omits stale position fields in run mode', () => {
    const result = validateAssignments(tags, { ...assigned(), Q0: {
      ...assigned().Q0, mode: 'run', targetPositionDeg: 'invalid', direction: 'reverse', stopMode: 'brake',
    } });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.hardware.Q0).toEqual({ device: 'motor', port: 1, velocityPct: 50,
      mode: 'run', direction: 'reverse', stopMode: 'brake' });
  });
});

describe('motor directions', () => {
  const four: HardwareTag[] = [...tags, { name: 'Q1', role: 'output' }];
  const motor = (extra: object) => ({ ...assigned().Q0, ...extra });
  it('takes a direction from another tag, and only from one that exists', () => {
    const run = (directionTag: string, names?: string[]) =>
      validateAssignments(tags, { ...assigned(), Q0: motor({ direction: 'tag', directionTag }) }, names);
    expect(run('I1')).toMatchObject({ ok: true, hardware: { Q0: { mode: 'run', direction: { tag: 'I1' } } } });
    expect(run('M0', ['I0', 'I1', 'Q0', 'M0'])).toMatchObject({ ok: true, hardware: { Q0: { direction: { tag: 'M0' } } } });
    expect(run('').errors.Q0.direction).toContain('Choose the tag');
    expect(run('Q0').errors.Q0.direction).toContain('cannot set its own direction');
    expect(run('Gone').errors.Q0.direction).toContain('Gone does not exist');
    // An integer tag cannot set a direction; a bit beside it still can.
    const names = ['I0', 'I1', 'Q0', 'Count'];
    const withInteger = (directionTag: string) =>
      validateAssignments(tags, { ...assigned(), Q0: motor({ direction: 'tag', directionTag }) }, names, new Map([['Count', 'an integer tag']]));
    expect(withInteger('Count').errors.Q0.direction).toBe('Count is an integer tag. Choose a bit to set the direction.');
    expect(withInteger('I1').ok).toBe(true);
    const timer = validateAssignments(tags, { ...assigned(), Q0: motor({ direction: 'tag', directionTag: 'Delay' }) }, ['I0', 'I1', 'Q0', 'Delay'],
      new Map([['Delay', 'a timer']]));
    expect(timer.errors.Q0.direction).toBe('Delay is a timer. Choose a bit to set the direction.');
    expect(validateAssignments(tags, { ...assigned(), Q0: { ...motor({ direction: 'tag', directionTag: 'I1' }), device: 'threeWireMotor', port: 'C' } }))
      .toMatchObject({ ok: true, hardware: { Q0: { device: 'threeWireMotor', direction: { tag: 'I1' } } } });
    // A motor moving to a position has no direction, so the setting is not checked.
    expect(validateAssignments(tags, { ...assigned(), Q0: motor({ mode: 'position', targetPositionDeg: '90', direction: 'tag', directionTag: '' }) }).ok).toBe(true);
  });
  it('lets a forward and a reverse motor share a port', () => {
    const pair = (q0: object, q1: object) => validateAssignments(four, { ...assigned(), Q0: motor(q0), Q1: motor({ ...q0, direction: 'reverse', ...q1 }) });
    expect(pair({}, {})).toMatchObject({ ok: true, hardware: { Q0: { port: 1, direction: 'forward' }, Q1: { port: 1, direction: 'reverse' } } });
    const mc29 = { device: 'threeWireMotor', port: 'C' };
    expect(pair(mc29, {}).ok).toBe(true);
    expect(pair({}, { direction: 'forward' }).errors.Q1.port).toContain('Make one forward');
    expect(pair({}, { stopMode: 'brake' }).errors.Q0.port).toContain('"When OFF"');
    expect(pair({ direction: 'tag', directionTag: 'I0' }, {}).errors.Q1.port).toContain('not directions from a tag');
    expect(pair({}, { mode: 'position', targetPositionDeg: '0' }).errors.Q0.port).toContain('both run');
    expect(pair(mc29, { device: 'servo' }).errors.Q0.port).toContain('Port is also assigned to Q1');
    const three = validateAssignments([...four, { name: 'Q2', role: 'output' }],
      { ...assigned(), Q0: motor({}), Q1: motor({ direction: 'reverse' }), Q2: motor({ direction: 'reverse' }) });
    expect(three.errors.Q2.port).toContain('Only two motors');
  });
  it('takes a Smart Motor stop mode from another tag, in run mode only', () => {
    const run = (stop: object) => validateAssignments(tags, { ...assigned(), Q0: motor({ stopMode: 'tag', ...stop }) });
    expect(run({ stopTag: 'I1' })).toMatchObject({ ok: true, hardware: { Q0: { mode: 'run', stopMode: { tag: 'I1' } } } });
    expect(run({ stopTag: '' }).errors.Q0.stopMode).toContain('Choose the tag that sets the stop mode');
    expect(run({ stopTag: 'Q0' }).errors.Q0.stopMode).toContain('cannot set its own stop mode');
    expect(validateAssignments(tags, { ...assigned(), Q0: motor({ stopMode: 'tag', stopTag: 'Count' }) }, ['I0', 'I1', 'Q0', 'Count'], new Map([['Count', 'an integer tag']]))
      .errors.Q0.stopMode).toBe('Count is an integer tag. Choose a bit to set the stop mode.');
    expect(run({ stopTag: 'I1', mode: 'position', targetPositionDeg: '90' }).errors.Q0.stopMode).toContain('needs a fixed stop mode');
    // An MC29 has no stop mode, so the setting is not checked.
    expect(validateAssignments(tags, { ...assigned(), Q0: motor({ device: 'threeWireMotor', port: 'C', stopMode: 'tag', stopTag: '' }) }).ok).toBe(true);
    const pair = (q1: object) => validateAssignments(four, { ...assigned(), Q0: motor({ stopMode: 'tag', stopTag: 'I0' }),
      Q1: motor({ direction: 'reverse', stopMode: 'tag', stopTag: 'I0', ...q1 }) });
    expect(pair({}).ok).toBe(true);
    expect(pair({ stopTag: 'I1' }).errors.Q0.port).toContain('"When OFF"');
    expect(pair({ stopMode: 'brake' }).errors.Q0.port).toContain('"When OFF"');
  });
  it('lists the tags that set the direction or stop mode of motors', () => {
    const drafts = { ...assigned(), Q0: motor({ direction: 'tag', directionTag: 'I1' }) };
    const bit = (tag: string) => ({ tag, integer: false });
    expect(settingSources(['Q0'], drafts)).toEqual([bit('I1')]);
    expect(settingSources(['I0'], drafts)).toEqual([]);
    expect(settingSources(['Q0'], { ...drafts, Q0: { ...drafts.Q0, mode: 'position' } })).toEqual([]);
    expect(settingSources(['Q0'], { ...drafts, Q0: { ...drafts.Q0, stopMode: 'tag', stopTag: 'I0' } })).toEqual([bit('I1'), bit('I0')]);
  });
});

describe('number settings from integer tags', () => {
  const names = ['I0', 'I1', 'Q0', 'Speed', 'Delay'];
  const integers = new Set(['Speed']);
  const notBits = new Map([['Speed', 'an integer tag'], ['Delay', 'a timer']]);
  const check = (q0: object) => validateAssignments(tags, { ...assigned(), Q0: { ...assigned().Q0, ...q0 } }, names, notBits, integers);
  it('takes a speed from an integer tag, for either kind of motor', () => {
    expect(check({ velocitySource: 'tag', velocityTag: 'Speed', velocityPct: '' }))
      .toMatchObject({ ok: true, hardware: { Q0: { device: 'motor', velocityPct: { tag: 'Speed' }, direction: 'forward' } } });
    expect(check({ device: 'threeWireMotor', port: 'C', velocitySource: 'tag', velocityTag: 'Speed' }))
      .toMatchObject({ ok: true, hardware: { Q0: { device: 'threeWireMotor', velocityPct: { tag: 'Speed' } } } });
    expect(check({ velocitySource: 'tag', velocityTag: '' }).errors.Q0.velocityPct).toBe('Choose the integer tag that sets the speed.');
    expect(check({ velocitySource: 'tag', velocityTag: 'I1' }).errors.Q0.velocityPct).toBe('I1 is not an integer tag. Choose an integer tag to set the speed.');
    expect(check({ velocitySource: 'tag', velocityTag: 'Delay' }).errors.Q0.velocityPct).toContain('Delay is not an integer tag');
    expect(check({ velocitySource: 'tag', velocityTag: 'Gone' }).errors.Q0.velocityPct).toBe('Tag Gone does not exist.');
    // The typed number is kept for switching back, and not checked while a tag sets the speed.
    expect(check({ velocitySource: 'number', velocityTag: 'Speed', velocityPct: '50' }).ok).toBe(true);
  });
  it('takes a target from an integer tag in position mode only', () => {
    const position = { mode: 'position', targetPositionDeg: '', targetSource: 'tag', targetTag: 'Speed' };
    expect(check(position)).toMatchObject({ ok: true, hardware: { Q0: { mode: 'position', targetPositionDeg: { tag: 'Speed' }, velocityPct: 50 } } });
    expect(check({ ...position, targetTag: '' }).errors.Q0.targetPositionDeg).toBe('Choose the integer tag that sets the target.');
    // A running motor has no target, so the setting is not checked.
    expect(check({ targetSource: 'tag', targetTag: '' }).ok).toBe(true);
  });
  it('takes servo positions from integer tags', () => {
    const servo = { device: 'servo', port: 'D', onPositionPct: '', offPositionPct: '20', onPositionSource: 'tag', onPositionTag: 'Speed' };
    expect(check(servo)).toMatchObject({ ok: true, hardware: { Q0: { onPositionPct: { tag: 'Speed' }, offPositionPct: 20 } } });
    expect(check({ ...servo, offPositionSource: 'tag', offPositionTag: 'I0' }).errors.Q0.offPositionPct).toContain('I0 is not an integer tag');
  });
  it('lists integer tags that set a speed, target, or position, with direction and stop tags', () => {
    const drafts = { ...assigned(), Q0: { ...assigned().Q0, velocitySource: 'tag' as const, velocityTag: 'Speed', direction: 'tag' as const, directionTag: 'I1' } };
    expect(settingSources(['Q0'], drafts)).toEqual([{ tag: 'Speed', integer: true }, { tag: 'I1', integer: false }]);
    const servo = { ...drafts.Q0, device: 'servo' as const, offPositionSource: 'tag' as const, offPositionTag: 'Level' };
    expect(settingSources(['Q0'], { ...drafts, Q0: servo })).toEqual([{ tag: 'Level', integer: true }]);
  });
});

describe('analog sensors', () => {
  const sensing: HardwareTag[] = [...tags, { name: 'Level', role: 'input', analog: true }];
  const drafts = (level: object) => ({ ...assigned(), Level: { ...createAssignments(sensing).Level, port: 'C', ...level } });
  it('needs a sensor chosen for an analog input, and binds it to a three-wire port', () => {
    expect(createAssignments(sensing).Level.device).toBe('');
    expect(validateAssignments(sensing, drafts({})).errors.Level.device).toBe('Choose a sensor.');
    for (const device of ['potentiometer', 'lightSensor', 'lineTracker'] as const) {
      expect(validateAssignments(sensing, drafts({ device }))).toMatchObject({ ok: true, hardware: { Level: { device, port: 'C' } } });
    }
    expect(validateAssignments(sensing, drafts({ device: 'digitalInput' })).errors.Level.device).toBe('An analog input needs a sensor.');
    expect(validateAssignments(sensing, drafts({ device: 'potentiometer', port: '3' })).errors.Level.port).toBe('Choose a valid port.');
    expect(validateAssignments(sensing, drafts({ device: 'potentiometer', port: 'A' })).errors.Level.port).toContain('Port is also assigned to I0');
    // A button cannot be a sensor, nor an output.
    expect(validateAssignments(tags, { ...assigned(), I0: { ...assigned().I0, device: 'potentiometer' } }).errors.I0.device).toBe('Inputs require a digital input.');
    expect(validateAssignments(tags, { ...assigned(), Q0: { ...assigned().Q0, device: 'lightSensor', port: 'D' } }).errors.Q0.device).toBe('Choose a supported output device.');
  });
  it("reads a Smart Motor's position or speed from a motor tag's port, or a Smart Port nothing drives", () => {
    const names = sensing.map(tag => tag.name);
    const read = (level: object, others: object = {}) => validateAssignments(sensing, { ...drafts({ port: '', ...level }), ...others }, names);
    expect(read({ device: 'motorPosition', motorTag: 'Q0' })).toMatchObject({ ok: true, hardware: { Level: { device: 'motorPosition', port: 1 } } });
    expect(read({ device: 'motorSpeed', port: '21' })).toMatchObject({ ok: true, hardware: { Level: { device: 'motorSpeed', port: 21 } } });
    // It shares the motor's port, unlike a second motor.
    expect(read({ device: 'motorSpeed', port: '1' })).toMatchObject({ ok: true, hardware: { Q0: { port: 1 }, Level: { port: 1 } } });
    expect(read({ device: 'motorPosition' }).errors.Level.port).toBe('Choose a motor tag or a Smart Port.');
    expect(read({ device: 'motorPosition', port: '22' }).errors.Level.port).toBe('Choose a valid port.');
    expect(read({ device: 'motorPosition', port: 'A' }).errors.Level.port).toBe('Choose a valid port.');
    expect(read({ device: 'motorPosition', motorTag: 'Gone' }).errors.Level.port).toBe('Tag Gone does not exist.');
    expect(read({ device: 'motorPosition', motorTag: 'I0' }).errors.Level.port).toBe('I0 is not a Smart Motor. Choose a Smart Motor tag or a Smart Port.');
    expect(read({ device: 'motorPosition', motorTag: 'Q0' }, { Q0: { ...assigned().Q0, port: '' } }).errors.Level.port).toBe('Choose a Smart Port for Q0.');
    expect(portOf({ ...drafts({}).Level, device: 'motorSpeed', motorTag: 'Q0' }, assigned())).toBe('1');
    // An output zeroes a motor's position the same ways, sharing its port.
    const zeroing: HardwareTag[] = [...tags, { name: 'Home', role: 'output' }];
    const zero = (home: object) => validateAssignments(zeroing, { ...assigned(), Home: { ...createAssignments(zeroing).Home, device: 'motorZero', ...home } },
      zeroing.map(tag => tag.name));
    expect(zero({ motorTag: 'Q0' })).toMatchObject({ ok: true, hardware: { Q0: { port: 1 }, Home: { device: 'motorZero', port: 1 } } });
    expect(zero({ port: '9' })).toMatchObject({ ok: true, hardware: { Home: { device: 'motorZero', port: 9 } } });
    expect(zero({}).errors.Home.port).toBe('Choose a motor tag or a Smart Port.');
    expect(zero({ motorTag: 'I1' }).errors.Home.port).toBe('I1 is not a Smart Motor. Choose a Smart Motor tag or a Smart Port.');
    expect(validateAssignments(tags, { ...assigned(), I0: { ...assigned().I0, device: 'motorZero', port: '2' } }).errors.I0.device).toBe('Inputs require a digital input.');
    expect(validateAssignments(sensing, drafts({ device: 'motorZero', port: '2' })).errors.Level.device).toBe('An analog input needs a sensor.');
    // Only an analog input reads a motor.
    expect(validateAssignments(tags, { ...assigned(), I0: { ...assigned().I0, device: 'motorPosition', port: '2' } }).errors.I0.device).toBe('Inputs require a digital input.');
    expect(validateAssignments(tags, { ...assigned(), Q0: { ...assigned().Q0, device: 'motorSpeed', port: '2' } }).errors.Q0.device).toBe('Choose a supported output device.');
  });
  it('reads Distance, Optical, and Rotation Sensors on a Smart Port of their own', () => {
    const seeing: HardwareTag[] = [...sensing, { name: 'Hue', role: 'input', analog: true }];
    const names = seeing.map(tag => tag.name);
    const blank = createAssignments(seeing);
    const see = (level: object, hue: object = {}, others: object = {}) => validateAssignments(seeing,
      { ...assigned(), Level: { ...blank.Level, port: '5', ...level }, Hue: { ...blank.Hue, device: 'opticalHue', port: '5', ...hue }, ...others }, names,
      new Map([['Level', 'an analog input']]));
    for (const device of ['distance', 'rotationAngle', 'rotationPosition'] as const) {
      expect(see({ device }, { port: '6' })).toMatchObject({ ok: true, hardware: { Level: { device, port: 5 } } });
      const result = see({ device }, { port: '6' });
      expect(result.ok && result.hardware.Level).not.toHaveProperty('light');
    }
    // Two readings of one Optical Sensor share its port and its light.
    expect(see({ device: 'opticalBrightness' })).toMatchObject({ ok: true,
      hardware: { Level: { device: 'opticalBrightness', port: 5, light: 'off' }, Hue: { device: 'opticalHue', port: 5, light: 'off' } } });
    expect(see({ device: 'opticalBrightness', light: 'on' }, { light: 'on' })).toMatchObject({ ok: true, hardware: { Level: { light: 'on' }, Hue: { light: 'on' } } });
    const lit = { light: 'tag', lightTag: 'I0' };
    expect(see({ device: 'opticalBrightness', ...lit }, lit)).toMatchObject({ ok: true, hardware: { Level: { light: { tag: 'I0' } }, Hue: { light: { tag: 'I0' } } } });
    expect(see({ device: 'opticalBrightness', light: 'on' }).errors.Level.light).toBe('Use the same light setting as Hue, which reads this Optical Sensor too.');
    expect(see({ device: 'opticalBrightness', light: 'on' }).errors.Hue.light).toBe('Use the same light setting as Level, which reads this Optical Sensor too.');
    expect(see({ device: 'opticalBrightness', ...lit }, { ...lit, lightTag: 'I1' }).errors.Hue.light).toContain('same light setting');
    // A light comes from a bit that exists.
    expect(see({ device: 'opticalBrightness', light: 'tag' }, { port: '6' }).errors.Level.light).toBe('Choose the tag that sets the light.');
    expect(see({ device: 'opticalBrightness', light: 'tag', lightTag: 'Gone' }, { port: '6' }).errors.Level.light).toBe('Tag Gone does not exist.');
    expect(see({ device: 'opticalBrightness', light: 'tag', lightTag: 'Level' }, { port: '6' }).errors.Level.light).toBe('Choose another tag. A sensor cannot set its own light.');
    expect(see({ device: 'distance' }, { light: 'tag', lightTag: 'Level' }).errors.Hue.light).toBe('Level is an analog input. Choose a bit to set the light.');
    // A Smart Port holds one device: one sensor, or one motor with its readings and zeros.
    expect(see({ device: 'distance' }).errors.Level.port).toBe('Smart Port 5 also has Hue, an Optical Sensor. A Smart Port holds one device.');
    expect(see({ device: 'distance' }).errors.Hue.port).toBe('Smart Port 5 also has Level, a Distance Sensor. A Smart Port holds one device.');
    expect(see({ device: 'rotationAngle', port: '1' }, { port: '6' }).errors.Level.port).toBe('Smart Port 1 also has Q0, a Smart Motor. A Smart Port holds one device.');
    expect(see({ device: 'motorSpeed', port: '6' }, { port: '6' }).errors.Hue.port).toBe('Smart Port 6 also has Level, a Smart Motor. A Smart Port holds one device.');
    expect(see({ device: 'motorSpeed', port: '1' }, { port: '6' }).ok).toBe(true);
    expect(see({ device: 'distance' }, { device: 'distance' }).ok).toBe(true);
    expect(see({ device: 'distance', port: '' }, { port: '6' }).errors.Level.port).toBe('Choose a Smart Port.');
    expect(see({ device: 'distance', port: '22' }, { port: '6' }).errors.Level.port).toBe('Choose a valid port.');
    expect(see({ device: 'distance', port: 'A' }, { port: '6' }).errors.Level.port).toBe('Choose a valid port.');
    // Only an analog input reads a sensor.
    expect(validateAssignments(tags, { ...assigned(), I0: { ...assigned().I0, device: 'distance', port: '2' } }).errors.I0.device).toBe('Inputs require a digital input.');
    expect(validateAssignments(tags, { ...assigned(), Q0: { ...assigned().Q0, device: 'opticalHue', port: '2' } }).errors.Q0.device).toBe('Choose a supported output device.');
    // A light tag sets the sensor, so it is in use as much as the reading is; only an Optical Sensor has one.
    const drafted = { ...assigned(), Level: { ...blank.Level, device: 'opticalHue' as const, port: '5', ...lit } } as Parameters<typeof settingSources>[1];
    expect(settingSources(['Level'], drafted)).toEqual([{ tag: 'I0', integer: false }]);
    expect(settingSources(['Level'], { ...drafted, Level: { ...drafted.Level, device: 'distance' } })).toEqual([]);
    expect(settingSources(['Level'], { ...drafted, Level: { ...drafted.Level, light: 'on' } })).toEqual([]);
  });
});
