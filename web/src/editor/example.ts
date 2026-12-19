import { addTag, blankProject, branchSelected, insertCoil, insertContact, insertRung, selectedLeaf, setDescription, setHardware, setInitial, setRungComment,
  updateLeaf, updateTag, type Edit } from './edit';
import { isMotorLink, isSmartSensor } from '../hardware/types';
import { isAnalog, valueKeys, type CoilType, type ContactType, type Project, type Value } from '../project/types';

/** Start/Stop motor latch, ready for the student to choose ports. */
export function latchExample(): Project {
  let project: Project = { ...blankProject(), name: 'Motor latch' };
  project = addTag(addTag(addTag(project, 'Start', 'input'), 'Stop', 'input'), 'Motor', 'output');
  project = updateTag(project, 'Start', { comment: 'Start button' });
  project = updateTag(project, 'Stop', { comment: 'Stop button' });
  let edit = insertContact(project, { rung: 0, trail: [] }, 'no', 'Start');
  edit = branchSelected(edit.project, edit.sel);
  edit = insertContact(edit.project, edit.sel, 'no', 'Motor');
  edit = insertContact(edit.project, { rung: 0, trail: [] }, 'nc', 'Stop');
  edit = insertCoil(edit.project, edit.sel, 'Motor');
  return { ...edit.project, rungs: edit.project.rungs.map(rung => ({ ...rung, comment: 'Start turns the motor on. It stays on until Stop.' })) };
}

/**
 * A conveyor latch with a planted fault for students to find: the contact that should keep the belt
 * running reads Start instead of Belt, so the belt stops as soon as Start is released.
 */
export function faultExample(): Project {
  let project: Project = { ...blankProject(), name: 'Find the fault' };
  for (const [name, role, comment] of [
    ['Start', 'input', 'Start button'],
    ['Stop', 'input', 'Stop button'],
    ['Belt', 'output', 'Conveyor motor'],
  ] as const) project = updateTag(addTag(project, name, role), name, { comment });
  let edit = insertContact(project, { rung: 0, trail: [] }, 'no', 'Start');
  edit = branchSelected(edit.project, edit.sel);
  edit = insertContact(edit.project, edit.sel, 'no', 'Start');
  edit = insertContact(edit.project, { rung: 0, trail: [] }, 'nc', 'Stop');
  edit = insertCoil(edit.project, edit.sel, 'Belt');
  return setRungComment(edit.project, 0,
    'The belt should keep running after Start is released, until Stop is pressed. It stops as soon as Start is let go. Find and fix the fault.');
}

/**
 * Shows on two lights whether rungs run top to bottom and pass values down within a scan.
 * Pressed changes on rung 2, so for the first scan of a press rung 1 sees its old value and rung 3 its new one.
 * The lights hold those one-scan results until the button is released.
 */
export function rungOrderExample(): Project {
  let project: Project = { ...blankProject(), name: 'Rung order test' };
  for (const [name, role, comment] of [
    ['Button', 'input', 'Hold to run the test'],
    ['InOrder', 'output', 'Lights when the rungs ran in order'],
    ['OutOfOrder', 'output', 'Must stay off'],
    ['Pressed', 'internal', 'Button, as of rung 2'],
    ['Before', 'internal', 'Rung 1 saw the old Pressed'],
    ['After', 'internal', 'Rung 3 saw the old Pressed'],
  ] as const) project = updateTag(addTag(project, name, role), name, { comment });

  const pulse = (coil: string) => (edit: Edit) => {
    const next = insertContact(edit.project, edit.sel, 'no', 'Button');
    const last = insertContact(next.project, next.sel, 'nc', 'Pressed');
    return insertCoil(last.project, last.sel, coil);
  };
  const hold = (result: string, light: string) => (edit: Edit) => {
    const first = insertContact(edit.project, edit.sel, 'no', 'Button');
    const second = insertContact(first.project, first.sel, 'no', result);
    const branch = branchSelected(second.project, second.sel);
    const latch = insertContact(branch.project, branch.sel, 'no', light);
    return insertCoil(latch.project, latch.sel, light);
  };
  const copy = (edit: Edit) => {
    const contact = insertContact(edit.project, edit.sel, 'no', 'Button');
    return insertCoil(contact.project, contact.sel, 'Pressed');
  };
  const rungs: [string, (edit: Edit) => Edit][] = [
    ['Runs before Pressed changes, so Before turns on for one scan.', pulse('Before')],
    ['Pressed follows the button.', copy],
    ['Runs after Pressed changes, so After never turns on. Move this rung above rung 2 to see the test fail.', pulse('After')],
    ['Hold the button: InOrder lights.', hold('Before', 'InOrder')],
    ['OutOfOrder stays off.', hold('After', 'OutOfOrder')],
  ];
  rungs.forEach(([comment, draw], index) => {
    const sel = { rung: index, trail: [] };
    if (index) project = insertRung(project, { rung: index - 1, trail: [] }).project;
    project = setRungComment(draw({ project, sel }).project, index, comment);
  });
  return project;
}

/** The motor latch made from set and reset coils. Stop is on the later rung, so it wins when both are pressed. */
export function setResetExample(): Project {
  let project: Project = { ...blankProject(), name: 'Set and reset latch' };
  for (const [name, role, comment] of [
    ['Start', 'input', 'Start button'],
    ['Stop', 'input', 'Stop button'],
    ['Motor', 'output', 'Turned on by Start, off by Stop'],
  ] as const) project = updateTag(addTag(project, name, role), name, { comment });
  let edit = insertContact(project, { rung: 0, trail: [] }, 'no', 'Start');
  edit = insertCoil(edit.project, edit.sel, 'Motor', 'set');
  project = setRungComment(edit.project, 0, 'Start sets Motor. It stays on after Start is released.');
  project = insertRung(project, { rung: 0, trail: [] }).project;
  edit = insertContact(project, { rung: 1, trail: [] }, 'no', 'Stop');
  edit = insertCoil(edit.project, edit.sel, 'Motor', 'reset');
  return setRungComment(edit.project, 1, 'Stop resets Motor. This rung runs after the set rung, so pressing both turns Motor off.');
}

