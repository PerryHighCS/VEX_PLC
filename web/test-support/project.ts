import { createAssignments } from '../src/hardware/assignments';
import { hardwareTags } from '../src/project/file';
import type { Branch, Element, Leaf, Project, ProjectTag } from '../src/project/types';

// Synthetic ladder projects for tests; not exports from a student or another tool.
export const leaf = (type: Leaf['type'], id: number, tag: string): Leaf => ({ type, id, tag });
/** A compare contact or Move coil, with its value: a number or an integer tag's name. */
export const valued = (type: Leaf['type'], id: number, tag: string, value: number | string): Leaf => ({ type, id, tag, value });
export const branch = (...paths: Element[][]): Branch => ({ type: 'branch', paths });

/**
 * Tags starting with I are inputs, Q outputs, and anything else internal bits, except those in `types`: integers,
 * given by their start values, and timers and counters.
 */
export function project(rungs: Element[][], names: string[], types: Record<string, number | 'timer' | 'counter'> = {}): Project {
  const tags = names.map((name): ProjectTag => {
    const type = Object.hasOwn(types, name) ? types[name] : undefined;
    if (typeof type === 'number') return { name, role: 'internal', comment: '', type: 'int', initial: type };
    if (type) return { name, role: 'internal', comment: '', type };
    return { name, role: name.startsWith('I') ? 'input' : name.startsWith('Q') ? 'output' : 'internal', comment: '' };
  });
  return {
    format: 'vex-plc-project', version: 1, name: 'Synthetic ladder', tags,
    rungs: rungs.map((elements, index) => ({ id: 1000 + index, comment: '', elements })),
    hardware: createAssignments(hardwareTags(tags)),
  };
}

export const latchProject = () => project([
  [branch([leaf('no', 1, 'I0')], [leaf('no', 2, 'Q0')]), leaf('nc', 3, 'I1'), leaf('coil', 4, 'Q0')],
], ['I0', 'I1', 'Q0']);
