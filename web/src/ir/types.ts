// Intermediate representation (IR) types. See docs/ir-v2.md.
export const limits = {
  programBytes: 1_048_576,
  nameBytes: 128,
  tags: 256,
  networks: 256,
  instructions: 8_192,
  stackDepth: 128,
} as const;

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
  | ['RESET', string];

export interface Tag {
  name: string;
  type: 'bool';
  role: 'input' | 'output' | 'internal';
  initial?: false;
}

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