/** One button turns a light on, and the next press turns it off. */
export function toggleExample(): Project {
  let project: Project = { ...blankProject(), name: 'Push on, push off' };
  for (const [name, role, comment] of [
    ['Button', 'input', 'Press to switch the light'],
    ['Light', 'output', 'Switches on each press'],
    ['Pressed', 'internal', 'On for one scan per press'],
  ] as const) project = updateTag(addTag(project, name, role), name, { comment });
  let edit = insertContact(project, { rung: 0, trail: [] }, 'rising', 'Button');
  edit = insertCoil(edit.project, edit.sel, 'Pressed');
  project = setRungComment(edit.project, 0, 'The rising edge is on for one scan each time Button is pressed, however long it is held.');
  project = insertRung(project, { rung: 0, trail: [] }).project;
  // [Pressed /Light, /Pressed Light] (Light): a press flips Light; otherwise it keeps its value.
  edit = insertContact(project, { rung: 1, trail: [] }, 'no', 'Pressed');
  edit = branchSelected(edit.project, edit.sel);
  edit = insertContact(edit.project, edit.sel, 'nc', 'Pressed');
  edit = insertContact(edit.project, { rung: 1, trail: [0, 1, 0] }, 'no', 'Light');
  edit = insertContact(edit.project, { rung: 1, trail: [0, 0, 0] }, 'nc', 'Light');
  edit = insertCoil(edit.project, { rung: 1, trail: [] }, 'Light');
  return setRungComment(edit.project, 1, 'On a press, Light turns on if it was off and off if it was on. Between presses, it keeps its value.');
}

/**
 * A hardware check for edges: the light is on while the button is held. A button already held when the
 * program starts must not light it, because edges do not fire on the first scan.
 */
export function edgeExample(): Project {
  let project: Project = { ...blankProject(), name: 'Edge test' };
  for (const [name, role, comment] of [
    ['Button', 'input', 'Press and release'],
    ['Light', 'output', 'On from press to release'],
  ] as const) project = updateTag(addTag(project, name, role), name, { comment });
  let edit = insertContact(project, { rung: 0, trail: [] }, 'rising', 'Button');
  edit = insertCoil(edit.project, edit.sel, 'Light', 'set');
  project = setRungComment(edit.project, 0,
    'Pressing Button sets Light. Hold Button while starting the program: Light stays off until you release it and press again.');
  project = insertRung(project, { rung: 0, trail: [] }).project;
  edit = insertContact(project, { rung: 1, trail: [] }, 'falling', 'Button');
  edit = insertCoil(edit.project, edit.sel, 'Light', 'reset');
  return setRungComment(edit.project, 1, 'Releasing Button resets Light.');
}

/** A button runs the motor, and a second button held down runs it in reverse. */
export function directionExample(): Project {
  let project: Project = { ...blankProject(), name: 'Motor direction' };
  for (const [name, role, comment] of [
    ['Run', 'input', 'Hold to run the motor'],
    ['Reverse', 'input', 'Hold to reverse the motor'],
    ['Motor', 'output', 'Runs while Run is held. Its setup takes the direction from Backward.'],
    ['Backward', 'internal', 'Sets the direction of Motor: reverse while ON'],
  ] as const) project = updateTag(addTag(project, name, role), name, { comment });
  project = setHardware(project, 'Motor', { ...project.hardware.Motor, device: 'motor', direction: 'tag', directionTag: 'Backward' });
  let edit = insertContact(project, { rung: 0, trail: [] }, 'no', 'Run');
  project = setRungComment(insertCoil(edit.project, edit.sel, 'Motor').project, 0, 'Run turns Motor on.');
  project = insertRung(project, { rung: 0, trail: [] }).project;
  edit = insertContact(project, { rung: 1, trail: [] }, 'no', 'Reverse');
  return setRungComment(insertCoil(edit.project, edit.sel, 'Backward').project, 1,
    'Reverse turns Backward on. The Motor setup reads Backward, running in reverse while it is ON.');
}

/** A button runs the motor, and holding a second button when it stops makes it brake instead of coast. */
export function brakeExample(): Project {
  let project: Project = { ...blankProject(), name: 'Brake or coast' };
  for (const [name, role, comment] of [
    ['Run', 'input', 'Hold to run the motor'],
    ['Brake', 'input', 'Hold to brake when Run is released'],
    ['Motor', 'output', 'Runs while Run is held. Its setup takes the stop mode from Braking.'],
    ['Braking', 'internal', 'Sets how Motor stops: brake while ON, coast while OFF'],
  ] as const) project = updateTag(addTag(project, name, role), name, { comment });
  project = setHardware(project, 'Motor', { ...project.hardware.Motor, device: 'motor', velocityPct: '100', stopMode: 'tag', stopTag: 'Braking' });
  let edit = insertContact(project, { rung: 0, trail: [] }, 'no', 'Run');
  project = setRungComment(insertCoil(edit.project, edit.sel, 'Motor').project, 0, 'Run turns Motor on.');
  project = insertRung(project, { rung: 0, trail: [] }).project;
  edit = insertContact(project, { rung: 1, trail: [] }, 'no', 'Brake');
  return setRungComment(insertCoil(edit.project, edit.sel, 'Braking').project, 1,
    'Brake turns Braking on. The Motor setup reads Braking: release Run with Brake held and the motor brakes; without it, it coasts.');
}

