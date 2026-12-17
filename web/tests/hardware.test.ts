import { describe, expect, it } from 'vitest';
import { createAssignments, validateAssignments } from '../src/hardware/assignments';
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
