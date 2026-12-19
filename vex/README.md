# VEX V5 Brain application

The Brain application runs the program embedded in it: the motor-latch bench program in a development build, or a student's program when the editor uploads it. It validates the program with the portable JSON loader, configures hardware, and runs the shared C++ interpreter. Controller scheduling, the Brain screen, and device commands live here; `runtime/` has no VEX dependencies.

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

`PLCController` owns load/validate/configure, input sampling, scan timing, output commits, and fault shutdown through `ProgramStorage` and `Hardware` interfaces. `VEXHardware` validates typed bindings and manages command edges; `VEXDriver` isolates SDK calls. `TagMonitor` draws the Brain screen through a small `Screen` interface. Native tests exercise the production controller, command policy, and tag monitor with injected devices and a fake screen, without a second PLC engine.

Loading stops and releases the previous configuration before reading. Programs are limited to 1 MiB, and an oversized or invalid program leaves execution stopped. JSON parsing occurs only at startup. The first scan waits `PLCController::input_settle_ms` (100 ms) after the first poll, so that 3-wire inputs have been sampled; until then polls neither sample inputs nor drive outputs. Subsequent scans occur no sooner than the configured interval. Delayed polls execute one scan rather than a catch-up burst. Regressing timestamps fault, including between scan deadlines. The Brain loop extends the SDK's 32-bit system clock across wrap and sleeps outside the interpreter.

The Brain screen reports startup/run status and latched faults, with affected tag names or source IDs when available. Fix the cause and restart the application to reload; no automatic recovery, touchscreen reset, or hot reload is exposed. Read-only controller values and diagnostic status remain available through the C++ interface.

| Device | Implemented behavior |
| --- | --- |
| `digitalInput` A–H | Normally-open button/limit switch, using SDK `bumper::pressing()`: true when closed/pressed. General active-high electrical sensors need a future polarity contract. |
| `potentiometer`, `lightSensor`, `lineTracker` A–H | An analog input's reading in whole percent, sampled with the buttons at the start of each scan and limited to 0–100: SDK `pot::value(pct)`, `light::brightness(pct)`, and `line::reflectivity(pct)`. The SDK cannot detect an unplugged three-wire sensor. |
| `motorPosition`, `motorSpeed` Smart 1–21 | An analog input's reading of the Smart Motor on that port, whether a `motor` tag drives it or nothing does: position in whole degrees, from 0 at start, through SDK `motor::position(deg)`, or speed in whole rpm, negative in reverse, through `motor::velocity(rpm)`, assuming the 18:1 cartridge. Sampled with the buttons, and never limited to 0–100. Each reading has its own `vex::motor` object that is never commanded, so a motor that is only read is never driven. An unplugged motor is a fault, at start or while running. |
| `distance` Smart 1–21 | An analog input's Distance Sensor reading in whole millimeters, through SDK `distance::objectDistance(mm)`, or 9999 when `isObjectDetected()` is false. Sampled with the buttons. An unplugged sensor is a fault. |
| `opticalBrightness`, `opticalHue` Smart 1–21 | An analog input's Optical Sensor brightness, `optical::brightness()` limited to 0–100, or hue, `optical::hue()` rounded and wrapped to 0–359. The light (`off`, `on`, or from a Boolean tag) is set at full power with `setLightPower(100)` and `setLight()` as the outputs commit, only when it changes, and turned off on a fault or shutdown. Readings of one sensor share its port and agree on the light. An unplugged sensor is a fault. |
| `rotationAngle`, `rotationPosition` Smart 1–21 | An analog input's Rotation Sensor angle, `rotation::angle(deg)` rounded and wrapped to 0–359, or position, `rotation::position(deg)`, from 0 at start (`resetPosition()` at attach). An unplugged sensor is a fault. |
| `motorZero` Smart 1–21 | A Boolean output that sets the Smart Motor on that port to position 0, through SDK `motor::resetPosition()`, each time it turns ON, as the outputs commit and before any motor is commanded. A `motor` in position mode that is ON on that port sends its move again, so it turns by its target from the new zero. Its own `vex::motor` object never runs or stops the motor. An unplugged motor is a fault. |
| `digitalOutput` A–H | ON high, ordinary OFF and faults low. |
| `led` A–H | VEX 3-wire LED through the SDK `vex::led` class: ON lit, ordinary OFF and faults dark. The LED lights when the port is low. |
| `threeWireMotor` A–H | MC29 speed/direction while ON; stopped while OFF and on fault. The direction may come from a tag (reverse while ON), and the speed from an integer tag (−100…100; negative runs the other way). |
| `servo` A–H | Ordinary ON/OFF commands configured positions, or positions read from integer tags and limited to 0–100, rounded to the nearest whole percent for the SDK. No servo object is constructed until the first successful scan commands it. Its constructor may briefly center it on that first command. Faults destroy the object and configure the port as digital input to disable generated PWM, without commanding the OFF position. |
| `motor` Smart 1–21 | Standard 18:1 cartridge, reset encoder reference once during initialization, explicit velocity/direction, and configured coast/brake/hold for ordinary OFF. Position mode sends a nonblocking absolute move once per rising ON; OFF cancels it. In run mode the direction may come from a tag (reverse while ON), and so may the stop mode (brake while ON, coast while OFF). The speed, and in position mode the target, may come from integer tags; a changed target or speed while ON starts a new move. |

