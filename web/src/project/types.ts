// Editor project file v1. See docs/project-format.md.
import type { Assignments } from '../hardware/types';

export const projectLimits = {
  bytes: 1_048_576,
  rungs: 256,
  tags: 256,
  elements: 2_048,
  branchPaths: 64,
  branchDepth: 16,
  commentBytes: 2_048,
} as const;

/** Compare contacts: on when the element's integer tag is equal, not equal, greater, and so on, than its value. */
export const compareTypes = ['eq', 'ne', 'gt', 'ge', 'lt', 'le'] as const;
/** Contacts that read a bit or a done bit; the toolbar lists compares apart from them. */
export const bitContactTypes = ['no', 'nc', 'rising', 'falling'] as const;
export const contactTypes = [...bitContactTypes, ...compareTypes] as const;
/** Timer coils run their timer tag, with the rung as its input and their value as the preset in milliseconds. */
export const timerTypes = ['ton', 'tof', 'tp'] as const;
/** Counter coils run their counter tag, counting when the rung turns on, with their value as the preset. */
export const counterTypes = ['ctu', 'ctd'] as const;
/**
 * Math coils store their value combined with their second value (value2), or the absolute value of their value for
 * abs, into their integer tag or a counter's count while the rung is on, as MOVE does.
 */
export const mathTypes = ['add', 'sub', 'mul', 'div', 'mod', 'abs'] as const;
/**
 * MOVE copies its value into its integer tag, or a counter's count, while the rung is on. RES resets a timer or
 * counter while the rung is on.
 */
export const coilTypes = ['coil', 'set', 'reset', 'move', ...mathTypes, ...timerTypes, ...counterTypes, 'res'] as const;
export type MathType = typeof mathTypes[number];
/** The coils that the toolbar groups together: bit coils and Move, math, and timers and counters with Reset. */
export const plainCoilTypes = ['coil', 'set', 'reset', 'move'] as const;
export const blockCoilTypes = [...timerTypes, ...counterTypes, 'res'] as const;
/**
 * The element groups the toolbar shows as split buttons. The Inspector changes an element's type only within its
 * group, since elements in different groups take different tags and values.
 */
export const leafGroups = [
  { label: 'Contact', types: bitContactTypes },
  { label: 'Compare', types: compareTypes },
  { label: 'Coil', types: plainCoilTypes },
  { label: 'Math', types: mathTypes },
  { label: 'Timer and counter', types: blockCoilTypes },
] as const satisfies readonly { label: string; types: readonly LeafType[] }[];
export const groupOf = (type: LeafType) => leafGroups.find(group => (group.types as readonly LeafType[]).includes(type))!;
export type TimerType = typeof timerTypes[number];
export type CounterType = typeof counterTypes[number];
export type CompareType = typeof compareTypes[number];
export type ContactType = typeof contactTypes[number];
export type CoilType = typeof coilTypes[number];
export type LeafType = ContactType | CoilType;
export const isCoilType = (type: LeafType): type is CoilType => (coilTypes as readonly string[]).includes(type);
export const isCompareType = (type: LeafType): type is CompareType => (compareTypes as readonly string[]).includes(type);
export const isTimerType = (type: LeafType): type is TimerType => (timerTypes as readonly string[]).includes(type);
export const isCounterType = (type: LeafType): type is CounterType => (counterTypes as readonly string[]).includes(type);
export const isMathType = (type: LeafType): type is MathType => (mathTypes as readonly string[]).includes(type);
/** Elements with a value: a compare's other side, what MOVE copies, math's first value, or a timer's or counter's preset. */
export const hasValue = (type: LeafType): type is CompareType | 'move' | MathType | TimerType | CounterType =>
  type === 'move' || isCompareType(type) || isMathType(type) || isTimerType(type) || isCounterType(type);
/** Elements with a second value: math with two values, all but abs. */
export const hasValue2 = (type: LeafType): type is Exclude<MathType, 'abs'> => isMathType(type) && type !== 'abs';
/** Coils that store a number where MOVE does: MOVE and math. */
export const storesNumber = (type: LeafType): type is 'move' | MathType => type === 'move' || isMathType(type);
/**
 * What a tag holds. A bit is ON or OFF; an integer a whole number; a timer or counter has a done bit, read like a
 * bit by contacts, and a value (elapsed milliseconds, or a count), read like an integer.
 */
export type TagClass = 'bit' | 'int' | 'timer' | 'counter';
/** The classes of tag an element's own tag may be. */
export function tagClassesFor(type: LeafType): readonly TagClass[] {
  if (isCompareType(type)) return ['int', 'timer', 'counter'];
  if (storesNumber(type)) return ['int', 'counter'];
  if (isTimerType(type)) return ['timer'];
  if (isCounterType(type)) return ['counter'];
  if (type === 'res') return ['timer', 'counter'];
  return isCoilType(type) ? ['bit'] : ['bit', 'timer', 'counter'];
}
/** The classes of tag a value may name: any with a number. */
export const valueClasses: readonly TagClass[] = ['int', 'timer', 'counter'];
/** The smallest and largest integer a tag can hold: 32 bits. */
export const integerRange = { min: -2_147_483_648, max: 2_147_483_647 } as const;
/** An integer value: a whole number, or the name of an integer, timer, or counter tag ("" while unchosen). */
export type Value = number | string;
/**
 * A contact or coil. An empty tag marks an element the student has not finished. Compare contacts, MOVE coils,
 * and timer and counter coils also have a value: a compare's other side, what MOVE copies, or the preset.
 */
export interface Leaf {
  type: LeafType;
  id: number;
  tag: string;
  value?: Value;
  /** Math's second value, for every math type but abs. */
  value2?: Value;
}
export interface Branch {
  type: 'branch';
  paths: Element[][];
}
export type Element = Leaf | Branch;

export interface Rung {
  id: number;
  comment: string;
  elements: Element[];
}
/**
 * A bit is ON or OFF. An integer tag (type "int") holds a whole number, starting at `initial`. Timer and counter
 * tags (types "timer" and "counter") have no start value: they start at rest. Each is internal, until sensors bring
 * integer inputs. Bits have neither field, so they save as before the other types existed.
 */
export interface ProjectTag {
  name: string;
  role: 'input' | 'output' | 'internal';
  comment: string;
  type?: 'int' | 'timer' | 'counter';
  initial?: number;
}
export const isInteger = (tag: ProjectTag | undefined) => tag?.type === 'int';
/** An analog input: an integer input, read from an analog sensor each scan. It has no start value. */
export const isAnalog = (tag: ProjectTag | undefined) => tag?.type === 'int' && tag.role === 'input';
export const tagClass = (tag: ProjectTag): TagClass => tag.type ?? 'bit';
export interface Project {
  format: 'vex-plc-project';
  version: 1;
  name: string;
  /**
   * The student's note about the program, which an upload writes to the Brain as its description.
   * Left out when empty, so editors from before it can still open the project.
   */
  description?: string;
  tags: ProjectTag[];
  rungs: Rung[];
  /** Settings for input and output tags, kept as text so unfinished values survive Save. */
  hardware: Assignments;
}
