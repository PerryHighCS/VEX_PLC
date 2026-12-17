# VEX PLC

An educational PLC for the VEX V5 Brain. Students draw ladder logic in the browser, choose ports, and upload over USB without recompiling the Brain application. A second page converts MakersDeck ladder exports.

## Ladder editor

1. Add contacts, coils, and branches from the toolbar. New elements go next to the selected one, and **Add rung** puts a rung below it.
2. Give each element a tag: an input, an output, or an internal bit. The **Tag** field finds an existing tag or creates the name you type.
3. The status beside the program name says whether anything needs fixing. Point at it, or at a warning icon on a tab, to list the problems, and choose one to go to it. Pressing the status also opens its list. On the **Tags** tab, open **Set up** on each input and output and choose its device and port. A checkmark shows it is ready. A warning icon on the **Ladder** or **Tags** tab means something there still needs fixing.
4. Once nothing needs fixing, select **Upload to Brain** in the program menu (☰), pick a slot, and select **Upload to VEX**. This needs Chrome or Edge.

Rungs run top to bottom, and later rungs see new values in the same scan. **Load example › Rung order test** in the program menu shows this on a Brain with a button and two lights. Drag elements to move them, drag the dots on a branch to resize it, and drag the dots at the top or bottom of the bar beside a rung to reorder it. Buttons do the same for rungs and branches. From the keyboard, arrow keys move through the ladder, Enter edits, Delete removes (asking first for a rung with anything on it), and Ctrl+Z undoes.

Use the browser's Print command for a paper copy with the logo and program name, the whole ladder, and a list of the tags. Rungs wider than the page are shrunk to fit.

The browser keeps one draft automatically, and asks before you leave with changes that are not saved to a file. **Save** in the program menu writes a project file, and **Download from Brain** restores the diagram from a slot. **Export VEX binary** saves a file to upload to a Brain yourself, and **Import VEX binary** restores the diagram from it. The [plan](docs/ladder-editor-plan.md) lists what comes next: set/reset, edges, timers, counters, and sensors.

## Current status

The converter and Brain application are implemented; physical VEX acceptance remains pending:

- React/TypeScript/Vite converter for rail, NO, NC, COIL, series contacts, and parallel branches, with a real motor-latch example.
- Portable C++ Boolean interpreter, bounded JSON loader, and controller with native latch, snapshot, reload, scheduling, and fault tests.
- V5 device adapter and embedded motor-latch bench build. An optional SD build reads a program from the card. See [VEX setup](vex/README.md).
- Vitest, Playwright, CI, and GitHub Pages deployment on every merge to `main`.
- Versioned intermediate representation (IR) v1 export with validated hardware bindings and source node references.
- Ladder editor with contacts, coils, branches, and internal bits, a versioned [project format](docs/project-format.md), and [IR v2](docs/ir-v2.md), which runs rungs in order.

The portable C++ JSON loader is implemented and tested. The VEX application compiles and links; The standalone Controller transfer was verified on a Brain. Direct USB and browser transfers still need hardware acceptance. On the MakersDeck page at `makersdeck/`, only Import shows at first. Loading a valid ladder graph collapses the import controls and combines the file summary and program overview in one card on the left, with hardware assignments in the middle workspace. Use Change program to reopen Import; existing assignments remain until a new import starts. Small screens stack the sections. Completing valid hardware assignments reveals Download below the program overview within the left-hand card, offering Web Serial upload in Chrome or Edge, a packaged `<program-name>.bin`, and optional `<program-name>.vex-plc.json`; invalid edits or reimporting hide it again. Assign digital inputs to A–H. Outputs can be VEX LEDs, digital outputs, MC29 motors, or servos on A–H, or Smart Motors on ports 1–21. Configure motor velocity/direction, Smart Motor run/position and stop settings, or servo ON/OFF positions. Assignments show missing values, port conflicts, and invalid motion settings, and reset when a program is imported. Original MakersDeck exports live in `samples/`.

Unsupported blocks and invalid/ambiguous graphs are rejected before mapping. Graphs compile from wires and terminals, independent of layout or array order. The embedded bench build ran on the Brain. A browser-packaged binary was transferred with the official utility through a V5 Controller and ran on the Brain.

## Development

To use a ready-made Linux environment, see [the development container](.devcontainer/README.md). To work directly on your computer, install Node 24 LTS (24.15 or newer) with npm 12 (`npm install -g npm@12`), CMake 3.20 or newer, and a C++17-capable compiler. Then run from the repository root:

```sh
npm ci
npm run dev
```

Open the printed URL with `/VEX_PLC/` (normally `http://127.0.0.1:5173/VEX_PLC/`). File processing stays in the browser. There is no backend.

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the web development server |
| `npm run typecheck` | Check the web source, configuration, and tests |
| `npm run test:web` | Run Vitest compiler, intake, and hardware assignment tests |
| `npm run test:contract` | Build the native harness and load compiled JSON and execute latch scans in C++ |
| `npm run build:runtime` | Configure and build the portable C++ core and loader |
| `npm run test:runtime` | Build and run native C++ checks |
| `npm test` | Type checking, web unit tests, native tests, and compiler/runtime contract checks |
| `npm run build` | Build the static website into `web/dist` |
| `npm run test:e2e` | Build the native harness and website; test browser downloads with Playwright |
| `npm run preview` | Serve the existing production build on port 4173 |
| `npm run build:vex` | Build the Brain application with the separately installed official SDK/toolchain |

Install the Playwright Chromium browser before the first end-to-end run:

```sh
npx playwright install chromium
npm run test:e2e
```

Linux CI installs Chromium's system dependencies using `--with-deps`. Playwright starts and stops its own production preview server; leave port 4173 free, or set `PLAYWRIGHT_PORT` to an unused port. Failure evidence is written to ignored `web/test-results/` and `web/playwright-report/` directories.

Contract tests and Playwright download checks pass unchanged program JSON bytes through the production C++ loader and interpreter. They verify compiled/downloaded logic and file validation, including hardware settings; The bounded SD read algorithm and controller use native injected-card/device tests; real SD access and physical device behavior remain unverified. CMake and a native C++ compiler are required for these checks.

For CMake executable overrides, set `CMAKE_BIN` and `CTEST_BIN`; see [runtime setup](runtime/README.md). Official SDK setup is described in [VEX setup](vex/README.md). The VEX build is separate from the web build.

## Project layout

- `web/`: UI, Boolean ladder compiler, hardware assignments, unit/contract/browser tests.
- `runtime/`: hardware-independent interpreter, JSON loader, vendored parser, and native tests.
- `vex/`: Brain entry point, bounded SD reader, controller, adapter/SDK driver, and native controller tests.
- `scripts/`: cross-platform development command wrappers.
- `docs/`: IR and project formats, ladder editor plan, hardware checklist, and Pages instructions.
- `samples/`: original reference exports; some intentionally contain future/unsupported blocks.

Read [DESIGN.md](DESIGN.md) for scan semantics and implementation order, and [AGENTS.md](AGENTS.md) for contribution norms. Browser emulation is future work and will reuse the C++ core.

GitHub Actions runs checks on pushes and pull requests. Merging to `main` also publishes the site; see [deployment instructions](docs/deployment.md). Passing desktop checks does not establish physical VEX acceptance.
