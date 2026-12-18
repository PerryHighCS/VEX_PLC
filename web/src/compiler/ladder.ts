import { limits, type Compare, type Instruction, type Network, type Program, type Tag } from '../ir/types';
import { settingSources } from '../hardware/assignments';
import type { HardwareTag } from '../hardware/types';
import { hardwareTags, validName } from '../project/file';
import { isCoilType, isIntegerType, type Branch, type CompareType, type Element, type Leaf, type Project } from '../project/types';

const compareOps: Record<CompareType, Compare> = { eq: 'EQ', ne: 'NE', gt: 'GT', ge: 'GE', lt: 'LT', le: 'LE' };
const compareNames = new Set<string>(Object.values(compareOps));

/** A problem to show beside a rung or element. No sourceId means the whole project. */
export interface Diagnostic { message: string; sourceId?: number }
/** Diagnostics are errors that block the upload; warnings point out likely mistakes and block nothing. */
export type ProjectCompilation =
  | { ok: true; program: Omit<Program, 'hardware'>; hardwareTags: HardwareTag[]; warnings: Diagnostic[] }
  | { ok: false; diagnostics: Diagnostic[]; warnings: Diagnostic[] };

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
  const warnings: Diagnostic[] = [];
  const roles = new Map(project.tags.map(tag => [tag.name, tag.role]));
  const integers = new Set(project.tags.filter(tag => tag.type === 'int').map(tag => tag.name));
  const used = new Set<string>();
  const readers = new Map<string, number>();
  // A tag has one ordinary coil, or any number of set and reset coils.
  const writers = new Map<string, { id: number; latch: boolean }>();
  // Where each tag is first written and every place it is read, by rung index, to catch a read that only
  // sees the last scan's value because every coil for that tag comes later.
  const firstWrite = new Map<string, number>();
  const reads: { tag: string; id: number; rung: number }[] = [];
  const networks: Network[] = [];
  let total = 0;

  if (!validName(project.name)) report('Give the program a name of 1–128 UTF-8 bytes.');
  if (!project.rungs.length) report('Add a rung to the program.');
  if (project.rungs.length > limits.networks) report(`A program can have at most ${limits.networks} rungs.`);

  for (const [rungIndex, rung] of project.rungs.entries()) {
    const evaluate: Instruction[] = [];
    const sources: number[] = [];
    let depth = 0;
    let tooDeep = false;
    function emit(instruction: Instruction, id: number) {
      evaluate.push(instruction);
      sources.push(id);
      const op = instruction[0];
      if (op === 'READ' || op === 'CONST' || op === 'DUP' || compareNames.has(op)) ++depth;
      else if (op !== 'NOT' && op !== 'RISE' && op !== 'FALL') --depth;
      if (depth > limits.stackDepth) tooDeep = true;
    }
    /** Check an element's tag, and a compare's or Move's value; true when its own tag can be used. */
    function resolve(element: Leaf): boolean {
      const role = roles.get(element.tag);
      const integer = isIntegerType(element.type);
      let ok = false;
      if (!element.tag) report(`Choose ${integer ? 'an integer tag' : 'a tag'} for this ${isCoilType(element.type) ? 'coil' : 'contact'}.`, element.id);
      else if (!role) report(`Tag ${element.tag} does not exist.`, element.id);
      else if (integer && !integers.has(element.tag)) report(`${element.tag} is a bit. A ${element.type === 'move' ? 'Move coil' : 'compare'} needs an integer tag.`, element.id);
      else if (!integer && integers.has(element.tag)) {
        report(`${element.tag} is an integer tag. Test it with a compare contact, or set it with a Move coil.`, element.id);
      } else { used.add(element.tag); ok = true; }
      if (integer && typeof element.value === 'string') {
        const value = element.value;
        if (!value) report('Choose an integer tag for the value, or use a number.', element.id);
        else if (!roles.has(value)) report(`Tag ${value} does not exist.`, element.id);
        else if (!integers.has(value)) report(`${value} is a bit. The value needs an integer tag or a number.`, element.id);
        else {
          used.add(value);
          reads.push({ tag: value, id: element.id, rung: rungIndex });
        }
      }
      return ok;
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
      if (resolve(element)) {
        if (!integers.has(element.tag) && !readers.has(element.tag)) readers.set(element.tag, element.id);
        reads.push({ tag: element.tag, id: element.id, rung: rungIndex });
      }
      if (isIntegerType(element.type) && element.type !== 'move') {
        emit([compareOps[element.type], element.tag, element.value ?? 0], element.id);
        emit(['AND'], element.id);
        return;
      }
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
      if (last.type === 'move') {
        // Any number of Moves may set an integer tag; the last to run wins.
        if (resolve(last) && !firstWrite.has(last.tag)) firstWrite.set(last.tag, rungIndex);
        emit(['MOVE', last.value ?? 0, last.tag], last.id);
        return;
      }
      const latch = last.type !== 'coil';
      if (resolve(last)) {
        if (!firstWrite.has(last.tag)) firstWrite.set(last.tag, rungIndex);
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
    if (integers.has(source)) { report(`${source} is an integer tag. A motor's direction or stop mode needs a bit.`); continue; }
    used.add(source);
    if (roles.get(source) !== 'input' && !writers.has(source) && !readers.has(source)) {
      report(`No coil controls ${source}, which a motor's setup reads.`);
    }
  }
  for (const [tag, id] of readers) {
    if (roles.get(tag) !== 'input' && !writers.has(tag)) report(`No coil controls ${tag}.`, id);
  }
  // Rungs run in order, so a read above every coil for its tag sees the value from the scan before. That is
  // sometimes meant, as in the rung order test, so it is a warning.
  for (const { tag, id, rung } of reads) {
    const written = firstWrite.get(tag);
    if (roles.get(tag) !== 'input' && written !== undefined && written > rung) {
      warnings.push({ message: `${tag} is read here before rung ${written + 1} sets it, so it sees the value from the scan before. ` +
        `To use this scan's value, move the rung that sets ${tag} above this one.`, sourceId: id });
    }
  }
  if (diagnostics.length) return { ok: false, diagnostics, warnings };

  // Declared but undrawn tags stay in the project and need no port.
  const tags = project.tags.filter(tag => used.has(tag.name));
  const program: Omit<Program, 'hardware'> = {
    format: 'vex-plc', version: 2, name: project.name, scanIntervalMs: 20,
    tags: tags.map(({ name, role, type, initial }): Tag =>
      type === 'int' ? { name, type: 'int', role: 'internal', initial: initial ?? 0 } : { name, type: 'bool', role }),
    networks,
  };
  return { ok: true, program, hardwareTags: hardwareTags(tags), warnings };
}
