# Intermediate representation (IR) v1

Status: file contract emitted by the TypeScript Boolean ladder compiler and consumed through a test bridge by the in-memory C++ engine. The production JSON loader and VEX adapter are not implemented yet. The wire-format example is in [DESIGN.md](../DESIGN.md).

## Envelope and declarations

- `format`: exactly `vex-plc`; `version`: exactly `1`.
- `name`: display name; `scanIntervalMs`: initially 20 ms. Controller bounds must be established during hardware integration.
- `tags`: unique named Boolean tags with roles `input`, `output`, or `internal`. State initializes false; an optional `initial` field can only be false.
- `networks`: ordered expressions and their write targets. Exactly one writer per non-input tag; input tags cannot be written.
- `hardware`: bindings for physical input/output tags, kept separate from interpreter instructions. `digitalInput`, `digitalOutput`, `threeWireMotor`, and `servo` devices use three-wire ports A–H and share the same exclusive port pool. `motor` means Smart Motor on Smart Ports 1–21. Each port may be assigned to only one tag; Smart Ports and three-wire ports are independent. The adapter must revalidate these rules and actual device availability.

The compiler identifies coil-written tags as outputs and other contact tags as inputs, independent of tag spelling or node order. Output feedback contacts do not create another input assignment. Original signal names label the controls. Internal-only tag declarations remain future compiler work. No physical output type or port is inferred from plant simulation parameters. Students explicitly choose an output device and a port. Motor velocity starts at an editable 50%; targets and servo positions start blank. Reimporting or replacing the program clears all assignments. The validator returns typed hardware bindings only after all assignments are valid; inactive device/mode settings are omitted.

The compiler requires exactly one rail, at least one coil, unique node/wire IDs and output writers, supported `out` → `in` terminals, no structural cycles, and no disconnected/dead branches. Coil outputs cannot power downstream nodes. Parallel predecessors combine with OR; NO/NC contacts gate incoming power with a read/inverted read. Shared subgraphs are expanded into bounded instructions, with canonical node-ID ordering. A contact reading an output is a state read and does not create a structural cycle.

Example digital output binding: `"Q0": { "device": "digitalOutput", "port": "H" }`. See the official [VEX digital output API](https://api.vex.com/v5/home/cpp/3-Wire_Devices/DigitalOut.html) and [LED API](https://api.vex.com/v5/home/cpp/3-Wire_Devices/LED.html). Physical driving and failure behavior still require adapter implementation and hardware acceptance.

## Output settings and planned adapter semantics

These are configuration contracts for the future adapter, not implemented hardware execution. Boolean ladder values remain independent of device-specific commands.

| Device | Settings | Boolean behavior |
| --- | --- | --- |
| `digitalOutput` | A–H | ON drives high; OFF drives low |
| `threeWireMotor` | A–H, `velocityPct` 0–100, `direction` forward/reverse | ON runs an MC29-connected motor; OFF stops |
| `servo` | A–H, `onPositionPct` and `offPositionPct`, each 0–100 | Normal operation commands the position associated with the Boolean state |
| `motor`, mode `run` | 1–21, `velocityPct` 0–100, `direction`, `stopMode` coast/brake/hold | ON runs; OFF stops using the selected stop behavior |
| `motor`, mode `position` | 1–21, `velocityPct` 0–100, finite `targetPositionDeg`, `stopMode` | Rising ON starts a nonblocking absolute move once; OFF cancels/stops |

The controller/adapter owns prior command state, separate from PLC tag state. Do not reissue a target movement every scan. A completed move stays complete while ON; another rising edge restarts the command. Negative targets are valid. Startup encoder zero is the reference, not a physical homing operation. Establish the reference only as part of validated hardware initialization and do not reset it every scan. Position movement must use `waitForCompletion=false` and leave the scan loop responsive. Coast/brake/hold also defines the desired completion behavior; hardware testing must verify it.

Servo settings use the API's documented percentage range to avoid mixing the different Blocks and C++ degree conventions. Ordinary OFF position can cause movement and is not a fault-safe action. Adapter integration must establish device-specific fault handling and initialization behavior before enabling physical outputs; clearing the PLC Boolean state must not automatically command servo OFF positions on failure. The C++ engine's cleared fault values do not alone implement physical shutdown.

References: [Smart Motor movement and stop modes](https://api.vex.com/v5/home/cpp/Motors_and_MotorControllers/motor_and_motor_group.html), [MC29 motor API](https://api.vex.com/v5/home/cpp/Motors_and_MotorControllers/motor_393.html), and [servo percentage API](https://api.vex.com/v5/home/cpp/Motors_and_MotorControllers/servo_motor.html).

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

Limits: 256 tags, 256 networks, 8,192 total instructions, stack depth 128. Imports are limited to 1 MiB, 512 diagram nodes, and 2,048 wires. Program and tag names are at most 128 UTF-8 bytes; names cannot be blank and tag names cannot have surrounding whitespace. Final pretty-printed downloads, including hardware, are limited to 1 MiB. The future loader must enforce file bounds before parsing/allocating and validate names, operand shapes, bindings, source references, and envelope fields. Resource values must be checked against VEX hardware before release.

The native engine validates resolved roles, indices, opcodes, constants, writers, stack shape, and limits. It does not currently parse or validate the file envelope or physical bindings. Native tests use in-memory fixtures, not MakersDeck compatibility claims.

Compiler/runtime contract tests and browser download tests translate JSON tag names and instructions into a bounded test transport for `plc_contract_runner`. Execution stays in the existing C++ core; there is no TypeScript PLC evaluator. This transport is test-only and does not stand in for validation of the future production JSON loader or physical device behavior.

Timers, counters, arithmetic, numeric tags, and FBD are unsupported. Define and test their semantics and versioning before extending this contract. Future WebAssembly execution must load this same contract and use the shared C++ core.
