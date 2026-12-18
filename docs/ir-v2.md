# Intermediate representation (IR) v2

Status: emitted by the TypeScript ladder compiler (`web/src/compiler/ladder.ts`) and run by the portable C++ loader and interpreter. The [ladder editor](project-format.md) produces it. Version 2 is the only version the loader accepts. Version 1, which the retired MakersDeck converter produced, was removed. The VEX adapter and controller compile with the official SDK; see [physical acceptance](hardware-acceptance.md) for what has been checked on a Brain.

## Envelope and declarations

- `format`: exactly `vex-plc`; `version`: exactly `2`.
- `name`: nonblank display name. `scanIntervalMs`: an integer from 20–1000 ms. The compiler emits 20 ms. These are initial configuration bounds, not a verified hardware timing guarantee.
- `tags`: unique named tags with roles `input`, `output`, or `internal`, each of `type` `bool` or `int`.
  - A Boolean tag (`bool`) is ON or OFF. It starts OFF; its optional `initial` field can only be false.
  - An integer tag (`int`) holds a whole number from -2,147,483,648 to 2,147,483,647 (32 bits). It starts at its optional `initial`, a whole number in that range, or 0. Integer tags are `internal` until sensors bring integer inputs (phase 4 of the [plan](ladder-editor-plan.md)).
  - Older Brain applications accept only Boolean tags. A program that declares an integer tag, whether or not an instruction uses it, needs the `INT_TAG` feature described below.
- `networks`: run in file order. Each has `sourceNodeId`, `evaluate`, and `instructionSourceNodeIds`, with one source ID per instruction.
- `hardware`: bindings for physical input and output tags, kept separate from the instructions. `digitalInput`, `digitalOutput`, `led`, `threeWireMotor`, and `servo` use three-wire ports A–H and share one pool of ports. `motor` means a Smart Motor on Smart Ports 1–21. Each port may be assigned to only one tag. Smart Ports and three-wire ports are independent. The adapter revalidates the bindings and checks that Smart Motors are connected. The SDK cannot detect passive three-wire devices, so their wiring needs a physical check.

