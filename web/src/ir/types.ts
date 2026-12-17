// Intermediate representation (IR) types. See docs/ir-v1.md and docs/ir-v2.md.
export const limits = {
  importBytes: 1_048_576,
  programBytes: 1_048_576,
  nameBytes: 128,
  nodes: 512,
  wires: 2_048,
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
  | ['OR'];

export interface Tag {
  name: string;
  type: 'bool';
  role: 'input' | 'output' | 'internal';
  initial?: false;
}

export interface Network {
  sourceNodeId: number;
  evaluate: Instruction[];
  instructionSourceNodeIds: number[];
  write: string;
}

export interface Program {
  format: 'vex-plc';
  version: 1;
  name: string;
  scanIntervalMs: number;
  tags: Tag[];
  networks: Network[];
  hardware: Record<string, import('../hardware/types').Binding>;
}

// Version 2: networks run in order, and WRITE is visible to every later READ.
export type OrderedInstruction = Instruction | ['DUP'] | ['WRITE', string];

export interface OrderedNetwork {
  sourceNodeId: number;
  evaluate: OrderedInstruction[];
  instructionSourceNodeIds: number[];
}

export interface ProgramV2 extends Omit<Program, 'version' | 'networks'> {
  version: 2;
  networks: OrderedNetwork[];
}
export type AnyProgram = Program | ProgramV2;
