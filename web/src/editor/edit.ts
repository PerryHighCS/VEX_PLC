// Student-facing edits on a ladder project. Pure: no React, browser, or storage access.
import { flattenBranches } from '../project/branches';
import { createAssignments, settingSources } from '../hardware/assignments';
import type { AssignmentDraft } from '../hardware/types';
import { hardwareTags, settingTags, validName } from '../project/file';
import { hasValue, hasValue2, isCoilType, projectLimits, type Branch, type CoilType, type ContactType, type Element, type Leaf, type LeafType, type Project, type ProjectTag,
  type Rung, type TagClass, type Value } from '../project/types';
import { addPath, addRung, branchOf, elementAt, insertItem, isBranch, moveElement, moveRung, moveRungTo, removeSelected,
  resizeBranch, selKind, type DropSlot, type LadderEdit, type LadderSel } from '../third_party/open-industry-project/ladderEdit';

export type Selection = LadderSel | null;
export interface Edit { project: Project; sel: Selection }
export type Side = 'left' | 'right';

/** The name a program has until it is given one. */
export const untitled = 'Untitled program';
export function blankProject(): Project {
  return { format: 'vex-plc-project', version: 1, name: untitled, tags: [],
    rungs: [{ id: 1, comment: '', elements: [] }], hardware: {} };
}

/** Set the program's description, kept after its name as a saved file lists it, and left out when empty. */
export function setDescription(project: Project, text: string): Project {
  const { format, version, name, description: _, ...rest } = project;
  return { format, version, name, ...(text ? { description: text } : {}), ...rest };
}

const hasCoil = (element: Element): boolean =>
  isBranch(element) ? element.paths.some(path => path.some(hasCoil)) : isCoilType(element.type);
const beforeCoil = (series: readonly Element[]) => {
  const index = series.findIndex(hasCoil);
  return index < 0 ? series.length : index;
};
function seriesAt(rungs: readonly Rung[], rung: number, home: readonly number[]): Element[] | null {
  let series: Element[] | null = rungs[rung]?.elements ?? null;
  for (let i = 0; series && i < home.length; i += 2) {
    const element: Element | undefined = series[home[i]];
    series = element && isBranch(element) ? element.paths[home[i + 1]] ?? null : null;
  }
  return series;
}
const homeOf = (sel: LadderSel) => selKind(sel) === 'element' ? sel.trail.slice(0, -1) : sel.trail;

/** Number new rungs and elements (ID 0 or absent); existing IDs never change. Nested single branches merge. */
function commit(project: Project, edit: LadderEdit<Leaf> | LadderEdit<Element>): Edit {
  let last = 0;
  const visit = (elements: readonly Element[]) => elements.forEach(element => {
    if (isBranch(element)) element.paths.forEach(visit);
    else last = Math.max(last, element.id);
  });
  for (const rung of project.rungs) { last = Math.max(last, rung.id); visit(rung.elements); }
  const number = (element: Element): Element => isBranch(element) ?
    { type: 'branch', paths: element.paths.map(path => path.map(number)) } : { ...element, id: element.id || ++last };
  let sel = edit.sel;
  const rungs = edit.rungs.map((rung, index): Rung => {
    const flat = flattenBranches((rung.elements as Element[]).map(number), sel && sel.rung === index ? sel.trail : null);
    if (sel && sel.rung === index) sel = { rung: index, trail: flat.trail ?? [] };
    return { id: (rung as Partial<Rung>).id || ++last, comment: rung.comment, elements: flat.series };
  });
  return { project: { ...project, rungs }, sel };
}

function insertAt(project: Project, rung: number, home: number[], index: number, leaf: Leaf): Edit {
  return commit(project, insertItem(project.rungs, { rung, trail: index ? [...home, index - 1] : home }, leaf));
}
/** Where an insertion goes when nothing is selected: the last rung, created if needed. */
function target(project: Project, sel: Selection): { project: Project; sel: LadderSel } {
  if (sel && project.rungs[sel.rung]) return { project, sel };
  if (!project.rungs.length) return { project: commit(project, addRung(project.rungs, -1)).project, sel: { rung: 0, trail: [] } };
  return { project, sel: { rung: project.rungs.length - 1, trail: [] } };
}