A forward and a reverse motor tag may share one port (both MC29, or both Smart Motors in run mode with the same stop mode). The port gets one motor: exactly one tag ON runs it that tag's way at that tag's speed, and both ON or both OFF stop it.

All bindings are checked before creating devices. Smart Motor availability is checked during initialization and before each scan's normal output writes. Passive three-wire devices have no SDK connection detection: wiring and disconnection behavior require physical verification. SDK command calls generally do not confirm mechanical motion.

On fault or explicit stop, every configured Smart/MC29 motor receives a coast/stop command, digital outputs go low, LEDs turn off, and servo PWM is disabled. Shutdown continues across all outputs even after a reported write failure. Fault coast behavior is independent of ordinary OFF's configured brake/hold. Software state clears and execution stays stopped. The Brain installs an allocation-failure handler that attempts this shutdown and halts until restart; it does not recover or resume allocation. SDK-internal allocation, servo pulse cessation, motor shutdown, and abrupt program termination all still need physical acceptance. A software stop is not a physical safety-rated emergency stop.

## Brain screen

While a program runs, the screen shows its name, `Running` with the scans completed per second, and every tag by name: inputs, then outputs, then internal tags, each in declaration order. A Boolean tag that is OFF is white on black; one that is ON is black on white. An integer tag is white on black with its value at the right of its cell and its name cut to fit beside it. A value of more than four characters is shortened, cut toward zero so it never looks past a threshold it has not reached: thousands as `k`, millions as `M`, and billions as `G`, as in `12k`, `1.2M`, `2.1G`, `-12k`, and `-.1M` (−100,000 to −999,999). Every name keeps at least five characters, its dot included. A timer or counter shows its value, elapsed milliseconds or the count, the same way, and turns black on white while its done bit is ON. Names longer than ten characters are cut, ending in a dot. Tap a tag to show its whole name and exact value in the header, in place of the program name and scan rate: a bit shows `ON` or `OFF`, and a timer or counter adds `done` while its done bit is ON. It follows the value until a tap on the same tag or off the tags, a page change, or 10 seconds; a very long name is cut so the value and page number stay whole. When the tags do not fit, the page number shows at the top right and the arrows above the PLC badge page through them. The monitor reads tag values only between scans and redraws only tags that changed, at most ten times a second. It draws right after a scan, at most eight tags at a time; a redraw continues where it stopped, so tags that change every scan cannot keep later ones from being drawn. It draws a new page's frame and tags over the next few scans, so the screen work between scans stays short. A new page hides the scan rate and measures it afresh, so the slow page draw does not lower it; the rate returns about a second later. Measure the scan rate on the Brain to confirm it.

Hold **Test fault** for two seconds to stop the program as a fault would: the controller sends every output its fault shutdown, and the screen says `PLC stopped: Test fault` until the program is restarted. The screen cannot confirm that each device received its command: check that each one stopped. A shorter touch does nothing but show `Hold 2 sec` on the button for 1.5 seconds; sliding off the button does nothing. This allows fault checks with 3-wire devices, which have no fault to provoke. A `DIV` or `MOD` by zero, or a `SCALE` whose input range has both ends equal, stops the program the same way, and the screen says `PLC stopped: Scan failed`, `Division by zero`, and the source ID of the instruction.

## Bench test

Use **Build/Download** in the VEX VS Code toolbar with the `vex/` folder open and the Brain selected. The default build embeds the exact bytes of [the synthetic latch fixture](tests/fixtures/latch.vex-plc.json) into the application. Start the downloaded slot. The screen should show `synthetic-controller-latch`, `Running`, and the tags Start, Stop, and Motor.

Connect normally-open Start and Stop buttons to A and B and a standard 18:1 Smart Motor to port 1. With the motor unloaded, check initial OFF, Start ON, release held ON, Stop OFF, and simultaneous Start/Stop (Stop wins). The fixture commands 50% forward speed and brake on ordinary OFF.

## Development transfer and acceptance

For extension project detection, copy the checked-in settings example into the ignored local settings directory:

```sh
mkdir -p vex/.vscode
cp vex/vex_project_settings.example.json vex/.vscode/vex_project_settings.json
```

Open `vex/` as the VS Code project folder, select its SDK and download slot in the official extension, then build/download the application. The example uses the inspected official settings schema and contains no local SDK paths. The extension's discovery/upload flow and device connection are not verified here. Do not substitute the program JSON for the executable.

