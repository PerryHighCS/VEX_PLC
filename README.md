# VEX PLC

An educational PLC for the VEX V5 Brain. Students draw ladder logic in the browser, choose ports, and upload over USB without recompiling the Brain application.

## Ladder editor

1. Add contacts, compares, coils, math, timers and counters, and branches from the toolbar. Each split button adds the type last chosen from its list. New elements go next to the selected one, and **Add rung** puts a rung below it.
2. Give each element a tag: an input, an output, or an internal bit. The **Tag** field finds an existing tag or creates the name you type.
3. The status beside the program name says whether anything needs fixing. Point at it to list the problems and the tags still to set up, and choose one to go to it. Pressing the status also opens its list. The **Tags** list beside the ladder groups the tags by type. Choose a tag to open it in place and change its name, type, device and port, start value, or comment. A ✓ before the name shows its device is ready, and a ✗ that it still needs one. The pill at the right shows how many places use it, in parentheses, then its port in a box or its start value underlined. The button at the top of the list folds it away to give the ladder more room.
4. Once nothing needs fixing, select **Upload to Brain** in the program menu (☰), then **Connect** and choose the Brain's port. This needs Chrome or Edge. A Brain connected directly by USB shows two ports; choose the first (on Windows, the Communications Port). The panel lists the program in each slot; pick one and select **Upload to VEX**. The trash can beside a program deletes it from the Brain after asking. An up arrow marks a VEX PLC program packaged with an older Brain application: it packages the same program and diagram again with the current application, in the same slot. Programs from other tools, such as VEXcode, never show it. Each upload marks the program's type on the Brain as `VEXPLC` with the application's version, such as `VEXPLC 3`, and writes the description typed under the program name. The connection lasts for later uploads and downloads until you choose **Disconnect**, unplug the cable, or reload the page.

Rungs run top to bottom, and later rungs see new values in the same scan. The editor warns, without blocking the upload, when a contact reads a bit that only a later rung sets. **Load example › Rung order test** in the program menu shows this on a Brain with a button and two lights. **Load example › Find the fault** is a conveyor latch with a planted fault for students to find. Drag elements to move them, drag the dots on a branch to resize it (the rung shows the result as you drag, stopping only where that end can go), and drag the dots at the top or bottom of the bar beside a rung to reorder it. Buttons do the same for rungs and branches. From the keyboard, arrow keys move through the ladder, Enter edits, Delete removes (asking first for a rung with anything on it), and Ctrl+Z undoes.

Use the browser's Print command for a paper copy with the logo and program name, the whole ladder, and a list of the tags. Rungs wider than the page are shrunk to fit.

The browser keeps a draft of each editor tab automatically; a new tab picks up the latest draft no open tab is using, and lists the drafts of other closed tabs to open or discard. It asks before you leave the page, or before **New**, **Open**, **Load example**, **Import VEX binary**, or **Download from Brain** replaces the program, while it has changes that are not saved to a file. **Save** in the program menu writes a project file, and **Download from Brain** restores the diagram from a slot. **Export VEX binary** saves a file to upload to a Brain yourself, and **Import VEX binary** restores the diagram from it. **View structured text** shows the ladder written as IEC 61131-3 Structured Text, to read or copy; it is offered once the ladder has no errors, and the ladder stays the only thing to edit. **Copy link** copies a link that opens a copy of the whole program, hardware setup included; opening it asks first if the current program has changes that are not in a file. A link is a snapshot: later edits do not change it, anyone who has it can read the program and its comments, and some places cut very long links short, so Save is the safer way to keep work. The [plan](docs/ladder-editor-plan.md) lists what comes next: Smart Port sensors.

## Current status

The editor and Brain application are implemented and tested on desktop. Hardware checks done so far are recorded in [physical acceptance](docs/hardware-acceptance.md).

- Ladder editor with contacts, coils, branches, internal bits, integer tags with compares, Move, and math, timers and counters, tags, comments, undo, printing, and examples, saved in a versioned [project format](docs/project-format.md).
- Device setup for digital inputs, digital outputs, VEX LEDs, MC29 motors, and servos on A–H, and Smart Motors on ports 1–21, with port conflicts and invalid settings shown next to each tag.
- [IR v2](docs/ir-v2.md), which runs rungs in order, compiled in TypeScript and run by a portable C++ interpreter, bounded JSON loader, and controller with native tests.
- V5 device adapter. The Brain application runs the program packaged into it and shows its tags live on the Brain screen, with a **Test fault** button for bench checks. See [VEX setup](vex/README.md).
- Upload to a Brain slot and download from it over Web Serial in Chrome or Edge, and export and import of V5 binary files.
- Vitest, Playwright, CI, CodeQL, and GitHub Pages deployment on every merge to `main`.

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
| `npm run test:web` | Run Vitest compiler, project, editor, and hardware tests |
| `npm run test:contract` | Build the native harness and run editor-compiled programs in the C++ loader and interpreter |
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

Contract tests and Playwright download checks pass unchanged program JSON bytes through the production C++ loader and interpreter. They verify compiled/downloaded logic and file validation, including hardware settings. The controller and the Brain screen's tag monitor use native tests with injected devices and a fake screen; physical device behavior remains unverified. CMake and a native C++ compiler are required for these checks.

For CMake executable overrides, set `CMAKE_BIN` and `CTEST_BIN`; see [runtime setup](runtime/README.md). Official SDK setup is described in [VEX setup](vex/README.md). The VEX build is separate from the web build.

## Project layout

- `web/`: ladder editor, compiler, hardware setup, Brain transfer, and unit, contract, and browser tests.
- `runtime/`: hardware-independent interpreter, JSON loader, vendored parser, and native tests.
- `vex/`: Brain entry point, controller, tag monitor, adapter/SDK driver, and native controller and monitor tests.
- `scripts/`: cross-platform development command wrappers.
- `docs/`: IR and project formats, ladder editor plan, hardware checklist, and Pages instructions.

Read [DESIGN.md](DESIGN.md) for the architecture and scan semantics, and [AGENTS.md](AGENTS.md) for contribution norms. Browser emulation is future work and will reuse the C++ core.

GitHub Actions runs checks on pushes and pull requests. Merging to `main` also publishes the site; see [deployment instructions](docs/deployment.md). Passing desktop checks does not establish physical VEX acceptance.
