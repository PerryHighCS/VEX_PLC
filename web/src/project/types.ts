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

export const contactTypes = ['no', 'nc', 'rising', 'falling'] as const;
export const coilTypes = ['coil', 'set', 'reset'] as const;
export type ContactType = typeof contactTypes[number];
export type CoilType = typeof coilTypes[number];
export type LeafType = ContactType | CoilType;
export const isCoilType = (type: LeafType): type is CoilType => (coilTypes as readonly string[]).includes(type);
/** A contact or coil. An empty tag marks an element the student has not finished. */
export interface Leaf {
  type: LeafType;
  id: number;
  tag: string;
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
export interface ProjectTag {
  name: string;
  role: 'input' | 'output' | 'internal';
  comment: string;
}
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
