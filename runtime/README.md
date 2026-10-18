# Portable PLC runtime

The core is C++17 with no VEX, MakersDeck, filesystem, clock, or browser dependencies. It currently accepts in-memory programs; JSON loading is the next runtime milestone. Tag names are resolved to numeric indices by the future loader, not during scans.

Install CMake 3.20+ and a C++17 compiler (Apple Command Line Tools, GCC, Clang, or MSVC). On macOS with Homebrew, `brew install cmake` supplies CMake. Run from the repository root:

```sh
npm run test:runtime
```

The wrapper configures `build/runtime`, builds the core/test executable, and runs CTest. Override executable locations with `CMAKE_BIN` and `CTEST_BIN` when they are not on PATH. A missing tool produces an actionable error rather than skipping checks.

Direct CMake usage:

```sh
cmake -S runtime -B build/runtime -DCMAKE_BUILD_TYPE=Debug
cmake --build build/runtime --parallel
ctest --test-dir build/runtime --output-on-failure
```

`load` validates and copies a bounded program. `scan` receives one fixed-capacity value array plus the declared tag count and a monotonic millisecond timestamp. It reads only input slots from the supplied array, snapshots prior internal/output values, and commits network writes together. State starts false. Scans perform no dynamic allocation.

Faults clear values and remain latched until explicit reset/reload. A rejected load discards the prior program. Inspection exposes committed values, successful scan count, and source-linked status. The eventual hardware controller must translate faults into physical motor stops; clearing software values alone does not stop hardware.

See [IR v1](../docs/ir-v1.md) for the proposed file contract and remaining loader work.

`plc_contract_runner` is built alongside native tests. It accepts a bounded test-only token stream with resolved tag indices, instructions, and input scans, then executes the same core. `npm run test:contract` and Playwright download tests use it to check compiler output. It does not parse JSON or drive hardware. Run `npm test` from the root to include this contract check with the unit/native checks.
