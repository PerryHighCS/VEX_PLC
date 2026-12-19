import { openProject } from '../project/file';
import type { Project } from '../project/types';

export const draftKey = (base: string) => `vex-plc:ladder-draft:${base}`;
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
/** A draft an editor could not open, kept until the student discards it. Open it when this editor can read it. */
export interface SetAside { key: string; text: string; keptAt: string; project: Project | null }
/** unsaved: the draft has changes that were never saved to a file. */
export type Draft = { project: Project | null; unreadable: string | null; unsaved: boolean; setAside: SetAside[] };
const unsavedKey = (key: string) => `${key}:unsaved`;
/**
 * Where editors before set-aside drafts copied a draft they could not open. They write it again on each such load,
 * so its copy is moved to a set-aside key, which no editor overwrites.
 */
const unreadableKey = (key: string) => `${key}:unreadable`;
const setAsideKey = (key: string, n: number) => `${key}:set-aside:${n}`;
/** Bounds the storage set-aside drafts take. When every key is taken, a new one stays where it is, offered as a download. */
export const setAsideLimit = 5;

function readSetAside(store: Store, key: string): SetAside[] {
  const kept: SetAside[] = [];
  for (let n = 1; n <= setAsideLimit; ++n) {
    const raw = store.getItem(setAsideKey(key, n));
    if (raw === null) continue;
    try {
      const { text, keptAt } = JSON.parse(raw) as { text: unknown; keptAt: unknown };
      if (typeof text !== 'string' || typeof keptAt !== 'string') continue;
      const opened = openProject(text);
      kept.push({ key: setAsideKey(key, n), text, keptAt, project: opened.ok ? opened.project : null });
    } catch { /* Not one of ours: leave it. */ }
  }
  return kept;
}
/** Keep a draft aside, once. False when every set-aside key is taken or the store is full. */
function setAside(store: Store, key: string, text: string, now: Date): boolean {
  if (readSetAside(store, key).some(kept => kept.text === text)) return true;
  for (let n = 1; n <= setAsideLimit; ++n) {
    if (store.getItem(setAsideKey(key, n)) !== null) continue;
    try { store.setItem(setAsideKey(key, n), JSON.stringify({ text, keptAt: now.toISOString() })); return true; } catch { return false; }
  }
  return false;
}

/**
 * Read the draft. One this editor cannot open, perhaps from a newer editor, is set aside, because the next autosave
 * replaces the original; so is a copy an older editor left. Every set-aside draft is listed until it is discarded.
 */
export function loadDraft(store: Store, key: string, now = new Date()): Draft {
  const left = store.getItem(unreadableKey(key));
  if (left !== null && setAside(store, key, left, now)) store.removeItem(unreadableKey(key));
  const text = store.getItem(key);
  let draft: Omit<Draft, 'setAside'> = { project: null, unreadable: null, unsaved: false };
  if (text !== null) {
    const opened = openProject(text);
    if (opened.ok) draft = { project: opened.project, unreadable: null, unsaved: store.getItem(unsavedKey(key)) === 'yes' };
    else {
      // With no room aside, the old key keeps it; the page still offers it as a download.
      if (!setAside(store, key, text, now)) { try { store.setItem(unreadableKey(key), text); } catch { /* Offered as a download. */ } }
      draft = { project: null, unreadable: text, unsaved: false };
    }
  }
  return { ...draft, setAside: readSetAside(store, key) };
}
export function discardSetAside(store: Store, kept: SetAside) {
  store.removeItem(kept.key);
}
export function storeDraft(store: Store, key: string, text: string, unsaved: boolean) {
  store.setItem(key, text);
  store.setItem(unsavedKey(key), unsaved ? 'yes' : 'no');
}
