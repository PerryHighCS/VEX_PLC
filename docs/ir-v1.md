# Intermediate representation (IR) v1

Status: proposed file contract. TypeScript types and the in-memory C++ Boolean engine exist; compiler emission and JSON loading do not yet exist. The wire-format example is in [DESIGN.md](../DESIGN.md).

## Envelope and declarations

- `format`: exactly `vex-plc`; `version`: exactly `1`.
- `name`: display name; `scanIntervalMs`: initially 20 ms. Controller bounds must be established during hardware integration.
- `tags`: unique named Boolean tags with roles `input`, `output`, or `internal`. State initializes false; an optional `initial` field can only be false.
- `networks`: ordered expressions and their write targets. Exactly one writer per non-input tag; input tags cannot be written.
- `hardware`: bindings for physical input/output tags, kept separate from interpreter instructions. Digital inputs use three-wire ports A–H; motors use Smart Ports 1–21 and an explicitly configured velocity percentage. Bounds and supported physical behavior must be validated by the adapter.

## Boolean instructions

| Instruction | Stack effect | Meaning |
| --- | --- | --- |
| `["READ", tag]` | Push one | Read the scan snapshot |
| `["CONST", boolean]` | Push one | Literal false/true; true supplies rail power |
| `["NOT"]` | Replace top | Boolean inverse |
| `["AND"]` | Pop two, push one | Boolean conjunction |
| `["OR"]` | Pop two, push one | Boolean disjunction |

Each network leaves exactly one Boolean value and assigns it to `write`. `sourceNodeId` identifies the network's source. `instructionSourceNodeIds` has one source ID per instruction. The C++ loader will resolve tag names into bounded indices and attach source IDs before execution; the interpreter never reconstructs graph topology.

## Scan and failure contracts

All input values and prior committed internal/output state are snapshotted before network evaluation. Network writes commit together after successful evaluation. Cross-network reads see previous state, independent of network ordering. Reset initializes all values false and clears scan count and timestamp history. Timestamps may stay equal but may not regress.

Invalid programs are rejected before execution. Scan faults clear state and require reset/reload. The controller owns actual device stops and must never leave a motor running on a fault. Source faults must survive into diagnostics.

Limits: 256 tags, 256 networks, 8,192 total instructions, stack depth 128. Imports are limited to 1 MiB, 512 diagram nodes, and 2,048 wires. The future loader must enforce file bounds before parsing/allocating and validate names, operand shapes, bindings, source references, and envelope fields. Resource values must be checked against VEX hardware before release.

The native engine validates resolved roles, indices, opcodes, constants, writers, stack shape, and limits. It does not currently parse or validate the file envelope or physical bindings. Native tests use in-memory fixtures, not MakersDeck compatibility claims.

Timers, counters, arithmetic, numeric tags, and FBD are unsupported. Define and test their semantics and versioning before extending this contract. Future WebAssembly execution must load this same contract and use the shared C++ core.
