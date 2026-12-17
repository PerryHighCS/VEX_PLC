import { addTag, blankProject, branchSelected, insertCoil, insertContact, updateTag } from './edit';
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
