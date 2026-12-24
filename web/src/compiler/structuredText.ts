import { isBinaryMathType, isCoilType, isCompareType, isCounterType, isRangeType, isTimerType, storesNumber, tagClass, type BinaryMathType, type CompareType,
  type Element, type Leaf, type LeafType, type Project, type Value } from '../project/types';
import { compileProject, hasCoil, isBranch } from './ladder';

const compareSigns: Record<CompareType, string> = { eq: '=', ne: '<>', gt: '>', ge: '>=', lt: '<', le: '<=' };
const mathSigns: Record<BinaryMathType, string> = { add: '+', sub: '-', mul: '*', div: '/', mod: 'MOD' };
/** The functions coils call. Each is kept from being a tag's name only where the program calls it: Limit is a common tag. */
const functions: Partial<Record<LeafType, string>> = { abs: 'ABS', limit: 'LIMIT', scale: 'SCALE', res: 'RES' };
const keywords = `ABSTRACT ACTION AND ANY ANY_BIT ANY_CHAR ANY_CHARS ANY_DATE ANY_DERIVED ANY_DURATION ANY_ELEMENTARY ANY_INT ANY_MAGNITUDE ANY_NUM
  ANY_REAL ANY_SIGNED ANY_STRING ANY_UNSIGNED ARRAY AT BEGIN BOOL BY BYTE CASE CHAR CLASS CONFIGURATION CONSTANT CONTINUE CTD CTU CTUD DATE
  DATE_AND_TIME DINT DO DT DWORD ELSE ELSIF EN END_ACTION END_CASE END_CLASS END_CONFIGURATION END_FOR END_FUNCTION END_FUNCTION_BLOCK END_IF
  END_INTERFACE END_METHOD END_NAMESPACE END_PROGRAM END_REPEAT END_RESOURCE END_STEP END_STRUCT END_TRANSITION END_TYPE END_VAR END_WHILE ENO EXIT
  EXTENDS FALSE FINAL FOR FROM FUNCTION FUNCTION_BLOCK F_EDGE F_TRIG IF IMPLEMENTS INITIAL_STEP INT INTERFACE INTERNAL INTERVAL LDATE
  LDATE_AND_TIME LDT LINT LREAL LTIME LTIME_OF_DAY LTOD LWORD METHOD MOD NAMESPACE NON_RETAIN NOT NULL OF ON OR OVERLAP OVERRIDE PRIORITY PRIVATE
  PROGRAM PROTECTED PUBLIC READ_ONLY READ_WRITE REAL REF REF_TO REPEAT RESOURCE RETAIN RETURN RS R_EDGE R_TRIG SINGLE SINT SR STEP STRING STRUCT
  SUPER TASK THEN THIS TIME TIME_OF_DAY TO TOD TOF TON TP TRANSITION TRUE TYPE UDINT UINT ULINT UNTIL USING USINT VAR VAR_ACCESS VAR_CONFIG
  VAR_EXTERNAL VAR_GLOBAL VAR_INPUT VAR_IN_OUT VAR_OUTPUT VAR_TEMP WCHAR WHILE WITH WORD WSTRING XOR`.split(/\s+/);

/** Text inside a comment, which must not end it or start another. */
const commentText = (text: string) => text.replaceAll('(*', '( *').replaceAll('*)', '* )').trim();
const oneLine = (text: string) => commentText(text.replace(/\s+/g, ' '));

/** Gives out identifiers, which ignore case: letters, digits, and single underscores, not starting with a digit. */
function namer(reserved: Iterable<string>) {
  const taken = new Set([...reserved].map(name => name.toUpperCase()));
  return (wanted: string) => {
    const plain = wanted.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'tag';
    const base = /^\d/.test(plain) ? `T_${plain}` : plain;
    let name = base;
    for (let count = 2; taken.has(name.toUpperCase()); ++count) name = `${base}_${count}`;
    taken.add(name.toUpperCase());
    return name;
  };
}

/** A condition as the terms of one AND or OR, so nested ones join without needless parentheses. No terms is always on. */
type Condition = { join: 'AND' | 'OR'; terms: { text: string; simple: boolean }[] };
const single = (text: string, simple = true): Condition => ({ join: 'AND', terms: [{ text, simple }] });
const always: Condition = { join: 'AND', terms: [] };
const show = ({ join, terms }: Condition) => !terms.length ? 'TRUE' : terms.length === 1 ? terms[0].text :
  terms.map(({ text, simple }) => simple ? text : `(${text})`).join(` ${join} `);
