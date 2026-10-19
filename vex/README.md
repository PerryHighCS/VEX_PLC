# VEX V5 Brain application

The Brain application loads `program.vex-plc.json` from the SD root, validates it with the portable JSON loader, configures hardware, and runs the shared C++ interpreter. SD access, controller scheduling, and device commands live here; `runtime/` has no VEX dependencies.

The official V5 target compiles and links. **No physical Brain acceptance has been performed.** Treat the application and wiring procedure as development instructions until the checklist below is recorded.

## Build

Install VS Code and the [official VEX Robotics extension](https://marketplace.visualstudio.com/items?itemName=VEXRobotics.vexcode), then use its SDK/toolchain download commands. See [VEX tool settings](https://kb.vex.com/hc/en-us/articles/21410932256660-Understanding-the-User-Settings-for-VEX-VS-Code-Extension). SDK/compiler downloads are separate from npm and the Pages build.

Set these variables to your installed directories, then run from the repository root:

```sh
export VEX_SDK_PATH="/path/to/V5_20240802_15_00_00"
export VEX_TOOLCHAIN_PATH="/path/to/toolchain_osxarm64"
npm run build:vex
```

The SDK directory must contain `vexv5/include/v5.h` and `vexv5/lscript.ld`. The toolchain directory must contain `clang/bin/clang`, `gcc/bin/arm-none-eabi-*`, and optionally `tools/bin/make` (Windows uses `.exe`). The wrapper checks the layout, adds the official binaries to PATH, and uses bundled make when present. `MAKE_BIN` can override make. Paths remain local environment settings. Missing prerequisites fail explicitly.

Output: `vex/build/vex-plc.elf`, `.map`, and `.bin`, all ignored by Git. The wrapper passes `P=vex-plc` as a project **name**, and `T` as the **SDK** directory, matching the official make environment. The compiler location is supplied through PATH. It does not reinterpret a desktop compiler as a VEX build.

`vex/mkenv.mk` and `vex/mkrules.mk` are unmodified build support files from the official extension's V5 empty-project template. The root `makefile` adapts that template to include the portable runtime, dependency tracking, and C++17. The V5 SDK ships libstdc++ 4.9.3, so `PLC_VEX_LEGACY_STDLIB` selects its experimental string view and `JSON_HAS_CPP_11` selects the parser's compatible library interface. `_GLIBCXX_USE_C99=1` exposes the SDK's available C99 conversion/formatting functions. The vendored JSON header and SDK are not patched. The makefile uses supported linker symbols to reserve a 16 MiB heap and 64 KiB stack; the SDK defaults to a 1 MiB heap, which cannot hold a maximum-size file plus parsing/program storage. These reservations are build configuration, not measured peak-memory or stack acceptance.

Verified locally on macOS arm64:

- Official SDK `V5_20240802_15_00_00`.
- Official `toolchain_osxarm64` download, Clang 8.0.0.
- Build templates inspected from extension package `0.8.2026020401`; the extension itself was not installed or used to download to a Brain.
- ARM EABI5 executable and binary linked successfully, including the JSON loader, controller, adapter, driver, and startup code.

SDK/toolchain verification copies were downloaded into `/tmp`; install persistent copies through the official extension before relying on those paths. Linux/Windows hardware builds and upload remain unverified; CI currently runs native/web checks. No SDK or toolchain binary is committed.

## Controller and hardware contract

`PLCController` owns load/validate/configure, input sampling, scan timing, output commits, and fault shutdown through `ProgramStorage` and `Hardware` interfaces. `VEXHardware` validates typed bindings and manages command edges; `VEXDriver` isolates SDK calls. Native tests exercise the production controller, command policy, and bounded SD read algorithm with injected devices/cards, without a second PLC engine.

Loading stops and releases the previous configuration before reading. Files are limited to 1 MiB, with a one-byte bounded growth probe. Missing cards/files, invalid sizes, short reads, changed sizes, and invalid programs leave execution stopped. File I/O and JSON parsing occur only at startup. The first poll scans immediately; subsequent scans occur no sooner than the configured interval. Delayed polls execute one scan rather than a catch-up burst. Regressing timestamps fault, including between scan deadlines. The Brain loop extends the SDK's 32-bit system clock across wrap and sleeps outside the interpreter.

The Brain screen reports startup/run status and latched faults, with affected tag names or source IDs when available. Fix the cause and restart the application to reload; no automatic recovery, touchscreen reset, or hot reload is exposed. Read-only controller values and diagnostic status remain available through the C++ interface.

| Device | Implemented behavior |
| --- | --- |
| `digitalInput` A–H | Normally-open button/limit switch, using SDK `bumper::pressing()`: true when closed/pressed. General active-high electrical sensors need a future polarity contract. |
| `digitalOutput` A–H | ON high, ordinary OFF and faults low. |
| `threeWireMotor` A–H | MC29 speed/direction while ON; stopped while OFF and on fault. |
| `servo` A–H | Ordinary ON/OFF commands configured positions, rounded to the nearest whole percent for the SDK. No servo object is constructed until the first successful scan commands it. Its constructor may briefly center it on that first command. Faults destroy the object and configure the port as digital input to disable generated PWM, without commanding the OFF position. |
| `motor` Smart 1–21 | Standard 18:1 cartridge, reset encoder reference once during initialization, explicit velocity/direction, and configured coast/brake/hold for ordinary OFF. Position mode sends a nonblocking absolute move once per rising ON; OFF cancels it. |

All bindings are checked before creating devices. Smart Motor availability is checked during initialization and before each scan's normal output writes. Passive three-wire devices have no SDK connection detection: wiring and disconnection behavior require physical verification. SDK command calls generally do not confirm mechanical motion.

On fault or explicit stop, every configured Smart/MC29 motor receives a coast/stop command, digital outputs go low, and servo PWM is disabled. Shutdown continues across all outputs even after a reported write failure. Fault coast behavior is independent of ordinary OFF's configured brake/hold. Software state clears and execution stays stopped. The Brain installs an allocation-failure handler that attempts this shutdown and halts until restart; it does not recover or resume allocation. SDK-internal allocation, servo pulse cessation, motor shutdown, and abrupt program termination all still need physical acceptance. A software stop is not a physical safety-rated emergency stop.

## Development transfer and acceptance

For extension project detection, copy the checked-in settings example into the ignored local settings directory:

```sh
mkdir -p vex/.vscode
cp vex/vex_project_settings.example.json vex/.vscode/vex_project_settings.json
```

Open `vex/` as the VS Code project folder, select its SDK and download slot in the official extension, then build/download the application. The example uses the inspected official settings schema and contains no local SDK paths. The extension's discovery/upload flow and device connection are not verified here. Do not substitute the program JSON for the executable.

For the first bench check, use normally-open Start and Stop switches on A and B and a standard 18:1 Smart Motor on port 1. In the converter, choose those bindings and an appropriate test velocity. Rename the downloaded `<name>.vex-plc.json` to **`program.vex-plc.json`** and place it in the SD card's root directory. The [official SD API](https://api.vex.com/v5/home/cpp/Brain/SDcard.html) documents FAT32 cards up to 32 GB and case-sensitive filenames. Keep mechanical loads controlled during initial testing. Start the application and inspect its screen.

Record device/firmware versions, actual wiring, date, operator, and results in [hardware acceptance](../docs/hardware-acceptance.md). Required checks include the physical latch sequence, simultaneous Start/Stop, startup, program replacement without recompiling, missing/malformed/oversized files, unavailable Smart Motors, and all device-specific OFF/fault behaviors. Memory use and scan timing at configured resource limits also remain release gates. Passing compilation and native tests does not mark these checks complete.