/** Two motor tags share one port, one forward and one reverse. Both on stops the motor. */
export function motorPairExample(): Project {
  let project: Project = { ...blankProject(), name: 'Forward and reverse pair' };
  for (const [name, role, comment] of [
    ['Forward', 'input', 'Hold to run forward'],
    ['Back', 'input', 'Hold to run in reverse'],
    ['Ahead', 'output', 'The motor forward. Give it the same port as Astern.'],
    ['Astern', 'output', 'The same motor in reverse'],
  ] as const) project = updateTag(addTag(project, name, role), name, { comment });
  project = setHardware(project, 'Ahead', { ...project.hardware.Ahead, device: 'motor', direction: 'forward' });
  project = setHardware(project, 'Astern', { ...project.hardware.Astern, device: 'motor', direction: 'reverse' });
  let edit = insertContact(project, { rung: 0, trail: [] }, 'no', 'Forward');
  project = setRungComment(insertCoil(edit.project, edit.sel, 'Ahead').project, 0, 'Forward runs the motor forward.');
  project = insertRung(project, { rung: 0, trail: [] }).project;
  edit = insertContact(project, { rung: 1, trail: [] }, 'no', 'Back');
  return setRungComment(insertCoil(edit.project, edit.sel, 'Astern').project, 1,
    'Back runs the same motor in reverse. When both are on, the motor stops.');
}

/**
 * Integer values on the Brain screen: three buttons each move a number into Count, which starts at 7, and a light
 * is on while Count is not 0. Wide moves the widest value an integer holds, to check it fits its cell.
 */
export function integerExample(): Project {
  let project: Project = { ...blankProject(), name: 'Integer display test' };
  for (const [name, kind, comment] of [
    ['Small', 'input', 'Moves 1234 into Count'],
    ['Wide', 'input', 'Moves the smallest integer into Count'],
    ['Clear', 'input', 'Moves 0 into Count'],
    ['NotZero', 'output', 'Lights while Count is not 0'],
    ['Count', 'integer', 'Starts at 7'],
  ] as const) project = updateTag(addTag(project, name, kind), name, { comment });
  project = setInitial(project, 'Count', 7);
  /** The selected element's value, set after inserting it. */
  const valued = (edit: Edit, value: number): Edit => ({ ...edit, project: updateLeaf(edit.project, selectedLeaf(edit.project, edit.sel)!.id, { value }) });
  const rungs: [string, number, string][] = [
    ['Small', 1234, 'Small moves 1234 into Count.'],
    ['Wide', -2_147_483_648, 'Wide moves the smallest number an integer holds into Count. Check that it fits on the Brain screen.'],
    ['Clear', 0, 'Clear moves 0 into Count.'],
  ];
  for (const [index, [button, value, comment]] of rungs.entries()) {
    if (index) project = insertRung(project, { rung: index - 1, trail: [] }).project;
    const edit = insertContact(project, { rung: index, trail: [] }, 'no', button);
    project = setRungComment(valued(insertCoil(edit.project, edit.sel, 'Count', 'move'), value).project, index, comment);
  }
  project = insertRung(project, { rung: 2, trail: [] }).project;
  const compare = valued(insertContact(project, { rung: 3, trail: [] }, 'ne', 'Count'), 0);
  return setRungComment(insertCoil(compare.project, compare.sel, 'NotZero').project, 3, 'NotZero lights while Count is not 0. It is on at start, when Count is 7.');
}

/** The selected element's value, set after inserting it. */
const withValue = (edit: Edit, value: number | string): Edit =>
  ({ ...edit, project: updateLeaf(edit.project, selectedLeaf(edit.project, edit.sel)!.id, { value }) });

/**
 * A timer and a counter in a latch: Start runs the motor for 3 seconds, and after 3 finished runs the motor will not
 * start again until Stop resets the count. The timer's and counter's own rungs run them; contacts read their done bits.
 */
export function timedRunsExample(): Project {
  let project: Project = { ...blankProject(), name: 'Timed runs' };
  for (const [name, kind, comment] of [
    ['Start', 'input', 'Start button'],
    ['Stop', 'input', 'Stop button. Also clears the count of runs.'],
    ['Motor', 'output', 'Runs for 3 seconds'],
    ['RunTime', 'timer', 'How long the motor has run'],
    ['Runs', 'counter', 'How many runs have finished'],
  ] as const) project = updateTag(addTag(project, name, kind), name, { comment });
  let edit = insertContact(project, { rung: 0, trail: [] }, 'no', 'Start');
  edit = branchSelected(edit.project, edit.sel);
  edit = insertContact(edit.project, edit.sel, 'no', 'Motor');
  edit = insertContact(edit.project, { rung: 0, trail: [] }, 'nc', 'Stop');
  edit = insertContact(edit.project, edit.sel, 'nc', 'RunTime');
  edit = insertContact(edit.project, edit.sel, 'nc', 'Runs');
  edit = insertCoil(edit.project, edit.sel, 'Motor');
  project = setRungComment(edit.project, 0,
    'Start runs the motor until Stop, until it has run for 3 seconds, or not at all once it has run 3 times.');
  const rungs: [string, string, CoilType, number | null, string][] = [
    ['Motor', 'RunTime', 'ton', 3000, 'While the motor runs, RunTime times it. It is done after 3000 ms, which stops the motor on rung 1.'],
    ['RunTime', 'Runs', 'ctu', 3, 'Runs counts each finished run. It is done at 3, which keeps the motor from starting again.'],
    ['Stop', 'Runs', 'res', null, 'Stop resets Runs to 0, so the motor can run 3 more times.'],
  ];
  for (const [index, [contact, tag, type, value, comment]] of rungs.entries()) {
    project = insertRung(project, { rung: index, trail: [] }).project;
    const start = insertContact(project, { rung: index + 1, trail: [] }, 'no', contact);
    const coil = insertCoil(start.project, start.sel, tag, type);
    project = setRungComment((value === null ? coil : withValue(coil, value)).project, index + 1, comment);
  }
  return project;
}

/**
 * Every timer and counter, for 2 buttons and 2 lights. Holding Hold runs three 5-second timers; each press of Press
 * counts once on an up and a down counter; holding both resets the counters, loading the down counter's preset. The
 * lights show the on-delay and pulse timers for a stopwatch; the Brain's tag monitor shows every value and done bit.
 */
