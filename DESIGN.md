# VEX PLC design

Status: the browser ladder editor, the portable C++ interpreter and loader, and the VEX adapter and controller are implemented and tested on desktop. The Brain application compiles with the official SDK. Hardware results are recorded in [physical acceptance](docs/hardware-acceptance.md). The [ladder editor plan](docs/ladder-editor-plan.md) holds the editor's decisions, phases, and progress.

> **Scope update, 2026-12-17.** The MakersDeck converter page and IR v1 were removed; the editor covers what they did. Only editor programs (IR v2) run on the Brain.

## Deliverable

A static website deployed with GitHub Pages. Students draw ladder rungs, give each element a tag, choose a device and port for each input and output, and upload to a VEX V5 Brain over USB from Chrome or Edge. They can also export a V5 binary file, and load the same diagram back from a Brain slot or a binary. All processing happens in the browser. No server, account, or upload service is required.

The Brain application is built once with the official VEX SDK. The page packages each program with that prebuilt application, so students never recompile it. Browser emulation, WebAssembly, and plant simulation are future work.

## Repository structure

The compiler emits a versioned intermediate representation (IR) that the C++ runtime loads.

```text
web/
  src/
    compiler/         # Ladder project compiler and hardware binding
    ir/               # IR types and strict file checks
    hardware/         # Binding types and device/port validation
    editor/           # Ladder editor UI, edits, undo, print, and browser draft
    third_party/      # Adapted open-source editing code, with its license
    project/          # Ladder project types, Open validation, and Save
    packaging/        # V5 binary slot layout, compression, and file saving
    transfer/         # Web Serial upload and slot reading
    components/       # Hardware setup, Brain upload, and slot download
  tests/              # Vitest unit tests
  integration/        # Contract tests against the native C++ runtime
  e2e/                # Playwright browser workflow and deployment-path tests
runtime/
  include/            # Portable program, interpreter, and loader interfaces
  src/                # IR loading/validation and scan execution; no VEX dependencies
  tests/              # Native tests with injected inputs and timestamps
vex/
  src/                # Brain entry point, controller, adapter, and SDK driver
  include/
  README.md           # VEX build, installation, wiring, and upload instructions
docs/
  ir-v2.md            # The program format the Brain runs
  project-format.md   # Editable ladder project and slot storage
  ladder-editor-plan.md
  hardware-acceptance.md
  deployment.md
.github/workflows/    # Checks, CodeQL, and Pages deployment
```

Use TypeScript, React, and Vite, with Vitest for compiler, project, and mapping tests and Playwright for browser tests. Use CMake for native C++ tests, and the official VEX toolchain for the Brain application. The project format and compiler have no React or browser dependencies. GitHub Actions runs native and web tests, builds the website, and runs Playwright against the served production build before deploying `web/dist` with the official Pages artifact workflow. Vite's base path supports both project Pages and custom-domain deployments. The site is a single page and needs no server-side route fallback.

### VEX development tooling

Use the official VEX C++ SDK and toolchain, installed separately. Root npm scripts wrap the hardware build (`build:vex`) and the native checks (`test:runtime`); the SDK and compiler are not npm dependencies or browser assets. `vex/README.md` documents installation, tested versions, and path configuration; do not commit machine-specific absolute paths. The build wrapper reports missing prerequisites clearly.

The official V5 make environment and rules live under `vex/`, with the portable runtime and the adapter and controller sources. The wrapper passes the project name as `P`, the SDK directory as `T`, and the compiler through PATH. `npm run build:vex -- --web-template` regenerates the binary template the page packages programs into; regenerate it whenever the runtime changes.

Keep the hardware build separate from GitHub Pages deployment. Native tests alone do not show that the Brain application compiles.

## Intermediate representation

The program contains versioned, runtime-independent logic plus separately identified hardware bindings. [IR v2](docs/ir-v2.md) defines the envelope, instructions, scan, device settings, limits, and loader checks. The editor's [project format](docs/project-format.md) holds what students save, and the Brain slot stores the project beside the program so the diagram can be loaded back.

## Execution semantics

Each scan copies the physical inputs, which stay fixed for the scan. Rungs run top to bottom, and later rungs see values written by earlier rungs in the same scan. All values commit together after the last rung, and only then do the physical outputs change. Every output and internal bit starts false. Each output or internal tag has exactly one ordinary coil (`WRITE`), or any number of set and reset coils (`SET`/`RESET`), never both. When several set and reset coils fire in one scan, the last to run wins. Edge contacts pulse for one scan and never on the first scan.

The motor latch, `(Start OR Motor) AND NOT Stop`, therefore keeps running after Start is released, and Stop wins when both are pressed.

