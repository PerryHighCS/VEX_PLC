import { limits, type Compare, type Instruction, type Network, type Program, type Tag } from '../ir/types';
import { settingSources, validateAssignments } from '../hardware/assignments';
import type { HardwareTag } from '../hardware/types';
import { hardwareTags, validName } from '../project/file';
import type { ProjectTag } from '../project/types';
import { isAnalog, isBinaryMathType, isCoilType, isCompareType, isCounterType, isMathType, isRangeType, isTimerType, storesNumber, valueFields, tagClass, tagClassesFor, valueClasses, type Branch, type CompareType, type Element, type Leaf,
  type LeafType, type Project, type TagClass, type Value } from '../project/types';

const compareOps: Record<CompareType, Compare> = { eq: 'EQ', ne: 'NE', gt: 'GT', ge: 'GE', lt: 'LT', le: 'LE' };
const compareNames = new Set<string>(Object.values(compareOps));
const blockOps = { ton: 'TON', tof: 'TOF', tp: 'TP', ctu: 'CTU', ctd: 'CTD' } as const;
const mathOps = { add: 'ADD', sub: 'SUB', mul: 'MUL', div: 'DIV', mod: 'MOD' } as const;

/** What a tag is, as diagnostics say it. */
export const classNames: Record<TagClass, string> = { bit: 'a bit', int: 'an integer tag', timer: 'a timer', counter: 'a counter' };
/** What each tag that is not a bit is, for motor settings, which need a bit. */
export const notBits = (tags: readonly ProjectTag[]) =>
  new Map(tags.flatMap(tag => tagClass(tag) === 'bit' ? [] : [[tag.name, classNames[tagClass(tag)]] as const]));
/** Integer tags, which can set a speed, target, or servo position. */
export const integerTags = (tags: readonly ProjectTag[]) => new Set(tags.flatMap(tag => tag.type === 'int' ? [tag.name] : []));

/**
 * Physical tags the ladder does not use, but whose setup is finished, so the Brain shows them on its tag monitor:
 * a reading to watch, a button, or, unless `outputs` is false, an output, which the compiler holds OFF. In tag-list
 * order, a tag is included when its setup has no problem, it makes no new problem for the tags already included
 * (such as a shared port), and every tag its settings come from is in the program or included before it. Any other
 * unused tag stays out, as before, and needs no port.
 */
export function setUpTags(project: Project, used: ReadonlySet<string>, outputs = true): string[] {
  const names = project.tags.map(tag => tag.name);
  const others = notBits(project.tags), integers = integerTags(project.tags);
  const included = hardwareTags(project.tags.filter(tag => used.has(tag.name)));
  const ready = () => validateAssignments(included, project.hardware, names, others, integers).assigned;
  let assigned = ready();
  const added: string[] = [];
  for (const tag of hardwareTags(project.tags.filter(tag => !used.has(tag.name)))) {
    if (!outputs && tag.role === 'output') continue;
    if (settingSources([tag.name], project.hardware).some(source => !used.has(source.tag) && !added.includes(source.tag))) continue;
    included.push(tag);
    const next = ready();
    if (next === assigned + 1) { assigned = next; added.push(tag.name); } else included.pop();
  }
  return added;
}
/** What each of an element's values is called in diagnostics, in valueFields order. */
function valueNames(type: LeafType): string[] {
  if (isRangeType(type)) return ['low limit', 'high limit'];
  if (type === 'limit') return ['value', 'low limit', 'high limit'];
  if (type === 'scale') return ['value', 'input low', 'input high', 'output low', 'output high'];
  if (isBinaryMathType(type)) return ['first value', 'second value'];
  return [isTimerType(type) || isCounterType(type) ? 'preset' : 'value'];
}
/** The tags an element needs, as diagnostics say it, and what the element is called. */
function needs(type: LeafType): { what: string; element: string } {
  if (isCompareType(type) || isRangeType(type)) return { what: 'an integer, timer, or counter tag', element: 'A compare' };
  if (type === 'move') return { what: 'an integer or counter tag', element: 'A Move coil' };
  if (isMathType(type)) return { what: 'an integer or counter tag', element: 'A math coil' };
  if (isTimerType(type)) return { what: 'a timer tag', element: 'A timer coil' };
  if (isCounterType(type)) return { what: 'a counter tag', element: 'A counter coil' };
  if (type === 'res') return { what: 'a timer or counter tag', element: 'A Reset coil' };
  return { what: 'a tag', element: isCoilType(type) ? 'A coil' : 'A contact' };
}
/** Why a tag cannot be an element's own tag. */
function wrongTag(tag: string, kind: TagClass, type: LeafType): string {
  // Bits' contacts and coils: say how the tag is used instead.
  if (!isCompareType(type) && !isRangeType(type) && !storesNumber(type) && !isTimerType(type) && !isCounterType(type) && type !== 'res') {
    if (kind === 'int') return `${tag} is an integer tag. Test it with a compare contact, or set it with a Move coil.`;
    if (kind === 'timer') return `${tag} is a timer. Run it with a timer coil, or reset it with a Reset coil.`;
    if (kind === 'counter') return `${tag} is a counter. Run it with a counter coil, reset it with a Reset coil, or set its count with a Move coil.`;
  }
  const { what, element } = needs(type);
  return `${tag} is ${classNames[kind]}. ${element} needs ${what}.`;
}

