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
/**
 * Range contacts: on while the element's integer tag is within its low and high limits, both included (inrange), or
 * outside them (outrange), as Siemens IN_RANGE and OUT_RANGE. Their value is the low limit and value2 the high one.
 */
export const rangeTypes = ['inrange', 'outrange'] as const;
export const contactTypes = [...bitContactTypes, ...compareTypes, ...rangeTypes] as const;
/** Timer coils run their timer tag, with the rung as its input and their value as the preset in milliseconds. */
export const timerTypes = ['ton', 'tof', 'tp'] as const;
/** Counter coils run their counter tag, counting when the rung turns on, with their value as the preset. */
export const counterTypes = ['ctu', 'ctd'] as const;
/**
 * Math coils store their value combined with their second value (value2), or the absolute value of their value for
 * abs, into their integer tag or a counter's count while the rung is on, as MOVE does. limit stores its value kept
 * between value2 and value3, and scale maps its value from value2..value3 onto value4..value5.
 */
export const binaryMathTypes = ['add', 'sub', 'mul', 'div', 'mod'] as const;
export const mathTypes = [...binaryMathTypes, 'abs', 'limit', 'scale'] as const;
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
  { label: 'Compare', types: [...compareTypes, ...rangeTypes] },
  { label: 'Coil', types: plainCoilTypes },
  { label: 'Math', types: mathTypes },
  { label: 'Timer and counter', types: blockCoilTypes },
] as const satisfies readonly { label: string; types: readonly LeafType[] }[];
export const groupOf = (type: LeafType) => leafGroups.find(group => (group.types as readonly LeafType[]).includes(type))!;
export type TimerType = typeof timerTypes[number];
export type CounterType = typeof counterTypes[number];
export type CompareType = typeof compareTypes[number];
export type RangeType = typeof rangeTypes[number];
export type BinaryMathType = typeof binaryMathTypes[number];
export type ContactType = typeof contactTypes[number];
export type CoilType = typeof coilTypes[number];
export type LeafType = ContactType | CoilType;
export const isCoilType = (type: LeafType): type is CoilType => (coilTypes as readonly string[]).includes(type);
export const isCompareType = (type: LeafType): type is CompareType => (compareTypes as readonly string[]).includes(type);
export const isTimerType = (type: LeafType): type is TimerType => (timerTypes as readonly string[]).includes(type);
export const isCounterType = (type: LeafType): type is CounterType => (counterTypes as readonly string[]).includes(type);
export const isMathType = (type: LeafType): type is MathType => (mathTypes as readonly string[]).includes(type);
export const isRangeType = (type: LeafType): type is RangeType => (rangeTypes as readonly string[]).includes(type);
export const isBinaryMathType = (type: LeafType): type is BinaryMathType => (binaryMathTypes as readonly string[]).includes(type);
/** An element's value fields, in order. */
export const valueKeys = ['value', 'value2', 'value3', 'value4', 'value5'] as const;
export type ValueKey = typeof valueKeys[number];
/**
 * The values an element has: a compare's other side, a range's low and high limits, what MOVE copies, math's
 * values, or a timer's or counter's preset. Others have none.
 */
export function valueFields(type: LeafType): readonly ValueKey[] {
  const count = type === 'scale' ? 5 : type === 'limit' ? 3 : isRangeType(type) || isBinaryMathType(type) ? 2 :
    type === 'move' || type === 'abs' || isCompareType(type) || isTimerType(type) || isCounterType(type) ? 1 : 0;
  return valueKeys.slice(0, count);
}
/** Elements with a value. */
export const hasValue = (type: LeafType) => valueFields(type).length > 0;
/** Coils that store a number where MOVE does: MOVE and math. */
export const storesNumber = (type: LeafType): type is 'move' | MathType => type === 'move' || isMathType(type);
/**
 * What a tag holds. A bit is ON or OFF; an integer a whole number; a timer or counter has a done bit, read like a
 * bit by contacts, and a value (elapsed milliseconds, or a count), read like an integer.
 */
export type TagClass = 'bit' | 'int' | 'timer' | 'counter';
/** The classes of tag an element's own tag may be. */
export function tagClassesFor(type: LeafType): readonly TagClass[] {
  if (isCompareType(type) || isRangeType(type)) return ['int', 'timer', 'counter'];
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
  /** The further values of math (all but abs) and ranges; see valueFields. */
  value2?: Value;
  value3?: Value;
  value4?: Value;
  value5?: Value;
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