export function timerTestExample(): Project {
  let project: Project = { ...blankProject(), name: 'Timer and counter test' };
  for (const [name, kind, comment] of [
    ['Hold', 'input', 'Hold to run the timers. Hold with Press to reset the counters.'],
    ['Press', 'input', 'Each press counts once'],
    ['OnDelay', 'timer', 'Done 5 s after Hold is pressed'],
    ['OffDelay', 'timer', 'Done until 5 s after Hold is let go'],
    ['Pulse', 'timer', 'Done for 5 s from each press of Hold'],
    ['Up', 'counter', 'Counts presses. Done at 5.'],
    ['Down', 'counter', 'Starts at 0. Holding both buttons sets it to 5, and each press counts down. Done at 0 or below.'],
    ['OnLight', 'output', 'Lights while OnDelay is done'],
    ['PulseLight', 'output', 'Lights while Pulse is done'],
  ] as const) project = updateTag(addTag(project, name, kind), name, { comment });
  const rungs: [string[], [string, CoilType, number | null][], string][] = [
    [['Hold'], [['OnDelay', 'ton', 5000]], 'OnDelay is done once Hold has been held for 5 s.'],
    [['Hold'], [['OffDelay', 'tof', 5000]], 'OffDelay is done while Hold is held, and for 5 s after it is let go. Watch it on the Brain screen.'],
    [['Hold'], [['Pulse', 'tp', 5000]], 'Pulse is done for 5 s from each press of Hold, however long it is held.'],
    [['Press'], [['Up', 'ctu', 5]], 'Up counts each press of Press, and is done at 5.'],
    [['Press'], [['Down', 'ctd', 5]], 'Down counts each press down, and is done at 0 or below. It starts at 0: hold both buttons first to load 5.'],
    [['Hold', 'Press'], [['Up', 'res', null], ['Down', 'res', null]],
      'Holding both buttons resets Up to 0 and Down to its preset, 5. This rung comes after the counters, so it wins.'],
    [['OnDelay'], [['OnLight', 'coil', null]], 'The lights show the on-delay and pulse timers, to time with a stopwatch.'],
    [['Pulse'], [['PulseLight', 'coil', null]], ''],
  ];
  for (const [index, [contacts, coils, comment]] of rungs.entries()) {
    if (index) project = insertRung(project, { rung: index - 1, trail: [] }).project;
    let edit: Edit = { project, sel: { rung: index, trail: [] } };
    for (const contact of contacts) edit = insertContact(edit.project, edit.sel, 'no', contact);
    const last = edit.sel;
    for (const [tag, type, value] of coils) {
      const coil = insertCoil(edit.project, last, tag, type);
      edit = value === null ? coil : withValue(coil, value);
    }
    project = setRungComment(edit.project, index, comment);
  }
  return project;
}

/** A contact: its type, tag, and, for a compare, its value. */
type ContactSpec = [ContactType, string, ...Value[]];
/** A coil: its tag, type, and any values. */
type CoilSpec = [string, CoilType, ...Value[]];
/** Rungs built from their contacts in series and their coils, each coil after the first on its own branch path. */
function buildRungs(project: Project, rungs: [ContactSpec[], CoilSpec[], string][]): Project {
  for (const [index, [contacts, coils, comment]] of rungs.entries()) {
    if (index || project.rungs[0].elements.length) project = insertRung(project, { rung: project.rungs.length - 1, trail: [] }).project;
    const rung = project.rungs.length - 1;
    let edit: Edit = { project, sel: { rung, trail: [] } };
    /** The selected element with its values, in valueKeys order. */
    const valued = (edit: Edit, values: Value[]): Edit => values.length ? { ...edit, project: updateLeaf(edit.project,
      selectedLeaf(edit.project, edit.sel)!.id, Object.fromEntries(values.map((value, index) => [valueKeys[index], value]))) } : edit;
    for (const [type, tag, ...values] of contacts) edit = valued(insertContact(edit.project, edit.sel, type, tag), values);
    const last = edit.sel;
    for (const [tag, type, ...values] of coils) edit = valued(insertCoil(edit.project, last, tag, type), values);
    project = setRungComment(edit.project, rung, comment);
  }
  return project;
}

/**
 * A motor whose speed comes from an integer tag, which two buttons step up and down by 25. Past 100 the Brain runs at
 * 100; below 0 the motor runs the other way.
 */
export function speedExample(): Project {
  let project: Project = { ...blankProject(), name: 'Speed steps' };
  for (const [name, kind, comment] of [
    ['Run', 'input', 'Hold to run the motor'],
    ['Faster', 'input', 'Adds 25 to Speed'],
    ['Slower', 'input', 'Takes 25 from Speed'],
    ['Motor', 'output', 'Runs while Run is held. Its setup takes the speed from Speed.'],
    ['Speed', 'integer', 'The motor speed in percent. Starts at 50.'],
  ] as const) project = updateTag(addTag(project, name, kind), name, { comment });
  project = setInitial(project, 'Speed', 50);
  project = setHardware(project, 'Motor', { ...project.hardware.Motor, device: 'motor', velocitySource: 'tag', velocityTag: 'Speed' });
  return buildRungs(project, [
    [[['no', 'Run']], [['Motor', 'coil']], 'Run turns Motor on.'],
    [[['rising', 'Faster']], [['Speed', 'add', 'Speed', 25]], 'Each press of Faster adds 25 to Speed. Past 100, the motor still runs at 100%.'],
    [[['rising', 'Slower']], [['Speed', 'sub', 'Speed', 25]], 'Each press of Slower takes 25 from Speed. Below 0, the motor runs the other way.'],
  ]);
}

/** A fan runs while a knob, standing in for a temperature sensor, reads above 60%, and stops below 40%. */
export function fanExample(): Project {
  let project: Project = { ...blankProject(), name: 'Fan above a setting' };
  for (const [name, kind, comment] of [
    ['Knob', 'analog', 'A potentiometer, standing in for a temperature sensor'],
    ['Fan', 'output', 'Runs from above 60% until below 40%'],
  ] as const) project = updateTag(addTag(project, name, kind), name, { comment });
  project = setHardware(project, 'Knob', { ...project.hardware.Knob, device: 'potentiometer' });
  project = setHardware(project, 'Fan', { ...project.hardware.Fan, device: 'motor' });
  return buildRungs(project, [
    [[['gt', 'Knob', 60]], [['Fan', 'set']], 'Above 60%, the fan turns on.'],
    [[['lt', 'Knob', 40]], [['Fan', 'reset']],
      'Below 40%, it turns off. Between the two it stays as it was, so a reading that wavers around one setting does not switch the fan on and off.'],
  ]);
}

