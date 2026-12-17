# MakersDeck → VEX PLC: hardware-first MVP plan

> **Scope update, 2026-12-17.** The project now includes a browser ladder editor, which is the main page; the converter is at `makersdeck/`. The [ladder editor plan](docs/ladder-editor-plan.md) holds its decisions and progress. This document still describes the MakersDeck converter, the Brain application, and the boundaries both share. Where it says programs read the previous scan, that applies to IR v1 from MakersDeck. Editor programs use [IR v2](docs/ir-v2.md), which runs rungs in order.

Status: converter, portable Boolean interpreter, and production IR JSON loader are implemented and tested on desktop; VEX adapter/controller integration compiles with the official SDK; physical acceptance is next. See `README.md` for implemented behavior and remaining milestones.

The student target is shifting to USB deployment with no SD card. The first bench build embeds the motor-latch JSON in the Brain application and uses the official VS Code upload flow. The static converter packages and downloads a V5 binary. The converter also offers Web Serial upload to a direct Brain or linked Controller. Both browser transfer routes still need physical acceptance. The existing SD path remains available for development.

## Deliverable

A static website deployed with GitHub Pages. Students import MakersDeck JSON, inspect validation results and a logic preview, configure VEX hardware bindings, and download a compiled program. The current converter exports JSON, and the USB workflow packages that JSON with the Brain application. All processing happens in the browser. No server, account, or upload service is required.

The MVP includes the portable C++ interpreter, VEX V5 hardware adapter and controller, and static converter. Success means students can run exported ladder programs on the Brain without recompiling the VEX application. The website previews compiled logic but does not execute it in the MVP.

The first release supports Ladder rail, NO, NC, COIL, series connections, and parallel branches. Unsupported blocks and FBD programs produce explicit diagnostics. TON, CTU, and FBD follow once reference exports and their semantics have been verified. Browser emulation and WebAssembly are future work.

## Repository structure

The compiler emits a versioned intermediate representation (IR) consumed by the C++ runtime.

```text
web/
  src/
    compiler/         # MakersDeck and ladder project compilers
    ir/               # Versioned types and independent IR validator
    hardware/         # Binding types and supported device/port validation
    editor/           # Ladder editor UI, edits, undo, and browser draft
    third_party/      # Adapted open-source editing code, with its license
    project/          # Ladder project types, Open validation, and Save
    packaging/        # V5 binary slot layout, compression, and file saving
    transfer/         # Web Serial upload and slot reading
    components/       # Import, diagnostics, preview, mapping, export
    App.tsx
  tests/
    fixtures/         # Clearly labeled synthetic examples; real exports when supplied
    compiler.test.ts
    hardware.test.ts
  e2e/                # Playwright browser workflow and deployment-path tests
  playwright.config.ts
runtime/
  include/            # Portable program, interpreter, diagnostic interfaces
  src/                # IR loading/validation and scan execution; no VEX dependencies
  tests/              # Native test harness with injected inputs and timestamps
  CMakeLists.txt
vex/
  src/
    VEXHardware.cpp   # Physical I/O and safe output handling
    PLCController.cpp # SD loading, initialization, scheduling, diagnostics
  include/
  README.md           # VEX build, installation, wiring, and SD instructions
docs/
  ir-v1.md            # MakersDeck programs; envelope, bindings, and limits
  ir-v2.md            # Ladder editor programs; ordered scan
  project-format.md   # Editable ladder project and slot storage
  ladder-editor-plan.md
.github/workflows/
  pages.yml
```

Use TypeScript, React, and Vite, with Vitest for compiler and mapping tests and Playwright for browser end-to-end tests. Use CMake for native C++ interpreter tests, and the VEX toolchain for the Brain application. The compiler has no React or browser dependencies. GitHub Actions runs native and web unit tests, builds the production website, and runs Playwright against the served production build before deploying `web/dist` using the official Pages artifact workflow. Configure Vite's base path for both project Pages and custom-domain/root deployments. A single-page interface needs no server-side route fallback.

### VEX development tooling

Use the official VEX C++ SDK and toolchain, installed separately through the VEX VS Code setup. Add root npm scripts such as `build:vex` to wrap the hardware build commands, and `test:runtime` to run the native C++ checks. The npm scripts provide a common entry point; the SDK/compiler are not npm dependencies or browser assets. Document installation, tested SDK/toolchain versions, and portable path configuration in `vex/README.md`; do not commit machine-specific absolute paths. Build wrappers should report missing prerequisites clearly. Community CLI packages are not required for the MVP.

