# Ladder editor plan

Status: approved 2026-12-17. Phase 1 is built and passes desktop tests; its Brain checks are still open. See [IR v2](ir-v2.md) and the [project format](project-format.md) for the contracts.

## Goal

Students draw ladder rungs in the browser, map tags to ports, and upload to a VEX V5 Brain. They can later load the same diagram back from the Brain. The editor is the site's only page; the MakersDeck converter was removed on 2026-12-17.

The delivery path stays the same: the page bundles the program with the precompiled C++ interpreter and transfers it over Web Serial. The site remains static, with no server or accounts.

## Decisions

| Area | Decision |
| --- | --- |
| Editor base | Our own rung model, with editing and drawing code adapted from Open Industry Project |
| Instructions | NO/NC contacts, coils, internal bits, set/reset coils, rising/falling edge contacts, TON, TOF, TP, CTU, CTD, compares, MOVE, and integer math (ADD, SUB, MUL, DIV, MOD) |
| Style | IEC 61131-3 behavior with friendly names, such as "On-delay timer" |
| Scan order | Top to bottom; later rungs see new values in the same scan |
| Numbers | Integer tags from phase 3, decided 2026-12-17: compares on integer tags, timers, counters, and analog sensors, MOVE to set an integer tag, and whole-number ADD, SUB, MUL, DIV, and MOD. Decimal numbers are future work |
| Sensors | 3-wire analog, Distance, Smart Motor position/speed, Optical, and Rotation |
| LEDs | VEX 3-wire LEDs are their own output type, available from phase 1 |
| Motors | Direction is Forward, Reverse, or from a tag, and a motor can be driven by separate forward and reverse tags. Speed and positions can come from integer tags after phase 3 |
| Load from Brain | Restores the exact diagram. Slots without a diagram cannot be opened |
| Saving | An autosaved browser draft for each editor tab (2026-12-19), plus explicit Save and Open for project files |
| MakersDeck | Removed 2026-12-17, with IR v1. The editor covers its functions |
| Testing programs | On the Brain only at first. Live view is future work |
| Delivery | Thin end-to-end slice first, then one instruction group at a time |

## Editor starting point

