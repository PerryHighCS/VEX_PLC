import { openProject, saveProject } from '../project/file';
import type { Project } from '../project/types';

export const draftKey = (base: string) => `vex-plc:ladder-draft:${base}`;
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;
/**
 * A draft an editor could not open, kept until the student discards it. `stored` is what its key held when it was
 * read, so a discard removes only that draft, never one another tab or a later start put there. `keptAt` is null for
 * a copy an older editor left, which could not be set aside. `project` is set when this editor can open it.
 */
export interface SetAside { key: string; stored: string; text: string; keptAt: string | null; project: Project | null }
/**
 * unsaved: the draft has changes that were never saved to a file. unreadable: the draft this editor could not open,
 * and kept: whether a copy of it is set aside. Without one, autosave must not replace it.
 */
export type Draft = { project: Project | null; unreadable: string | null; kept: boolean; unsaved: boolean; setAside: SetAside[] };
const unsavedKey = (key: string) => `${key}:unsaved`;
/**
 * Where editors before set-aside drafts copied a draft they could not open, replacing any copy already there. A copy
 * found there is moved aside; this editor never writes it.
 */
const unreadableKey = (key: string) => `${key}:unreadable`;
/** Each set-aside draft has its own key, made from the time and a random part, and never reused. */
const setAsidePrefix = (key: string) => `${key}:set-aside:`;

function keys(store: Store): string[] {
  return Array.from({ length: store.length }, (_, i) => store.key(i)).filter((name): name is string => name !== null);
}
const opened = (text: string) => { const result = openProject(text); return result.ok ? result.project : null; };

/** Every set-aside draft, oldest first, then any copy an older editor left that could not be moved aside. */
export function listSetAside(store: Store, key: string): SetAside[] {
  const kept: SetAside[] = [];
  for (const name of keys(store)) {
    if (!name.startsWith(setAsidePrefix(key))) continue;
    const stored = store.getItem(name);
    if (stored === null) continue;
    try {
      const { text, keptAt } = JSON.parse(stored) as { text: unknown; keptAt: unknown };
      if (typeof text === 'string' && typeof keptAt === 'string') kept.push({ key: name, stored, text, keptAt, project: opened(text) });
    } catch { /* Not one of ours: leave it. */ }
  }
  kept.sort((a, b) => a.keptAt!.localeCompare(b.keptAt!));
  const left = store.getItem(unreadableKey(key));
  if (left !== null) kept.push({ key: unreadableKey(key), stored: left, text: left, keptAt: null, project: opened(left) });
  return kept;
}
/** Keep a draft aside, once. False when the store has no room. */
function setAside(store: Store, key: string, text: string, now: Date): boolean {
  if (listSetAside(store, key).some(kept => kept.keptAt !== null && kept.text === text)) return true;
  const name = `${setAsidePrefix(key)}${now.getTime()}-${Math.random().toString(36).slice(2, 10)}`;
  try { store.setItem(name, JSON.stringify({ text, keptAt: now.toISOString() })); return true; } catch { return false; }
}

/**
 * Read the draft. One this editor cannot open, perhaps from a newer editor, is set aside, because the next autosave
 * replaces the original; so is a copy an older editor left. Every set-aside draft is listed until it is discarded.
 */
export function loadDraft(store: Store, key: string, now = new Date()): Draft {
  const left = store.getItem(unreadableKey(key));
  if (left !== null && setAside(store, key, left, now)) store.removeItem(unreadableKey(key));
  const text = store.getItem(key);
  let draft: Omit<Draft, 'setAside'> = { project: null, unreadable: null, kept: true, unsaved: false };
  if (text !== null) {
    const project = opened(text);
    draft = project ? { project, unreadable: null, kept: true, unsaved: store.getItem(unsavedKey(key)) === 'yes' } :
      { project: null, unreadable: text, kept: setAside(store, key, text, now), unsaved: false };
  }
  return { ...draft, setAside: listSetAside(store, key) };
}
/** Remove a set-aside draft, only while its key still holds what was listed. False if it changed; throws if the store fails. */
export function discardSetAside(store: Store, kept: SetAside): boolean {
  if (store.getItem(kept.key) !== kept.stored) return false;
  store.removeItem(kept.key);
  return true;
}
/**
 * Remove set-aside drafts that hold the same ladder as `saved`, a draft just stored: they keep nothing more. Returns
 * the drafts still set aside. A draft another tab changed meanwhile stays.
 */
export function pruneSetAside(store: Store, kept: readonly SetAside[], saved: string): SetAside[] {
  return kept.filter(item => !(item.project && saveProject(item.project) === saved && discardSetAside(store, item)));
}
/** Remove the draft itself, for an unreadable one the student discards. */
export function discardDraft(store: Store, key: string) {
  store.removeItem(key);
  store.removeItem(unsavedKey(key));
}
export function storeDraft(store: Store, key: string, text: string, unsaved: boolean) {
  store.setItem(key, text);
  store.setItem(unsavedKey(key), unsaved ? 'yes' : 'no');
}
