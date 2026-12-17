# Project norms

## Scope and sources of truth

- Read `DESIGN.md` before changing architecture or scope. Read relevant README files, the intermediate representation (IR) specifications, `docs/ir-v1.md` and `docs/ir-v2.md`, and `docs/ladder-editor-plan.md` for editor work.
- Prioritize the browser ladder editor, following `docs/ladder-editor-plan.md`, on top of the portable C++ interpreter, VEX adapter/controller, and static GitHub Pages site. Keep the MakersDeck converter working. Browser emulation, WebAssembly, and plant simulation are future work.
- Use TypeScript for the web application/compiler and C++ for the interpreter and VEX integration. Do not introduce a second PLC execution engine in TypeScript.
- Keep changes focused, incremental, and reviewable. Preserve documented behavior unless the task calls for a change.

## Architecture and execution contracts

- Keep MakersDeck parsing, graph traversal, and compilation, and the ladder project format and its compiler, in TypeScript, independent of React and browser APIs.
- Keep the C++ interpreter independent of MakersDeck and VEX. Separate program loading/validation from scan execution.
- The controller owns SD access, physical I/O, and scan scheduling. The core accepts input snapshots and explicit monotonic timestamps; it must not sleep, access hardware, or read files during scans.
- Preserve a hardware adapter boundary, predictable reset behavior, and read-only state/diagnostic inspection so a future emulator can reuse the core.
- Use a versioned IR shared by the compiler and runtime. Document scan visibility, initialization, execution order, and failure behavior. IR v1 (MakersDeck) reads previous-scan snapshots. IR v2 (ladder editor) runs rungs in order, and later rungs see earlier writes. Both commit outputs together after successful evaluation.
- Resolve connectivity from wires and terminals, never graphical coordinates. Preserve source node IDs in diagnostics.
- Reject unsupported blocks, malformed or ambiguous graphs, invalid mappings, unknown IR versions/opcodes, and resource-limit violations explicitly. Never silently ignore or truncate logic.
- Keep execution and storage bounded. Loading or execution failures must place actuators in the defined safe state. Do not describe software stop logic as a safety-rated emergency stop.
- Verify MakersDeck timer, counter, and FBD semantics against real examples before claiming compatibility. Keep synthetic fixtures clearly labeled and preserve original exports in `samples/`.

## Web and hardware tooling

- The site is a static GitHub Pages application. Process files locally in the browser; no backend or account service is required.
- Keep compilation and hardware mapping independent of UI components. Disable export while validation errors or required mappings remain unresolved.
- Use semantic HTML, accessible names, keyboard interaction, and native/ARIA state attributes where appropriate. Show actionable diagnostics near the affected controls.
- Use the official VEX C++ SDK/toolchain, installed separately. Provide npm wrappers such as `build:vex` and `test:runtime`; document prerequisites and tested versions.
- Do not commit machine-specific SDK paths. Keep hardware builds separate from the Pages build and deployment.
- Do not manually edit generated builds, caches, or dependencies, or commit secrets.

## Verification

- Run checks appropriate to the change using documented project scripts. Do not assume commands exist before setup; report unavailable tooling or hardware accurately.
- Use Vitest for compiler, IR, and mapping behavior; native C++ tests for scan/state behavior; and Playwright under `web/e2e/` for browser workflows.
- Cover each supported block and meaningful boundary/failure behavior. Include the motor-latch sequence, simultaneous Start/Stop, initial state, and repeated scans.
- Test TypeScript-generated IR with the native C++ interpreter. Browser-downloaded programs should also be checked with that harness.
- Run Playwright against the production build, including a GitHub Pages project subpath. Cover import, diagnostics, mappings, disabled export, download contents, recovery, keyboard use, and a narrow viewport. Retain failure traces/screenshots.
- Verify the VEX build when its toolchain is available. Native and browser tests do not establish hardware acceptance: record physical latch and safe-failure checks separately.
- For documentation-only changes, check consistency and referenced paths/commands; no application test run is required.
- Summarize checks run, results, and material verification limits. Do not claim skipped checks passed.

## Working tree and documentation

- Check branch and working-tree status when Git is available. Use a feature branch for commits; do not commit directly to `main`.
- Preserve unrelated user changes. Ask for direction only when they conflict with the requested work; otherwise continue within scope.
- Do not run destructive commands or rewrite shared history without explicit authorization.
- Update authoritative documentation when IR semantics, student workflow, setup, wiring, or deployment changes. Keep `DESIGN.md` aligned with scope decisions; record implementation contracts in `docs/` and runnable setup commands in README files.
- A change is done when the requested behavior is implemented, relevant checks are complete or their limits reported, and affected documentation is current.