/** A problem to show beside a rung or element. No sourceId means the whole project. */
export interface Diagnostic { message: string; sourceId?: number }
/** Diagnostics are errors that block the upload; warnings point out likely mistakes and block nothing. */
export type ProjectCompilation =
  | { ok: true; program: Omit<Program, 'hardware'>; hardwareTags: HardwareTag[]; warnings: Diagnostic[] }
  | { ok: false; diagnostics: Diagnostic[]; warnings: Diagnostic[] };

export const isBranch = (element: Element): element is Branch => element.type === 'branch';
export const hasCoil = (series: readonly Element[]): boolean =>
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
  const classes = new Map(project.tags.map(tag => [tag.name, tagClass(tag)]));
  // Analog inputs: integer inputs, read from a sensor.
  const analog = new Set(project.tags.filter(isAnalog).map(tag => tag.name));
  const used = new Set<string>();
  // The one timer or counter coil that runs each timer or counter, and where each is first used.
  const runners = new Map<string, number>();
  const blockUses = new Map<string, number>();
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
    /** Note a timer or counter used by an element, so one with no coil running it is reported there. */
    function noteBlock(tag: string, id: number) {
      const kind = classes.get(tag);
      if ((kind === 'timer' || kind === 'counter') && !blockUses.has(tag)) blockUses.set(tag, id);
    }
    /** Check an element's tag, and its value; true when its own tag can be used. */
    function resolve(element: Leaf): boolean {
      const kind = classes.get(element.tag);
      let ok = false;
      if (!element.tag) report(`Choose ${needs(element.type).what} for this ${isCoilType(element.type) ? 'coil' : 'contact'}.`, element.id);
      else if (!kind) report(`Tag ${element.tag} does not exist.`, element.id);
      else if (!tagClassesFor(element.type).includes(kind)) report(wrongTag(element.tag, kind, element.type), element.id);
      else { used.add(element.tag); noteBlock(element.tag, element.id); ok = true; }
      const names = valueNames(element.type);
      const values = valueFields(element.type).map((key, index): [Value | undefined, string] => [element[key], names[index]]);
      for (const [value, label] of values) {
        if (typeof value !== 'string') continue;
        const valueKind = classes.get(value);
        if (!value) report(`Choose an integer, timer, or counter tag for the ${label}, or use a number.`, element.id);
        else if (!valueKind) report(`Tag ${value} does not exist.`, element.id);
        else if (!valueClasses.includes(valueKind)) report(`${value} is a bit. The ${label} needs an integer, timer, or counter tag, or a number.`, element.id);
        else {
          used.add(value);
          noteBlock(value, element.id);
          reads.push({ tag: value, id: element.id, rung: rungIndex });
        }
      }
      // A range must be one: a low limit above the high one, or an input range with no width, is a mistake when the
      // numbers are fixed. From tags, a range contact with reversed limits is never in range, LIMIT gives its high
      // limit, and SCALE over an empty range stops the program, as dividing by 0 does.
      const [low, high] = element.type === 'limit' || element.type === 'scale' ? [element.value2, element.value3] : [element.value, element.value2];
      if ((isRangeType(element.type) || element.type === 'limit') && typeof low === 'number' && typeof high === 'number' && low > high) {
        report(`The low limit, ${low}, is above the high limit, ${high}.`, element.id);
      }
      if (element.type === 'scale' && low !== '' && low === high) {
        report(`The input range is empty: it runs from ${low} to ${high}. Give it two different ends.`, element.id);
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
        if (classes.get(element.tag) === 'bit' && !readers.has(element.tag)) readers.set(element.tag, element.id);
        reads.push({ tag: element.tag, id: element.id, rung: rungIndex });
      }
      if (isCompareType(element.type)) {
        // A reading wavers (a percent or two from a 3-wire sensor, about 5 rpm from a motor, a few mm from a Distance Sensor), so equals and not
        // equals would flicker or never match.
        const reading = [element.tag, element.value].find(tag => typeof tag === 'string' && analog.has(tag));
        if ((element.type === 'eq' || element.type === 'ne') && reading) {
          report(`${reading} is an analog input, whose readings waver.`, element.id);
        }
        emit([compareOps[element.type], element.tag, element.value ?? 0], element.id);
        emit(['AND'], element.id);
        return;
      }
      if (isRangeType(element.type)) {
        // In range: low ≤ tag ≤ high. Out of range is its opposite.
        emit(['GE', element.tag, element.value ?? 0], element.id);
        emit(['LE', element.tag, element.value2 ?? 0], element.id);
        emit(['AND'], element.id);
        if (element.type === 'outrange') emit(['NOT'], element.id);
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
      if (storesNumber(last.type) || last.type === 'res') {
        // Any number of Move and math coils may set an integer tag or a counter's count, and any number of Reset
        // coils may reset a timer or counter; the last to run wins.
        if (resolve(last)) {
          if (analog.has(last.tag)) report(`${last.tag} is an analog input, which its sensor sets. Store into an integer tag or a counter.`, last.id);
          else if (!firstWrite.has(last.tag)) firstWrite.set(last.tag, rungIndex);
        }
        const [a = 0, b = 0, c = 0, d = 0, e = 0] = valueFields(last.type).map(key => last[key]);
        emit(last.type === 'move' ? ['MOVE', a, last.tag] : last.type === 'abs' ? ['ABS', a, last.tag] :
          last.type === 'limit' ? ['LIMIT', a, b, c, last.tag] : last.type === 'scale' ? ['SCALE', a, b, c, d, e, last.tag] :
          isBinaryMathType(last.type) ? [mathOps[last.type], a, b, last.tag] : ['RES', last.tag], last.id);
        return;
      }
      if (isTimerType(last.type) || isCounterType(last.type)) {
        // One timer or counter coil runs each timer or counter.
        if (resolve(last)) {
          if (!firstWrite.has(last.tag)) firstWrite.set(last.tag, rungIndex);
          if (runners.has(last.tag)) {
            report(isTimerType(last.type) ? `Another timer coil already runs ${last.tag}. A timer has one timer coil.` :
              `Another counter coil already counts ${last.tag}. A counter has one counter coil.`, last.id);
          } else runners.set(last.tag, last.id);
        }
        emit([blockOps[last.type], last.tag, last.value ?? 0], last.id);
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
  // A tag that sets a device's direction, stop mode, speed, target, or position is read by the Brain even if no
  // element uses it. An integer tag needs no coil: its start value sets the device until a rung changes it.
  for (const { tag: source, integer } of settingSources([...used], project.hardware)) {
    if (!roles.has(source)) continue; // The motor's setup reports a missing tag.
    const kind = classes.get(source)!;
    if (integer) {
      if (kind !== 'int') report(`${source} is ${classNames[kind]}. A speed, target, or servo position needs an integer tag.`);
      else used.add(source);
      continue;
    }
    if (kind !== 'bit') { report(`${source} is ${classNames[kind]}. A direction, stop mode, or Optical light needs a bit.`); continue; }
    used.add(source);
    if (roles.get(source) !== 'input' && !writers.has(source) && !readers.has(source)) {
      report(`No coil controls ${source}, which a motor's setup reads.`);
    }
  }
  for (const [tag, id] of blockUses) {
    if (!runners.has(tag)) report(classes.get(tag) === 'timer' ? `No timer coil runs ${tag}.` : `No counter coil counts ${tag}.`, id);
  }
  for (const [tag, id] of readers) {
    if (roles.get(tag) !== 'input' && !writers.has(tag)) report(`No coil controls ${tag}.`, id);
  }
  // Rungs run in order, so a read above every coil for its tag sees the value from the scan before. That is
  // sometimes meant, as in the rung order test, so it is a warning. A timer's or counter's done bit is read anywhere,
  // usually above its own rung when it stops what runs it, as ladder programs commonly do, so it has no warning.
  for (const { tag, id, rung } of reads) {
    const written = firstWrite.get(tag);
    const block = classes.get(tag) === 'timer' || classes.get(tag) === 'counter';
    if (roles.get(tag) !== 'input' && !block && written !== undefined && written > rung) {
      warnings.push({ message: `${tag} is read here before rung ${written + 1} sets it, so it sees the value from the scan before. ` +
        `To use this scan's value, move the rung that sets ${tag} above this one.`, sourceId: id });
    }
  }
  if (diagnostics.length) return { ok: false, diagnostics, warnings };

  // Declared but undrawn tags stay in the project and need no port, unless their setup is finished. The core needs a
  // writer for every output, so a last network holds each such output OFF; without room for it, they stay out.
  let added = setUpTags(project, used);
  const idle = added.filter(name => roles.get(name) === 'output');
  if (idle.length && (networks.length >= limits.networks || total + 2 * idle.length > limits.instructions)) added = setUpTags(project, used, false);
  else if (idle.length) {
    // Source 0 stands for no element: these instructions belong to the setup, and cannot fail.
    networks.push({ sourceNodeId: 0, evaluate: idle.flatMap((name): Instruction[] => [['CONST', false], ['WRITE', name]]),
      instructionSourceNodeIds: idle.flatMap(() => [0, 0]) });
  }
  for (const name of added) used.add(name);
  const tags = project.tags.filter(tag => used.has(tag.name));
  const program: Omit<Program, 'hardware'> = {
    format: 'vex-plc', version: 2, name: project.name, scanIntervalMs: 20,
    tags: tags.map(({ name, role, type, initial }): Tag =>
      type === 'int' ? (role === 'input' ? { name, type: 'int', role: 'input' } : { name, type: 'int', role: 'internal', initial: initial ?? 0 }) :
        type === 'timer' || type === 'counter' ? { name, type, role: 'internal' } : { name, type: 'bool', role }),
    networks,
  };
  return { ok: true, program, hardwareTags: hardwareTags(tags), warnings };
}