/** Contacts follow the selected element, but always stay to the left of a coil. */
export function insertContact(source: Project, selection: Selection, type: ContactType, tag = ''): Edit {
  const { project, sel } = target(source, selection);
  const home = homeOf(sel);
  const series = seriesAt(project.rungs, sel.rung, home);
  if (!series) return { project: source, sel: selection };
  const after = selKind(sel) === 'element' ? sel.trail[sel.trail.length - 1] + 1 : series.length;
  return insertAt(project, sel.rung, home, Math.min(after, beforeCoil(series)), makeLeaf(type, tag));
}
/** A new element. Compares, MOVE, and timer and counter coils start with the value 0. */
export function makeLeaf(type: LeafType, tag: string): Leaf {
  return hasValue2(type) ? { type, id: 0, tag, value: 0, value2: 0 } : hasValue(type) ? { type, id: 0, tag, value: 0 } : { type, id: 0, tag };
}

/** Coils end a path. A second coil goes on its own branch path. */
export function insertCoil(source: Project, selection: Selection, tag = '', type: CoilType = 'coil'): Edit {
  const { project, sel } = target(source, selection);
  const leaf = makeLeaf(type, tag);
  let home = homeOf(sel);
  // Leave contact-only branches: their paths rejoin before the coil.
  while (home.length) {
    const outer = seriesAt(project.rungs, sel.rung, home.slice(0, -2))!;
    const at = home[home.length - 2];
    const path = seriesAt(project.rungs, sel.rung, home)!;
    if (at === outer.length - 1 && hasCoil(outer[at]) && !(path.length === 1 && !isBranch(path[0]) && isCoilType(path[0].type))) break;
    home = home.slice(0, -2);
  }
  const series = seriesAt(project.rungs, sel.rung, home);
  if (!series) return { project: source, sel: selection };
  const last = series.at(-1);
  if (!last || !hasCoil(last)) return insertAt(project, sel.rung, home, series.length, leaf);
  const rungs = structuredClone(project.rungs);
  const copy = seriesAt(rungs, sel.rung, home)!;
  const branch: Branch = isBranch(last) ? copy.at(-1) as Branch : { type: 'branch', paths: [[copy.at(-1)!]] };
  branch.paths.push([leaf]);
  copy[copy.length - 1] = branch;
  return commit(project, { rungs, sel: { rung: sel.rung, trail: [...home, copy.length - 1, branch.paths.length - 1, 0] } });
}

/** Put an empty path in parallel with the selected element, or add a path to the selected branch. */
export function branchSelected(project: Project, sel: Selection): Edit {
  if (!sel || !canBranch(project, sel)) return { project, sel };
  const element = elementAt(project.rungs, sel);
  if (!element || isBranch(element)) return commit(project, addPath(project.rungs, sel));
  const home = homeOf(sel);
  const index = sel.trail[sel.trail.length - 1];
  const rungs = structuredClone(project.rungs);
  seriesAt(rungs, sel.rung, home)![index] = { type: 'branch', paths: [[element], []] };
  return commit(project, { rungs, sel: { rung: sel.rung, trail: [...home, index, 1] } });
}
export function canBranch(project: Project, sel: Selection): boolean {
  return !!sel && sel.trail.length > 0 && !!project.rungs[sel.rung];
}
export function addBranchPath(project: Project, sel: LadderSel): Edit {
  return commit(project, addPath(project.rungs, sel));
}
export const inBranch = (project: Project, sel: Selection): boolean => !!sel && branchOf(project.rungs, sel) !== null;