The official V5 make environment/rules are integrated under `vex/`, with the portable runtime and adapter/controller sources. The wrapper passes a project name as `P`, the SDK directory as `T`, and the compiler through PATH. The macOS arm64 hardware target compiles and links; see `vex/README.md` for tested versions and the legacy standard-library compatibility flags.

Keep the hardware build separate from GitHub Pages deployment. Add a VEX compile check in CI once the official toolchain's installation and runner compatibility have been verified; native tests alone do not verify that the Brain application compiles. The converter packages updated PLC logic with a prebuilt Brain application. Students can transfer the downloaded binary with the official USB utility.

## Intermediate representation

The download contains a versioned, runtime-independent program plus separately identified hardware bindings. MakersDeck topology and plant simulation data are not needed by the runtime.

```json
{
  "format": "vex-plc",
  "version": 1,
  "name": "motorLatch",
  "scanIntervalMs": 20,
  "tags": [
    { "name": "I0", "type": "bool", "role": "input" },
    { "name": "I1", "type": "bool", "role": "input" },
    { "name": "Q0", "type": "bool", "role": "output", "initial": false }
  ],
  "networks": [
    {
      "sourceNodeId": 6,
      "evaluate": [
        ["READ", "I0"],
        ["READ", "Q0"],
        ["OR"],
        ["READ", "I1"],
        ["NOT"],
        ["AND"]
      ],
      "instructionSourceNodeIds": [2, 3, 6, 4, 4, 6],
      "write": "Q0"
    }
  ],
  "hardware": {
    "I0": { "device": "digitalInput", "port": "A" },
    "I1": { "device": "digitalInput", "port": "B" },
    "Q0": { "device": "motor", "port": 1, "velocityPct": 50, "mode": "run", "direction": "forward", "stopMode": "coast" }
  }
}
```

These source IDs illustrate the proposed diagnostic format, not an examined export. Add `CONST` with a Boolean operand for powered rail expressions. Version 1 initially permits only Boolean operations; numeric and stateful instruction contracts need a reviewed extension before use.

## Execution semantics

Each scan snapshots physical inputs and the previous committed output/internal state. Every READ uses this snapshot, including holding contacts. Networks evaluate into a separate next-state buffer; outputs commit together only after all networks succeed. Every assigned output starts false at startup. Reject multiple writers to one tag rather than choosing a winner by position or array order.

This explicitly defines motor latch behavior as `(I0 OR previous Q0) AND NOT I1`. It does not claim to reproduce unverified MakersDeck same-scan behavior. Document this execution model in the converter. Cross-network reads also use previous state; changes propagate on the next scan.

The MVP runtime loads and validates the complete program once before enabling outputs, uses fixed resource limits, and stops actuators on loading or execution failure. The controller reads inputs, executes a scan, writes outputs, updates diagnostics, and schedules the next scan without blocking inside the interpreter. Missing files, invalid bindings, or unavailable devices prevent running and produce diagnostics. Wall-clock timers and rising-edge counters are deferred until their input/reset and state visibility contracts are established. A software stop is not a substitute for a physical safety-rated emergency stop.

## Boundaries that preserve future emulation

- The interpreter accepts a validated program, an input snapshot, and an explicit monotonic timestamp. It returns committed outputs and diagnostics. It does not read clocks, sleep, open files, or call VEX APIs.
- Program parsing/validation is separate from scan execution. The controller owns SD access and scheduling; native tests provide program bytes and timestamps directly.
- Hardware bindings are interpreted by the adapter, not by Boolean instructions. Simulated I/O can later supply the same tag values without reconstructing VEX SDK objects.
- Define reset/initialization and read-only state inspection in the core, including tag values, scan status, and source-linked faults. These support hardware diagnostics now and emulator controls later.
- Keep the core compatible with the VEX compiler and standard portable C++; do not depend on OS-specific services, browser APIs, or runtime threads. Use bounded storage and explicit error results.
- Version the IR and test its contract across TypeScript and C++. Future browser execution must consume the same program and use the same C++ core rather than introduce a second PLC implementation.

These boundaries are MVP requirements. WebAssembly bindings, browser execution, and simulated plant behavior are not implemented until needed.

## Compiler validation

