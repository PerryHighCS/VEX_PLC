// Intermediate representation (IR) types. See docs/ir-v2.md.
export const limits = {
  programBytes: 1_048_576,
  nameBytes: 128,
  tags: 256,
  networks: 256,
  instructions: 8_192,
  stackDepth: 128,
} as const;

/** An integer value: an integer tag's name, or a whole number from -2,147,483,648 to 2,147,483,647. */
export type Value = string | number;
export type Compare = 'EQ' | 'NE' | 'GT' | 'GE' | 'LT' | 'LE';

export type Instruction =
  | ['READ', string]
  | ['CONST', boolean]
  | ['NOT']
  | ['AND']
  | ['OR']
  | ['DUP']
  | ['RISE']
  | ['FALL']
  | ['WRITE', string]
  | ['SET', string]
  | ['RESET', string]
  | [Compare, Value, Value]
  | ['MOVE', Value, string]
  /** Store a op b in an integer tag or a counter's count while the value on the stack is true; see docs/ir-v2.md. */
  | ['ADD' | 'SUB' | 'MUL' | 'DIV' | 'MOD', Value, Value, string]
  /** Store |a| as MOVE stores a. */
  | ['ABS', Value, string]
  /** Store a value kept between a low and a high limit: MIN(MAX(value, low), high). */
  | ['LIMIT', Value, Value, Value, string]
  /** Store a value mapped from an input range (low, high) onto an output range (low, high), rounded to the nearest. */
  | ['SCALE', Value, Value, Value, Value, Value, string]
  /** Run a timer or counter: its tag and preset. The value on the stack is its input. */
  | ['TON' | 'TOF' | 'TP' | 'CTU' | 'CTD', string, Value]
  /** Return a timer or counter to rest while the value on the stack is true. */
  | ['RES', string];

export type Tag =
  | { name: string; type: 'bool'; role: 'input' | 'output' | 'internal'; initial?: false }
  /** Integer tags are internal until sensors bring integer inputs. */
  | { name: string; type: 'int'; role: 'internal'; initial?: number }
  /** An analog input: a sensor's reading, 0–100, with no start value. */
  | { name: string; type: 'int'; role: 'input' }
  /** A done bit, read with READ, and a value (elapsed milliseconds, or a count), read where a Value goes. */
  | { name: string; type: 'timer' | 'counter'; role: 'internal' };

/** Networks run in order, and WRITE is visible to every later READ. */
export interface Network {
  sourceNodeId: number;
  evaluate: Instruction[];
  instructionSourceNodeIds: number[];
}

export interface Program {
  format: 'vex-plc';
  version: 2;
  name: string;
  scanIntervalMs: number;
  tags: Tag[];
  networks: Network[];
  hardware: Record<string, import('../hardware/types').Binding>;
}
