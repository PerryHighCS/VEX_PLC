# Ladder editor plan

Status: approved 2026-12-17. Phase 1 is built and passes desktop tests; its Brain checks are still open. See [IR v2](ir-v2.md) and the [project format](project-format.md) for the contracts.

## Goal

Students draw ladder rungs in the browser, map tags to ports, and upload to a VEX V5 Brain. They can later load the same diagram back from the Brain. The editor becomes the main page, and the current MakersDeck import moves to a secondary page with its behavior unchanged.

The delivery path stays the same: the page bundles the program with the precompiled C++ interpreter and transfers it over Web Serial. The site remains static, with no server or accounts.

## Decisions

| Area | Decision |
| --- | --- |
| Editor base | Our own rung model, with editing and drawing code adapted from Open Industry Project |
| Instructions | NO/NC contacts, coils, internal bits, set/reset coils, rising/falling edge contacts, TON, TOF, TP, CTU, CTD, and compares |
| Style | IEC 61131-3 behavior with friendly names, such as "On-delay timer" |
| Scan order | Top to bottom; later rungs see new values in the same scan |
| Numbers | Compares on timers, counters, and analog sensors. No integer tags or math in the first release |
| Sensors | 3-wire analog, Distance, Smart Motor position/speed, Optical, and Rotation |
| LEDs | VEX 3-wire LEDs are their own output type, available from phase 1 |
| Motors | One motor can be driven by separate forward and reverse tags |
| Load from Brain | Restores the exact diagram. Older slots open with hardware settings only, as today |
| Saving | One autosaved draft in the browser, plus explicit Save and Open for project files |
| MakersDeck | Separate page; no conversion into the editor |
| Testing programs | On the Brain only at first. Live view is future work |
| Delivery | Thin end-to-end slice first, then one instruction group at a time |

## Editor starting point

No drop-in ladder component was found. The base is [Open Industry Project](https://github.com/Open-Industry-Project/Open-Industry-Project) (MIT, React 19), reviewed at commit `ef32eec1419438179186339dbce8854528c7a867`.

- **Reuse nearly as-is:** `src/plc/ladder/ladderEdit.ts` (387 lines). It inserts, moves, branches, deletes, and reorders rung elements. It has no imports and is generic over the instruction type.
- **Adapt:** rung drawing, selection, and drag handling from `src/editor/components/plc/`. The main view, `LadderView.tsx`, is about 1,800 lines and imports app-specific modules that need to be removed.
- **Leave behind:** its Structured Text parser and PLC engine. The C++ interpreter remains the only execution engine.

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
2. Evaluate rungs top to bottom. Each write is visible to later rungs immediately.
3. Update physical outputs together after every rung succeeds.

IR v1 programs keep previous-scan behavior, so MakersDeck programs run as they do now. One Brain binary supports both versions. Timers use the timestamp supplied to each scan; the interpreter still does not read a clock or access hardware.

### Brain storage and loading

Store the project beside the compiled program within the existing 1 MiB slot area, using a new payload marker and a length for each part. The combined size must fit the area. The Brain reads only the compiled program and ignores the project. The page reads the project back and opens it in the editor, and continues to accept slots in the current format.

### Pages

The editor is the main page. MakersDeck import, mapping, and upload move to a second static page that works under the GitHub Pages project subpath. Hardware mapping, packaging, and serial transfer code is shared.

### VEX LED outputs

VEX 3-wire LEDs light when the port is driven low. In SDK `V5_20240802_15_00_00`, `vex::led::on()` sets the output low and `off()` sets it high. The current "LED / digital output" option uses `vex::digital_out` and drives high for ON, so a VEX LED is expected to be dark when its tag is ON, and lit when the tag is OFF or the program faults. This comes from inspecting the SDK library and still needs a bench check.

Add a separate `led` device on ports A–H:

- Tag ON lights the LED. Tag OFF, stop, and fault turn it off, which means driving the port high.
- Initialize it to off. The LED may flash briefly while the port is configured; check this on hardware.
- Rename the existing option to "Digital output". It keeps its meaning: ON is high; OFF and fault are low.
- Support `led` in both IR versions and on both pages. Programs already mapped as "LED / digital output" keep their behavior until the student selects LED.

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
- [x] Move MakersDeck to its own page with its tests intact.
- [x] Rebuild the Brain binary.
- [ ] On hardware, check the latch sequence, rung order, LED fault behavior, and an upload/load round trip. LED on/off works, with a brief flash on at program start (2026-12-17).

### 2. Latches, edges, and reversible motors

- [ ] Add set/reset coils and rising/falling edge contacts.
- [ ] Add forward/reverse motor mapping for Smart Motors and MC29 motors.
- [ ] Check the forward/reverse interlock on hardware.

### 3. Timers and counters

- [ ] Add numeric state, TON, TOF, TP, CTU, and CTD to IR v2 and the runtime.
- [ ] Add compares on elapsed time and count.
- [ ] Check timing and counting on hardware.

### 4. Sensors

Add and bench-test one group at a time:

- [ ] 3-wire analog: potentiometer, light sensor, and line tracker, 0–100%.
- [ ] Smart Motor position (degrees) and speed (rpm).
- [ ] Distance Sensor, in millimeters.
- [ ] Optical Sensor (brightness and hue) and Rotation Sensor (angle).

### 5. Classroom readiness

- [ ] Finish keyboard operation, accessible names, and narrow-screen layout.
- [ ] Add instruction help, example programs, and student instructions.
- [ ] Complete the [hardware acceptance checklist](hardware-acceptance.md), extended for the new features.

## Proposed defaults

These were not discussed individually and can be changed during review.

- Two ordinary coils writing the same tag is an error. Set and reset coils may share a tag.
- Forward and reverse both on stops the motor.
- When the Distance Sensor sees no object, every compare on it is false.
- An unplugged Smart Port sensor stops the program, matching the current Smart Motor behavior.
- Analog readings support `>`, `>=`, `<`, and `<=`, but not "equals", because readings fluctuate.
- Timers, counters, and latches reset when the program starts.

## Testing

- **C++:** native tests for every instruction, including limits, reset, startup, and failure behavior. Keep the v1 tests.
- **Compiler to runtime:** run editor-generated programs through the production C++ loader and interpreter.
- **Browser:** Playwright tests for drawing, undo, diagnostics, saving, opening, packaging, and reloading a project, plus the existing MakersDeck workflow.
- **Hardware:** record results separately. Passing desktop tests does not establish Brain behavior.

## Risks

- **Load speed:** reading a slot pulls the whole binary, over 1 MiB, in requests of at most 128 bytes. Measure this in phase 1 over direct USB and through a Controller. If it is slow, read only the used part of the slot.
- **Unchecked transfers:** direct USB upload, reading programs back, and the detailed latch sequence are still open on the hardware checklist. Phase 1 depends on them.
- **Brain rebuilds:** each runtime change requires rebuilding the web binary template with the official VEX SDK.
- **Resource limits:** numeric state and the new instructions need memory and scan-time checks on the Brain.

## Future work

- **LED startup flash:** try setting the port value before configuring it as an output, then check on a Brain.
- **Slot management:** extend the editor's Brain panel beyond uploading to and opening from a slot.

1. **Live view:** highlight powered rungs and show timer, counter, and sensor values while the program runs on the Brain. This needs a serial protocol in the Brain application and testing over direct USB and a linked Controller. Stable element IDs and the interpreter's read-only state inspection are the groundwork.
2. **Browser simulation:** compile the same C++ interpreter to WebAssembly so students can toggle inputs without a Brain.
3. **Further instructions:** integer tags, MOVE, and math.
