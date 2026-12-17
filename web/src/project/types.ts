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

export type LeafType = 'no' | 'nc' | 'coil';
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
  tags: ProjectTag[];
  rungs: Rung[];
  /** Settings for input and output tags, kept as text so unfinished values survive Save. */
  hardware: Assignments;
}