/** A knob sets a motor's speed, through the motor's speed tag, while a button runs it. */
export function speedKnobExample(): Project {
  let project: Project = { ...blankProject(), name: 'Speed knob' };
  for (const [name, kind, comment] of [
    ['Run', 'input', 'Hold to run the motor'],
    ['Knob', 'analog', 'A potentiometer. Its reading is the motor speed in percent.'],
    ['Motor', 'output', 'Runs while Run is held. Its setup takes the speed from Knob.'],
  ] as const) project = updateTag(addTag(project, name, kind), name, { comment });
  project = setHardware(project, 'Knob', { ...project.hardware.Knob, device: 'potentiometer' });
  project = setHardware(project, 'Motor', { ...project.hardware.Motor, device: 'motor', velocitySource: 'tag', velocityTag: 'Knob' });
  return buildRungs(project, [
    [[['no', 'Run']], [['Motor', 'coil']], 'Run turns Motor on. Its speed is whatever Knob reads, so turning the knob changes it while it runs.'],
  ]);
}

/** One LED lights while a knob is in the middle of its turn, and another while it is outside. */
export function middleExample(): Project {
  let project: Project = { ...blankProject(), name: 'Knob in the middle' };
  for (const [name, kind, comment] of [
    ['Knob', 'analog', 'A potentiometer'],
    ['Middle', 'output', 'Lights from 40% to 60%'],
    ['Outside', 'output', 'Lights below 40% or above 60%'],
  ] as const) project = updateTag(addTag(project, name, kind), name, { comment });
  project = setHardware(project, 'Knob', { ...project.hardware.Knob, device: 'potentiometer' });
  for (const name of ['Middle', 'Outside']) project = setHardware(project, name, { ...project.hardware[name], device: 'led' });
  return buildRungs(project, [
    [[['inrange', 'Knob', 40, 60]], [['Middle', 'coil']], 'Middle lights while Knob reads from 40% to 60%, both included.'],
    [[['outrange', 'Knob', 40, 60]], [['Outside', 'coil']], 'Outside lights while Knob reads below 40% or above 60%. Exactly one of the two is always lit.'],
  ]);
}

/**
 * A motor that slows as a Distance Sensor nears a wall: Scale maps 200–1000 mm onto 0–100% speed, and Limit keeps
 * the speed there, since nothing in view reads 9999 mm and a wall closer than 200 mm would give a negative speed.
 */
export function slowWallExample(): Project {
  let project: Project = { ...blankProject(), name: 'Slow near a wall' };
  for (const [name, kind, comment] of [
    ['Start', 'input', 'Press to drive'],
    ['Stop', 'input', 'Press to stop'],
    ['Far', 'analog', 'Distance Sensor, in millimeters. 9999 with nothing in view.'],
    ['Drive', 'output', "A Smart Motor. Its setup takes the speed from Speed."],
    ['Speed', 'integer', 'The motor speed in percent, from Far'],
  ] as const) project = updateTag(addTag(project, name, kind), name, { comment });
  project = setHardware(project, 'Far', { ...project.hardware.Far, device: 'distance' });
  project = setHardware(project, 'Drive', { ...project.hardware.Drive, device: 'motor', stopMode: 'brake', velocitySource: 'tag', velocityTag: 'Speed' });
  return buildRungs(project, [
    [[], [['Speed', 'scale', 'Far', 200, 1000, 0, 100]], 'Every scan, Scale maps Far from 200–1000 mm onto 0–100% speed: 600 mm is 50%.'],
    [[], [['Speed', 'limit', 'Speed', 0, 100]], 'Limit keeps Speed from 0 to 100. Nothing in view (9999 mm) would scale past 100, and under 200 mm below 0.'],
    [[['no', 'Start']], [['Drive', 'set']], 'Start turns Drive on. It slows as the wall nears, and stops within 200 mm.'],
    [[['no', 'Stop']], [['Drive', 'reset']], 'Stop turns it off.'],
  ]);
}

/** Each kind of analog sensor lights its own LED above half way; the tag monitor shows every reading. */
export function analogTestExample(): Project {
  let project: Project = { ...blankProject(), name: 'Analog sensor test' };
  for (const [name, kind, comment] of [
    ['Knob', 'analog', 'Potentiometer'],
    ['Light', 'analog', 'Light sensor'],
    ['Line', 'analog', 'Line tracker'],
    ['KnobHigh', 'output', 'Lights above 50%'],
    ['LightHigh', 'output', 'Lights above 50%'],
    ['LineHigh', 'output', 'Lights above 50%'],
  ] as const) project = updateTag(addTag(project, name, kind), name, { comment });
  for (const [name, device] of [['Knob', 'potentiometer'], ['Light', 'lightSensor'], ['Line', 'lineTracker'],
    ['KnobHigh', 'led'], ['LightHigh', 'led'], ['LineHigh', 'led']] as const) {
    project = setHardware(project, name, { ...project.hardware[name], device });
  }
  return buildRungs(project, [
    [[['gt', 'Knob', 50]], [['KnobHigh', 'coil']], 'KnobHigh lights while the potentiometer reads above 50%.'],
    [[['gt', 'Light', 50]], [['LightHigh', 'coil']], 'LightHigh lights while the light sensor reads above 50%. Note which way brightness moves the reading.'],
    [[['gt', 'Line', 50]], [['LineHigh', 'coil']], 'LineHigh lights while the line tracker reads above 50%. Try a white and a black surface.'],
  ]);
}

/**
 * A Distance Sensor, an Optical Sensor read twice (brightness and hue, lit while a button is held), and a Rotation
 * Sensor read twice (angle and position). Each lights an LED or sets a bit past a mark; the tag monitor shows every reading.
 */