/** One step of widening (1) or narrowing (-1) the part of the rung a branch goes around. */
export function canResize(project: Project, sel: Selection, side: Side, by: 1 | -1): boolean {
  const trail = sel && branchOf(project.rungs, sel);
  if (!sel || !trail) return false;
  const branch = elementAt(project.rungs, { rung: sel.rung, trail }) as Branch;
  const outer = seriesAt(project.rungs, sel.rung, trail.slice(0, -1))!;
  const index = trail[trail.length - 1];
  if (side === 'right' && hasCoil(branch)) return false;
  if (by < 0) return branch.paths[0].length > 1;
  return side === 'left' ? index > 0 : index + 1 < outer.length && !hasCoil(outer[index + 1]);
}
/** How far one end of the selected branch can move: `min` gives back that many elements, `max` takes in that many. */
export function resizeRange(project: Project, sel: Selection, side: Side): { min: number; max: number } {
  // Counted in the same steps resize takes, so merging a nested branch that is left alone counts too.
  const steps = (step: 1 | -1) => {
    let edit: Edit = { project, sel };
    let count = 0;
    while (count < projectLimits.elements && canResize(edit.project, edit.sel, side, step)) {
      edit = resize(edit.project, edit.sel!, side, step);
      ++count;
    }
    return count;
  };
  return { min: 0 - steps(-1) || 0, max: steps(1) };
}
export function resize(project: Project, sel: LadderSel, side: Side, by: number): Edit {
  let edit: Edit = { project, sel };
  const step = by < 0 ? -1 : 1;
  for (let i = 0; i < Math.abs(by) && canResize(edit.project, edit.sel, side, step); ++i) {
    const trail = branchOf(edit.project.rungs, edit.sel!)!;
    edit = commit(edit.project, resizeBranch(edit.project.rungs, { rung: sel.rung, trail }, side, step));
  }
  return edit;
}

export function moveTo(project: Project, from: LadderSel, slot: DropSlot): Edit {
  const element = elementAt(project.rungs, from);
  const series = seriesAt(project.rungs, slot.rung, slot.home);
  if (!element || !series) return { project, sel: from };
  const index = hasCoil(element) ? slot.index : Math.min(slot.index, beforeCoil(series));
  const moved = moveElement(project.rungs, from, { ...slot, index });
  // Leaving a series shifts what follows, which may be the branch the element went into.
  const home = from.trail.slice(0, -1), depth = home.length;
  if (moved.sel && from.rung === slot.rung && slot.home.length > depth && home.every((n, i) => n === slot.home[i]) &&
    slot.home[depth] > from.trail[depth]) --moved.sel.trail[depth];
  return commit(project, moved);
}
/** Deleting a branch keeps its first path: the elements it was drawn around. */
export function remove(project: Project, sel: Selection): Edit {
  const element = sel && elementAt(project.rungs, sel);
  if (element && isBranch(element)) {
    const home = sel.trail.slice(0, -1);
    const rungs = structuredClone(project.rungs);
    seriesAt(rungs, sel.rung, home)!.splice(sel.trail.at(-1)!, 1, ...structuredClone(element.paths[0]));
    return commit(project, { rungs, sel: { rung: sel.rung, trail: home } });
  }
  return sel && project.rungs[sel.rung] ? commit(project, removeSelected(project.rungs, sel)) : { project, sel };
}
export function insertRung(project: Project, sel: Selection): Edit {
  return commit(project, addRung(project.rungs, sel ? sel.rung : project.rungs.length - 1));
}
export function shiftRung(project: Project, index: number, by: 1 | -1): Edit {
  return commit(project, moveRung(project.rungs, index, by));
}
/** Move a rung into the gap above rung `slot`; the rung count means the end. */
export function dropRung(project: Project, from: number, slot: number): Edit {
  return commit(project, moveRungTo(project.rungs, from, slot > from ? slot - 1 : slot));
}
export function setRungComment(project: Project, index: number, comment: string): Project {
  return { ...project, rungs: project.rungs.map((rung, i) => i === index ? { ...rung, comment } : rung) };
}

