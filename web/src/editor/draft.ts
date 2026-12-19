import { openProject, saveProject } from '../project/file';
import type { Project } from '../project/types';

/**
 * Drafts in this browser. Each editor tab keeps its own draft, under `<base>:tab:<id>`, and holds a lock named for
 * that key while it is open, so no two tabs write one draft. A tab remembers its id in session storage, which keeps
 * it through a reload. A new tab takes up the most recently changed draft no open tab holds; the rest are listed
 * until the student opens or discards them. Drafts an editor could not open are set aside under `<base>:set-aside:`.
 */
export const draftBase = (site: string) => `vex-plc:ladder-draft:${site}`;
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;
type Session = Pick<Storage, 'getItem' | 'setItem'>;
/** Locks held by open tabs, as navigator.locks provides them. */
export interface Locks {
  /** The names of the locks open tabs hold. */
  held(): Promise<Set<string>>;
  /** Take a lock and keep it while this tab is open, waiting up to waitMs for it. False if another tab keeps it. */
  take(name: string, waitMs: number): Promise<boolean>;
  /** Run `act` holding a lock no tab holds, then let it go. Null, without running it, if a tab holds the lock. */
  attempt<T>(name: string, act: () => T): Promise<T | null>;
  /** True without locks, when tabs may share a draft. */
  shared?: boolean;
}
/**
 * A draft kept in this browser that is not this tab's own. `stored` is what its key held when it was read, so a
 * discard removes only that draft, never one another tab put there since. `project` is set when this editor can
 * open it. A set-aside draft has `keptAt`, when it was set aside; another tab's draft has `changed`.
 */
export interface Kept { key: string; stored: string; text: string; project: Project | null; keptAt?: string; changed?: string | null }
/**
 * unsaved: the draft has changes that were never saved to a file. unreadable: the draft this editor could not open,
 * and kept: whether a copy of it is set aside. Without one, autosave must not replace it.
 */
export type Draft = { project: Project | null; unreadable: string | null; kept: boolean; unsaved: boolean; setAside: Kept[] };
const unsavedKey = (key: string) => `${key}:unsaved`;
const changedKey = (key: string) => `${key}:changed`;
/** Each set-aside draft has its own key, made from the time and a random part, and never reused. */
const setAsidePrefix = (base: string) => `${base}:set-aside:`;
const tabPrefix = (base: string) => `${base}:tab:`;
const idKey = (base: string) => `${base}:tab`;
export const tabKey = (base: string, id: string) => `${tabPrefix(base)}${id}`;
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

function keys(store: Store): string[] {
  return Array.from({ length: store.length }, (_, i) => store.key(i)).filter((name): name is string => name !== null);
}
const opened = (text: string) => { const result = openProject(text); return result.ok ? result.project : null; };

/** Every set-aside draft, oldest first. */
export function listSetAside(store: Store, base: string): Kept[] {
  const kept: Kept[] = [];
  for (const name of keys(store)) {
    if (!name.startsWith(setAsidePrefix(base))) continue;
    const stored = store.getItem(name);
    if (stored === null) continue;
    try {
      const { text, keptAt } = JSON.parse(stored) as { text: unknown; keptAt: unknown };
      if (typeof text === 'string' && typeof keptAt === 'string') kept.push({ key: name, stored, text, keptAt, project: opened(text) });
    } catch { /* Not one of ours: leave it. */ }
  }
  return kept.sort((a, b) => a.keptAt!.localeCompare(b.keptAt!));
}
/** Keep a draft aside, once. False when the store has no room. */
function setAside(store: Store, base: string, text: string, now: Date): boolean {
  if (listSetAside(store, base).some(kept => kept.text === text)) return true;
  const name = `${setAsidePrefix(base)}${now.getTime()}-${Math.random().toString(36).slice(2, 10)}`;
  try { store.setItem(name, JSON.stringify({ text, keptAt: now.toISOString() })); return true; } catch { return false; }
}
/** A tab's draft as the store holds it now, or null. */
function readTab(store: Store, name: string): Kept | null {
  const stored = store.getItem(name);
  return stored === null ? null : { key: name, stored, text: stored, project: opened(stored), changed: store.getItem(changedKey(name)) };
}
/** Every tab's draft, most recently changed first. */
function tabDrafts(store: Store, base: string): Kept[] {
  const drafts: Kept[] = [];
  for (const name of keys(store)) {
    if (!name.startsWith(tabPrefix(base)) || name.slice(tabPrefix(base).length).includes(':')) continue;
    const draft = readTab(store, name);
    if (draft) drafts.push(draft);
  }
  return drafts.sort((a, b) => (b.changed ?? '').localeCompare(a.changed ?? ''));
}
/** Remove the marks of drafts that are gone, as a write the browser refused part way may leave, unless a tab holds them. */
async function dropOrphans(store: Store, locks: Locks, base: string) {
  for (const name of keys(store)) {
    const draft = name.replace(/:(unsaved|changed)$/, '');
    if (draft === name || !name.startsWith(tabPrefix(base)) || draft.slice(tabPrefix(base).length).includes(':')) continue;
    if (store.getItem(draft) === null) await locks.attempt(draft, () => { if (store.getItem(draft) === null) store.removeItem(name); });
  }
}