Parse the `plc.v1` envelope and supported language/version. Validate IDs, tags, endpoints, terminal names, supported kinds, and reachability. Use directed wires, never positions or routing geometry. Rails supply true; incoming powered branches combine with OR; NO contacts AND with the tag; NC contacts AND with its inverse. Compile coils from their incoming expression.

Reject structural cycles, dangling wires, invalid terminal connections, ambiguous rails, disconnected logic, unsupported blocks, and duplicate output writers. A holding contact reading Q0 is a state read, not a structural graph cycle. Diagnostics carry source node IDs. Canonical ordering uses node IDs and tag names, so moving nodes or reordering arrays does not change generated execution.

Validate stack operand types, underflow, and exactly one Boolean result per network. Proposed initial limits: 1 MiB imported JSON, 512 nodes, 2,048 wires, 256 tags, 256 networks, 8,192 emitted instructions, and stack depth 128. Fail explicitly when expansion exceeds limits; no silent truncation. These are bounded defaults to validate against the eventual Brain runtime.

Program and tag names are limited to 128 UTF-8 bytes before expansion. Final pretty-printed downloads, including bindings, must fit within 1 MiB. The loader rejects duplicate keys and unknown schema fields, bounds parser construction, and accepts integral scan intervals of 20–1000 ms (compiler default 20 ms). See `docs/ir-v1.md` for exact parser limits. These configuration bounds and memory use require Brain validation.

Hardware bindings are explicit. Check device/tag compatibility, supported ports, duplicate resource use, and motor velocity bounds. Digital inputs, digital outputs, VEX LEDs, MC29 motors, and servos share exclusive three-wire ports A–H. Smart Motors use Smart Ports 1–21. Both motor types use velocity percentages 0–100 and run direction. Smart Motors also support absolute target positions in degrees and coast/brake/hold stop behavior. Servos use separate Boolean ON/OFF positions, each 0–100%. Output device type and all physical ports require an explicit choice. Position mode requires an explicit target, and servo mode requires both positions. Export requires complete valid bindings for physical I/O. Optional plant bindings can suggest device types, but cannot set motor speeds or physical safety behavior. See `docs/ir-v1.md` for motion command semantics.

The default Brain application loads an embedded latch fixture at startup. The optional SD build loads `program.vex-plc.json` from SD root. The controller stops/releases the previous configuration before loading, checks bounded reads, and latches file/configuration/I/O/clock/scan faults until restart. It scans once when due without catch-up bursts. Fault commands stop motors with coast, drive digital outputs low, turn LEDs off, and disable servo PWM; ordinary servo OFF remains a position command. SDK servo construction is deferred until the first successful scan. Digital inputs currently follow normally-open switch/pressed semantics; Smart Motors assume 18:1 cartridges. These choices and the physical acceptance gates are documented in `vex/README.md` and `docs/hardware-acceptance.md`.

## Page experience

1. Initially show only Import. Import a file or load a clearly labeled motor-latch example. After a successful import, collapse its controls into the program overview in one left-hand card and reveal hardware assignment; allow reopening with Change program. Show program name, supported language, tag inventory, logic preview, and source-linked diagnostics as implemented. Failed imports keep the import controls visible and hide later steps.
2. Configure hardware mappings in the middle workspace, with responsive tiles for each tag and validation next to each field. Tiles grow independently for device-specific settings. Stack the layout on small screens. Show signal names, device selection, port, and motor velocity. Preserve assignments when reopening Import; clear them when importing/replacing a program.
3. Reveal the Download button below the program overview within the left-hand card when the imported Boolean graph compiles and all hardware assignments are valid. Keep the two-column layout stable when it appears. Download a V5 binary with the current hardware settings or export the compiled JSON. Invalid settings, reimports, and compilation errors hide Download. Show SD-card, wiring, and Brain application instructions as hardware integration becomes available.

Do not offer export while errors or missing mappings remain. Handle malformed files and oversized input without losing the page. Keep file processing local and provide keyboard-accessible controls and responsive layouts.

## Test strategy

The first acceptance test checks OFF → Start ON → release held ON → Stop OFF → release stays OFF → Start ON. Also check simultaneous Start/Stop (Stop wins), startup initialization, and repeated scans.

Compiler tests cover serial AND, parallel OR, NC inversion, shared branches, array/coordinate independence, and each graph rejection. IR tests cover unknown opcodes, undeclared tags, type/stack errors, duplicate writers, and resource limits. Hardware tests cover incompatible bindings, port conflicts, and invalid velocities.

