import { flattenBranches } from './branches';
import { createAssignments } from '../hardware/assignments';
import type { AssignmentDraft, Assignments } from '../hardware/types';
import { onlyFields, record, rejectDuplicateKeys, requireValid, wellFormed } from '../ir/strict';
import { limits } from '../ir/types';
import { coilTypes, contactTypes, hasValue, hasValue2, integerRange, projectLimits, type Element, type Leaf, type LeafType, type Project, type ProjectTag, type Value,
  type Rung } from './types';

export type OpenedProject = { ok: true; project: Project } | { ok: false; message: string };

const encoder = new TextEncoder();
const bytes = (text: string) => encoder.encode(text).length;
function object(value: unknown, keys: readonly string[], label: string): Record<string, unknown> {
  requireValid(record(value), `${label}: expected an object.`);
  for (const key of keys) requireValid(Object.hasOwn(value, key), `${label}: missing ${key}.`);
  onlyFields(value, keys, label);
  return value;
}
function comment(value: unknown, label: string): string {
  requireValid(typeof value === 'string' && bytes(value) <= projectLimits.commentBytes, `${label}: invalid comment.`);
  return value;
}

/** Tag and program names follow the same rules as the compiled program. */
export function validName(value: unknown): value is string {
  return typeof value === 'string' && value !== '' && value === value.trim() && wellFormed(value) && bytes(value) <= limits.nameBytes;
}

const draftChoices = {
  device: ['', 'digitalInput', 'digitalOutput', 'led', 'motor', 'threeWireMotor', 'servo', 'potentiometer', 'lightSensor', 'lineTracker',
    'motorPosition', 'motorSpeed', 'motorZero', 'distance', 'opticalBrightness', 'opticalHue', 'rotationAngle', 'rotationPosition'],
  mode: ['run', 'position'],
  direction: ['forward', 'reverse', 'tag'],
  stopMode: ['coast', 'brake', 'hold', 'tag'],
  velocitySource: ['number', 'tag'],
  targetSource: ['number', 'tag'],
  onPositionSource: ['number', 'tag'],
  offPositionSource: ['number', 'tag'],
  light: ['off', 'on', 'tag'],
} as const;
const draftText = ['port', 'velocityPct', 'targetPositionDeg', 'onPositionPct', 'offPositionPct'] as const;

/** Draft fields that name a tag. */
export const settingTags = ['directionTag', 'stopTag', 'velocityTag', 'targetTag', 'onPositionTag', 'offPositionTag', 'motorTag', 'lightTag'] as const;
/**
 * Fields added after the first saved projects, with the values they had before. Saving leaves a field out while it has
 * that value, so a project that uses none of them saves as older editors wrote it, and they can still open it.
 */
const laterFields: Partial<Record<keyof AssignmentDraft, string>> = {
  ...Object.fromEntries(settingTags.map(key => [key, ''])),
  velocitySource: 'number', targetSource: 'number', onPositionSource: 'number', offPositionSource: 'number', light: 'off',
};
function readDraft(value: unknown, label: string): AssignmentDraft {
  // Missing later fields go after the saved ones, so the saved order stays.
  const saved = record(value) ? { ...value, ...Object.fromEntries(Object.entries(laterFields).filter(([key]) => !Object.hasOwn(value, key))) } : value;
  const draft = object(saved, [...Object.keys(draftChoices), ...draftText, ...settingTags], label);
  // Tag names, which may be longer than the 64 characters of the other text fields.
  for (const key of settingTags) requireValid(draft[key] === '' || validName(draft[key]), `${label}: invalid ${key}.`);
  for (const [field, choices] of Object.entries(draftChoices)) {
    requireValid((choices as readonly unknown[]).includes(draft[field]), `${label}: invalid ${field}.`);
  }
  for (const field of draftText) {
    const text = draft[field];
    requireValid(typeof text === 'string' && text.length <= 64, `${label}: invalid ${field}.`);
  }
  return { ...draft } as unknown as AssignmentDraft;
}

/**
 * Read a saved project. Unfinished work is accepted (blank tags, empty branches,
 * missing ports); compileProject reports it. Anything this version does not
 * understand is refused, so nothing is silently dropped.
 */