/**
 * Choose this tab's draft and take its lock. A reload keeps the tab's own draft. A tab copied from another, which
 * keeps that one's draft, starts from a copy of it. A new tab takes up the most recently changed draft no open tab
 * holds, or starts a new one. Drafts no open tab holds that keep nothing, being one of `untouched` such as a blank
 * program or an unchanged example, are removed first. Returns the draft's key and the other drafts no open tab holds.
 */
export async function openTab(store: Store, session: Session, locks: Locks, base: string,
  { untouched = [], makeId = newId, reloading = true }: { untouched?: readonly string[]; makeId?: () => string; reloading?: boolean } = {}): Promise<Opened> {
  const others = async (key: string) => {
    try { await dropOrphans(store, locks, base); } catch { /* They are tried again at the next start. */ }
    const free = await listOthers(store, locks, base, key);
    try { return await pruneKept(store, locks, free, untouched); } catch { return free; }
  };
  const begin = async (key: string) => {
    try { session.setItem(idKey(base), key.slice(tabPrefix(base).length)); } catch { /* A reload starts as a new tab. */ }
    return { key, others: await others(key) };
  };
  let id: string | null = null;
  try { id = session.getItem(idKey(base)); } catch { /* Without session storage, each start is a new tab. */ }
  if (id !== null && !id.includes(':')) {
    const own = tabKey(base, id);
    // On a reload the page before may still be letting go of the lock. A duplicated tab's first tab keeps it, so a tab
    // opened any other way does not wait.
    if (await locks.take(own, reloading ? 2000 : 0)) return begin(own);
    const copy = tabKey(base, makeId());
    await locks.take(copy, 0);
    // Its text and unsaved mark cannot be read together while the first tab may change them, so the copy counts as
    // unsaved. Without room to store it, the tab still opens it, and autosave says it could not keep a draft.
    const text = store.getItem(own);
    if (text === null) return begin(copy);
    try { storeDraft(store, copy, text, true); } catch { /* Its copy is in the tab alone. */ }
    return { ...await begin(copy), copied: text };
  }
  // Another tab may have discarded one since it was listed: holding its lock, it must still be there. A lock taken
  // for one that is gone names a key no tab uses again.
  for (const draft of await others('')) if (await locks.take(draft.key, 0) && store.getItem(draft.key) !== null) return begin(draft.key);
  const fresh = tabKey(base, makeId());
  await locks.take(fresh, 0);
  return begin(fresh);
}

/** The drafts no open tab holds, other than `key`, most recently changed first. */
export async function listOthers(store: Store, locks: Locks, base: string, key: string): Promise<Kept[]> {
  const open = await locks.held();
  return tabDrafts(store, base).filter(draft => draft.key !== key && !open.has(draft.key));
}
/** This tab's draft key, the drafts of closed tabs, and the ladder a copied tab starts from. */
export interface Opened { key: string; others: Kept[]; copied?: string }
/**
 * A copied tab's draft, from the copied text whatever the browser kept of it: a ladder to open, counted as unsaved,
 * or one this editor cannot open, to download or discard, which autosave waits on unless a copy of it is set aside.
 */
export function withCopy(draft: Draft, copied: string | undefined): Draft {
  if (copied === undefined) return draft;
  const project = opened(copied);
  if (project) return { ...draft, project, unreadable: null, kept: true, unsaved: true };
  return draft.unreadable === copied ? draft : { ...draft, project: null, unreadable: copied, kept: draft.setAside.some(kept => kept.text === copied), unsaved: false };
}

/**
 * Read this tab's draft. One this editor cannot open, perhaps from a newer editor, is set aside, because the next
 * autosave replaces the original. Every set-aside draft is listed until it is discarded.
 */
