# Physical VEX acceptance record

Status: the user confirmed the embedded bench build worked on the Brain. Normal operation of the ladder examples has been checked; fault behavior of physical outputs remains unverified on hardware. Native controller tests use a fake driver and cannot establish it. Compilation and desktop tests are recorded separately in [VEX setup](../vex/README.md). Leave unchecked items pending until observed on hardware.

Record Brain firmware, official SDK/compiler versions, application commit, device/cartridge models, SD format, wiring, operator, and test date with each result. Include observed stop/movement behavior, not just Boolean values.

- [x] Download and launch the embedded bench application using official VEX tools.
- [x] Transfer a browser-packaged binary through a USB-connected V5 Controller over VEXnet. The utility reported 100% and listed `motorLatch` in slot 3.
- [ ] Run the browser-packaged binary and verify its embedded logic and hardware settings on the Brain.
- [x] Verify direct USB transfer of a browser-packaged binary (from the editor, on the Brain's first USB port; reported by the user, 2026-12-17).
- [ ] Run the embedded latch build with the SD card removed and verify the screen shows `Source: embedded`.
- [ ] With Start on A, Stop on B, and a standard 18:1 Smart Motor on port 1, verify initial OFF → Start ON → release held ON → Stop OFF → release stays OFF → Start ON.
- [ ] Verify simultaneous Start/Stop stops the motor and repeated scans do not change latch behavior.
- [ ] Confirm button polarity and disconnected-button behavior against actual wiring.
- [ ] Replace `program.vex-plc.json` on SD and restart; behavior changes without recompiling the Brain application.
- [ ] Missing card/file, malformed/duplicate-key JSON, oversized file, invalid mappings, and unavailable Smart Motor prevent actuation and show actionable diagnostics.
- [ ] Disconnect a configured Smart Motor during execution; all remaining outputs receive shutdown commands and the controller stays stopped.
- [ ] Verify ordinary Smart Motor coast/brake/hold behavior and fault coast behavior separately.
- [ ] Verify position mode starts once on a rising ON, stays complete while held ON, cancels on OFF, and retriggers on another rising edge. Confirm negative targets, encoder reference, completion stop behavior, and responsive scans.
- [x] A VEX 3-wire LED mapped as **VEX LED** works on the Brain (reported by the user, 2026-12-17; wiring and versions not recorded).
- [x] LED startup: it flashes on, then goes off when the program starts (reported by the user, 2026-12-17). Likely cause: the port is low, which lights the LED, between being configured as an output and the first OFF command. Setting the port high before making it an output did not help (reported by the user, 2026-12-17). The driver now leaves the port alone until the tag first turns ON.
- [x] The LED no longer flashes at program start with the rebuilt Brain binary (reported by the user, 2026-12-17; whether it was after power-on or another program was not recorded).
- [x] The LED turns off when the program is stopped (reported by the user, 2026-12-17; how it was stopped was not recorded).
- [ ] Verify that the LED is dark on fault.
- [ ] Fault with a latched output (PR #9): load **Set and reset latch** with Motor on a standard Smart Motor, port 1, and press Start so the set coil holds it on. Unplug the motor: the program stops with a fault and the motor does not move again. Reconnect it and restart the program: Motor stays off until Start is pressed. Record the screen message.
- [ ] Stop with a latched output (PR #9): with the motor latched on as above, stop the program from the Brain: the motor stops. Run it again: the motor stays off until Start.
- [ ] Startup wait (PR #9): with an LED output whose rung is connected straight to the rail (always ON), confirm that it lights within a moment of the program starting, with no flash before that. Outputs stay as configured (off) for the first 100 ms while inputs are sampled.
- [x] Ladder editor: uploading a program and getting it back with **Download from Brain** works through a USB-connected Controller, in about 3 seconds (reported by the user, 2026-12-17; firmware versions were not recorded).
- [x] Ladder editor: uploading directly to the Brain over USB works (reported by the user, 2026-12-17). The Brain shows two USB serial ports and only the first works; the second, its user port for program output, gives no answer. The editor now says to choose the other port. Download from Brain over direct USB and its read time are still to be recorded.
- [x] Ladder editor: set and reset coils, and rising and falling edge contacts. First try (user, 2026-12-17): with the button held at start, the Edge test lit the LED before release. Likely cause: the first scan ran before the Brain had sampled the new 3-wire input, so it read OFF. The controller now waits 100 ms before the first scan. With that rebuilt binary, the Edge test works (reported by the user, 2026-12-17): the held button no longer lights the LED at start. The Set and reset latch example also works, and holding Start and Stop together stops the motor (reported by the user, 2026-12-17). Push on, push off works too: each press switches the light once (reported by the user, 2026-12-17). Load **Edge test**: the light is on from press to release, and with the button held while the program starts it stays off until the next press. Load **Push on, push off**: each press switches the light once, however long it is held. Load **Set and reset latch** and check Start, Stop, and both together (Motor off).
- [x] Ladder editor: the motor latch example works on the Brain (reported by the user, 2026-12-17). Start turns the output on, it stays on after release, and Stop turns it off.
- [x] Ladder editor rung order: with the **Rung order test** example (program menu, **Load example**) on the Brain, holding the button lit `InOrder` (reported by the user, 2026-12-17; the state of `OutOfOrder`, wiring, and versions were not recorded).
- [x] The redrawn PLC brain badge looks right on the Brain screen while a program runs (reported by the user, 2026-12-17).
- [x] Rung order, failing case: with rung 3 of that test moved above rung 2, holding the button lit both LEDs, and both went off on release (reported by the user, 2026-12-17). This shows the test can catch a wrong order.
- [ ] Ladder editor: one rung driving two outputs changes both together.
- [ ] Verify **Digital output** with a meter or active-high device: high when ON; low when OFF and on fault.
- [ ] Verify MC29 forward/reverse/zero speed, ordinary OFF, and fault stop.
- [ ] Verify servo rounding, first-command centering transient, configured ON/OFF positions, startup without commanded movement, and PWM cessation on fault. Determine whether the physical mechanism remains acceptable without holding torque.
- [ ] Verify partial initialization and reload failures stop all previously initialized outputs; no old program resumes.
- [ ] Stop the program from the Brain with a Smart Motor, MC29 motor, servo, LED, and digital output ON. VEXos ends the program without running the controller's shutdown, so record what each device does.
- [ ] Verify allocation-failure shutdown and abrupt application stop behavior. Record cases the software cannot control.
- [ ] Measure load peak memory and worst-case scan time at documented file/program limits, including 20 ms scheduling; establish supported operating bounds.

Do not describe this software stop path as a safety-rated emergency stop. Publishing the student hardware workflow requires these results and resolution of any failures.

- [ ] Upload from the editor using Chrome or Edge with the USB cable attached directly to the Brain. Verify the selected slot, embedded program name, and latch behavior.
- [ ] Repeat browser upload through a USB-connected Controller linked over VEXnet. Verify the selected slot and that the Controller reconnects to the Brain after transfer.

- [ ] Download the diagram from a browser-uploaded slot over direct USB. Compare it to the project saved before upload.
- [ ] Verify each selected built-in program icon on the Brain.
