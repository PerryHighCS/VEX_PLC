# VEX PLC

A hardware-first educational PLC project: convert MakersDeck ladder exports in a static browser application, then run the generated program on a VEX V5 Brain without recompiling its application.

## Current status

Repository foundation, not a complete converter or Brain application:

- React/TypeScript/Vite web workspace with local JSON intake and a real motor-latch example.
- Portable C++ Boolean interpreter with native latch, snapshot, reset, and validation tests.
- Vitest, Playwright, CI, and a manually triggered GitHub Pages deployment workflow.
- Proposed intermediate representation (IR) v1 types and contract.

Graph compilation, JSON loading in C++, VEX hardware integration, and program download are still pending. Initially the page shows only Import. Loading a program collapses the import controls and combines the file summary and program overview in one card on the left, with hardware assignments in the middle workspace. Use Change program to reopen Import; existing assignments remain until a new import starts. Small screens stack the sections. Download will appear on the right only when a validated compiled artifact and complete valid hardware assignments are available; it is currently hidden. Assign digital inputs to A–H. Outputs can be LED/digital outputs, MC29 motors, or servos on A–H, or Smart Motors on ports 1–21. Configure motor velocity/direction, Smart Motor run/position and stop settings, or servo ON/OFF positions. Assignments show missing values, port conflicts, and invalid motion settings, and reset when a program is imported. Original MakersDeck exports live in `samples/`.

## Development

Install Node 24 LTS, CMake 3.20 or newer, and a C++17-capable compiler. Then run from the repository root:

```sh
npm ci
npm run dev
```

Open the printed URL with `/VEX_PLC/` (normally `http://127.0.0.1:5173/VEX_PLC/`). File processing stays in the browser. There is no backend.

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the web development server |
| `npm run typecheck` | Check the web source, configuration, and tests |
| `npm run test:web` | Run Vitest intake tests |
| `npm run build:runtime` | Configure and build the portable C++ core |
| `npm run test:runtime` | Build and run native C++ checks |
| `npm test` | Type checking, web unit tests, and native tests |
| `npm run build` | Build the static website into `web/dist` |
| `npm run test:e2e` | Build the website and test it using Playwright |
| `npm run preview` | Serve the existing production build on port 4173 |
| `npm run build:vex` | Run the official VEX project build once configured |

Install the Playwright Chromium browser before the first end-to-end run:

```sh
npx playwright install chromium
npm run test:e2e
```

Linux CI installs Chromium's system dependencies using `--with-deps`. Playwright starts and stops its own production preview server; leave port 4173 free, or set `PLAYWRIGHT_PORT` to an unused port. Failure evidence is written to ignored `web/test-results/` and `web/playwright-report/` directories.

For CMake executable overrides, set `CMAKE_BIN` and `CTEST_BIN`; see [runtime setup](runtime/README.md). Official SDK setup is described in [VEX setup](vex/README.md). The VEX build is separate from the web build.

## Project layout

- `web/`: UI, compiler contracts, hardware binding types, unit and browser tests.
- `runtime/`: hardware-independent interpreter and native tests.
- `vex/`: official VEX application integration, to be implemented.
- `scripts/`: cross-platform development command wrappers.
- `docs/`: IR contract and Pages instructions.
- `samples/`: original reference exports; some intentionally contain future/unsupported blocks.

Read [DESIGN.md](DESIGN.md) for scan semantics and implementation order, and [AGENTS.md](AGENTS.md) for contribution norms. Browser emulation is future work and will reuse the C++ core.

GitHub Actions runs checks on pushes and pull requests. Pages deployment is manual until the MVP is ready; see [deployment instructions](docs/deployment.md). Passing desktop checks does not establish physical VEX acceptance.