The runtime loads and validates the whole program once before enabling outputs, uses fixed resource limits, and stops actuators on loading or execution failure. The controller reads inputs, runs a scan, writes outputs, updates diagnostics, and schedules the next scan without blocking inside the interpreter. Missing programs, invalid bindings, or unavailable devices prevent running and produce diagnostics. A software stop is not a substitute for a physical safety-rated emergency stop.

## Boundaries that preserve future emulation

- The interpreter accepts a validated program, an input snapshot, and an explicit monotonic timestamp. It returns committed values and diagnostics. It does not read clocks, sleep, open files, or call VEX APIs.
- Program parsing and validation are separate from scan execution. The controller owns program storage and scheduling; native tests provide program bytes and timestamps directly.
- Hardware bindings are interpreted by the adapter, not by the instructions. Simulated I/O can later supply the same tag values without VEX SDK objects.
- The core provides reset and read-only inspection of tag values, scan status, and source-linked faults. They support hardware diagnostics now and emulator controls later.
- The core uses standard portable C++ compatible with the VEX compiler, bounded storage, and explicit error results; no OS services, browser APIs, or threads.
- The IR is versioned and its contract is tested across TypeScript and C++. Future browser execution must load the same program and use the same C++ core, not a second PLC implementation.

## Compiler and hardware validation

The ladder compiler resolves connectivity from the rung structure, never from drawing coordinates, and keeps element IDs in diagnostics. It reports unfinished work, such as blank tags, empty branches, contacts with no coil, and missing ports, next to the affected element, and export stays disabled until they are fixed. It refuses anything over the IR limits instead of truncating.

Hardware bindings are explicit. The page checks device and tag compatibility, supported ports, shared ports, and motor and servo settings. Digital inputs, digital outputs, VEX LEDs, MC29 motors, and servos share three-wire ports A–H. Smart Motors and the Distance, Optical, and Rotation Sensors use Smart Ports 1–21, one device per port. Both motor types use a speed of 0–100% and a direction: forward, reverse, or from a tag that means reverse while ON. Two motor tags may share a port as a forward/reverse pair; both ON stops the motor. A Smart Motor in run mode may also take its stop mode from a tag: brake while ON, coast while OFF. Smart Motors also support absolute target positions in degrees and coast, brake, or hold stops. Servos use separate ON and OFF positions, each 0–100%. Every physical tag needs an explicit device and port.

The Brain application runs the program stored in its own binary. While it runs, the Brain screen shows every tag by name, grouped by role, white on black when OFF and black on white when ON, with large values shortened and a tapped tag's exact value in the header; a **Test fault** button, held for two seconds, stops the program through the fault path. The controller stops and releases the previous configuration before loading, bounds its reads, and latches file, configuration, I/O, clock, and scan faults until restart. Faults coast motors to a stop, drive digital outputs low, turn LEDs off, and stop servo pulses. Digital inputs follow normally open switch semantics, and Smart Motors assume 18:1 cartridges. These choices and their physical checks are in `vex/README.md` and `docs/hardware-acceptance.md`.

## Test strategy

The motor latch is the first acceptance test: OFF, Start ON, release stays ON, Stop OFF, release stays OFF, Start ON. Also check simultaneous Start and Stop (Stop wins), startup state, rung order, and repeated scans.

- **Native C++:** every instruction, limits, reset, startup, loader refusals, faults, and controller behavior with injected devices.
- **Unit (Vitest):** the ladder compiler, project files, editing operations, hardware validation, and slot packaging.
- **Contract:** editor-generated programs and browser-downloaded files go unchanged through the production C++ loader and interpreter. Only scan inputs use a test transport.
- **Browser (Playwright):** drawing, keyboard use, diagnostics, setup, disabled export, saving and opening, binary export and import, Brain transfer with a simulated Brain, printing, and a narrow screen. Tests run against the production build under the GitHub Pages project subpath in CI, and at the custom domain's root before deployment, and keep traces and screenshots on failure.
- **Hardware:** repeat the acceptance sequences on a Brain with physical buttons, LEDs, and motors, and check that invalid programs and faults leave outputs safe. Record results separately; passing desktop tests does not establish hardware behavior.

## Future work

- **Browser PLC emulator:** compile the C++ core to WebAssembly with a browser I/O adapter, shipped with the static site. Add run, pause, reset, single-scan stepping, input controls, output indicators, and tag monitoring. Verify the same programs in native and WebAssembly builds.
- **Time control:** use the explicit timestamp interface for deterministic stepping and faster-than-real-time simulation. Browser timing is not hardware timing.
- **Plant and device simulation:** sensor controls and simple conveyor or motor models, kept separate from PLC execution.
- **Live view and Brain diagnostics:** see the ladder editor plan.

Emulation must be an additional build target that uses the same core, not a replacement for the hardware runtime.
