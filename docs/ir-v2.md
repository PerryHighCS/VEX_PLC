# Intermediate representation (IR) v2

Status: emitted by the TypeScript ladder compiler (`web/src/compiler/ladder.ts`) and run by the portable C++ loader and interpreter. The [ladder editor](project-format.md) produces it. Version 2 is the only version the loader accepts. Version 1, which the retired MakersDeck converter produced, was removed. The VEX adapter and controller compile with the official SDK; see [physical acceptance](hardware-acceptance.md) for what has been checked on a Brain.

## Envelope and declarations

- `format`: exactly `vex-plc`; `version`: exactly `2`.
- `name`: nonblank display name. `scanIntervalMs`: an integer from 20–1000 ms. The compiler emits 20 ms. These are initial configuration bounds, not a verified hardware timing guarantee.
- `tags`: unique named tags with roles `input`, `output`, or `internal`, each of `type` `bool`, `int`, `timer`, or `counter`.
  - A Boolean tag (`bool`) is ON or OFF. It starts OFF; its optional `initial` field can only be false.
  - An integer tag (`int`) holds a whole number from -2,147,483,648 to 2,147,483,647 (32 bits). An `internal` integer tag starts at its optional `initial`, a whole number in that range, or 0. An integer `input` is an analog sensor's reading: it has no `initial`, holds 0 until the first scan, and nothing in the program may write it. Integer tags are never outputs.
  - A timer (`timer`) or counter (`counter`) tag is `internal`, has no `initial`, and starts at rest: done bit OFF, value 0. It has a done bit, read as a Boolean, and a value, read as an integer: a timer's elapsed milliseconds, or a counter's count. See [Timers and counters](#timers-and-counters).
  - Older Brain applications accept only Boolean tags. A program that declares an integer tag, whether or not an instruction uses it, needs the `INT_TAG` feature described below; one that declares a timer or counter tag needs `TIMER_COUNTER`.
- `networks`: run in file order. Each has `sourceNodeId`, `evaluate`, and `instructionSourceNodeIds`, with one source ID per instruction.
- `hardware`: bindings for physical input and output tags, kept separate from the instructions. `digitalInput`, `digitalOutput`, `led`, `threeWireMotor`, `servo`, and the analog sensors `potentiometer`, `lightSensor`, and `lineTracker` use three-wire ports A–H and share one pool of ports. A Boolean input needs `digitalInput`; an integer input needs an analog sensor, a Smart Motor's `motorPosition` or `motorSpeed`, or a Smart Port sensor reading: `distance`, `opticalBrightness`, `opticalHue`, `rotationAngle`, or `rotationPosition`. `motor` means a Smart Motor on Smart Ports 1–21. Each port may be assigned to only one tag, except that readings and `motorZero` name a Smart Port alongside the other tags of the same device, as described in [Smart Port sensors](#smart-port-sensors). Smart Ports and three-wire ports are independent. The adapter revalidates the bindings and checks that Smart Motors are connected. The SDK cannot detect passive three-wire devices, so their wiring needs a physical check.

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
| `["MOVE", a, tag]` | Pop one | If the value is true, store `a` in the integer tag `tag`, or make it the counter `tag`'s count; otherwise leave it unchanged. Later reads in this scan see it |
| `["ADD", a, b, tag]`, `["SUB", a, b, tag]`, `["MUL", a, b, tag]` | Pop one | If the value is true, store `a + b`, `a - b`, or `a × b` where `MOVE` would store it; otherwise leave it unchanged |
| `["ABS", a, tag]` | Pop one | If the value is true, store the absolute value of `a` where `MOVE` would store it; otherwise leave it unchanged |
| `["LIMIT", a, low, high, tag]` | Pop one | If the value is true, store `a` kept from `low` to `high`, as IEC `LIMIT` does, where `MOVE` would store it; otherwise leave it unchanged |
| `["SCALE", a, inLow, inHigh, outLow, outHigh, tag]` | Pop one | If the value is true, store `a` mapped from `inLow`–`inHigh` onto `outLow`–`outHigh` where `MOVE` would store it; otherwise leave it unchanged. If the value is true and `inLow` equals `inHigh`, the scan fails |
| `["DIV", a, b, tag]`, `["MOD", a, b, tag]` | Pop one | If the value is true, store `a` divided by `b`, rounded toward zero, or the remainder, where `MOVE` would store it; otherwise leave it unchanged. If the value is true and `b` is 0, the scan fails |
| `["TON", tag, preset]`, `["TOF", tag, preset]`, `["TP", tag, preset]` | Pop one | Run the timer `tag` (on-delay, off-delay, or pulse) with the value as its input and `preset` milliseconds |
| `["CTU", tag, preset]`, `["CTD", tag, preset]` | Pop one | Run the counter `tag` (up or down) with the value as its count input |
| `["RES", tag]` | Pop one | If the value is true, reset the timer or counter `tag`; otherwise leave it unchanged |

`WRITE`, `SET`, and `RESET` take only Boolean tags. `READ` takes a Boolean tag, or a timer or counter tag, whose done bit it reads. In compares and `MOVE`, each of `a` and `b` is an integer value: the name of an integer, timer, or counter tag, or a whole number from -2,147,483,648 to 2,147,483,647; a timer or counter gives its value. A preset is an integer value too. `MOVE` stores into an integer tag, or sets a counter's count; a timer cannot be moved into. A compare reads its values at that point in the scan, so it sees a `MOVE` made by an earlier rung. Compares push a Boolean onto the stack like `READ`, and the stack holds only Booleans: integers never go on it. `MOVE` cannot overflow.

Math takes its values as compares do and stores its result as `MOVE` does, into an integer tag or a counter's count, whose done bit then follows the new count. The result is exact, then clamped to the 32-bit range: 2,147,483,647 + 1 stores 2,147,483,647, and -2,147,483,648 - 1 stores -2,147,483,648. `DIV` rounds toward zero, so 7 `DIV` 2 is 3 and -7 `DIV` 2 is -3. `MOD` keeps the sign of the number divided, so -7 `MOD` 3 is -1 and 7 `MOD` -3 is 1; together, (a `DIV` b) × b + (a `MOD` b) = a, as in IEC 61131-3 and C++, whenever the quotient fits in 32 bits. The one quotient that does not, -2,147,483,648 `DIV` -1, clamps to 2,147,483,647, so for it the identity does not hold; -2,147,483,648 `MOD` -1 is 0. `ABS` of -2,147,483,648 clamps to 2,147,483,647. A `DIV` or `MOD` that runs with its value true and `b` equal to 0 fails the scan with the error `divide_by_zero` and its own source ID; one whose value is false divides nothing and does not fail.

`LIMIT` and `SCALE` are math too. `LIMIT` stores `MIN(MAX(a, low), high)`, as IEC 61131-3 `LIMIT` with its arguments in the order low, value, high: 150 limited to 0–100 is 100, and -5 is 0. With `low` above `high` it stores `high`. `SCALE` stores `outLow + (a - inLow) × (outHigh - outLow) ÷ (inHigh - inLow)`, worked out exactly and then rounded to the nearest whole number, halves away from zero: 1 scaled from 0–3 onto 0–10 is 3 (3.33), 2 is 7 (6.67), and 1 scaled from 0–2 onto 0–1 is 1 (0.5), while -1 is -1 (-0.5). The whole result is rounded, output low included, so 1 scaled from 0–2 onto -1–0 is -1 (-0.5), not 0. Either range may run downward, which turns the scale around. A value outside the input range carries on past the output range, so 5 scaled from 0–2 onto 0–10 is 25; follow `SCALE` with `LIMIT` to stop at the ends. The result is clamped to the 32-bit range as other math is. A `SCALE` that runs with its value true and `inLow` equal to `inHigh` fails the scan with `divide_by_zero` and its own source ID. Division by zero, from `DIV`, `MOD`, or `SCALE`, is the only failure a valid program can cause by itself.

Each Boolean output or internal tag is written either by exactly one `WRITE`, or by any number of `SET` and `RESET` instructions, never both. A tag that is only ever set is valid: it stays on until the program restarts. When several `SET` and `RESET` instructions fire in one scan, the last one to run wins, so a reset on a later rung beats a set on an earlier one. An integer tag is written by any number of `MOVE` and math instructions, the last to run winning, or by none: then it keeps its start value, as a named constant. Each timer tag is run by exactly one `TON`, `TOF`, or `TP`, and each counter tag by exactly one `CTU` or `CTD`; either may also have any number of `RES`, and a counter any number of `MOVE` and math instructions. Input tags cannot be written. A network ends with an empty stack, after at least one `WRITE`, `SET`, `RESET`, `MOVE`, math, timer, counter, or `RES` instruction.

### Edge memory

Every `RISE` and `FALL` instruction has its own one-bit memory of the value it saw on the previous scan, so two edge contacts on the same tag each pulse once. The ladder compiler emits `["READ", tag]` then `["RISE"]` or `["FALL"]` for an edge contact, which senses the tag's transition as IEC 61131-3 P and N contacts do. A pulse lasts one scan. The value is the one at that point in the scan, so an edge on a tag written by an earlier rung pulses in the same scan.

On the first scan after load, reset, or a fault, each edge records its value without pulsing: a button already held when the program starts does not fire a rising edge. The loader numbers edge memories 0, 1, 2, … in program order; the core rejects any other numbering. The number of edge memories is bounded by the instruction limit.

### Timers and counters

Timers and counters follow IEC 61131-3, drawn in the Allen-Bradley style: each input is its own instruction on its own rung, naming the same tag. A timer's input is the rung that runs it; a counter's count input is the rung that runs it, and its reset (or, for a down counter, load) is a separate rung ending in `RES`. Decided 2026-12-18, and to revisit once live display shows how students read it.

A timer or counter changes only when one of its instructions runs, in rung order like everything else: later rungs see the change in the same scan, and a `RES` on a later rung beats the timer or counter on an earlier one. Its preset is read each time its instruction runs, so it may come from an integer tag that changes. Times are whole milliseconds, measured with the timestamp passed to the scan, so every timer in one scan sees the same time. A timer's value never exceeds its preset as read when the timer last ran: a finished timer whose preset is lowered keeps its done bit, and its value drops to the new preset. A negative preset counts as 0, for timers and counters alike. A timer is checked only when its instruction runs, once a scan, so it finishes up to one scan interval (20 ms from the editor) after its preset.

- **`TON`, on-delay:** while the input is on, the value counts up from 0 and the done bit turns on once it reaches the preset. When the input is off, the value is 0 and the done bit off.
- **`TOF`, off-delay:** while the input is on, the done bit is on and the value 0. When the input turns off, the value counts up, and the done bit turns off once it reaches the preset; the value then stays at the preset until the input turns on again. A timer whose done bit is already off does not start.
- **`TP`, pulse:** when the input turns on and no pulse is running, the done bit turns on for exactly the preset, whatever the input does meanwhile; the value counts up to the preset. Once the pulse ends, the value stays at the preset while the input is on, and returns to 0 when it is off.
- **`CTU`, count up:** each time the count input turns on, the value goes up by 1, stopping at 2,147,483,647. The done bit is on while the value is at least the preset.
- **`CTD`, count down:** each time the count input turns on, the value goes down by 1, stopping at -2,147,483,648. The done bit is on while the value is 0 or less. A down counter starts at 0; a `RES` loads its preset.
- **`MOVE` into a counter:** sets its count, as in Allen-Bradley PLCs, to preload or restore it. The done bit follows the new count at once, against its preset, read then. Counting goes on from there.
- **`RES`:** while its input is on, a timer goes back to rest: value 0, done bit off, not timing. A `TON` whose input is still on starts timing again the next time it runs. An up counter goes to 0, and a down counter to its preset, read then; the done bit follows the new value.

`TP`, `CTU`, and `CTD` act when their input turns on, so they keep the input's value from the last time they ran. Like edge contacts, on the first scan after load, reset, or a fault they record it without acting: a button already held when the program starts does not count or start a pulse. `TON` and `TOF` follow their input's level, so a `TON` whose input is on at start starts timing on the first scan.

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

1. Copy the physical inputs, Boolean and integer. They stay fixed for the whole scan.
2. Run each network in order. Outputs and internal tags start at their values from the previous scan, and each `WRITE`, `SET`, `RESET`, `MOVE`, math, timer, counter, or `RES` is visible to later reads.
3. Commit every value together after the last network. The controller then updates the physical outputs.

Physical outputs never show a value from the middle of a scan. Reset sets every Boolean value false, including set coils' tags, returns every integer tag to its start value, returns every timer and counter to rest, and clears edge memory, the scan count, and the timestamp history. Timestamps may stay equal but may not go backwards.

Invalid programs are rejected before they run. A failed scan commits nothing, clears all values (Booleans OFF, integers 0, timers and counters at rest), and stays stopped until reset or reload; reset or reload then restores the start values. The controller owns stopping the devices and must never leave a motor running after a fault. Faults keep their source IDs for diagnostics: the Brain shows a division by zero, with the source ID of the `DIV` or `MOD`.

## Output settings and adapter behavior

Boolean values stay independent of device commands. `digitalInput` follows the SDK button and limit-switch convention: true when a normally open switch is closed. Other input polarities need a future explicit contract.

An analog sensor gives its integer input a whole percent, 0–100, as the SDK reports it: `potentiometer` the SDK `pot` reading in percent of its range (the same for both potentiometer models), `lightSensor` the `light` brightness, and `lineTracker` the `line` reflectivity. The adapter limits a reading to 0–100. Readings fluctuate, so the compiler refuses `EQ` and `NE` (equals, not equals) on an analog input, though the core runs them; compare with `GT`, `GE`, `LT`, or `LE`. The SDK cannot tell whether a passive three-wire sensor is connected: an unplugged sensor reads whatever its floating port reports, so wiring needs a physical check. Smart Motors assume standard 18:1 cartridges.

A Smart Motor's `motorPosition` and `motorSpeed` give an integer input its position in whole degrees and its speed in whole rpm, read with the other inputs at the start of each scan. Each names a Smart Port, 1–21, and reads the motor there, whether the program drives it or not: a port with a `motor` output tag is that motor, and a port with no output tag is a motor the program only reads, such as one turned by hand, which the Brain never commands. Any number of `motorPosition` and `motorSpeed` tags may read one port. The position counts from 0 at program start and grows while the motor turns forward, without wrapping until it reaches the 32-bit range, where it stops; the speed is positive forward and negative in reverse, up to about 200 rpm with the 18:1 cartridge. Both are rounded to the nearest whole number. A missing motor, at start or while running, is a fault, as for a driven motor. Neither reading may be stored into, and the compiler refuses `EQ` and `NE` on them, as on analog readings.

A `motorZero` binding makes a Boolean output tag zero a Smart Motor's position. Like a reading, it names a Smart Port, 1–21, shares it with whatever else uses that port, and needs the motor connected. Each time the tag turns ON (OFF in the last committed outputs, ON in these), the adapter sets the motor's position to 0 once, as the outputs commit, before it commands any motor. Staying ON does nothing more, and turning OFF does nothing. The zero applies to the motor itself, so later `motorPosition` readings count from the new zero: the next scan's reading is 0 plus however far the motor turned since, so not exactly 0 for a motor that is turning. A `motor` in position mode measures its target from the new zero: if it is ON as its port is zeroed, its move starts again from there, so the motor turns by the target once more. Zeroing never moves or stops a motor otherwise. Several `motorZero` tags may name one port.

| Device | Settings | Boolean behavior |
| --- | --- | --- |
| `digitalOutput` | A–H | ON drives high. OFF and faults drive low |
| `led` | A–H | ON lights a VEX 3-wire LED. OFF and faults turn it off |
| `threeWireMotor` | A–H, `velocityPct` 0–100 or an integer tag, `direction` | ON runs an MC29-connected motor. OFF stops |
| `servo` | A–H, `onPositionPct` and `offPositionPct`, each 0–100 or an integer tag | Moves to the position for the tag's value |
| `motor`, mode `run` | 1–21, `velocityPct` 0–100 or an integer tag, `direction`, `stopMode` coast/brake/hold or a tag | ON runs. OFF stops using the stop mode |
| `motor`, mode `position` | 1–21, `velocityPct` 0–100 or an integer tag, finite `targetPositionDeg` or an integer tag, `stopMode` | Turning ON starts one absolute move, without waiting. OFF stops |
| `motorPosition` | 1–21, on an integer input | The motor's position in degrees since program start |
| `motorSpeed` | 1–21, on an integer input | The motor's speed in rpm, negative in reverse |
| `motorZero` | 1–21, on a Boolean output | Turning ON sets the motor's position to 0. A position move that is ON starts again from there |
| `distance` | 1–21, on an integer input | The Distance Sensor's reading in whole millimeters, or 9999 with nothing in view |
| `opticalBrightness` | 1–21, `light`, on an integer input | The Optical Sensor's brightness, 0–100% |
| `opticalHue` | 1–21, `light`, on an integer input | The Optical Sensor's hue, 0–359 degrees |
| `rotationAngle` | 1–21, on an integer input | The Rotation Sensor's angle, 0–359 degrees, wrapping each turn |
| `rotationPosition` | 1–21, on an integer input | The Rotation Sensor's position in degrees since program start |

### Smart Port sensors

A Distance, Optical, or Rotation Sensor gives an integer input a reading, sampled with the other inputs at the start of each scan and rounded to the nearest whole number. Each binding names the sensor's Smart Port, 1–21. A Smart Port holds one device: a Smart Motor (its `motor` tags, `motorPosition`, `motorSpeed`, and `motorZero`), a Distance Sensor, an Optical Sensor, or a Rotation Sensor. Any number of readings may name the port of their own kind of device, such as `opticalBrightness` and `opticalHue` on one Optical Sensor, but a port is never shared between kinds. A missing or unplugged sensor, at start or while running, is a fault, as for a Smart Motor. As on analog readings, nothing may store into these tags, and the compiler refuses `EQ` and `NE` on them.

- `distance` is the SDK `distance::objectDistance(mm)`. The sensor sees about 20–2,000 mm. When it reports no object (`isObjectDetected()` false), the reading is 9999, so "nothing in view" compares as far away: `distance > 200` is true and `distance < 200` false.
- `opticalBrightness` is `optical::brightness()`, limited to 0–100. `opticalHue` is `optical::hue()`, in degrees on the color wheel (red 0, green 120, blue 240), rounded and wrapped to 0–359. Hue is not meaningful for a dim or distant object; compare brightness first.
- An Optical binding has a `light` setting for the sensor's white LED: `"off"`, `"on"`, or `{ "tag": "Name" }`, lit while that Boolean tag is ON. Every Optical binding on one port must have the same `light`. The light tag follows the rules of a direction tag: declared, Boolean, any role, declared by the compiler with the reading, even when the reading is used only as another device's setting, such as a motor's speed, and an output or internal tag used this way needs a coil. The controller sets the light at full power as the outputs commit, from the committed values, and turns it off on a fault or shutdown. A light command that fails leaves the light's state unknown, so the shutdown that follows still sends OFF. So the first scan's reading is taken with the light off, and a reading always sees the light as the previous scan left it.
- `rotationAngle` is `rotation::angle(deg)`, rounded and wrapped to 0–359. `rotationPosition` is `rotation::position(deg)`: degrees from 0 at program start, growing while the sensor turns forward, without wrapping until it reaches the 32-bit range, where it stops. Both turn forward the sensor's own default way; the angle is absolute, set by the sensor, and is not reset at start.

`direction` is `"forward"`, `"reverse"`, or `{ "tag": "Name" }`. With a tag, the motor runs in reverse while that tag is ON and forward while it is OFF; the motor's own tag still decides whether it runs. The direction tag must be declared and must not be the motor's own tag. It may have any role. The compiler declares it whenever the motor's tag is declared, and an output or internal tag used this way needs a coil. Position mode has no direction.

A number setting may come from an integer tag. `velocityPct`, `targetPositionDeg`, `onPositionPct`, and `offPositionPct` each accept `{ "tag": "Name" }` in place of the number, naming a declared `int` tag. The controller reads the tag once per scan, from the committed values, when it updates the outputs, so a device never follows a value from the middle of a scan. Before the first scan the tag holds its start value. The value is limited, not rejected:

- A speed from a tag is clamped to −100…100. In run mode, a negative speed runs the motor the other way from its `direction`. A position move uses the speed's size; the target decides which way it turns.
- A servo position from a tag is clamped to 0–100.
- A target from a tag is in whole degrees and is not clamped.

While a position-mode motor's tag stays ON, a change in its target or speed starts a new move to the current target. An unchanged setting does not reissue the move, so a finished move stays finished.

A Smart Motor in run mode may also take `stopMode` from a tag: `{ "tag": "Name" }` brakes while that tag is ON and coasts while it is OFF, under the same rules as a direction tag. Position mode needs a fixed stop mode, because it also sets what happens at the target.

Two motor tags may share one port as a forward/reverse pair: both `threeWireMotor`, or both Smart Motors in run mode with the same `stopMode` (the same fixed mode, or the same tag), with fixed directions, one `"forward"` and one `"reverse"`. Speeds may differ. The adapter creates one motor for the port. Exactly one tag ON runs it in that tag's direction at that tag's speed; both ON or both OFF stop it, using the stop mode for Smart Motors. Any other shared port, or a third tag on it, is rejected.

The controller and adapter keep their own record of the last commands, separate from tag values. A target move is not reissued every scan: a finished move stays finished while the tag is ON, and turning the tag on again restarts it. Negative targets are valid. The position where the motor was at startup is zero; this is not a physical homing operation. The move does not block the scan loop. The stop mode also sets what the motor does when it reaches the target.

VEX 3-wire LEDs light when their port is low, so `led` is a separate device from `digitalOutput`. The driver uses the SDK `vex::led` class, which handles that inversion. It does not make the port an output until the tag first turns ON, because a new output starts low and would light the LED. On a `digitalOutput`, a VEX LED is dark when its tag is ON. The user confirmed on 2026-12-17 that a VEX LED works with `led` and no longer flashes at start. Fault behavior still needs a bench check.

Servo positions use the API's percentage range and round to the nearest whole percent. The OFF position can cause movement and is not a fault-safe action. The driver creates the servo on the first scan that commands a position; the SDK may briefly center it then. On a fault, the servo is released and its port switched to digital input to stop the pulses, without commanding the OFF position. On faults, all motors coast to a stop, digital outputs go low, and LEDs turn off, whatever the Smart Motors' ordinary stop modes. Clearing values in the C++ engine does not by itself stop any device.

References: [Smart Motor movement and stop modes](https://api.vex.com/v5/home/cpp/Motors_and_MotorControllers/motor_and_motor_group.html), [MC29 motor API](https://api.vex.com/v5/home/cpp/Motors_and_MotorControllers/motor_393.html), and [servo percentage API](https://api.vex.com/v5/home/cpp/Motors_and_MotorControllers/servo_motor.html).

## Limits and loader checks

Limits: 256 tags, 256 networks, 8,192 total instructions, and stack depth 128. Program and tag names are at most 128 UTF-8 bytes of valid Unicode text (no unpaired surrogates). Names cannot be blank, and tag names cannot have surrounding whitespace. Pretty-printed programs, including hardware, are limited to 1 MiB. The loader checks the 1 MiB bound before parsing. Resource values must be checked against VEX hardware before release.

The loader requires every envelope field listed above. It rejects tag types other than `bool`, `int`, `timer`, and `counter`, integer outputs, integer inputs with an `initial`, timer and counter tags that are not internal, start values outside the 32-bit range or not whole, integer tags used by Boolean instructions or Boolean tags used by compares or `MOVE`, integer tags that set a motor's direction or stop mode or an Optical Sensor's light, and number settings taken from a tag that is not an integer tag. It rejects unknown fields in every object, duplicate decoded JSON keys, invalid UTF-8, trailing data, unsupported versions and opcodes, and mismatched instruction tuples and source arrays. Values are not converted from strings or Booleans into numbers. Integral JSON numbers are accepted for integer fields. Every physical tag needs exactly one compatible binding; internal tags cannot have one. Each port has one binding, except a forward/reverse motor pair, described above, and readings and `motorZero`, which may share a Smart Port with the other tags of the same device but not with another kind of device. Optical bindings on one port must agree on `light`. Settings that don't apply to the chosen device or mode are rejected. Tag declaration order sets the resolved indices.

Parser bounds are nesting depth 16, 65,536 tokens (including object keys), 256 members per object, 8,192 elements per array, and 128 UTF-8 bytes per decoded string or key, with 1 MiB of decoded strings in all. They bound document construction in addition to the file and program limits; they are not a measured peak-memory guarantee. The parser is vendored nlohmann/json v3.12.0, documented in [third-party provenance](../runtime/third_party/README.md).

The Brain binary carries the list of opcodes its loader accepts (`plc::opcode_marker`, text starting `VEXPLC_OPCODES`). Before exporting or uploading, the editor checks that the Brain application file it fetched lists every opcode the program uses, and otherwise asks for a page reload, so a cached or older file cannot replace a slot with a program that fails at start. Hardware settings added later are listed the same way (`plc::feature_marker`, text starting `VEXPLC_FEATURES`): `DIRECTION_TAG` for a direction from a tag, `MOTOR_PAIR` for two tags sharing a port, `STOP_TAG` for a stop mode from a tag, `NUMBER_TAG` for a speed, target, or servo position from an integer tag, `ANALOG_INPUT` for an analog sensor, `MOTOR_FEEDBACK` for a Smart Motor's position or speed, `MOTOR_ZERO` for zeroing its position, and `SMART_SENSOR` for a Distance, Optical, or Rotation Sensor. `INT_TAG` is listed the same way for programs that declare an integer tag, and `TIMER_COUNTER` for programs that declare a timer or counter tag.

The native core separately validates resolved roles, types, start values, indices, opcodes, constants, operands, writers, edge numbering, stack shape, and limits. `load_program` clears its output on failure. `load_program_into` unloads first, so a failed replacement leaves no program to run, every value false, and the scan history cleared. The controller remains responsible for stopping devices.

Contract tests and browser download tests send unchanged JSON bytes to `plc_contract_runner`, which uses the production loader and C++ core. Only input values (0 or 1 for a Boolean input, a whole number for an integer input) and timestamps use a test transport; after each scan it prints Boolean tags as 0 or 1 and integer tags as their values. There is no TypeScript PLC evaluator. Physical device behavior is unverified there. The Brain loads its embedded program once at startup. Its first scan waits 100 ms after the first poll, because a 3-wire input reads OFF until the Brain first samples it; without the wait, a button held at start would look like a fresh press to an edge contact. Outputs stay off until then. Later scans come no sooner than the interval. The controller skips catch-up bursts, and latches faults until restart. See [VEX setup](../vex/README.md).

## What the ladder compiler emits

- One network per rung, in drawing order. `sourceNodeId` is the rung ID. Instruction sources are contact or coil IDs; instructions that belong to no single element use the rung ID.
- Contacts in series combine with `AND`, and parallel paths with `OR`. A normally closed contact adds `NOT`; a rising or falling edge contact adds `RISE` or `FALL` after its `READ`.
- A coil emits `WRITE`, a set coil `SET`, and a reset coil `RESET`. A compare contact emits its compare (`EQ`, `NE`, `GT`, `GE`, `LT`, or `LE`) with its tag on the left, then `AND`. A `move` coil emits `MOVE` with its value and tag, and a math coil `ADD`, `SUB`, `MUL`, `DIV`, or `MOD` with its two values and tag, `ABS` with its value and tag, `LIMIT` with its value, low and high limits, and tag, or `SCALE` with its value, input low and high, output low and high, and tag. An In range contact emits `GE` of its tag and low limit, `LE` of its tag and high limit, then `AND` twice, so it is on from the low limit to the high limit, both included; an Out of range contact emits the same with `NOT` before the last `AND`. Range contacts need no instruction of their own. A timer or counter coil emits `TON`, `TOF`, `TP`, `CTU`, or `CTD` with its tag and preset, and a Reset coil `RES` with its tag; a contact on a timer or counter emits `READ` of its done bit. Integer tags are declared with their start values, and timer and counter tags as `internal` with none.
- Coils end their path. Parallel coil paths run top to bottom, so a contact on a lower path sees coils written on the paths above it.
- Tags used on a rung, or by a used device's settings, are declared. So is an input or output that no rung uses whose setup is finished, so the Brain's tag monitor shows it: a reading or button to watch, or an output, which stays OFF. In tag-list order, it is left out if its setup has a problem, would make one for a tag already declared (such as a port in use), or takes a setting from a tag that is not declared or included before it. The core needs a writer for every output, so a last network, with source ID 0 for its network and instructions, writes each such output OFF with `CONST false` and `WRITE`. If that network would pass the network or instruction limit, unused outputs are left out instead. Other unused tags stay in the project file and need no port. A declared tag's device is part of the program whether or not a rung uses it: the controller attaches it at start like any other, so a missing Smart Motor or Smart Port sensor that it names stops the program, at start or while running, and a motor reading or zero resets that motor's position to 0 at start, as described above. To run without a device, clear the tag's device or port, or delete the tag.

See the [project format](project-format.md) for what students save and for the diagnostics. Future WebAssembly execution must load this same contract and use the shared C++ core.