export function smartSensorExample(): Project {
  let project: Project = { ...blankProject(), name: 'Smart sensor test' };
  for (const [name, kind, comment] of [
    ['Shine', 'input', "Hold to light the Optical Sensor's light"],
    ['Far', 'analog', 'Distance Sensor, in millimeters. 9999 with nothing in view.'],
    ['Bright', 'analog', 'Optical Sensor brightness, 0–100%'],
    ['Hue', 'analog', 'Optical Sensor hue, 0–359°'],
    ['Angle', 'analog', 'Rotation Sensor angle, 0–359°'],
    ['Turns', 'analog', 'Rotation Sensor position in degrees since start'],
    ['Near', 'output', 'Lights closer than 200 mm'],
    ['Lit', 'output', 'Lights above 50% brightness'],
    ['Green', 'output', 'Lights for a green hue, 90–150°'],
    ['Past', 'output', 'Lights past one turn forward'],
    ['Half', 'internal', 'ON for an angle past 180°'],
  ] as const) project = updateTag(addTag(project, name, kind), name, { comment });
  // The sensors' ports are set, so the two readings of each sensor share one.
  for (const [name, device, port] of [['Far', 'distance', '1'], ['Bright', 'opticalBrightness', '2'], ['Hue', 'opticalHue', '2'],
    ['Angle', 'rotationAngle', '3'], ['Turns', 'rotationPosition', '3'], ['Near', 'led', ''], ['Lit', 'led', ''], ['Green', 'led', ''],
    ['Past', 'led', '']] as const) {
    project = setHardware(project, name, { ...project.hardware[name], device, port });
  }
  for (const name of ['Bright', 'Hue']) project = setHardware(project, name, { ...project.hardware[name], light: 'tag', lightTag: 'Shine' });
  return buildRungs(project, [
    [[['lt', 'Far', 200]], [['Near', 'coil']], 'Near lights while something is closer than 200 mm. With nothing in view, Far reads 9999.'],
    [[['gt', 'Bright', 50]], [['Lit', 'coil']], "Lit lights above 50% brightness. Hold Shine to light the sensor's own light."],
    [[['gt', 'Hue', 90], ['lt', 'Hue', 150]], [['Green', 'coil']], 'Green lights for a hue from 90° to 150°. Hold something green close to the sensor.'],
    [[['gt', 'Turns', 360]], [['Past', 'coil']], 'Past lights once the Rotation Sensor has turned forward more than once around since start.'],
    [[['gt', 'Angle', 180]], [['Half', 'coil']], 'Half is on while the angle is past 180°. The angle wraps back to 0 each turn.'],
  ]);
}

/** A motor runs from Start until Stop, or until a Distance Sensor sees something closer than 200 mm. */
export function wallExample(): Project {
  let project: Project = { ...blankProject(), name: 'Stop short of a wall' };
  for (const [name, kind, comment] of [
    ['Start', 'input', 'Press to drive'],
    ['Stop', 'input', 'Press to stop'],
    ['Far', 'analog', 'Distance Sensor, in millimeters. 9999 with nothing in view.'],
    ['Drive', 'output', 'Runs from Start until Stop, or until something is closer than 200 mm'],
  ] as const) project = updateTag(addTag(project, name, kind), name, { comment });
  project = setHardware(project, 'Far', { ...project.hardware.Far, device: 'distance' });
  project = setHardware(project, 'Drive', { ...project.hardware.Drive, device: 'motor', stopMode: 'brake' });
  return buildRungs(project, [
    [[['no', 'Start']], [['Drive', 'set']], 'Start turns Drive on.'],
    [[['no', 'Stop']], [['Drive', 'reset']], 'Stop turns it off.'],
    [[['lt', 'Far', 200]], [['Drive', 'reset']],
      'So does anything closer than 200 mm, even while Start is held, since this rung comes later. Nothing in view reads 9999, so the motor runs.'],
  ]);
}

/**
 * A Smart Motor's position and speed, and the position of a second motor that nothing drives, turned by hand. Each
 * sets a bit past a mark; the tag monitor shows every reading.
 */
export function motorFeedbackExample(): Project {
  let project: Project = { ...blankProject(), name: 'Motor feedback test' };
  for (const [name, kind, comment] of [
    ['Run', 'input', 'Hold to run the motor'],
    ['Reset', 'input', "Press to zero Motor's position"],
    ['Motor', 'output', 'A Smart Motor'],
    ['Zero', 'output', "Zeroes Motor's position each time it turns ON"],
    ['Turned', 'analog', "Motor's position in degrees"],
    ['Spin', 'analog', "Motor's speed in rpm"],
    ['Dial', 'analog', 'A second Smart Motor, turned by hand: its position in degrees'],
    ['TurnedPast', 'internal', 'ON past one turn'],
    ['Fast', 'internal', 'ON above 150 rpm'],
    ['DialPast', 'internal', 'ON past a quarter turn'],
  ] as const) project = updateTag(addTag(project, name, kind), name, { comment });
  project = setHardware(project, 'Motor', { ...project.hardware.Motor, device: 'motor' });
  for (const [name, device, motorTag] of [['Turned', 'motorPosition', 'Motor'], ['Spin', 'motorSpeed', 'Motor'], ['Dial', 'motorPosition', ''],
    ['Zero', 'motorZero', 'Motor']] as const) {
    project = setHardware(project, name, { ...project.hardware[name], device, motorTag });
  }
  return buildRungs(project, [
    [[['no', 'Run']], [['Motor', 'coil']], 'Run turns Motor on. Turned and Spin read it.'],
    [[['gt', 'Turned', 360]], [['TurnedPast', 'coil']], 'TurnedPast is on while Motor has turned forward more than once around since start, or since Reset last zeroed it.'],
    [[['gt', 'Spin', 150]], [['Fast', 'coil']], 'Fast is on while Motor turns forward faster than 150 rpm. At 50%, the motor turns at about 100 rpm.'],
    [[['gt', 'Dial', 90]], [['DialPast', 'coil']], 'DialPast is on while the hand-turned motor is past a quarter turn forward. Nothing drives it.'],
    [[['no', 'Reset']], [['Zero', 'coil']], "Reset turns Zero on, which sets Motor's position to 0 once. Turned counts up from there."],
  ]);
}