No drop-in ladder component was found. The base is [Open Industry Project](https://github.com/Open-Industry-Project/Open-Industry-Project) (MIT, React 19), reviewed at commit `ef32eec1419438179186339dbce8854528c7a867`.

- **Reuse nearly as-is:** `src/plc/ladder/ladderEdit.ts` (387 lines). It inserts, moves, branches, deletes, and reorders rung elements. It has no imports and is generic over the instruction type.
- **Adapt:** rung drawing, selection, and drag handling from `src/editor/components/plc/`. The main view, `LadderView.tsx`, is about 1,800 lines and imports app-specific modules that need to be removed.
- **Leave behind:** its Structured Text parser and PLC engine. The C++ interpreter remains the only execution engine; the editor's own Structured Text view is for reading only.

Keep the MIT copyright notice with copied code, and record the source commit and local changes.

Alternatives considered:

| Project | License | Why not |
| --- | --- | --- |
| [LadderLab](https://github.com/wakeup595626-cmyk/ladderlab) | MIT | Mostly Chinese UI text and comments, and very large files. Its simple rung tree is a useful reference |
| [cdilga/ladder-logic-editor](https://github.com/cdilga/ladder-logic-editor) | MIT | Generates ladder from Structured Text; free-form node canvas rather than rung editing |
| [OpenPLC Editor](https://github.com/Autonomy-Logic/openplc-editor) | GPL-3.0 | License obligations, and a large desktop-style application |
| [NiRuLogic](https://github.com/NiRuLabs/NiRuLogic) | AGPL-3.0 | License obligations |

## Architecture

### Project file

Add a versioned project format holding rungs, comments, tags, and hardware settings. This is what students save and open. A TypeScript compiler, independent of React and browser APIs, validates it and emits IR v2. Each rung element has a stable ID that carries through to IR source references and diagnostics.

### IR v2 and scan behavior

1. Read all inputs once at the start of the scan.
2. Evaluate rungs top to bottom. Each write is visible to later rungs immediately. A contact that reads an output or internal bit above every coil for it sees the previous scan's value; the editor warns about it but still compiles it, since the Rung order test does it on purpose. Warnings never block Upload or Export.
3. Update physical outputs together after every rung succeeds.

IR v2 is the only version the Brain runs; IR v1, used by the retired MakersDeck converter, was removed. Timers use the timestamp supplied to each scan; the interpreter still does not read a clock or access hardware.

### Brain storage and loading

Store the project beside the compiled program within the existing 1 MiB slot area, using a new payload marker and a length for each part. The combined size must fit the area. The Brain reads only the compiled program and ignores the project. The page reads the project back and opens it in the editor, and continues to accept slots in the current format.

### Pages

The editor is the only page, served under the GitHub Pages project subpath. The MakersDeck page that once shared its hardware mapping, packaging, and serial transfer code was removed on 2026-12-17.

### VEX LED outputs

VEX 3-wire LEDs light when the port is driven low. In SDK `V5_20240802_15_00_00`, `vex::led::on()` sets the output low and `off()` sets it high. The current "LED / digital output" option uses `vex::digital_out` and drives high for ON, so a VEX LED is expected to be dark when its tag is ON, and lit when the tag is OFF or the program faults. This comes from inspecting the SDK library and still needs a bench check.

Add a separate `led` device on ports A–H:

- Tag ON lights the LED. Tag OFF, stop, and fault turn it off, which means driving the port high.
- Start dark. Do not make the port an output until the tag first turns ON, so the LED does not flash. The user confirmed this on a Brain (2026-12-17).
- Rename the existing option to "Digital output". It keeps its meaning: ON is high; OFF and fault are low.
- Support `led` in the IR and the editor. Programs already mapped as "LED / digital output" keep their behavior until the student selects LED.

### Development container and USB

Web Serial runs in the browser, not in the server that delivers the page. With the container serving the site on a forwarded `localhost` port, Chrome or Edge on the host opens the USB connection directly. The container needs no USB access for upload or load from Brain.

| Task | Where it runs |
| --- | --- |
| Web server, web tests, native C++ tests | Container |
| Brain binary build | Container or host; both produce the same binary |
| Upload and load from Brain | Chrome or Edge on the host |
| VEX extension Build/Download and `vexcom` | Host on macOS and Windows |
| Physical acceptance | Host browser and a Brain |

Direct serial access from inside the container depends on the host. Linux can pass a serial device through. Docker Desktop 4.35 and later offers [USB/IP](https://docs.docker.com/desktop/features/usbip/), which needs extra setup and does not cover Colima. The project should not depend on either.

VEX's official Linux x64 toolchain builds the Brain application in the container, using emulation on Apple silicon. The arm64 toolchain named by the VEX extension was not available for download on 2026-12-17. The container is optional; host setup stays supported. See the [container guide](../.devcontainer/README.md).

## Phases

Phase 0 sets up the tools. Each later phase ends with something that can be tried on a Brain.

### 0. Development container

- [x] Add `.devcontainer/` with Node 24, CMake, a C++17 compiler, and Playwright's Chromium and system packages.
- [x] Keep Linux `node_modules` and native build output separate from the host's copies.
- [x] Confirm `npm test` and `npm run test:e2e` pass inside it.
- [ ] Confirm the host browser can open the forwarded development page.
- [x] Try `npm run build:vex` with the official Linux toolchain. Document how to install the SDK and toolchain; do not commit them or bake them into a published image.
- [x] Upload to a Brain from the host browser with the page served by the container.
- [x] Confirm the container and macOS builds produce the same Brain binary.

See [Development container and USB](#development-container-and-usb).

### 1. Thin slice

- [x] Update `DESIGN.md`, `AGENTS.md`, and the IR documentation for the new scope and scan order.
- [x] Define the project format and IR v2, and add v2 scan behavior to the C++ loader and interpreter.
- [x] Build the basic editor: contacts, coils, branches, internal bits, tags, comments, and undo/redo.
- [x] Add the `led` output to hardware mapping, the IR, the loader, and the VEX adapter. Correct the LED descriptions in the IR and hardware acceptance documents.
- [x] Add autosave, Save, and Open.
- [x] Upload the program with its project, and load it back from a slot. Tested on the desktop through the packaged binary, not over USB.
- [x] Move MakersDeck to its own page with its tests intact. It was later removed, with IR v1 (2026-12-17).
- [x] Rebuild the Brain binary.
- [ ] On hardware, check LED fault behavior. LED on/off, the latch sequence, rung order, and an upload/load round trip through a Controller work, the LED turns off when the program stops, and the flash at program start is fixed (2026-12-17).

### 2. Latches, edges, and reversible motors

Decided 2026-12-17:

- Edge contacts remember the value from the first scan, so a button already held at start-up does not fire them.
- A motor's direction is Forward, Reverse, or From tag, where the chosen tag being ON means reverse and the motor's own tag runs it. Two motor tags may share a port only with fixed, opposite directions; both ON stops the motor. Once integer tags exist, the same "fixed or from tag" choice extends to speed, servo positions, and targets, and a negative speed flips the direction (done in phase 3).

- [x] Add set/reset coils and rising/falling edge contacts (IR `SET`, `RESET`, `RISE`, `FALL`). The toolbar's Contact and Coil split buttons add the type last chosen from their lists, and the side panel changes an element's type. The Brain binary was rebuilt. Examples: Set and reset latch, Push on, push off, and Edge test.
- [x] Check set/reset coils and edge contacts on hardware: Edge test, Set and reset latch (both buttons held stops the motor), and Push on, push off work on the Brain (2026-12-17).
- [x] Add forward/reverse motor mapping for Smart Motors and MC29 motors: Direction is Forward, Reverse, or From tag in each motor's setup, and a forward and a reverse motor tag may share a port. A Smart Motor's "When OFF" may also come from a tag in run mode: brake while ON, coast while OFF. The Brain binary was rebuilt, and lists these settings in `VEXPLC_FEATURES` so the editor refuses an older binary. Examples: Motor direction, Brake or coast, and Forward and reverse pair.
- [x] Check the forward/reverse interlock on hardware: with a Smart Motor, Motor direction, Brake or coast, and Forward and reverse pair work on the Brain, and both pair buttons held stop the motor (2026-12-18). MC29 motors and a fault during a pair are still open in the [hardware checklist](hardware-acceptance.md).

### 2a. Stay connected to the Brain

Requested 2026-12-17, to follow phase 2: choosing the USB port for every upload or download is a nuisance, and a Brain shows two ports, only the first of which answers.

- [x] After the first transfer that gets an answer from the Brain or Controller, keep that port and reuse it for later uploads and downloads without the browser's port picker. A port that never answered, such as the Brain's second (user) port, is not kept.
- [x] Connect from the top of the Brain panel before any transfer; until then its slot list and buttons are grayed out. Connecting lists each slot's program, read from the Brain's `slot_N.ini` files, as a full-width list to choose from, and a refresh arrow lists them again. An upload updates its slot's name.
- [x] A trash can on each slot that holds a program deletes it from the Brain (its `slot_N.bin` and `slot_N.ini`) after a confirmation.
- [x] Show the connection in the Brain panel and the program menu (for example "Connected: V5 Brain via USB"), with a **Disconnect** button. Disconnect closes the port and stops reusing it; the next transfer asks for a port again.
- [x] Forget the port when it is unplugged (the Web Serial `disconnect` event) or a transfer finds it gone, and say so instead of failing silently.
- [x] Decide whether a remembered port survives a page reload. Decided 2026-12-18: it does not. A Brain's two ports look the same to the page (same vendor and product, no serial number), so after a reload it cannot tell which one answered; the first transfer after a reload asks again. A kept port that stops answering, or cannot be opened, is let go with a message.
- [x] Test with the fake Brain: one picker prompt for two transfers, Disconnect from the panel and the menu, unplug during and between transfers, and a port that does not answer.
- [x] Checked on hardware over direct USB: two uploads with one port prompt, Disconnect, unplugging the cable, and deleting a slot.
- [ ] Check the same through a Controller. Connecting, and upgrading a program, through a Controller work (2026-12-18); two uploads in a row, download, Disconnect, unplugging, a Brain turned off, and delete are still to check.

### 2b. Live tag monitor on the Brain

Requested 2026-12-18: while a program runs, the Brain screen shows its tags, so students can watch the logic without the editor.

- [x] Show every tag of the running program by name on the Brain screen. A tag that is OFF is white text on black; a tag that is ON is black text on white. Integer tags (phase 3) show their value beside the name, in the same style.
- [x] Keep names readable beside large values (#34, 2026-12-19): a value takes at most four characters, shortened with `k`, `M`, or `G` and cut toward zero, so every name keeps five. Tapping a tag shows its whole name and exact value in the header. The Brain application is version 8, so the editor offers to upgrade slots holding version 7.
- [ ] Check shortened values and tapping on a Brain, as listed in the [hardware checklist](hardware-acceptance.md).
- [x] Drop the "Source: embedded" line: programs are always embedded now. Keep the program name, the running or stopped state, and fault messages, including the rung or element a fault names.
- [x] Add a **Test fault** button on the Brain screen for bench checks. Holding it for about two seconds, so a stray touch does nothing, stops the program through the same path as a real fault: every output gets its fault shutdown and the fault latches until restart. The screen says it was a test fault. This makes fault checks possible with 3-wire devices, which have no fault to provoke. Test it natively through the controller, and record the device results in the [hardware checklist](hardware-acceptance.md).
- [x] Remove the legacy SD card build, which the editor's upload replaced: the SD reader (`vex/src/VEXStorage.cpp`), the `PLC_PROGRAM_FROM_SD` branch in `vex/src/main.cpp`, the `--sd` option in `scripts/build-vex.mjs`, and the SD sections of `README.md`, `vex/README.md`, `DESIGN.md`, and `docs/ir-v2.md`. Keep the `ProgramStorage` interface, which the embedded build and the controller tests use.
- [x] Group tags by role (inputs, outputs, internal bits) in declaration order. When they do not fit, page or scroll by touch. Keep the PLC badge clear.
- [x] Read values only through the interpreter's read-only inspection after a scan; never from inside the scan. Redraw only tags that changed, at most about 10 times a second, so drawing never delays scans. Measure the scan time with the monitor on.
- [x] Test the layout and change detection natively with a fake screen.
- [ ] Check readability, paging, scan timing, and **Test fault** on the Brain, and record them in the [hardware checklist](hardware-acceptance.md).

### 2c. Upgrade programs on the Brain

Requested 2026-12-18: after the Brain application changes, bring programs already on a Brain up to date without finding their project files.

- [x] Mark the Brain application's version in its binary (`VEXPLC_RUNTIME` in `runtime/include/plc/loader.hpp`), matched by `runtimeVersion` in `web/src/packaging/v5.ts` and checked by a unit test against the committed template. Raise both whenever a change to `runtime/` or `vex/` changes the application.
- [x] Stamp every upload's `.ini` file with the version of the application it used, and read it while listing slots. Since 2026-12-18 the stamp is the program type, `[project] ide = "VEXPLC N"`, which the Brain shows as the program's type; the description is the student's own note from the project (see [the project format](project-format.md)).
- [x] Only a program whose `.ini` file has the `VEXPLC` program type is treated as a VEX PLC program. A program without it, such as one from VEXcode, or whose `.ini` file cannot be read, offers no upgrade. This includes programs uploaded before the program type, which stamped the description instead: download them and upload them again.
- [x] In the slot list, a dashed up arrow on a VEX PLC program with an older stamp reads the program, packages the same program and diagram with the current application, and writes it back to the same slot under the same name. Like delete, it first checks the slot still holds the listed program. A slot that turns out not to hold a VEX PLC program is left unchanged and stops offering the upgrade.
- [ ] Check on hardware: upgrade a program uploaded before this change, then confirm it runs, keeps its name, and opens the same diagram; a fresh upload shows no arrow.
- [x] Check on hardware (2026-12-18): the Brain shows the program type (checked as `VEXPLC 3.0`, then shortened to `VEXPLC 3`) and the description. It shows only about the first 47 characters of the description, wrapped onto two lines, though the `.ini` file holds 256.
- [x] Check on hardware (2026-12-18): programs without the `VEXPLC` program type show no upgrade arrow.

### 3. Integer tags, timers, and counters

Decided 2026-12-17: integer tags come in this phase, because timers and counters produce numbers that students should be able to store, compare, and later send to devices.

- **Integer tags:** a tag is Boolean or Integer. Integers are whole numbers stored in 32 bits, start at 0 unless the tag sets a start value, and reset when the program starts. Internal integer tags come first; integer inputs arrive with the sensors in phase 4.
- **Timers:** TON, TOF, and TP take a preset in milliseconds, either a fixed number or an integer tag. Elapsed time can be read as an integer.
- **Counters:** CTU and CTD take a preset, fixed or from an integer tag, and have a reset. The count can be read as an integer.
- **Drawing timers and counters** (decided 2026-12-18): each input is its own coil on its own rung, naming the same Timer or Counter tag, in the Allen-Bradley style, instead of IEC boxes with several input pins. A timer's rung is its input; a counter's rung is its count input, and a separate **Reset** coil (`RES`) resets it, or loads a down counter's preset. A contact on the tag reads its done bit, and a compare reads its elapsed time or count. This keeps every rung a series/parallel path ending in coils, and the IR's one-Boolean-per-instruction stack. Revisit it once live display shows how students read it: a box with its inputs together may be easier to follow.
- **Compares:** contacts for `=`, `≠`, `>`, `≥`, `<`, and `≤`. Each side is an integer tag, a timer's elapsed time, a counter's count, or a fixed number.
- **MOVE:** a coil that copies a fixed number, an integer tag, elapsed time, or a count into an integer tag while its rung is on.
- **Math:** ADD, SUB, MUL, DIV, and MOD (decided 2026-12-17), and ABS (decided 2026-12-19), work like MOVE: they take two values (ABS takes one) of the same kinds and write the result to an integer tag while the rung is on. DIV rounds toward zero, so 7 DIV 2 = 3, and MOD keeps the sign of the number being divided, so -7 MOD 3 = -1. Together, (a DIV b) × b + (a MOD b) = a, as in IEC 61131-3 and C++, except for -2,147,483,648 DIV -1, which clamps. Results outside 32 bits clamp to the nearest limit, and dividing by zero faults the program into its safe state (decided 2026-12-19). Help text explains both.
- **Format:** IR v2 gains integer tags, numeric instructions, and timer and counter state, with the C++ loader checking types. The project format gains a tag type; files saved before then open with every tag Boolean.

Tasks:

- [x] Add integer tags to the project format, the editor's Tags tab and tag picker, printing, and the compiler. Diagnostics name a tag used with the wrong type (2026-12-18).
- [x] Add integer state, typed instructions, compares, and MOVE to IR v2 and the C++ loader and interpreter, with native tests for limits, reset, and startup, and show integer tags' values on the Brain's tag monitor (2026-12-18). Integers stay off the evaluation stack: compares push a Boolean, and MOVE takes its value and tag as operands. MOVE cannot overflow; overflow tests come with the math instructions.
- [x] Draw compare contacts and MOVE coils in the editor, with their values chosen from integer tags or typed as numbers, and compile them (2026-12-18). The **Integer display test** example (Hardware checks) moves 1234, the smallest integer, and 0 into one tag, for checking the Brain screen.
- [x] On hardware, run the Integer display test: values are readable on the Brain screen, including -2147483648, and the scan rate holds while they change. Checked 2026-12-18: Count starts at 7, Small shows 1234, Wide shows -2147483648 in full, and Clear shows 0; the scan rate stays at 50 per second; the NotZero light (a `≠ 0` compare) is on at start, stays on for 1234 and -2147483648, goes off at 0, and comes back; and downloading the slot reopens the same diagram with its integer tag and values.
- [x] Add TON, TOF, TP, CTU, CTD, and RES to IR v2 and the C++ loader and interpreter, using the timestamp passed to each scan, with native tests for each one's timing, rung order, RES, presets from tags, startup, reset, and faults; show timers and counters on the Brain's tag monitor (2026-12-18). The Brain application is version 4 and lists `TIMER_COUNTER`. MOVE can set a counter's count (decided 2026-12-19, as in Allen-Bradley PLCs); timers stay read-only. Counting stops at the 32-bit limits, tested by moving or loading a count next to each.
- [x] Add Timer and Counter tags to the project format and the Tags tab, draw the timer, counter, and Reset coils, read done bits with contacts and values with compares and Move, and compile them (2026-12-19). Each coil shows its IEC name (TON, TOF, TP, CTU, CTD, RES) inside the symbol and its preset below. Reading a done bit or value above the rung that runs it gives no warning, since a timer that stops what runs it is a feedback loop that every rung order would warn about.
- [x] Add ADD, SUB, MUL, DIV, MOD, and ABS (added 2026-12-19 at the user's request) to IR v2 and the C++ loader and interpreter, with native tests for rounding, signs, overflow, and dividing by zero (2026-12-19). Decided 2026-12-19: results outside 32 bits clamp to the nearest limit, as counters stop at them; a DIV or MOD by zero fails the scan, so outputs go to their safe state and the Brain names the division and its source. Math stores where MOVE does, into an integer tag or a counter's count. The Brain application is version 5.
- [x] Draw math coils in the editor, ABS with one value and the others with two, each a number or a tag, and compile them (2026-12-19). Each shows its IEC name inside the coil and its statement below, as `Parts ÷ 6`. The toolbar groups its split buttons as Contact (bit contacts), Compare, Coil (coils, set, reset, and Move), Math, and Timer and counter, so no list grows long (decided 2026-12-19). The Inspector changes an element's type only within its group, listing short names; an information button by its title shows what the chosen type does. Each value is one row: a switch between a number (#) and a tag, then the number or tag. Contacts with a letter or sign inside draw their plates wider apart. Examples: **Boxes of six** (Math) counts parts with ADD and splits them into boxes with DIV and MOD; **Math test** (Hardware checks) checks every math coil, the limits, and dividing by zero.
- [x] Replace the Ladder and Tags tabs with a tag list beside the ladder, grouped by type, which folds to a narrow strip (2026-12-19). A tag opens in place, one at a time, with its name, type, device and port or start value, comment, and delete. Its row shows ✓ or ✗ for the setup, its uses, and its port or start value; the tags still to set up are listed with the problems. Comment boxes grow with their text, and the toolbar's type lists show what each choice does.
- [x] Share a program as a link (2026-12-19). **Copy link** puts the whole project, hardware setup included, compressed in the URL fragment; opening the link checks and opens it like a file, asking first about unsaved changes. See [project format](project-format.md#share-links).
- [x] Check math on hardware with the Math test: results, clamping at the limits, and dividing by zero stopping the program with its message (reported by the user, 2026-12-19).
- [x] Add In range and Out of range contacts, and Limit and Scale math coils (2026-12-19, issues #41 and #47). Range contacts are compares with a low and a high limit, both included, and compile to `GE`, `LE`, and `AND`, with `NOT` for Out of range, so they need no new IR. LIMIT and SCALE are new IR v2 instructions with native tests. Decided 2026-12-19: LIMIT follows IEC `LIMIT`, so with the low limit above the high one it gives the high one; SCALE rounds to the nearest whole number, halves away from zero, and carries on past the ends of the output range, so a Limit after it stops there; an input range with both ends equal fails the scan as dividing by zero does. The editor names reversed number limits and an input range whose ends are the same number or tag. The Brain application is version 12 and lists `LIMIT` and `SCALE`. Examples: **Knob in the middle** (Sensors) lights one LED inside 40–60% and another outside; **Slow near a wall** (Sensors) scales a Distance Sensor reading onto a motor speed and limits it.
- [ ] On hardware, run **Knob in the middle** and **Slow near a wall**: the lights change at 40% and 60%, and the motor slows as a wall nears, stopping within 200 mm.
- [x] Add an example (2026-12-19): **Timed runs** (Timers and counters) is a latched motor that an on-delay timer stops after 3 seconds, with a counter of finished runs that keeps it from starting after 3 until Stop resets it. The **Timer and counter test** (Hardware checks) runs every timer and counter from 2 buttons, with 2 lights for the on-delay and pulse timers and the tag monitor for the rest. Both work on a Brain, and the scan rate stays at 50 per second (reported by the user, 2026-12-19).
- [x] Check timing and counting on hardware with the Timer and counter test (2026-12-19): timers reach their presets, counters count and reset, restart and Test fault return them to rest, and the scan rate stays at 50 per second. With 200 timers and 50 counters, the scan rate also stays at 50 per second.
- [x] Let motor speed, servo positions, and Smart Motor targets come from integer tags, as "fixed or from tag" settings (2026-12-19). Each setting has the Inspector's # or tag switch, listing only integer tags. Decided 2026-12-19: the Brain reads the tags once per scan, from the committed values, when it updates the outputs; a speed is clamped to −100…100, and a negative one reverses the motor's chosen direction; a servo position is clamped to 0–100; a target is in degrees, unclamped. A position move starts again when its target or speed changes while its tag stays ON. An integer tag needs no coil: its start value sets the device until a rung changes it. The Brain application is version 6 and lists `NUMBER_TAG`. Example: **Speed steps** (Motors).
- [ ] Check speed, target, and servo position from integer tags on hardware, as listed in the [hardware checklist](hardware-acceptance.md).

### 4. Sensors

Add and bench-test one group at a time:

- [x] 3-wire analog: potentiometer, light sensor, and line tracker, 0–100% (2026-12-19). Decided 2026-12-19: an analog sensor is an integer input tag, the Analog input type in the tag list, with no start value; the controller samples it with the buttons at the start of each scan and limits it to 0–100. `=` and `≠` on a reading are compile errors, and nothing may store into it. It can set a motor speed, target, or servo position. The Brain application is version 7 and lists `ANALOG_INPUT`. Examples: **Fan above a setting** and **Speed knob** (Sensors), and **Analog sensor test** (Hardware checks).
- [x] Check the analog sensors on hardware, as listed in the [hardware checklist](hardware-acceptance.md). **Fan above a setting**, **Speed knob**, and the potentiometer, light sensor, and line tracker in **Analog sensor test** work on a Brain (reported by the user, 2026-12-19). The light sensor and line tracker directions, how much a reading wavers, and what an unplugged sensor reads are not yet recorded.
- [x] Smart Motor position (degrees) and speed (rpm) (2026-12-19). Decided 2026-12-19: each is an analog input, chosen as **Smart motor position** or **Smart motor speed**. It reads from a Smart Motor tag, or from the Smart Port of a motor the program only reads, such as one turned by hand. A reading shares its port with the motor's tags and other readings, and an unplugged motor is a fault. Like the 3-wire sensors, `=` and `≠` on a reading are compile errors. The Brain application is version 9 and lists `MOTOR_FEEDBACK`. Example: **Motor feedback test** (Hardware checks).
- [x] Check motor position and speed on hardware, as listed in the [hardware checklist](hardware-acceptance.md). **Motor feedback test** passes on a Brain; at 50% the speed reads 100 ± about 5 rpm (reported by the user, 2026-12-19).
- [x] A coil that zeroes a Smart Motor's position while the program runs (2026-12-19). Decided 2026-12-19: an output tag set up as **Zero motor position** names a Smart Motor tag or a Smart Port, as a reading does, and its coil zeroes the position each time it turns ON. A position move that is ON starts again from the new zero. The Brain application is version 10 and lists `MOTOR_ZERO`. Examples: **Quarter turns** (Motors), and a Reset button in **Motor feedback test**.
- [x] Check zeroing on hardware, as listed in the [hardware checklist](hardware-acceptance.md). Zeroing works on a Brain (reported by the user, 2026-12-19).
- [x] Distance Sensor, in millimeters, and Optical Sensor (brightness and hue) and Rotation Sensor (angle and position) (2026-12-19). Decided 2026-12-19: each reading is an analog input, chosen as **Distance sensor (mm)**, **Optical brightness**, **Optical hue**, **Rotation angle**, or **Rotation position**, on a Smart Port. Two readings of one sensor share its port, but a Smart Port holds only one device, so a sensor never shares a motor's port. The Optical Sensor's light is a setting of each reading: Off, On, or from a bit, lit while it is ON; readings of one sensor must agree. Nothing in view reads 9999 mm, so it compares as far away. An unplugged sensor is a fault. The Brain application is version 11 and lists `SMART_SENSOR`. Examples: **Stop short of a wall** (Sensors) and **Smart sensor test** (Hardware checks).
- [x] Check the Distance and Optical Sensors on hardware, as listed in the [hardware checklist](hardware-acceptance.md). Both work in **Smart sensor test** on a Brain: Distance wavers about ±3 mm, Green lights for green with the light on or off, and unplugging a sensor while running stops the program with a fault (reported by the user, 2026-12-19). Still to record: the Distance range and 9999 with nothing in view, hue for red and blue, and **Stop short of a wall**.
- [ ] Check the Rotation Sensor on hardware, as listed in the [hardware checklist](hardware-acceptance.md). No Rotation Sensor was available on 2026-12-19.
- [x] Add an example: an analog reading above a threshold turns on an output, such as a heater or fan (from the retired MakersDeck samples). **Fan above a setting** turns a fan on above 60% and off below 40%, so a wavering reading does not switch it on and off (2026-12-19).

### 5. Classroom readiness

- [x] Show the ladder as Structured Text (2026-12-24). **View structured text** in the program menu opens a dialog with the program as IEC 61131-3 text, to read or copy; it cannot be edited, and nothing runs it. It is written from the project in the compiler's order (`web/src/compiler/structuredText.ts`), so it is offered once the ladder has no errors. A rung that drives several coils works its condition out once into a variable such as `rung6`, and each edge contact has its own `R_TRIG` or `F_TRIG`. Tag names become identifiers, with the original in a comment where it differs. An information button by the title says what Structured Text is. Below the text, the dialog lists where this program differs from a standard PLC: edges at the start, times as whole milliseconds, counts that go on past the preset or below 0, presets below 0, `RES`, `SCALE`, setting a counter's count, and math that stops at the limits.
- [ ] Finish keyboard operation, accessible names, and narrow-screen layout.
- [ ] Add instruction help, example programs, and student instructions. Motor latch, Rung order test, Find the fault, Set and reset latch, Push on, push off, and Edge test exist. Each phase adds examples for its new elements. **Load example** opens an Examples dialog that groups them, with a Section picker to show one group, and shows what each needs (buttons, LEDs, motors), counted from its tags.
- [ ] Complete the [hardware acceptance checklist](hardware-acceptance.md), extended for the new features.

## Proposed defaults

These were not discussed individually and can be changed during review.

- Two ordinary coils writing the same tag is an error. Set and reset coils may share a tag.
- Forward and reverse both on stops the motor.
- When the Distance Sensor sees no object, it reads 9999 mm, so it compares as far away (decided 2026-12-19, in place of every compare being false, which would stop **Stop short of a wall** with nothing in view).
- An unplugged Smart Port sensor stops the program, matching the current Smart Motor behavior.
- Analog readings support `>`, `>=`, `<`, and `<=`, but not "equals", because readings fluctuate.
- Timers, counters, latches, and integer tags reset when the program starts.
- Integer results that go past the 32-bit range stop at the largest or smallest value instead of wrapping around.
- DIV or MOD by zero, or SCALE over an input range with both ends equal, stops the program like other faults: outputs go to their safe state, and the rung is named in the diagnostics.
- A speed or position from a tag that is out of range for the device is limited to the nearest allowed value, such as 100% speed.

## Testing

- **C++:** native tests for every instruction, including limits, reset, startup, and failure behavior.
- **Compiler to runtime:** run editor-generated programs through the production C++ loader and interpreter.
- **Browser:** Playwright tests for drawing, undo, diagnostics, saving, opening, packaging, and reloading a project.
- **Hardware:** record results separately. Passing desktop tests does not establish Brain behavior.

## Risks

- **Load speed:** reading a slot pulls the whole binary in requests of at most 128 bytes. Measured on hardware: through a Controller, an upload and a download take about 3 seconds (2026-12-17); over direct USB, a download is slower than an upload, which is sent compressed, but acceptable (2026-12-19). Revisit only if programs grow much larger.
- **Unchecked transfers:** direct USB upload and download, and the detailed latch sequence (Start and Stop together, held over repeated scans), pass on hardware (2026-12-17 to 2026-12-19). Through a Controller, two uploads in a row, download, Disconnect, unplugging, a Brain turned off, and delete are still to check (#13).
- **Brain rebuilds:** each runtime change requires rebuilding the web binary template with the official VEX SDK.
- **Resource limits:** numeric state and the new instructions need memory and scan-time checks on the Brain.

## Future work

- **Slot management:** the Brain panel lists, uploads to, opens, deletes, and upgrades slots (phase 2a). Renaming, moving or copying a program between slots, and backing a slot up to a file are not planned; decided 2026-12-19 that they are unlikely to be needed.

1. **Live view:** highlight powered rungs and show timer, counter, and sensor values while the program runs on the Brain. This needs a serial protocol in the Brain application and testing over direct USB and a linked Controller. Stable element IDs and the interpreter's read-only state inspection are the groundwork.
2. **Browser simulation:** compile the same C++ interpreter to WebAssembly so students can toggle inputs without a Brain.
3. **Further instructions:** decimal numbers. Absolute value, limit, and scale exist as the ABS, LIMIT, and SCALE math coils.
