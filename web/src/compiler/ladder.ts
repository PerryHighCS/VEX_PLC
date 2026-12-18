import { limits, type Instruction, type Network, type Program } from '../ir/types';
import { settingSources } from '../hardware/assignments';
import type { HardwareTag } from '../hardware/types';
import { hardwareTags, validName } from '../project/file';
import { isCoilType, type Branch, type Element, type Project } from '../project/types';

/** A problem to show beside a rung or element. No sourceId means the whole project. */
export interface Diagnostic { message: string; sourceId?: number }
export type ProjectCompilation =
  | { ok: true; program: Omit<Program, 'hardware'>; hardwareTags: HardwareTag[] }
  | { ok: false; diagnostics: Diagnostic[] };

const isBranch = (element: Element): element is Branch => element.type === 'branch';
const hasCoil = (series: readonly Element[]): boolean =>
  series.some(element => isBranch(element) ? element.paths.some(hasCoil) : isCoilType(element.type));

/**
 * Compile rungs to IR v2, one network per rung in drawing order. Each rung's
 * condition is evaluated once; DUP hands the same power to every coil branch.
 */
export function compileProject(project: Project): ProjectCompilation {
  const diagnostics: Diagnostic[] = [];
  const report = (message: string, sourceId?: number) => { diagnostics.push({ message, ...(sourceId === undefined ? {} : { sourceId }) }); };
  const roles = new Map(project.tags.map(tag => [tag.name, tag.role]));
  const used = new Set<string>();
  const readers = new Map<string, number>();
  // A tag has one ordinary coil, or any number of set and reset coils.
  const writers = new Map<string, { id: number; latch: boolean }>();
  const networks: Network[] = [];
  let total = 0;

  if (!validName(project.name)) report('Give the program a name of 1–128 UTF-8 bytes.');
  if (!project.rungs.length) report('Add a rung to the program.');
  if (project.rungs.length > limits.networks) report(`A program can have at most ${limits.networks} rungs.`);

  for (const rung of project.rungs) {
    const evaluate: Instruction[] = [];
    const sources: number[] = [];
    let depth = 0;
    let tooDeep = false;
    function emit(instruction: Instruction, id: number) {
      evaluate.push(instruction);
      sources.push(id);
      const op = instruction[0];
      if (op === 'READ' || op === 'CONST' || op === 'DUP') ++depth;
      else if (op !== 'NOT' && op !== 'RISE' && op !== 'FALL') --depth;
      if (depth > limits.stackDepth) tooDeep = true;
    }
    function resolve(element: Exclude<Element, Branch>): boolean {
      const role = roles.get(element.tag);
      if (!element.tag) report(`Choose a tag for this ${isCoilType(element.type) ? 'coil' : 'contact'}.`, element.id);
      else if (!role) report(`Tag ${element.tag} does not exist.`, element.id);
      else { used.add(element.tag); return true; }
      return false;
    }
    /** Check elements that no power can reach a coil through, so their own problems still show. */
    function checkUnused(series: readonly Element[]) {
      for (const element of series) {
        if (!isBranch(element)) { resolve(element); continue; }
        for (const path of element.paths) {
          if (!path.length) report('Add a contact to the empty branch, or delete it.', rung.id);
          checkUnused(path);
        }
      }
    }
    /** AND one contact or contact-only branch into the power on top of the stack. */
    function gate(element: Element) {
      if (isBranch(element)) {
        element.paths.forEach((path, index) => {
          if (!path.length) report('Add a contact to the empty branch, or delete it.', rung.id);
          condition(path);
          if (index) emit(['OR'], rung.id);
        });
        emit(['AND'], rung.id);
        return;
      }
      if (resolve(element) && !readers.has(element.tag)) readers.set(element.tag, element.id);
      emit(['READ', element.tag], element.id);
      if (element.type === 'nc') emit(['NOT'], element.id);
      else if (element.type === 'rising') emit(['RISE'], element.id);
      else if (element.type === 'falling') emit(['FALL'], element.id);
      emit(['AND'], element.id);
    }
    function condition(series: readonly Element[]) {
      emit(['CONST', true], rung.id);
      series.forEach(gate);
    }
    /** Consume the power on top of the stack, ending every path at a coil. */
    function drive(series: readonly Element[]) {
      const end = series.findIndex(element => isBranch(element) ? element.paths.some(hasCoil) : isCoilType(element.type));
      if (end === -1) { report('End this branch with a coil.', rung.id); checkUnused(series); return; }
      series.slice(0, end).forEach(gate);
      const last = series[end];
      if (end !== series.length - 1) report('Nothing can follow a coil. Put another coil on its own branch.', isBranch(last) ? rung.id : last.id);
      checkUnused(series.slice(end + 1));
      if (isBranch(last)) {
        last.paths.forEach((path, index) => {
          if (index < last.paths.length - 1) emit(['DUP'], rung.id);
          drive(path);
        });
        return;
      }
      const latch = last.type !== 'coil';
      if (resolve(last)) {
        const other = writers.get(last.tag);
        if (roles.get(last.tag) === 'input') report(`${last.tag} is an input. A coil needs an output or internal bit.`, last.id);
        else if (other && !latch && !other.latch) report(`Another coil already controls ${last.tag}. Combine the conditions on one rung.`, last.id);
        else if (other && latch !== other.latch) {
          report(`${last.tag} has both a coil and set or reset coils. Use one kind for each tag.`, last.id);
        } else if (!other) writers.set(last.tag, { id: last.id, latch });
      }
      emit([last.type === 'set' ? 'SET' : last.type === 'reset' ? 'RESET' : 'WRITE', last.tag], last.id);
    }
    if (!hasCoil(rung.elements)) {
      report('Add a coil to this rung.', rung.id);
      checkUnused(rung.elements);
    } else {
      emit(['CONST', true], rung.id);
      drive(rung.elements);
    }
    total += evaluate.length;
    if (tooDeep) report('This rung is nested too deeply.', rung.id);
    networks.push({ sourceNodeId: rung.id, evaluate, instructionSourceNodeIds: sources });
  }
  if (total > limits.instructions) report(`The program exceeds the limit of ${limits.instructions} instructions.`);
  // A tag that sets a motor's direction or stop mode is read by the Brain even if no contact uses it.
  for (const source of settingSources([...used], project.hardware)) {
    if (!roles.has(source)) continue; // The motor's setup reports a missing tag.
    used.add(source);
    if (roles.get(source) !== 'input' && !writers.has(source) && !readers.has(source)) {
      report(`No coil controls ${source}, which a motor's setup reads.`);
    }
  }
  for (const [tag, id] of readers) {
    if (roles.get(tag) !== 'input' && !writers.has(tag)) report(`No coil controls ${tag}.`, id);
  }
  if (diagnostics.length) return { ok: false, diagnostics };

  // Declared but undrawn tags stay in the project and need no port.
  const tags = project.tags.filter(tag => used.has(tag.name));
  const program: Omit<Program, 'hardware'> = {
    format: 'vex-plc', version: 2, name: project.name, scanIntervalMs: 20,
    tags: tags.map(({ name, role }) => ({ name, type: 'bool', role })),
    networks,
  };
  return { ok: true, program, hardwareTags: hardwareTags(tags) };
}
