# Intermediate representation (IR) v1

MakersDeck programs use v1. The ladder editor uses [v2](ir-v2.md), which runs rungs in order and shares the envelope, hardware bindings, and limits described here.

Status: file contract emitted by the TypeScript Boolean ladder compiler and consumed by the portable production C++ JSON loader and interpreter. The V5 SD reader, adapter, and controller are implemented and compile with the official SDK; physical acceptance remains pending. The wire-format example is in [DESIGN.md](../DESIGN.md).

## Envelope and declarations

- `format`: exactly `vex-plc`; `version`: exactly `1`.
- `name`: nonblank display name; `scanIntervalMs`: an integer from 20–1000 ms, with the compiler emitting 20 ms. These are initial configuration bounds, not a verified hardware timing guarantee; validate them during controller integration.
- `tags`: unique named Boolean tags with roles `input`, `output`, or `internal`. State initializes false; an optional `initial` field can only be false.
- `networks`: ordered expressions and their write targets. Exactly one writer per non-input tag; input tags cannot be written.
- `hardware`: bindings for physical input/output tags, kept separate from interpreter instructions. `digitalInput`, `digitalOutput`, `led`, `threeWireMotor`, and `servo` devices use three-wire ports A–H and share the same exclusive port pool. `motor` means Smart Motor on Smart Ports 1–21. Each port may be assigned to only one tag; Smart Ports and three-wire ports are independent. The adapter revalidates typed bindings and checks Smart Motor availability. Passive three-wire device presence cannot be detected by the SDK and requires wiring acceptance.

The compiler identifies coil-written tags as outputs and other contact tags as inputs, independent of tag spelling or node order. Output feedback contacts do not create another input assignment. Original signal names label the controls. Internal-only tag declarations remain future compiler work. No physical output type or port is inferred from plant simulation parameters. Students explicitly choose an output device and a port. Motor velocity starts at an editable 50%; targets and servo positions start blank. Reimporting or replacing the program clears all assignments. The validator returns typed hardware bindings only after all assignments are valid; inactive device/mode settings are omitted.

The compiler requires exactly one rail, at least one coil, unique node/wire IDs and output writers, supported `out` → `in` terminals, no structural cycles, and no disconnected/dead branches. Coil outputs cannot power downstream nodes. Parallel predecessors combine with OR; NO/NC contacts gate incoming power with a read/inverted read. Shared subgraphs are expanded into bounded instructions, with canonical node-ID ordering. A contact reading an output is a state read and does not create a structural cycle.