function mapLeaves(project: Project, change: (leaf: Leaf) => Leaf): Project {
  const visit = (element: Element): Element =>
    isBranch(element) ? { ...element, paths: element.paths.map(path => path.map(visit)) } : change(element);
  return { ...project, rungs: project.rungs.map(rung => ({ ...rung, elements: rung.elements.map(visit) })) };
}
/** Change an element. An element with a value or second value keeps it, starting at 0; other types have none. */
export function updateLeaf(project: Project, id: number, patch: { type?: LeafType; tag?: string; value?: Value; value2?: Value }): Project {
  return mapLeaves(project, leaf => {
    if (leaf.id !== id) return leaf;
    const { value, value2, ...next } = { ...leaf, ...patch };
    if (!hasValue(next.type)) return next;
    return hasValue2(next.type) ? { ...next, value: value ?? 0, value2: value2 ?? 0 } : { ...next, value: value ?? 0 };
  });
}
export function selectedLeaf(project: Project, sel: Selection): Leaf | null {
  const element = sel && elementAt<Leaf>(project.rungs, sel);
  return element && !isBranch(element) ? element : null;
}
/** The selection for a diagnostic's rung or element ID. */
export function locate(project: Project, id: number): Selection {
  const find = (series: readonly Element[], home: number[]): number[] | null => {
    for (const [index, element] of series.entries()) {
      const trail = [...home, index];
      if (!isBranch(element)) { if (element.id === id) return trail; continue; }
      for (const [path, inner] of element.paths.entries()) {
        const found = find(inner, [...trail, path]);
        if (found) return found;
      }
    }
    return null;
  };
  for (const [rung, { id: rungId, elements }] of project.rungs.entries()) {
    const trail = rungId === id ? [] : find(elements, []);
    if (trail) return { rung, trail };
  }
  return null;
}
/** Ladder elements using each tag, plus each motor on the ladder whose direction or stop mode a tag sets. */
export function tagUses(project: Project): Map<string, number> {
  const uses = new Map<string, number>();
  const add = (name: string) => uses.set(name, (uses.get(name) ?? 0) + 1);
  mapLeaves(project, leaf => {
    if (leaf.tag) add(leaf.tag);
    if (typeof leaf.value === 'string' && leaf.value) add(leaf.value);
    if (typeof leaf.value2 === 'string' && leaf.value2) add(leaf.value2);
    return leaf;
  });
  // Each setting is one use of its source, which may set something in turn, such as an analog input that sets a motor's
  // speed and takes its light from a bit.
  const pending = [...uses.keys()], seen = new Set(pending);
  for (let index = 0; index < pending.length; index++) {
    for (const { tag: source } of settingSources([pending[index]], project.hardware, true)) {
      if (!project.tags.some(tag => tag.name === source)) continue;
      add(source);
      if (!seen.has(source)) { seen.add(source); pending.push(source); }
    }
  }
  return uses;
}

export function tagNameProblem(project: Project, name: string, current?: string): string | null {
  if (!name) return 'Enter a tag name.';
  if (!validName(name)) return 'Use a tag name of at most 128 bytes.';
  if (name !== current && project.tags.some(tag => tag.name === name)) return `${name} already exists.`;
  return null;
}
/**
 * Keep one settings entry per physical tag, and none for internal bits. A tag keeps its settings while it stays the
 * same kind of physical tag; an input that becomes an analog input, or the reverse, starts over, since a button and a
 * sensor take different devices.
 */
function withTags(project: Project, tags: ProjectTag[], renamed?: { from: string; to: string }): Project {
  const physical = hardwareTags(tags);
  const defaults = createAssignments(physical);
  return { ...project, tags, hardware: Object.fromEntries(physical.map(({ name, role, analog }) => {
    const previous = renamed && name === renamed.to ? renamed.from : name;
    const keep = project.tags.some(tag => tag.name === previous && tag.role === role && (tag.type === 'int') === Boolean(analog)) &&
      Object.hasOwn(project.hardware, previous);
    return [name, keep ? project.hardware[previous] : defaults[name]];
  })) };
}
/** A tag's kind as the tag list offers it: a bit's role, or an integer, timer, or counter (all internal). */
export type TagKind = ProjectTag['role'] | 'integer' | 'analog' | 'timer' | 'counter';
export const kindOf = (tag: ProjectTag): TagKind => tag.type === 'int' ? (tag.role === 'input' ? 'analog' : 'integer') : tag.type ?? tag.role;
const ofKind = (kind: TagKind): Pick<ProjectTag, 'role' | 'type' | 'initial'> =>
  kind === 'integer' ? { role: 'internal', type: 'int', initial: 0 } : kind === 'analog' ? { role: 'input', type: 'int' } :
    kind === 'timer' || kind === 'counter' ? { role: 'internal', type: kind } : { role: kind };
