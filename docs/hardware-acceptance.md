# Physical VEX acceptance record

Status: **not performed**. Compilation and desktop tests are recorded separately in [VEX setup](../vex/README.md). Leave unchecked items pending until observed on hardware.

Record Brain firmware, official SDK/compiler versions, application commit, device/cartridge models, SD format, wiring, operator, and test date with each result. Include observed stop/movement behavior, not just Boolean values.

- [ ] Download and launch the built application using official VEX tools; verify screen diagnostics.
- [ ] With Start on A, Stop on B, and a standard 18:1 Smart Motor on port 1, verify initial OFF → Start ON → release held ON → Stop OFF → release stays OFF → Start ON.
- [ ] Verify simultaneous Start/Stop stops the motor and repeated scans do not change latch behavior.
- [ ] Confirm button polarity and disconnected-button behavior against actual wiring.
- [ ] Replace `program.vex-plc.json` on SD and restart; behavior changes without recompiling the Brain application.
- [ ] Missing card/file, malformed/duplicate-key JSON, oversized file, invalid mappings, and unavailable Smart Motor prevent actuation and show actionable diagnostics.
- [ ] Disconnect a configured Smart Motor during execution; all remaining outputs receive shutdown commands and the controller stays stopped.
- [ ] Verify ordinary Smart Motor coast/brake/hold behavior and fault coast behavior separately.
- [ ] Verify position mode starts once on a rising ON, stays complete while held ON, cancels on OFF, and retriggers on another rising edge. Confirm negative targets, encoder reference, completion stop behavior, and responsive scans.
- [ ] Verify LED high/low and fault low; MC29 forward/reverse/zero speed, ordinary OFF, and fault stop.
- [ ] Verify servo rounding, first-command centering transient, configured ON/OFF positions, startup without commanded movement, and PWM cessation on fault. Determine whether the physical mechanism remains acceptable without holding torque.
- [ ] Verify partial initialization and reload failures stop all previously initialized outputs; no old program resumes.
- [ ] Verify allocation-failure shutdown and abrupt application stop behavior. Record cases the software cannot control.
- [ ] Measure load peak memory and worst-case scan time at documented file/program limits, including 20 ms scheduling; establish supported operating bounds.

Do not describe this software stop path as a safety-rated emergency stop. Publishing the student hardware workflow requires these results and resolution of any failures.
