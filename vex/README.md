# VEX V5 integration setup

This directory reserves the Brain application boundary. The portable JSON loader is implemented in `runtime/`; SD file access, the hardware adapter, controller, and official project makefile are not implemented yet. `npm run build:vex` currently fails explicitly rather than presenting a native build as a VEX build.

## Official tooling

1. Install VS Code and the [official VEX Robotics extension](https://marketplace.visualstudio.com/items?itemName=VEXRobotics.vexcode).
2. Use the extension to create a V5 C++ project and install its SDK/toolchain. See [VEX SDK/toolchain settings](https://kb.vex.com/hc/en-us/articles/21410932256660-Understanding-the-User-Settings-for-VEX-VS-Code-Extension).
3. Integrate the generated project under `vex/`, preserving its official makefile/build support. Include the portable runtime sources without introducing VEX dependencies into them.
4. Configure local SDK/toolchain paths through `VEX_SDK_PATH` and `VEX_TOOLCHAIN_PATH`. Keep machine-specific settings untracked. `MAKE_BIN` can select the make executable.
5. Verify the generated makefile's parameters against the wrapper before enabling the build. The provisional wrapper passes `P`, `T`, `OS`, and `SDK`; these have not been verified against an installed SDK on this machine.
6. Run `npm run build:vex`, then install the Brain application with the official extension.

Record the tested extension, SDK, and compiler versions here during integration. No VEX toolchain version or hardware build has been verified yet. Do not add a hardware compile CI gate until installation and runner support are established.

## Hardware milestone

Implement `VEXHardware.cpp` for mapped digital inputs, LED/digital outputs, MC29 motors, servos, and Smart Motor run/position outputs, and `PLCController.cpp` for bounded SD loading, validation, initialization, scan scheduling, and diagnostics. Read at most 1 MiB from SD, stop actuators before reload, and pass bytes to `plc::load_program_into`; use its typed metadata only after success. The loader performs no SD or device access. Follow the device settings and nonblocking motion contracts in [IR v1](../docs/ir-v1.md). Missing files, invalid configuration, missing devices, and execution faults must prevent running or stop outputs. Verify servo-specific startup/fault behavior separately; its normal OFF position is not a safe shutdown guarantee.

The SD filename, wiring directions, and motor stop mode must be specified and tested before publishing student installation instructions. Test the latch sequence with two physical buttons and one motor, then change the SD program without recompiling. Record hardware results separately from desktop tests. A software stop is not a physical safety-rated emergency stop.