Example digital output binding: `"Q0": { "device": "digitalOutput", "port": "H" }`. See the official [VEX digital output API](https://api.vex.com/v5/home/cpp/3-Wire_Devices/DigitalOut.html) and [LED API](https://api.vex.com/v5/home/cpp/3-Wire_Devices/LED.html).

```json
{
  "format": "vex-plc",
  "version": 2,
  "name": "Motor latch",
  "scanIntervalMs": 20,
  "tags": [
    { "name": "Start", "type": "bool", "role": "input" },
    { "name": "Stop", "type": "bool", "role": "input" },
    { "name": "Motor", "type": "bool", "role": "output", "initial": false }
  ],
  "networks": [
    {
      "sourceNodeId": 1,
      "evaluate": [["READ", "Start"], ["READ", "Motor"], ["OR"], ["READ", "Stop"], ["NOT"], ["AND"], ["WRITE", "Motor"]],
      "instructionSourceNodeIds": [2, 3, 1, 4, 4, 1, 5]
    }
  ],
  "hardware": {
    "Start": { "device": "digitalInput", "port": "A" },
    "Stop": { "device": "digitalInput", "port": "B" },
    "Motor": { "device": "motor", "port": 1, "velocityPct": 50, "mode": "run", "direction": "forward", "stopMode": "coast" }
  }
}
```

## Instructions

| Instruction | Stack effect | Meaning |
| --- | --- | --- |
| `["READ", tag]` | Push one | Current value, including writes made earlier in the same scan |
| `["CONST", boolean]` | Push one | Literal false or true. True supplies rail power |
| `["NOT"]` | Replace top | Boolean inverse |
| `["AND"]` | Pop two, push one | Both true |
| `["OR"]` | Pop two, push one | Either true |
| `["DUP"]` | Push one | Copy the top value |
| `["RISE"]` | Replace top | True only if the value is true now and was false the last time this instruction ran |
| `["FALL"]` | Replace top | True only if the value is false now and was true the last time this instruction ran |
| `["WRITE", tag]` | Pop one | Store the value in `tag`. Later reads in this scan see it |
| `["SET", tag]` | Pop one | If the value is true, store true in `tag`; otherwise leave it unchanged |
| `["RESET", tag]` | Pop one | If the value is true, store false in `tag`; otherwise leave it unchanged |
| `["EQ", a, b]`, `["NE", a, b]` | Push one | True if `a` equals, or does not equal, `b` |
| `["GT", a, b]`, `["GE", a, b]` | Push one | True if `a` is greater than, or greater than or equal to, `b` |
| `["LT", a, b]`, `["LE", a, b]` | Push one | True if `a` is less than, or less than or equal to, `b` |
| `["MOVE", a, tag]` | Pop one | If the value is true, store `a` in the integer tag `tag`; otherwise leave it unchanged. Later reads in this scan see it |

The Boolean instructions `READ`, `WRITE`, `SET`, and `RESET` take only Boolean tags. In compares and `MOVE`, each of `a` and `b` is an integer value: the name of an integer tag, or a whole number from -2,147,483,648 to 2,147,483,647. A compare reads its values at that point in the scan, so it sees a `MOVE` made by an earlier rung. Compares push a Boolean onto the stack like `READ`, and the stack holds only Booleans: integers never go on it. `MOVE` cannot overflow; arithmetic, which can, arrives with timers and counters.

Each Boolean output or internal tag is written either by exactly one `WRITE`, or by any number of `SET` and `RESET` instructions, never both. A tag that is only ever set is valid: it stays on until the program restarts. When several `SET` and `RESET` instructions fire in one scan, the last one to run wins, so a reset on a later rung beats a set on an earlier one. An integer tag is written by any number of `MOVE` instructions, the last to run winning, or by none: then it keeps its start value, as a named constant. Input tags cannot be written. A network ends with an empty stack, after at least one `WRITE`, `SET`, `RESET`, or `MOVE`.

### Edge memory

Every `RISE` and `FALL` instruction has its own one-bit memory of the value it saw on the previous scan, so two edge contacts on the same tag each pulse once. The ladder compiler emits `["READ", tag]` then `["RISE"]` or `["FALL"]` for an edge contact, which senses the tag's transition as IEC 61131-3 P and N contacts do. A pulse lasts one scan. The value is the one at that point in the scan, so an edge on a tag written by an earlier rung pulses in the same scan.

On the first scan after load, reset, or a fault, each edge records its value without pulsing: a button already held when the program starts does not fire a rising edge. The loader numbers edge memories 0, 1, 2, … in program order; the core rejects any other numbering. The number of edge memories is bounded by the instruction limit.

`DUP` lets a rung evaluate its condition once and then drive several coils. Without it, a rung such as `[/M0]` driving both `(M0)` and `(Q0)` would read the changed `M0` for its second coil.

```json
{
  "sourceNodeId": 1,
  "evaluate": [["READ", "M0"], ["NOT"], ["DUP"], ["WRITE", "M0"], ["WRITE", "Q0"]],
  "instructionSourceNodeIds": [2, 2, 1, 3, 4]
}
```

Source IDs are nonnegative integers no greater than 9,007,199,254,740,991, the JavaScript safe-integer maximum. The C++ loader resolves tag names into bounded indices and attaches source IDs before execution. The interpreter never reconstructs the diagram.

## Scan

1. Copy the physical inputs. They stay fixed for the whole scan.
2. Run each network in order. Outputs and internal tags start at their values from the previous scan, and each `WRITE`, `SET`, `RESET`, or `MOVE` is visible to later reads.
3. Commit every value together after the last network. The controller then updates the physical outputs.

Physical outputs never show a value from the middle of a scan. Reset sets every Boolean value false, including set coils' tags, returns every integer tag to its start value, and clears edge memory, the scan count, and the timestamp history. Timestamps may stay equal but may not go backwards.

Invalid programs are rejected before they run. A failed scan commits nothing, clears all values (Booleans OFF, integers 0), and stays stopped until reset or reload; reset or reload then restores the start values. The controller owns stopping the devices and must never leave a motor running after a fault. Faults keep their source IDs for diagnostics.

## Output settings and adapter behavior

Boolean values stay independent of device commands. `digitalInput` follows the SDK button and limit-switch convention: true when a normally open switch is closed. Other input polarities need a future explicit contract. Smart Motors assume standard 18:1 cartridges.

| Device | Settings | Boolean behavior |
| --- | --- | --- |
| `digitalOutput` | A–H | ON drives high. OFF and faults drive low |
| `led` | A–H | ON lights a VEX 3-wire LED. OFF and faults turn it off |
| `threeWireMotor` | A–H, `velocityPct` 0–100, `direction` | ON runs an MC29-connected motor. OFF stops |
| `servo` | A–H, `onPositionPct` and `offPositionPct`, each 0–100 | Moves to the position for the tag's value |
| `motor`, mode `run` | 1–21, `velocityPct` 0–100, `direction`, `stopMode` coast/brake/hold or a tag | ON runs. OFF stops using the stop mode |
| `motor`, mode `position` | 1–21, `velocityPct` 0–100, finite `targetPositionDeg`, `stopMode` | Turning ON starts one absolute move, without waiting. OFF stops |

`direction` is `"forward"`, `"reverse"`, or `{ "tag": "Name" }`. With a tag, the motor runs in reverse while that tag is ON and forward while it is OFF; the motor's own tag still decides whether it runs. The direction tag must be declared and must not be the motor's own tag. It may have any role. The compiler declares it whenever the motor's tag is declared, and an output or internal tag used this way needs a coil. Position mode has no direction.

A Smart Motor in run mode may also take `stopMode` from a tag: `{ "tag": "Name" }` brakes while that tag is ON and coasts while it is OFF, under the same rules as a direction tag. Position mode needs a fixed stop mode, because it also sets what happens at the target.

Two motor tags may share one port as a forward/reverse pair: both `threeWireMotor`, or both Smart Motors in run mode with the same `stopMode` (the same fixed mode, or the same tag), with fixed directions, one `"forward"` and one `"reverse"`. Speeds may differ. The adapter creates one motor for the port. Exactly one tag ON runs it in that tag's direction at that tag's speed; both ON or both OFF stop it, using the stop mode for Smart Motors. Any other shared port, or a third tag on it, is rejected.

The controller and adapter keep their own record of the last commands, separate from tag values. A target move is not reissued every scan: a finished move stays finished while the tag is ON, and turning the tag on again restarts it. Negative targets are valid. The position where the motor was at startup is zero; this is not a physical homing operation. The move does not block the scan loop. The stop mode also sets what the motor does when it reaches the target.

VEX 3-wire LEDs light when their port is low, so `led` is a separate device from `digitalOutput`. The driver uses the SDK `vex::led` class, which handles that inversion. It does not make the port an output until the tag first turns ON, because a new output starts low and would light the LED. On a `digitalOutput`, a VEX LED is dark when its tag is ON. The user confirmed on 2026-12-17 that a VEX LED works with `led` and no longer flashes at start. Fault behavior still needs a bench check.

Servo positions use the API's percentage range and round to the nearest whole percent. The OFF position can cause movement and is not a fault-safe action. The driver creates the servo on the first scan that commands a position; the SDK may briefly center it then. On a fault, the servo is released and its port switched to digital input to stop the pulses, without commanding the OFF position. On faults, all motors coast to a stop, digital outputs go low, and LEDs turn off, whatever the Smart Motors' ordinary stop modes. Clearing values in the C++ engine does not by itself stop any device.

References: [Smart Motor movement and stop modes](https://api.vex.com/v5/home/cpp/Motors_and_MotorControllers/motor_and_motor_group.html), [MC29 motor API](https://api.vex.com/v5/home/cpp/Motors_and_MotorControllers/motor_393.html), and [servo percentage API](https://api.vex.com/v5/home/cpp/Motors_and_MotorControllers/servo_motor.html).

## Limits and loader checks

Limits: 256 tags, 256 networks, 8,192 total instructions, and stack depth 128. Program and tag names are at most 128 UTF-8 bytes of valid Unicode text (no unpaired surrogates). Names cannot be blank, and tag names cannot have surrounding whitespace. Pretty-printed programs, including hardware, are limited to 1 MiB. The loader checks the 1 MiB bound before parsing. Resource values must be checked against VEX hardware before release.

The loader requires every envelope field listed above. It rejects tag types other than `bool` and `int`, integer tags that are not internal, start values outside the 32-bit range or not whole, integer tags used by Boolean instructions or Boolean tags used by compares or `MOVE`, and integer tags that set a motor's direction or stop mode. It rejects unknown fields in every object, duplicate decoded JSON keys, invalid UTF-8, trailing data, unsupported versions and opcodes, and mismatched instruction tuples and source arrays. Values are not converted from strings or Booleans into numbers. Integral JSON numbers are accepted for integer fields. Every physical tag needs exactly one compatible binding; internal tags cannot have one. Each port has one binding, except a forward/reverse motor pair, described above. Settings that don't apply to the chosen device or mode are rejected. Tag declaration order sets the resolved indices.

Parser bounds are nesting depth 16, 65,536 tokens (including object keys), 256 members per object, 8,192 elements per array, and 128 UTF-8 bytes per decoded string or key, with 1 MiB of decoded strings in all. They bound document construction in addition to the file and program limits; they are not a measured peak-memory guarantee. The parser is vendored nlohmann/json v3.12.0, documented in [third-party provenance](../runtime/third_party/README.md).

The Brain binary carries the list of opcodes its loader accepts (`plc::opcode_marker`, text starting `VEXPLC_OPCODES`). Before exporting or uploading, the editor checks that the Brain application file it fetched lists every opcode the program uses, and otherwise asks for a page reload, so a cached or older file cannot replace a slot with a program that fails at start. Hardware settings added later are listed the same way (`plc::feature_marker`, text starting `VEXPLC_FEATURES`): `DIRECTION_TAG` for a direction from a tag, `MOTOR_PAIR` for two tags sharing a port, and `STOP_TAG` for a stop mode from a tag. `INT_TAG` is listed the same way for programs that declare an integer tag.

The native core separately validates resolved roles, types, start values, indices, opcodes, constants, operands, writers, edge numbering, stack shape, and limits. `load_program` clears its output on failure. `load_program_into` unloads first, so a failed replacement leaves no program to run, every value false, and the scan history cleared. The controller remains responsible for stopping devices.

Contract tests and browser download tests send unchanged JSON bytes to `plc_contract_runner`, which uses the production loader and C++ core. Only input values and timestamps use a test transport; after each scan it prints Boolean tags as 0 or 1 and integer tags as their values. There is no TypeScript PLC evaluator. Physical device behavior is unverified there. The Brain loads its embedded program once at startup. Its first scan waits 100 ms after the first poll, because a 3-wire input reads OFF until the Brain first samples it; without the wait, a button held at start would look like a fresh press to an edge contact. Outputs stay off until then. Later scans come no sooner than the interval. The controller skips catch-up bursts, and latches faults until restart. See [VEX setup](../vex/README.md).

## What the ladder compiler emits

- One network per rung, in drawing order. `sourceNodeId` is the rung ID. Instruction sources are contact or coil IDs; instructions that belong to no single element use the rung ID.
- Contacts in series combine with `AND`, and parallel paths with `OR`. A normally closed contact adds `NOT`; a rising or falling edge contact adds `RISE` or `FALL` after its `READ`.
- A coil emits `WRITE`, a set coil `SET`, and a reset coil `RESET`. A compare contact emits its compare (`EQ`, `NE`, `GT`, `GE`, `LT`, or `LE`) with its tag on the left, then `AND`. A `move` coil emits `MOVE` with its value and tag. Integer tags are declared with their start values.
- Coils end their path. Parallel coil paths run top to bottom, so a contact on a lower path sees coils written on the paths above it.
- Only tags used on a rung are declared. Unused tags stay in the project file and need no port.

See the [project format](project-format.md) for what students save and for the diagnostics. Timers, counters, and arithmetic are not yet part of this contract; the [plan](ladder-editor-plan.md) lists them. Future WebAssembly execution must load this same contract and use the shared C++ core.