Record device/firmware versions, actual wiring, date, operator, and results in [hardware acceptance](../docs/hardware-acceptance.md). Required checks include the physical latch sequence, simultaneous Start/Stop, startup, program replacement by upload, the tag monitor and Test fault, unavailable Smart Motors, and all device-specific OFF/fault behaviors. Memory use and scan timing at configured resource limits also remain release gates. Passing compilation and native tests does not mark these checks complete.

## Export a packaged application from the editor

Once nothing needs fixing, choose **Export VEX binary** in the editor's program menu. The file contains the V5 runtime plus the compiled program, its hardware settings, and the diagram. **Import VEX binary** opens it in the editor again.

On a Mac with the official extension installed, connect the Brain directly by USB or connect a V5 Controller over USB with its VEXnet link to the powered Brain active. Use the bundled utility with `--json` to check the connection and with `--programs` to verify that it can reach the Brain and list slots. If the Controller appears without Brain information, check the Controller's link to the Brain. Close the VEX VS Code windows and stop any earlier Terminal upload before using the utility. Choose an unused slot. This example uses slot 2:

```sh
VEXCOM="$HOME/Library/Application Support/Code/User/globalStorage/vexrobotics.vexcode/tools/vexcom/1_0_2_2/osx/vexcom"
"$VEXCOM" --name "motorLatch" --slot 2 --write "$HOME/Downloads/motorLatch.bin" --json --progress
```

For a USB-connected Controller linked over VEXnet, add `--chan 1` to the upload command. This matches the extension's default Download channel. For direct Brain USB, omit the channel option. See [VEX Controller channel settings](https://kb.vex.com/hc/en-us/articles/21410932256660-Understanding-the-User-Settings-for-VEX-VS-Code-Extension).

Adjust the installed `vexcom` version, filename, and slot as needed. Run `"$VEXCOM" --programs` before writing to find a free slot and again afterward to confirm the transfer. The command uses the same name and JSON options as the extension. A browser-packaged motor latch successfully transferred through a USB-connected Controller using the Download channel. If the command stalls or produces no output, check the serial port with `lsof /dev/tty.usbmodem*`. VS Code may keep a `vexcom --quiet --user` console helper open. Disable **VEX › General: Enable User Terminal** or close the VEX windows and confirm the helpers have exited before retrying. Start the slot on the Brain after transfer. The browser produces the binary file. The USB transfer is a separate step.

When the V5 runtime changes, regenerate the website's checked-in binary template using the official SDK and toolchain:

```sh
npm run build:vex -- --web-template
```

The wrapper copies the linked binary into `web/public/vex/plc-template.bin`. Vite serves it under the same base path as the app. The embedded slot starts with the ASCII marker `VEXPLC_PAYLOAD_V2`, followed by little-endian 32-bit capacity, program size, and project size fields and a fixed 1 MiB data region shared by the program and the editor project. Browser packaging updates the sizes and data only, preserving the linked binary layout. The Brain ignores the project. See [storage in a Brain slot](../docs/project-format.md#storage-in-a-brain-slot). The Brain validates the JSON with the same loader used by the bench build.

## Upload from Chrome or Edge

Open the editor over HTTPS or localhost, fix any problems, and set up every input and output. Choose **Upload to Brain** in the program menu, select the Brain slot you want to write, then click **Upload to VEX**. Select the Brain's system serial port for a direct USB connection, or select the USB-connected V5 Controller while it is linked to the powered Brain over VEXnet. Close other VEX tools that have the serial port open.

The page packages the same binary offered by **Export VEX binary**, then gzips it for the serial transfer when that reduces its size. The downloaded file remains a raw binary. It uses the pinned MIT-licensed [@v5x/serial](https://docs.v5x.dev/serial/overview) library to write the slot metadata and binary, and to switch the linked Controller to its download channel. Wait for the upload to finish, then start the selected slot on the Brain. The selected slot's existing program is replaced. Start and stop remain on the Brain.

The browser picker and packaging workflows are covered by desktop tests. Complete the direct USB and Controller upload checks in [physical acceptance](../docs/hardware-acceptance.md) before relying on browser transfer in class. Downloaded files can still be transferred with the official utility.

### Recover a program from a Brain slot

Choose **Download from Brain** in the editor's program menu in Chrome or Edge, choose the slot, and select the Brain or its linked Controller. The page reads the slot binary and opens the diagram stored with the program, including its hardware settings. Stop any running program before reading a slot. Slots without a diagram, such as bench-only builds and unrelated VEX programs, cannot be opened, and the editor keeps the current program.

Browser uploads use the built-in VEXos code-file icon (`USER999x.bmp`). The custom PLC brain badge appears on the running application screen and in the editor's header.