Integration tests compile the real motor latch fixture in TypeScript and pass unchanged JSON bytes through the production C++ loader and interpreter for every supported hardware configuration. Browser tests also pass actual downloaded run/position JSON files through that path. The production loader resolves names and validates instructions and bindings; only scan inputs use a test transport. The native harness supplies inputs and timestamps; it is test infrastructure, not a separate emulator product. Synthetic fixtures must remain labeled as such. Check production assets under a GitHub project subpath before deployment.

Playwright tests exercise the production converter in a browser: import the latch fixture, inspect its logic/tag preview, configure valid hardware mappings, download the program, and validate the downloaded JSON. Also cover malformed and unsupported imports, visible source-linked diagnostics, mapping errors and disabled export, recovery by importing a valid file, and the built-in example. Feed the browser-downloaded program to the native C++ harness to verify its latch behavior.

Configure Playwright's `webServer` to serve the production build and test a GitHub Pages project subpath, including asset loading and downloads. Start with Chromium in CI; include keyboard interaction and a narrow viewport check for the main workflow. Retain traces and screenshots on failures. Browser tests verify converter behavior; physical VEX acceptance remains separate. Future emulator controls will receive Playwright coverage when implemented.

On the Brain, repeat the acceptance sequence using two physical buttons and a motor. Verify missing/malformed programs and invalid hardware configuration leave the motor stopped. Change the program on SD and restart to verify behavior changes without recompiling the VEX application. Hardware acceptance remains required even when native tests pass.

## Implementation order

Foundation checklist:

- [x] Establish npm workspace, locked dependencies, web shell, and intake tests.
- [x] Add portable in-memory Boolean core and native latch/validation tests.
- [x] Configure Playwright, CI, and manual GitHub Pages deployment.
- [x] Add tag hardware assignments, LED/MC29/servo/Smart Motor settings, and port/motion-setting validation in the browser.
- [x] Implement IR JSON loader and full compiler/runtime contract tests.
- [x] Integrate and build the official VEX project, adapter, and controller.
- [ ] Complete physical latch and safe-failure acceptance.
- [x] Implement Boolean graph compilation, hardware mappings, and downloadable programs.
- [x] Check compiled and browser-downloaded JSON with the production C++ loader and core, including latch scans and hardware configuration validation.
- [x] Verify the production JSON loader with native boundary/failure tests and browser-downloaded files.
- [ ] Publish the converter after hardware acceptance.

1. Specify IR v1 and implement the minimal portable C++ interpreter. Validate the latch, scan semantics, and failure cases with native tests.
2. Integrate VEX hardware, SD loading, safe output handling, and the controller. Prove the hand-authored latch program on the Brain.
3. Implement the TypeScript ladder compiler and static converter. Test generated programs against the C++ core and add Playwright coverage for the browser import/mapping/download workflow.
4. Prepare GitHub Pages deployment and complete the student workflow from a real MakersDeck export through SD transfer to physical motor operation.

## Future work

- **Browser PLC emulator:** compile the existing C++ core to WebAssembly, add a browser I/O adapter, and ship the generated assets with the static GitHub Pages site. No backend is needed. Add run/pause/reset, single-scan stepping, digital input controls, output indicators, and tag/source-node monitoring. Verify the same fixtures in native and WebAssembly builds.
- **Time control:** use the existing explicit timestamp interface for deterministic stepping and accelerated simulation. Browser scheduling drives virtual time and must not be treated as hardware timing verification.
- **Plant/device simulation:** add analog sensor controls and educational conveyor/tank or motor models separately from PLC execution. Document their fidelity and verify actual device behavior on VEX hardware.
- **TON, CTU, and FBD:** establish compatibility semantics from actual MakersDeck examples, extend the typed IR, and add shared-core tests before compiler support. Include numeric tags and threshold hysteresis when specified.
- **Brain diagnostics:** expand touchscreen status, I/O monitoring, and controlled reload using the core inspection and reset interfaces.

Emulation should be an additional build target and UI using the established core. It must not become a prerequisite for the hardware MVP or require replacing its interpreter.

## Review decisions

Confirm the initial supported block set, previous-scan snapshot semantics, and combined program/hardware download contract. Implement in the hardware-first order above. Publishing requires an identified GitHub repository and Pages configuration. Record physical acceptance results separately from automated test results.
