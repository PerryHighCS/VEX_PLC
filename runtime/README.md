# Portable PLC runtime

The core is C++17 with no VEX, filesystem, clock, or browser dependencies. `plc_core` validates and executes in-memory programs. `plc_loader` parses [IR v2](../docs/ir-v2.md) JSON, resolves tag names to numeric indices, and validates hardware settings before execution. Neither library reads files or accesses hardware.

Install CMake 3.20+ and a C++17 compiler (Apple Command Line Tools, GCC, Clang, or MSVC). On macOS with Homebrew, `brew install cmake` supplies CMake. Run from the repository root:

```sh
npm run test:runtime
```

The wrapper configures `build/runtime`, builds both libraries and their test executables, and runs CTest. Override executable locations with `CMAKE_BIN` and `CTEST_BIN` when they are not on PATH. A missing tool produces an actionable error rather than skipping checks.

Direct CMake usage:

```sh
cmake -S runtime -B build/runtime -DCMAKE_BUILD_TYPE=Debug
cmake --build build/runtime --config Debug --parallel
ctest --test-dir build/runtime -C Debug --output-on-failure
```

`load` validates and copies a bounded program. `scan` receives one fixed-capacity value array plus the declared tag count and a monotonic millisecond timestamp. It reads only input slots from the supplied array, and commits all network writes together. Version 1 programs read a snapshot of the previous scan; version 2 programs run networks in order and see earlier writes. See [IR v2](../docs/ir-v2.md). State starts false. Scans perform no dynamic allocation.

Faults clear values and remain latched until explicit reset/reload. A rejected load discards the prior program. Inspection exposes committed values, successful scan count, and source-linked status. The controller in `vex/` translates faults into device shutdown commands; clearing software values alone does not stop hardware. Physical acceptance is still pending.

## Loading program bytes

Link `plc_loader` (which links `plc_core`) and include `plc/loader.hpp`:

```cpp
plc::Interpreter interpreter;
plc::LoadedProgram loaded;
// bytes is a caller-owned plc::StringView containing the complete JSON file.
const auto status = plc::load_program_into(interpreter, bytes, loaded);
if (!status) {
  // Report status.message, source_node_id, and byte_offset when available.
  // The controller must keep physical actuators stopped.
}
```

`load_program` validates bytes without activating an interpreter. It clears its output on failure. `load_program_into` unloads the previous program first, then parses, validates, and activates the replacement. Any failed reload leaves the interpreter unloaded, its values false, scan history cleared, and metadata empty; the old program cannot continue. Successful loads initialize all state false. These are software state guarantees; the controller must stop physical actuators before reload and on any failure.

`LoadedProgram` supplies the program name, scan interval, tag names, and typed hardware bindings. Names and bindings use the same indices as the program tags. Three-wire ports A–H normalize to 1–8; Smart Ports remain 1–21; internal tags have `Device::none`. The loader validates configuration, not connected-device availability.

The controller reads SD data with the 1 MiB bound enforced during reading (plus a one-byte growth probe), then passes the bytes to the loader before enabling ordinary output commands. The loader itself checks size before parsing. Parsing uses vendored [nlohmann/json](third_party/README.md) through a bounded SAX document builder, with duplicate-key rejection and strict schema validation. See [IR v2](../docs/ir-v2.md) for all limits and failure contracts. Loading allocates; scans do not. Allocation failure is reported when C++ exceptions are enabled; an exception-disabled build does not provide allocation-failure recovery. Limits still require validation against Brain memory and timing.

`plc_contract_runner` is built alongside native tests. Its stdin framing is a decimal JSON byte count and newline, exactly that many raw JSON bytes, then a scan count and timestamp/Boolean input rows. It loads those bytes with the production loader and executes the same core. Only scan inputs use a test transport; JavaScript does not resolve program instructions or bindings. `npm run test:contract` exercises all supported device configurations, while Playwright sends actual downloaded run/position programs through this path. Run `npm test` from the root to include contract checks with unit/native checks. The harness does not drive hardware. Native CTest also builds the SDK-independent controller/adapter tests from `vex/tests/`, covering scheduling, device policies, and SD read failure cases. See [VEX setup](../vex/README.md) for the separate hardware-target build.