Example digital output binding: `"Q0": { "device": "digitalOutput", "port": "H" }`. See the official [VEX digital output API](https://api.vex.com/v5/home/cpp/3-Wire_Devices/DigitalOut.html) and [LED API](https://api.vex.com/v5/home/cpp/3-Wire_Devices/LED.html). SDK commands are implemented; physical driving and failure behavior still require hardware acceptance.

## Output settings and adapter semantics

The VEX adapter implements these command contracts; physical behavior has not been accepted. Boolean ladder values remain independent of device-specific commands. `digitalInput` uses the SDK button/limit-switch convention: true when a normally-open switch is closed/pressed. Other electrical input polarities require a future explicit contract. Smart Motors currently assume standard 18:1 cartridges.

| Device | Settings | Boolean behavior |
| --- | --- | --- |
| `digitalOutput` | A–H | ON drives high; OFF and faults drive low |
| `led` | A–H | ON lights a VEX 3-wire LED; OFF and faults turn it off |
| `threeWireMotor` | A–H, `velocityPct` 0–100, `direction` forward/reverse | ON runs an MC29-connected motor; OFF stops |
| `servo` | A–H, `onPositionPct` and `offPositionPct`, each 0–100 | Normal operation commands the position associated with the Boolean state |
| `motor`, mode `run` | 1–21, `velocityPct` 0–100, `direction`, `stopMode` coast/brake/hold | ON runs; OFF stops using the selected stop behavior |
| `motor`, mode `position` | 1–21, `velocityPct` 0–100, finite `targetPositionDeg`, `stopMode` | Rising ON starts a nonblocking absolute move once; OFF cancels/stops |

The controller/adapter owns prior command state, separate from PLC tag state. Do not reissue a target movement every scan. A completed move stays complete while ON; another rising edge restarts the command. Negative targets are valid. Startup encoder zero is the reference, not a physical homing operation. Establish the reference only as part of validated hardware initialization and do not reset it every scan. Position movement must use `waitForCompletion=false` and leave the scan loop responsive. Coast/brake/hold also defines the desired completion behavior; hardware testing must verify it.

VEX 3-wire LEDs light when their port is low, so `led` is a separate device from `digitalOutput`. The driver uses the SDK `vex::led` class, which owns that inversion. It does not make the port an output until the tag first turns ON, because a new output starts low and would light the LED. Programs saved with `digitalOutput` keep their meaning: a VEX LED on one is expected to be dark when its tag is ON. The user confirmed on 2026-12-17 that a VEX LED works with `led`. Earlier drivers made the port an output at program start, and the LED flashed on briefly. Waiting until the first ON fixed that on a Brain (reported by the user, 2026-12-17). Fault behavior still needs a bench check.

Servo settings use the API's documented percentage range and round to the nearest whole percent for the SDK overload. Ordinary OFF position can cause movement and is not a fault-safe action. The driver defers servo construction until the first valid scan commands a position; the SDK constructor may briefly center it then. Fault shutdown destroys the servo object and switches its port to digital input to disable PWM, without commanding the ordinary OFF position. On faults, all motors receive coast/stop commands, digital outputs go low, and LEDs turn off, independently of Smart Motor ordinary OFF stop modes. Physical startup, pulse cessation, stop behavior, and mechanical acceptability remain acceptance gates. The C++ engine's cleared fault values do not alone implement physical shutdown.

References: [Smart Motor movement and stop modes](https://api.vex.com/v5/home/cpp/Motors_and_MotorControllers/motor_and_motor_group.html), [MC29 motor API](https://api.vex.com/v5/home/cpp/Motors_and_MotorControllers/motor_393.html), and [servo percentage API](https://api.vex.com/v5/home/cpp/Motors_and_MotorControllers/servo_motor.html).

## Boolean instructions

| Instruction | Stack effect | Meaning |
| --- | --- | --- |
| `["READ", tag]` | Push one | Read the scan snapshot |
| `["CONST", boolean]` | Push one | Literal false/true; true supplies rail power |
| `["NOT"]` | Replace top | Boolean inverse |
| `["AND"]` | Pop two, push one | Boolean conjunction |
| `["OR"]` | Pop two, push one | Boolean disjunction |

Each network leaves exactly one Boolean value and assigns it to `write`. `sourceNodeId` identifies the network's source. `instructionSourceNodeIds` has one source ID per instruction. Source IDs must be nonnegative integers no greater than 9,007,199,254,740,991 (the JavaScript safe-integer maximum). The C++ loader resolves tag names into bounded indices and attaches source IDs before execution; the interpreter never reconstructs graph topology.

## Scan and failure contracts

All input values and prior committed internal/output state are snapshotted before network evaluation. Network writes commit together after successful evaluation. Cross-network reads see previous state, independent of network ordering. Reset initializes all values false and clears scan count and timestamp history. Timestamps may stay equal but may not regress.

Invalid programs are rejected before execution. Scan faults clear state and require reset/reload. The controller owns actual device stops and must never leave a motor running on a fault. Source faults must survive into diagnostics.

Limits: 256 tags, 256 networks, 8,192 total instructions, stack depth 128. Imports are limited to 1 MiB, 512 diagram nodes, and 2,048 wires. Program and tag names are at most 128 UTF-8 bytes of valid Unicode text (no unpaired surrogates); names cannot be blank and tag names cannot have surrounding whitespace. Final pretty-printed downloads, including hardware, are limited to 1 MiB. The loader checks the 1 MiB file bound before parsing and validates names, operand shapes, bindings, source references, and envelope fields. The controller must also enforce the bound while reading SD data. Resource values must be checked against VEX hardware before release.

The loader requires every envelope field listed above and rejects unknown fields at every schema object, duplicate decoded JSON keys, invalid UTF-8, trailing data, unsupported versions/opcodes, and mismatched instruction tuples/source arrays. Values are not coerced from strings or Booleans into numbers. Numerically integral JSON numbers are accepted for integer fields. All physical tags require exactly one compatible binding; internal tags cannot have one. Inactive device/mode fields are rejected. Program tag declaration order determines resolved indices; metadata preserves that order.

Parser bounds are nesting depth 16, 65,536 tokens (including object keys), 256 members per object, 8,192 elements per array, and 128 UTF-8 bytes per decoded string/key, with an aggregate decoded-string budget of 1 MiB. These bound document construction in addition to the file and program limits; they are not a measured peak-memory guarantee. The parser is vendored nlohmann/json v3.12.0, documented in [third-party provenance](../runtime/third_party/README.md).

The native core independently validates resolved roles, indices, opcodes, constants, writers, stack shape, and limits. Native tests cover both in-memory programs and JSON files; synthetic cases do not establish MakersDeck compatibility. `load_program` clears metadata on failure. `load_program_into` unloads first, so any failed replacement leaves no executable program, all software values false, and scan history cleared. The controller remains responsible for physical shutdown.

Compiler/runtime contract tests and browser download tests send unchanged JSON bytes to `plc_contract_runner`, which uses the production loader and existing C++ core. Only input snapshots and timestamps use a test transport. There is no TypeScript PLC evaluator. These tests validate the file-to-scan path, including configuration validation. Controller tests additionally cover the production bounded SD read algorithm with injected card responses; real SD access and physical device behavior remain unverified. The Brain loads the embedded bench JSON or, in the optional SD build, `program.vex-plc.json` from SD root once at startup. It scans immediately on the first poll and no sooner than its interval thereafter, skips catch-up bursts, and latches faults until restart. See [VEX setup](../vex/README.md) and [physical acceptance](hardware-acceptance.md).

Timers, counters, arithmetic, numeric tags, and FBD are unsupported in both versions. Define and test their semantics and versioning before extending this contract. Future WebAssembly execution must load this same contract and use the shared C++ core.
