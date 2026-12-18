import { openProject, saveProject } from '../project/file';
import type { Project } from '../project/types';
import type { Edit, Selection } from './edit';

const historyLimit = 100;
/** Whether the editor keeps a project: Save and autosave must be able to open it again. */
export const keepable = (project: Project) => openProject(saveProject(project)).ok;
interface Snapshot { project: Project; text: string; sel: Selection }
export interface EditorState extends Snapshot {
  past: Snapshot[];
  future: Snapshot[];
  /** Consecutive edits with the same key, such as typing in one field, undo together. */
  merge: string | null;
  refused: string;
}
export type EditorAction =
  | { type: 'edit'; change: (project: Project, sel: Selection) => Edit | Project; merge?: string }
  | { type: 'select'; sel: Selection }
  | { type: 'undo' } | { type: 'redo' };

export function startEditor(project: Project): EditorState {
  return { project, text: saveProject(project), sel: project.rungs.length ? { rung: 0, trail: [] } : null,
    past: [], future: [], merge: null, refused: '' };
}
const snapshot = ({ project, text, sel }: EditorState): Snapshot => ({ project, text, sel });

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  switch (action.type) {
    case 'select': return { ...state, sel: action.sel, merge: null, refused: '' };
    case 'undo': {
      const previous = state.past.at(-1);
      return previous ? { ...previous, past: state.past.slice(0, -1), future: [snapshot(state), ...state.future], merge: null, refused: '' } : state;
    }
    case 'redo': {
      const [next, ...future] = state.future;
      return next ? { ...next, past: [...state.past, snapshot(state)], future, merge: null, refused: '' } : state;
    }
    case 'edit': {
      const result = action.change(state.project, state.sel);
      const { project, sel } = 'format' in result ? { project: result, sel: state.sel } : result;
      const text = saveProject(project);
      if (text === state.text) return { ...state, sel, refused: '' };
      // Never hold work that Save or autosave could not open again.
      const check = openProject(text);
      if (!check.ok) return { ...state, refused: check.message };
      const merged = action.merge !== undefined && action.merge === state.merge;
      return { project, text, sel, future: [], merge: action.merge ?? null, refused: '',
        past: merged ? state.past : [...state.past, snapshot(state)].slice(-historyLimit) };
    }
  }
}