/** The kinds of tag with each class: a bit is an input, output, or internal bit. */
export const kindsOf = (classes: readonly TagClass[]): TagKind[] => classes.flatMap((type): TagKind[] =>
  type === 'bit' ? ['input', 'output', 'internal'] : type === 'int' ? ['integer', 'analog'] : [type]);
export function addTag(project: Project, name: string, kind: TagKind): Project {
  // In the order the file reader gives: name, role, comment, then an integer's type and start value.
  const { role, ...integer } = ofKind(kind);
  return withTags(project, [...project.tags, { name, role, comment: '', ...integer }]);
}
/** Make a tag another kind. Only an integer has a start value: it keeps it, or a tag becoming one starts at 0 (an analog input has none). */
export function setTagKind(project: Project, name: string, kind: TagKind): Project {
  return withTags(project, project.tags.map(tag => {
    if (tag.name !== name || kindOf(tag) === kind) return tag;
    const { type: _type, initial: _initial, ...bit } = tag;
    return { ...bit, ...ofKind(kind), ...(kind === 'integer' && tag.initial !== undefined ? { initial: tag.initial } : {}) };
  }));
}
export function setInitial(project: Project, name: string, initial: number): Project {
  return withTags(project, project.tags.map(tag => tag.name === name && tag.type === 'int' ? { ...tag, initial } : tag));
}
/** Point every motor setting taken from one tag at another, or at none. */
function redirect(project: Project, from: string, to: string): Project {
  return { ...project, hardware: Object.fromEntries(Object.entries(project.hardware).map(([name, draft]) =>
    [name, Object.fromEntries(Object.entries(draft).map(([key, value]) =>
      [key, (settingTags as readonly string[]).includes(key) && value === from ? to : value])) as unknown as typeof draft])) };
}
export function renameTag(project: Project, from: string, to: string): Project {
  const next = withTags(project, project.tags.map(tag => tag.name === from ? { ...tag, name: to } : tag), { from, to });
  return redirect(mapLeaves(next, leaf => ({ ...leaf, ...(leaf.tag === from ? { tag: to } : {}), ...(leaf.value === from ? { value: to } : {}),
    ...(leaf.value2 === from ? { value2: to } : {}) })), from, to);
}
export function updateTag(project: Project, name: string, patch: Partial<Pick<ProjectTag, 'comment'>>): Project {
  return withTags(project, project.tags.map(tag => tag.name === name ? { ...tag, ...patch } : tag));
}
/** Elements that used the tag stay on the ladder, unassigned. */
export function deleteTag(project: Project, name: string): Project {
  const next = withTags(project, project.tags.filter(tag => tag.name !== name));
  return redirect(mapLeaves(next, leaf => ({ ...leaf, ...(leaf.tag === name ? { tag: '' } : {}), ...(leaf.value === name ? { value: '' } : {}),
    ...(leaf.value2 === name ? { value2: '' } : {}) })), name, '');
}
export function setHardware(project: Project, name: string, draft: AssignmentDraft): Project {
  // Setting tags are tag names, chosen from a list, so they keep their full length.
  const bounded = Object.fromEntries(Object.entries(draft).map(([key, value]) =>
    [key, (settingTags as readonly string[]).includes(key) ? value : value.slice(0, 64)])) as unknown as AssignmentDraft;
  return { ...project, hardware: Object.fromEntries(Object.entries(project.hardware).map(([key, value]) => [key, key === name ? bounded : value])) };
}