/** Each press turns a motor a quarter turn further: it zeroes the motor's position, so the same 90° target is a new move. */
export function quarterTurnsExample(): Project {
  let project: Project = { ...blankProject(), name: 'Quarter turns' };
  for (const [name, kind, comment] of [
    ['Step', 'input', 'Press to turn a quarter turn'],
    ['Stop', 'input', 'Press to stop'],
    ['Turn', 'output', 'A Smart Motor that goes to 90° while ON, and holds there'],
    ['Zero', 'output', "Zeroes Turn's position each time it turns ON"],
  ] as const) project = updateTag(addTag(project, name, kind), name, { comment });
  project = setHardware(project, 'Turn', { ...project.hardware.Turn, device: 'motor', mode: 'position', targetPositionDeg: '90', stopMode: 'hold' });
  project = setHardware(project, 'Zero', { ...project.hardware.Zero, device: 'motorZero', motorTag: 'Turn' });
  return buildRungs(project, [
    [[['rising', 'Step']], [['Zero', 'coil'], ['Turn', 'set']],
      'Each press of Step zeroes the motor where it stands and turns Turn on. A move that is ON starts again from the new zero, so the motor turns another 90°.'],
    [[['no', 'Stop']], [['Turn', 'reset']], 'Stop turns Turn off, which stops the motor and holds it.'],
  ]);
}

/** Counts parts with ADD, and splits them into full boxes of 6 and the parts left over with DIV and MOD. */
export function boxesExample(): Project {
  let project: Project = { ...blankProject(), name: 'Boxes of six' };
  for (const [name, kind, comment] of [
    ['Part', 'input', 'Press once for each part'],
    ['Clear', 'input', 'Starts the count again'],
    ['Full', 'output', 'Lights when the last box is full'],
    ['Parts', 'integer', 'How many parts so far'],
    ['Boxes', 'integer', 'Full boxes of 6'],
    ['Left', 'integer', 'Parts in the box being filled'],
  ] as const) project = updateTag(addTag(project, name, kind), name, { comment });
  return buildRungs(project, [
    [[['rising', 'Part']], [['Parts', 'add', 'Parts', 1]], 'Each press of Part adds 1 to Parts.'],
    [[['no', 'Clear']], [['Parts', 'move', 0]], 'Clear moves 0 into Parts.'],
    [[], [['Boxes', 'div', 'Parts', 6], ['Left', 'mod', 'Parts', 6]],
      'Parts DIV 6 is the number of full boxes, rounded down. Parts MOD 6 is what is left over.'],
    [[['eq', 'Left', 0], ['gt', 'Parts', 0]], [['Full', 'coil']], 'Full lights when nothing is left over: the last box is full.'],
  ]);
}

/**
 * Every math coil on the Brain, for 2 buttons and 2 LEDs. Each press of Press adds 1,000,000,000 to Total, so the
 * third press reaches the limit; the tag monitor shows every result. Holding Hold divides by zero on purpose.
 */
export function mathTestExample(): Project {
  let project: Project = { ...blankProject(), name: 'Math test' };
  for (const [name, kind, comment] of [
    ['Press', 'input', 'Adds 1,000,000,000 to Total'],
    ['Hold', 'input', 'Divides by zero, which stops the program'],
    ['Running', 'output', 'On until the program stops'],
    ['AtLimit', 'output', 'Lights when Total reaches 2,147,483,647'],
    ['Total', 'integer', 'Stops at 2,147,483,647 on the third press'],
    ['Negative', 'integer', '0 − Total'],
    ['Double', 'integer', 'Negative × 2, which stops at the lower limit'],
    ['Quotient', 'integer', 'Total ÷ 7, rounded toward zero'],
    ['Rest', 'integer', 'Total MOD 7'],
    ['Size', 'integer', 'The absolute value of Negative'],
    ['Zero', 'integer', 'Always 0'],
  ] as const) project = updateTag(addTag(project, name, kind), name, { comment });
  return buildRungs(project, [
    [[], [['Running', 'coil']], 'Running stays on until the program stops.'],
    [[['rising', 'Press']], [['Total', 'add', 'Total', 1_000_000_000]],
      'Each press adds 1,000,000,000. The third would pass 2,147,483,647, the largest integer, so Total stops there.'],
    [[], [['Negative', 'sub', 0, 'Total'], ['Double', 'mul', 'Negative', 2], ['Quotient', 'div', 'Total', 7], ['Rest', 'mod', 'Total', 7],
      ['Size', 'abs', 'Negative']], 'Check each result on the Brain screen.'],
    [[['eq', 'Total', 2_147_483_647]], [['AtLimit', 'coil']], 'AtLimit lights once Total stops at the limit.'],
    [[['no', 'Hold']], [['Quotient', 'div', 'Total', 'Zero']],
      'Holding Hold divides by zero on purpose. The program stops, both lights go off, and the Brain shows Division by zero.'],
  ]);
}

