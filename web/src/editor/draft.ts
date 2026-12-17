import { openProject } from '../project/file';
import type { Project } from '../project/types';

export const draftKey = (base: string) => `vex-plc:ladder-draft:${base}`;
type Store = Pick<Storage, 'getItem' | 'setItem'>;
/** unsaved: the draft has changes that were never saved to a file. */
export type Draft = { project: Project | null; unreadable: string | null; unsaved: boolean };
const unsavedKey = (key: string) => `${key}:unsaved`;

/** An unreadable draft is copied aside, because the next autosave replaces the original. */
export function loadDraft(store: Store, key: string): Draft {
  const text = store.getItem(key);
  if (text === null) return { project: null, unreadable: null, unsaved: false };
  const opened = openProject(text);
  if (opened.ok) return { project: opened.project, unreadable: null, unsaved: store.getItem(unsavedKey(key)) === 'yes' };
  try { store.setItem(`${key}:unreadable`, text); } catch { /* The page still offers it as a download. */ }
  return { project: null, unreadable: text, unsaved: false };
}
export function storeDraft(store: Store, key: string, text: string, unsaved: boolean) {
  store.setItem(key, text);
  store.setItem(unsavedKey(key), unsaved ? 'yes' : 'no');
}