/** A condition being assigned. A lone compare is set apart, as in Full := (Left = 0), since = and := look alike. */
const assigned = (condition: Condition) => condition.terms.length === 1 && !condition.terms[0].simple ? `(${show(condition)})` : show(condition);
function joined(join: 'AND' | 'OR', parts: Condition[]): Condition {
  // A part that is always on adds nothing to an AND; a compiled ladder has none in an OR. One part alone stays as it is.
  const needed = parts.filter(part => part.terms.length);
  if (needed.length === 1) return needed[0];
  return { join, terms: needed.flatMap(part => part.terms.length < 2 || part.join === join ? part.terms : [{ text: show(part), simple: false }]) };
}

export interface StructuredText {
  text: string;
  /** Where the program behaves differently from the same text on a standard PLC. */
  notes: string[];
}

/**
 * The ladder as IEC 61131-3 Structured Text, to read beside the drawing; nothing runs it. It follows compileProject's
 * walk, so statements come in the order the Brain runs them. Null while the ladder has errors, since a broken rung has
 * no one meaning. describe gives a physical tag's device and port.
 */
export function structuredText(project: Project, describe: (tag: string) => string = () => ''): StructuredText | null {
  if (!compileProject(project).ok) return null;
  const leaves: Leaf[] = [];
  const collect = (series: readonly Element[]) => series.forEach(element => isBranch(element) ? element.paths.forEach(collect) : leaves.push(element));
  project.rungs.forEach(rung => collect(rung.elements));
  const has = (test: (type: LeafType) => boolean) => leaves.some(leaf => test(leaf.type));

  const unique = namer([...keywords, ...leaves.flatMap(leaf => functions[leaf.type] ?? [])]);
  const names = new Map(project.tags.map(tag => [tag.name, unique(tag.name)]));
  const classes = new Map(project.tags.map(tag => [tag.name, tagClass(tag)]));
  const runners = new Map(leaves.flatMap(({ type, tag }) => type === 'ton' || type === 'tof' || type === 'tp' || type === 'ctu' || type === 'ctd' ?
    [[tag, type.toUpperCase()] as const] : []));
  const programName = unique(project.name);
  const helpers: string[] = [];

  const bit = (tag: string) => classes.get(tag) === 'bit' ? names.get(tag)! : `${names.get(tag)}.Q`;
  const stored = (tag: string) => classes.get(tag) === 'timer' ? `${names.get(tag)}.ET` : classes.get(tag) === 'counter' ? `${names.get(tag)}.CV` : names.get(tag)!;
  const number = (value: Value = 0) => typeof value === 'number' ? String(value) : stored(value);
  const time = (value: Value = 0) => typeof value === 'number' ? `T#${value}ms` : stored(value);

  const body: string[] = [];
  project.rungs.forEach((rung, index) => {
    const about = commentText(rung.comment).split(/\r?\n/).join('\n   ');
    body.push('', `(* Rung ${index + 1}${about && `: ${about}`} *)`);

    function gate(element: Element): Condition {
      if (isBranch(element)) return joined('OR', element.paths.map(condition));
      const { type, tag } = element;
      const limit = classes.get(tag) === 'timer' ? time : number;
      if (isCompareType(type)) return single(`${stored(tag)} ${compareSigns[type]} ${limit(element.value)}`, false);
      if (isRangeType(type)) {
        const [below, above, join] = type === 'inrange' ? ['>=', '<=', 'AND' as const] : ['<', '>', 'OR' as const];
        return { join, terms: [{ text: `${stored(tag)} ${below} ${limit(element.value)}`, simple: false },
          { text: `${stored(tag)} ${above} ${limit(element.value2)}`, simple: false }] };
      }
      if (type === 'rising' || type === 'falling') {
        // Each edge contact has its own memory, so each is its own block, called where the contact is read.
        const edge = unique(`${names.get(tag)}_${type}`);
        helpers.push(`${edge} : ${type === 'rising' ? 'R_TRIG' : 'F_TRIG'};`);
        body.push(`${edge}(CLK := ${bit(tag)});`);
        return single(`${edge}.Q`);
      }
      return single(type === 'nc' ? `NOT ${bit(tag)}` : bit(tag));
    }
    const condition = (series: readonly Element[]): Condition => joined('AND', series.map(gate));

    /** Write statements for a series that ends in coils, given the power that reaches it. */
    function drive(series: readonly Element[], incoming: Condition) {
      const end = series.findIndex(element => isBranch(element) ? hasCoil([element]) : isCoilType(element.type));
      const own = condition(series.slice(0, end));
      let power = joined('AND', [incoming, own]);
      const last = series[end];
      if (isBranch(last)) {
        // Work the power out once, as the Brain does: a coil on one path may change a tag that the power reads.
        if (own.terms.length) {
          const held = unique(`rung${index + 1}`);
          helpers.push(`${held} : BOOL;`);
          body.push(`${held} := ${assigned(power)};`);
          power = single(held);
        }
        last.paths.forEach(path => drive(path, power));
        return;
      }
      const { type, tag } = last;
      const [a, b, c, d, e] = [last.value, last.value2, last.value3, last.value4, last.value5].map(number);
      const name = names.get(tag)!;
      if (type === 'coil') { body.push(`${name} := ${assigned(power)};`); return; }
      if (type === 'ton' || type === 'tof' || type === 'tp') { body.push(`${name}(IN := ${assigned(power)}, PT := ${time(last.value)});`); return; }
      if (type === 'ctu' || type === 'ctd') { body.push(`${name}(${type === 'ctu' ? 'CU' : 'CD'} := ${assigned(power)}, PV := ${a});`); return; }
      // A second value below 0 is set apart from the sign before it.
      const second = b.startsWith('-') ? `(${b})` : b;
      const statement = type === 'set' ? `${name} := TRUE;` : type === 'reset' ? `${name} := FALSE;` : type === 'res' ? `RES(${name});` :
        `${stored(tag)} := ${type === 'abs' ? `ABS(${a})` : type === 'limit' ? `LIMIT(${b}, ${a}, ${c})` :
          type === 'scale' ? `SCALE(${a}, ${b}, ${c}, ${d}, ${e})` : isBinaryMathType(type) ? `${a} ${mathSigns[type]} ${second}` : a};`;
      if (power.terms.length) body.push(`IF ${show(power)} THEN`, `  ${statement}`, 'END_IF;');
      else body.push(statement);
    }
    drive(rung.elements, always);
  });

  const declared = (role: string) => project.tags.filter(tag => tag.role === role).map(tag => {
    const kind = tagClass(tag), name = names.get(tag.name)!;
    // A timer or counter on no rung has no coil to say which kind it is.
    const type = kind === 'bit' ? 'BOOL' : kind === 'int' ? `DINT${tag.role === 'internal' ? ` := ${tag.initial ?? 0}` : ''}` :
      runners.get(tag.name) ?? (kind === 'timer' ? 'TON' : 'CTU');
    const about = [name === tag.name ? '' : tag.name, role === 'internal' ? '' : describe(tag.name), tag.comment].map(oneLine).filter(Boolean).join('. ');
    return `${name} : ${type};${about && ` (* ${about} *)`}`;
  });
  const block = (heading: string, lines: string[]) => lines.length ? [heading, ...lines.map(line => `  ${line}`), 'END_VAR'] : [];
  const lines = [`PROGRAM ${programName}`, ...block('VAR_INPUT', declared('input')), ...block('VAR_OUTPUT', declared('output')),
    ...block('VAR', [...declared('internal'), ...helpers]), ...body, '', 'END_PROGRAM'];

  const timers = has(isTimerType);
  /** Whether a value can be below 0: a number, a sensor reading, a count, or an integer that starts there or that a coil stores into. */
  const canBeNegative = (value: Value = 0) => {
    if (typeof value === 'number') return value < 0;
    const tag = project.tags.find(({ name }) => name === value)!;
    return tag.type === 'counter' || (tag.type === 'int' && (tag.role === 'input' || (tag.initial ?? 0) < 0 ||
      leaves.some(leaf => storesNumber(leaf.type) && leaf.tag === value)));
  };
  const negativePreset = leaves.some(({ type, value }) => (isTimerType(type) || isCounterType(type)) && canBeNegative(value));
  // PLC makers differ here: some stop a counter at its preset or at 0, and others count on, as this does.
  const past = [...(has(type => type === 'ctu') ? ['up past the preset'] : []), ...(has(type => type === 'ctd') ? ['down below 0'] : [])].join(' and ');
  const scales = has(type => type === 'scale'), resets = has(type => type === 'res');
  const presetCount = leaves.some(leaf => storesNumber(leaf.type) && classes.get(leaf.tag) === 'counter');
  const edges = has(type => ['rising', 'falling', 'tp', 'ctu', 'ctd'].includes(type));
  const math = has(type => storesNumber(type) && type !== 'move');
  return { text: `${lines.join('\n')}\n`, notes: [
    ...(edges ? ['Edges, counters, and pulse timers ignore a signal that is already there when the program starts. Standard blocks may act on it.'] : []),
    ...(timers ? ['Times here are whole milliseconds and mix with integers. Standard Structured Text has a separate TIME type that must be converted.'] : []),
    ...(past ? [`Counters here go on counting ${past}. Some PLCs stop there.`] : []),
    ...(negativePreset ? ['A preset below 0 counts as 0 here.'] : []),
    ...(resets ? ['RES stands for the Reset coil and is not a standard function. It returns a timer or up counter to 0, and a down counter to its preset.'] : []),
    ...(presetCount ? ["Setting a counter's CV works here. Standard counters do not allow it."] : []),
    ...(scales ? ['SCALE is not a standard function. SCALE(value, input low, input high, output low, output high) rounds to the nearest whole number.'] : []),
    ...(math ? ['Math results stop at the largest and smallest DINT here. On many PLCs they wrap around instead.'] : []),
  ] };
}
