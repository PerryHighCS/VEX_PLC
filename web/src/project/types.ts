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
export const contactTypes = ['no', 'nc', 'rising', 'falling', ...compareTypes] as const;
/** MOVE copies its value into its integer tag while the rung is on. */
export const coilTypes = ['coil', 'set', 'reset', 'move'] as const;
export type CompareType = typeof compareTypes[number];
export type ContactType = typeof contactTypes[number];
export type CoilType = typeof coilTypes[number];
export type LeafType = ContactType | CoilType;
export const isCoilType = (type: LeafType): type is CoilType => (coilTypes as readonly string[]).includes(type);
/** Elements whose tag is an integer tag, and which have a value. */
export const isIntegerType = (type: LeafType): type is CompareType | 'move' => type === 'move' || (compareTypes as readonly string[]).includes(type);
/** The smallest and largest integer a tag can hold: 32 bits. */
export const integerRange = { min: -2_147_483_648, max: 2_147_483_647 } as const;
/** An integer value: a whole number, or the name of an integer tag ("" while unchosen). */
export type Value = number | string;
/**
 * A contact or coil. An empty tag marks an element the student has not finished. Compare contacts and MOVE
 * coils also have a value: a compare's other side, or what MOVE copies.
 */
export interface Leaf {
  type: LeafType;
  id: number;
  tag: string;
  value?: Value;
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
 * A bit is ON or OFF. An integer tag (type "int") holds a whole number, starting at `initial`; integer tags are
 * internal until sensors bring integer inputs. Bits have neither field, so they save as before integers existed.
 */
export interface ProjectTag {
  name: string;
  role: 'input' | 'output' | 'internal';
  comment: string;
  type?: 'int';
  initial?: number;
}
export const isInteger = (tag: ProjectTag | undefined) => tag?.type === 'int';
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