export function openProject(text: string): OpenedProject {
  try {
    requireValid(bytes(text) <= projectLimits.bytes, 'The project exceeds the 1 MiB file limit.');
    let data: unknown;
    try { data = JSON.parse(text); } catch { throw new Error('This file is not valid JSON.'); }
    rejectDuplicateKeys(text);
    const read = readProject(data);
    // Older editors could nest a branch alone inside another branch's path: open it as one level.
    const project = { ...read, rungs: read.rungs.map(rung => ({ ...rung, elements: flattenBranches(rung.elements, null).series })) };
    // The editor keeps projects laid out as Save writes them, so a compact file must still fit once laid out.
    requireValid(bytes(saveProject(project)) <= projectLimits.bytes,
      'The project would exceed the 1 MiB file limit once saved by this editor. Shorten some comments.');
    return { ok: true, project };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'The project could not be opened.' };
  }
}

function readProject(data: unknown): Project {
  requireValid(record(data) && data.format === 'vex-plc-project', 'Expected a VEX PLC ladder project.');
  requireValid(data.version === 1, 'This project was saved by a newer version of the editor.');
  const keys = ['format', 'version', 'name', 'tags', 'rungs', 'hardware'];
  const root = object(data, Object.hasOwn(data, 'description') ? [...keys, 'description'] : keys, 'Project');
  requireValid(validName(root.name), 'The project name is invalid.');
  const description = root.description === undefined ? '' : comment(root.description, 'Project description');

  requireValid(Array.isArray(root.tags) && root.tags.length <= projectLimits.tags, 'The project has too many tags.');
  const roles = new Map<string, ProjectTag['role']>();
  const tags = root.tags.map((value: unknown): ProjectTag => {
    // A bit has no type or start value; an integer tag has both, and a timer or counter a type alone. Each is internal,
    // except an analog input: an integer input, with no start value.
    const typed = record(value) && Object.hasOwn(value, 'type');
    const analog = typed && value.type === 'int' && value.role === 'input';
    const integer = typed && value.type === 'int' && !analog;
    const block = typed && (value.type === 'timer' || value.type === 'counter') || analog;
    // An unknown type keeps any field, so the error names the type rather than a field it brings.
    const tag = object(value, integer || (typed && !block) ? ['name', 'role', 'comment', 'type', 'initial'] : typed ? ['name', 'role', 'comment', 'type'] : ['name', 'role', 'comment'], 'Tag');
    requireValid(validName(tag.name), 'A tag name is invalid.');
    requireValid(!roles.has(tag.name), `Duplicate tag: ${tag.name}.`);
    requireValid(tag.role === 'input' || tag.role === 'output' || tag.role === 'internal', `Tag ${tag.name}: invalid role.`);
    roles.set(tag.name, tag.role);
    const read: ProjectTag = { name: tag.name, role: tag.role, comment: comment(tag.comment, `Tag ${tag.name}`) };
    if (!typed) return read;
    requireValid(tag.type === 'int' || tag.type === 'timer' || tag.type === 'counter', `Tag ${tag.name}: unsupported type.`);
    if (analog) return { ...read, type: 'int' };
    const kind = tag.type === 'int' ? 'integer' : tag.type;
    requireValid(tag.role === 'internal', `Tag ${tag.name}: ${kind} tags must be internal.`);
    if (!integer) return { ...read, type: tag.type as 'timer' | 'counter' };
    requireValid(wholeNumber(tag.initial), `Tag ${tag.name}: the start value must be a whole number from ${integerRange.min} to ${integerRange.max}.`);
    return { ...read, type: 'int', initial: tag.initial as number };
  });

  const ids = new Set<number>();
  function readId(value: unknown): number {
    requireValid(typeof value === 'number' && Number.isSafeInteger(value) && value > 0, 'Element IDs must be positive integers.');
    requireValid(!ids.has(value), `Duplicate element ID: ${value}.`);
    ids.add(value);
    return value;
  }
  let count = 0;
  function readSeries(values: unknown, depth: number, label: string): Element[] {
    requireValid(Array.isArray(values), `${label}: expected a list of elements.`);
    return values.map((value: unknown): Element => {
      requireValid(++count <= projectLimits.elements, 'The project has too many ladder elements.');
      requireValid(record(value), `${label}: invalid element.`);
      if (value.type === 'branch') {
        requireValid(depth < projectLimits.branchDepth, `${label}: branches are nested too deeply.`);
        const { paths } = object(value, ['type', 'paths'], `${label} branch`);
        requireValid(Array.isArray(paths) && paths.length >= 2 && paths.length <= projectLimits.branchPaths,
          `${label}: a branch needs 2–${projectLimits.branchPaths} paths.`);
        return { type: 'branch', paths: paths.map((path: unknown) => readSeries(path, depth + 1, label)) };
      }
      requireValid([...contactTypes, ...coilTypes].includes(value.type as LeafType),
        `${label}: unsupported element ${String(value.type)}.`);
      // Compare contacts, MOVE coils, and timer and counter coils also have a value: a whole number, or a tag's name.
      const valued = hasValue(value.type as LeafType);
      const twice = hasValue2(value.type as LeafType);
      const leaf = object(value, twice ? ['type', 'id', 'tag', 'value', 'value2'] : valued ? ['type', 'id', 'tag', 'value'] : ['type', 'id', 'tag'],
        `${label} element`);
      const id = readId(leaf.id);
      const known = (name: unknown) => name === '' || (typeof name === 'string' && roles.has(name));
      requireValid(known(leaf.tag), `Element ${id}: unknown tag.`);
      const read: Leaf = { type: value.type as LeafType, id, tag: leaf.tag as string };
      if (!valued) return read;
      for (const key of twice ? ['value', 'value2'] : ['value']) {
        requireValid(wholeNumber(leaf[key]) || known(leaf[key]),
          `Element ${id}: the ${key === 'value' ? 'value' : 'second value'} must be a whole number from ${integerRange.min} to ${integerRange.max}, or a tag.`);
      }
      return twice ? { ...read, value: leaf.value as Value, value2: leaf.value2 as Value } : { ...read, value: leaf.value as Value };
    });
  }
  requireValid(Array.isArray(root.rungs) && root.rungs.length <= projectLimits.rungs, 'The project has too many rungs.');
  const rungs = root.rungs.map((value: unknown, index: number): Rung => {
    const label = `Rung ${index + 1}`;
    const rung = object(value, ['id', 'comment', 'elements'], label);
    return { id: readId(rung.id), comment: comment(rung.comment, label), elements: readSeries(rung.elements, 0, label) };
  });

  requireValid(record(root.hardware), 'The project hardware settings are invalid.');
  const physical = hardwareTags(tags);
  const saved = new Map(Object.entries(root.hardware));
  for (const name of saved.keys()) {
    requireValid(roles.has(name) && roles.get(name) !== 'internal', `Hardware settings refer to an unknown or internal tag: ${name}.`);
  }
  const defaults = createAssignments(physical);
  const hardware: Assignments = Object.fromEntries(physical.map(({ name }) =>
    [name, saved.has(name) ? readDraft(saved.get(name), `Hardware settings for ${name}`) : defaults[name]]));
  return { format: 'vex-plc-project', version: 1, name: root.name, ...(description ? { description } : {}), tags, rungs, hardware };
}

/** A number an integer tag can hold. */
export const wholeNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= integerRange.min && value <= integerRange.max;

/** Tags that need a port, labeled with their comment for the mapping controls. */
export function hardwareTags(tags: readonly ProjectTag[]) {
  return tags.flatMap(({ name, role, type, comment }) => role === 'internal' ? [] :
    [{ name, role, ...(type === 'int' ? { analog: true } : {}), ...(comment ? { label: comment } : {}) }]);
}

/** Later fields at their earlier values are left out; see laterFields. Reading puts them back. */
export function saveProject(project: Project): string {
  const hardware = Object.fromEntries(Object.entries(project.hardware).map(([name, draft]) =>
    [name, Object.fromEntries(Object.entries(draft).filter(([key, value]) => !Object.hasOwn(laterFields, key) || laterFields[key as keyof AssignmentDraft] !== value))]));
  return `${JSON.stringify({ ...project, hardware }, null, 2)}\n`;
}
