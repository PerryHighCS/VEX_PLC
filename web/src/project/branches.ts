import { projectLimits, type Element } from './types';

/**
 * A branch that is the only element of another branch's path means the same as its paths placed in the outer
 * branch, whether they hold contacts (OR) or coils (one power to each). Merge it, so parallel paths always draw
 * as one level, never as a staircase. A merge that would give the outer branch more than projectLimits.branchPaths
 * paths, counting the ones still to come, keeps the nesting, so the project still saves and opens.
 * trail is a selection inside series, mapped to where its item moves.
 */
export function flattenBranches(series: readonly Element[], trail: readonly number[] | null): { series: Element[]; trail: number[] | null } {
  let mapped = trail ? [...trail] : null;
  const result = series.map((element, index) => {
    if (element.type !== 'branch') return element;
    const inside = mapped && mapped[0] === index ? mapped : null;
    const paths: Element[][] = [];
    let moved: number[] | null = null;
    element.paths.forEach((original, pathIndex) => {
      const here = inside && inside[1] === pathIndex ? inside.slice(2) : null;
      const { series: path, trail: within } = flattenBranches(original, here);
      const inner = path.length === 1 && path[0].type === 'branch' ? path[0] : null;
      const after = element.paths.length - pathIndex - 1;
      const only = inner && paths.length + inner.paths.length + after <= projectLimits.branchPaths ? inner : null;
      if (only) {
        if (here) {
          // Inside the merged branch: [0, q, ...rest] becomes path start + q; the merged branch itself, the outer one.
          moved = within && within.length >= 2 ? [index, paths.length + within[1], ...within.slice(2)] :
            within && within.length === 1 ? [index] : [index, paths.length];
        }
        paths.push(...only.paths);
      } else {
        if (here) moved = [index, paths.length, ...(within ?? [])];
        paths.push(path);
      }
    });
    if (moved) mapped = moved;
    return { type: 'branch' as const, paths };
  });
  return { series: result, trail: mapped };
}