export function loadDraft(store: Store, base: string, key: string, now = new Date()): Draft {
  const text = store.getItem(key);
  let draft: Omit<Draft, 'setAside'> = { project: null, unreadable: null, kept: true, unsaved: false };
  if (text !== null) {
    const project = opened(text);
    // Without its unsaved mark, which the browser may have refused, a draft counts as unsaved, to be safe.
    draft = project ? { project, unreadable: null, kept: true, unsaved: store.getItem(unsavedKey(key)) !== 'no' } :
      { project: null, unreadable: text, kept: setAside(store, base, text, now), unsaved: false };
  }
  return { ...draft, setAside: listSetAside(store, base) };
}
/**
 * Remove a kept draft, only while its key still holds what was listed and, for a tab's draft, no tab has taken it up:
 * the check and the removal hold its lock. Without locks no tab's draft is removed, since an open one cannot be told
 * from a closed one. With `copy`, only while that key still holds that text, the copy that makes it unneeded. False
 * if it was not removed; throws if the store fails.
 */
export async function discardKept(store: Store, locks: Locks, kept: Kept, copy?: { key: string; text: string }): Promise<boolean> {
  const remove = () => {
    if (store.getItem(kept.key) !== kept.stored) return false;
    if (copy && store.getItem(copy.key) !== copy.text) return false;
    discardDraft(store, kept.key);
    return true;
  };
  return kept.keptAt === undefined ? (await locks.attempt(kept.key, remove)) ?? false : remove();
}
/**
 * A closed tab's draft as the store holds it now, read holding its lock: null when it is gone, or a tab has it open.
 */
export async function rereadKept(store: Store, locks: Locks, kept: Kept): Promise<Kept | null> {
  return (await locks.attempt(kept.key, () => readTab(store, kept.key))) ?? null;
}
/**
 * Remove kept drafts whose ladder is one of `texts`: they keep nothing more. With `copy`, the draft just stored, a
 * removal also needs that key to hold that text still, so a later autosave cannot leave no copy at all. Returns the
 * drafts still kept. A draft another tab changed or took up meanwhile stays.
 */
export async function pruneKept(store: Store, locks: Locks, kept: readonly Kept[], texts: readonly string[], copy?: { key: string; text: string }): Promise<Kept[]> {
  const left: Kept[] = [];
  for (const item of kept) if (!(item.project && texts.includes(saveProject(item.project)) && await discardKept(store, locks, item, copy))) left.push(item);
  return left;
}
/** Remove a draft. */
export function discardDraft(store: Store, key: string) {
  store.removeItem(key);
  store.removeItem(unsavedKey(key));
  store.removeItem(changedKey(key));
}
/** Store a draft. Its time goes first: if that fails nothing changed, and if a later write fails it is still the latest. */
export function storeDraft(store: Store, key: string, text: string, unsaved: boolean, now = new Date()) {
  const existed = store.getItem(key) !== null;
  store.setItem(changedKey(key), now.toISOString());
  // Until the new mark is stored, the draft has none, and counts as unsaved: an old "no" never vouches for new text.
  store.removeItem(unsavedKey(key));
  try { store.setItem(key, text); } catch (cause) {
    // A new draft the browser would not take leaves no time behind it.
    if (!existed) try { store.removeItem(changedKey(key)); } catch { /* Removed at a later start. */ }
    throw cause;
  }
  store.setItem(unsavedKey(key), unsaved ? 'yes' : 'no');
}

/** navigator.locks, holding each lock taken until the page closes. Without them, every draft counts as free. */
export function browserLocks(): Locks {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  // Without locks a tab cannot tell another tab's open draft from a closed one, so it removes none.
  if (!locks) return { held: async () => new Set(), take: async () => true, attempt: async () => null, shared: true };
  return {
    attempt: (name, act) => locks.request(name, { ifAvailable: true }, lock => lock === null ? null : act()),
    held: async () => new Set(((await locks.query()).held ?? []).map(lock => lock.name).filter((name): name is string => !!name)),
    take: (name, waitMs) => new Promise<boolean>(resolve => {
      const stop = new AbortController();
      const timer = waitMs > 0 ? setTimeout(() => stop.abort(), waitMs) : undefined;
      const options: LockOptions = waitMs > 0 ? { signal: stop.signal } : { ifAvailable: true };
      locks.request(name, options, lock => {
        clearTimeout(timer);
        resolve(lock !== null);
        return lock === null ? undefined : new Promise<void>(() => { /* Held until the page closes. */ });
      }).catch(() => resolve(false));
    }),
  };
}
