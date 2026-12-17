import { addTag, blankProject, branchSelected, insertCoil, insertContact, insertRung, setRungComment, updateTag, type Edit } from './edit';
import type { Project } from '../project/types';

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