/** Every example, grouped as the Examples dialog lists them. */
export interface ExampleInfo {
  name: string;
  summary: string;
  /** Short enough for the Brain, which shows two short lines of a program's description. */
  description: string;
  /** The device its output tags are meant for. Every input is a button, and every analog input a sensor. */
  output: 'motor' | 'led';
  /** How many output devices, when output tags share one. */
  outputs?: number;
  build: () => Project;
}
const groups: { title: string; examples: ExampleInfo[] }[] = [
  { title: 'Getting started', examples: [
    { name: 'Motor latch', summary: 'Start turns a motor on, and it stays on until Stop.', description: 'Start runs the motor until Stop.', output: 'motor', build: latchExample },
    { name: 'Find the fault', summary: 'A latch with a planted mistake to find and fix.', description: 'A latch with a mistake to find.', output: 'motor', build: faultExample },
  ] },
  { title: 'Set, reset, and edges', examples: [
    { name: 'Set and reset latch', summary: 'The motor latch built from set and reset coils.', description: 'A latch from set and reset coils.', output: 'motor', build: setResetExample },
    { name: 'Push on, push off', summary: 'A rising edge lets one button switch a light on and off.', description: 'One button toggles a light.', output: 'led', build: toggleExample },
  ] },
  { title: 'Motors', examples: [
    { name: 'Motor direction', summary: 'A second button reverses the motor, set up as its direction tag.', description: 'A second button reverses the motor.', output: 'motor', build: directionExample },
    { name: 'Brake or coast', summary: 'A second button makes the motor brake instead of coast when it stops.', description: 'A second button brakes the motor.', output: 'motor', build: brakeExample },
    { name: 'Speed steps', summary: 'Two buttons step the motor speed up and down, set up as its speed tag.', description: 'Two buttons step the motor speed.', output: 'motor', build: speedExample },
    { name: 'Quarter turns', summary: 'Each press turns a motor 90° further, by zeroing its position before the same move.', description: 'Each press turns 90° further.', output: 'motor', build: quarterTurnsExample },
    { name: 'Forward and reverse pair', summary: 'Two motor tags share a port: one runs forward, one in reverse.', description: 'Two tags run one motor both ways.', output: 'motor', outputs: 1, build: motorPairExample },
  ] },
  { title: 'Timers and counters', examples: [
    { name: 'Timed runs', summary: 'Start runs a motor for 3 seconds, up to 3 times, until Stop clears the count.', description: 'Start runs 3 s, up to 3 times.', output: 'motor', build: timedRunsExample },
  ] },
  { title: 'Math', examples: [
    { name: 'Boxes of six', summary: 'A button counts parts, and DIV and MOD split them into boxes of 6 and leftovers.', description: 'Counts parts into boxes of 6.', output: 'led', build: boxesExample },
  ] },
  { title: 'Sensors', examples: [
    { name: 'Fan above a setting', summary: 'A fan turns on above 60% on a knob, and off below 40%.', description: 'A knob above 60% runs a fan.', output: 'motor', build: fanExample },
    { name: 'Speed knob', summary: 'A knob sets the motor speed, set up as its speed tag.', description: 'A knob sets the motor speed.', output: 'motor', build: speedKnobExample },
    { name: 'Knob in the middle', summary: 'In range and Out of range contacts light one LED inside 40–60% on a knob, and another outside.', description: 'Lights show a knob in or out of range.', output: 'led', build: middleExample },
    { name: 'Slow near a wall', summary: 'Scale and Limit set a motor speed from a Distance Sensor, slowing it as a wall nears.', description: 'Slows as a wall nears.', output: 'motor', build: slowWallExample },
    { name: 'Stop short of a wall', summary: 'A motor runs until a Distance Sensor sees something closer than 200 mm.', description: 'Stops 200 mm from a wall.', output: 'motor', build: wallExample },
  ] },
  { title: 'Hardware checks', examples: [
    { name: 'Rung order test', summary: 'Two lights show whether rungs run top to bottom.', description: 'Lights show the rung order.', output: 'led', build: rungOrderExample },
    { name: 'Edge test', summary: 'Checks that a button held at start does not fire an edge.', description: 'A button held at start fires no edge.', output: 'led', build: edgeExample },
    { name: 'Integer display test', summary: 'Three buttons move numbers into an integer tag, to read on the Brain screen.', description: 'Buttons move numbers into an integer.', output: 'led', build: integerExample },
    { name: 'Timer and counter test', summary: 'Two buttons run every timer and counter, to time and count on the Brain.', description: 'Checks timers and counters.', output: 'led', build: timerTestExample },
    { name: 'Analog sensor test', summary: 'A potentiometer, light sensor, and line tracker each light an LED above 50%.', description: 'Checks the analog sensors.', output: 'led', build: analogTestExample },
    { name: 'Motor feedback test', summary: "Shows a motor's position and speed, and the position of a second motor turned by hand.", description: 'Shows motor position and speed.', output: 'motor', build: motorFeedbackExample },
    { name: 'Smart sensor test', summary: 'A Distance, Optical, and Rotation Sensor each light an LED past a mark.', description: 'Checks the Smart Port sensors.', output: 'led', build: smartSensorExample },
    { name: 'Math test', summary: 'Two buttons check every math coil, the integer limits, and dividing by zero.', description: 'Checks math and divide by zero.', output: 'led', build: mathTestExample },
  ] },
];
/** Each example comes with its description, which an upload shows on the Brain. */
export const exampleGroups = groups.map(group => ({ ...group, examples: group.examples.map(example =>
  ({ ...example, build: () => setDescription(example.build(), example.description) })) }));

/** What to wire up for an example, counted from its input and output tags. */
export function neededHardware(example: ExampleInfo): { device: 'button' | 'sensor' | 'motor' | 'led'; count: number }[] {
  const { tags, hardware } = example.build();
  // A motor's position, speed, or zero names a motor tag, which needs nothing more, or a motor that nothing drives.
  const linked = (name: string) => isMotorLink(hardware[name]?.device ?? '');
  const count = (role: 'input' | 'output') => tags.filter(tag => tag.role === role && !isAnalog(tag) && !linked(tag.name)).length;
  const handTurned = tags.filter(tag => linked(tag.name) && !hardware[tag.name].motorTag).length;
  const outputs = example.outputs ?? count('output');
  // Readings of one Smart Port sensor, such as an Optical Sensor's brightness and hue, are one sensor.
  const sensors = new Set(tags.filter(tag => isAnalog(tag) && !linked(tag.name))
    .map(tag => isSmartSensor(hardware[tag.name]?.device ?? '') && hardware[tag.name].port ? `port ${hardware[tag.name].port}` : tag.name)).size;
  return [{ device: 'button' as const, count: count('input') }, { device: 'sensor' as const, count: sensors },
    ...(example.output === 'motor' ? [{ device: 'motor' as const, count: outputs + handTurned }] :
      [{ device: example.output, count: outputs }, { device: 'motor' as const, count: handTurned }])].filter(need => need.count > 0);
}
