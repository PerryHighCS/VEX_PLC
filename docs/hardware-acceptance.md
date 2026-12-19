# Physical VEX acceptance record

Status: programs uploaded from the editor run on the Brain, and every ladder example tried so far behaves as designed. What physical outputs do on a fault is still unverified: native controller tests use a fake driver and cannot establish it. Compilation and desktop tests are recorded separately in [VEX setup](../vex/README.md). Leave an item unchecked until it is observed on hardware.

With each result, record the date, Brain firmware, VEX SDK version, application commit, devices and cartridges, wiring, and who ran it. Describe what the devices did (stopping, movement, light), not just the tag values.

Students upload programs from the editor, which embeds them in the Brain application.

## Brain application and transfer

- [x] Download and launch the Brain application with the official VEX tools.
- [x] Transfer a browser-packaged binary through a USB-connected V5 Controller over VEXnet. The utility reported 100% and listed `motorLatch` in slot 3.
- [x] Upload from the editor and **Download from Brain** through a USB-connected Controller, in about 3 seconds (reported by the user, 2026-12-17; firmware versions not recorded).
- [x] Upload from the editor directly to the Brain over USB (reported by the user, 2026-12-17). The Brain shows two USB serial ports and only the first works; the second, its user port for program output, never answers, and the editor now says to choose the other port.
- [ ] **Download from Brain** over direct USB: record the read time and compare the diagram with the project saved before upload.
- [ ] After an upload through a Controller, the Controller reconnects to the Brain.
- [ ] The Brain shows the uploaded program's name in the chosen slot, with the chosen icon. Check each built-in icon.
- [x] The PLC brain badge looks right on the Brain screen while a program runs (reported by the user, 2026-12-17).
- [ ] Tag monitor: every tag shows by name, grouped as inputs, outputs, and internal tags; OFF is white on black and ON is black on white, readable at arm's length. An integer tag shows its value at the right of its cell, readable, including a negative ten-digit value: load the **Integer display test** example, and press each button. Pressing and releasing buttons updates the screen promptly, and the PLC badge stays clear. Integer display checked 2026-12-18: values readable, including -2147483648, at 50 scans per second; the rest of this item is still open.
- [ ] Timers and counters: an on-delay, off-delay, and pulse time to within one scan of their presets on the Brain, counters count each press once, Reset works, and their cells show the value and turn black on white while done. Check the scan rate with many timers. Restarting the program returns every timer and counter to rest, and an output a timer or counter drives goes to its safe state on a fault (Test fault) and stays off after a restart until its rung turns it on again. Native tests and the binary's markers do not establish any of this. Use **Load example › Timer and counter test**, with 2 buttons and 2 LEDs: hold both buttons first, since a down counter starts at 0 and that loads its preset of 5; then hold Hold and time the lights with a stopwatch, watch OffDelay on the tag monitor after letting go, and press Press 5 times. **Timed runs** (a timer and counter in a motor latch) and the **Timer and counter test** work on a Brain, and the scan rate stays at 50 per second with the test's three timers and two counters (reported by the user, 2026-12-19). Not yet recorded: stopwatch times, restart, Test fault, and the scan rate with many more timers.
- [ ] Tag monitor paging: with more tags than fit, the page number shows and the arrows page through them by touch.
- [ ] Scan rate with the monitor on: with 20 ms scans the header shows about 50/s, both while nothing changes and while buttons are pressed repeatedly. Record the numbers.

## Ladder logic

- [x] **Motor latch** example: Start turns the output on, it stays on after release, and Stop turns it off (reported by the user, 2026-12-17).
- [ ] **Motor latch** example with a Smart Motor: pressing Start and Stop together stops the motor, and holding either does not change the result over repeated scans.
- [x] **Rung order test**: holding the button lights `InOrder` (reported by the user, 2026-12-17; the state of `OutOfOrder` not recorded). With rung 3 moved above rung 2, both LEDs light and go off on release, so the test catches a wrong order (reported by the user, 2026-12-17).
- [x] Set and reset coils, and rising and falling edge contacts (reported by the user, 2026-12-17):
  - **Edge test**: the light is on from press to release. With the button held while the program starts, it stays off until the next press. The first try failed, because the first scan ran before the Brain had sampled the new 3-wire input; the controller now waits 100 ms before the first scan, and the rebuilt binary works.
  - **Set and reset latch**: Start and Stop work, and both together stop the motor.
  - **Push on, push off**: each press switches the light once, however long it is held.
- [x] One rung driving two outputs changes both together: a Smart Motor and an LED on parallel coils (reported by the user, 2026-12-18).
- [ ] Button polarity, and what an unplugged button reads, match the wiring.

## Devices

- [x] A VEX 3-wire LED mapped as **VEX LED** lights when its tag is ON (reported by the user, 2026-12-17).
- [x] The LED no longer flashes at program start (reported by the user, 2026-12-17). It used to: the port is low, which lights the LED, between becoming an output and the first OFF command, and setting it high first did not help. The driver now leaves the port alone until the tag first turns ON.
- [ ] **Digital output**, checked with a meter or an active-high device: high when ON, low when OFF.
- [ ] Smart Motor run mode: direction, speed, and the coast, brake, and hold stop modes.
- [ ] Smart Motor position mode: one move on each rising ON, finished while held ON, cancelled by OFF, and restarted by another rising ON. Check negative targets, the startup zero position, the stop mode at the target, and that scans stay responsive during a move.
- [ ] MC29 motor: forward, reverse, zero speed, and OFF.
- [x] With a Smart Motor, the **Motor direction**, **Brake or coast**, and **Forward and reverse pair** examples work, and holding both pair buttons stops the motor (reported by the user, 2026-12-18; the finer points below not recorded separately):
  - **Motor direction**: Run runs it forward, Run with Reverse held runs it in reverse, and pressing or releasing Reverse while running switches direction at once. Reverse alone does not move it.
  - **Brake or coast**: releasing Run lets the motor coast, and releasing Run with Brake held stops it noticeably sooner. Pressing Brake while the motor runs does not change it.
  - **Forward and reverse pair** (both tags on one port): Forward runs it forward and Back in reverse, at each tag's own speed. Both held stops it, using the stop mode, and releasing one runs it the other way.
- [ ] Repeat **Motor direction** and **Forward and reverse pair** with an MC29 motor.
- [ ] Servo: rounding to whole percent, the brief centering at the first command, the ON and OFF positions, and no movement at startup. Decide whether the mechanism is acceptable without holding torque.

## Startup, stopping, and faults

- [ ] Startup wait: an LED on a rung connected straight to the rail (always ON) lights a moment after the program starts, with no flash before. Outputs stay off for the first 100 ms while inputs are sampled.
- [x] The LED turns off when the program is stopped (reported by the user, 2026-12-17; how it was stopped not recorded).
- [ ] Stop the program from the Brain with a Smart Motor, MC29 motor, servo, LED, and digital output all ON. VEXos ends the program without running the controller's shutdown, so record what each device does.
- [ ] Stop with a latched output: with **Set and reset latch** holding a Smart Motor on, stop the program from the Brain; the motor stops. Run it again: the motor stays off until Start.
- [ ] Fault while a **Forward and reverse pair** motor runs: unplug it with Forward held. The program stops with a fault and the motor does not move after it is reconnected.
- [ ] Fault with a latched output: with **Set and reset latch** holding a Smart Motor (port 1) on, unplug the motor. The program stops with a fault and the motor does not move again. Reconnect it and restart: Motor stays off until Start. Record the screen message.
- [ ] Unplug a Smart Motor during a scan with other outputs ON: every output gets its shutdown command (motors coast, LEDs off, digital outputs low, servos released) and the program stays stopped.
- [ ] A program whose Smart Motor is missing at start never moves anything and the screen says which tag and port.
- [ ] LED dark on a fault, digital output low on a fault, MC29 stopped on a fault, and servo pulses stopped on a fault. Use the Brain's **Test fault** button, held for two seconds, to fault a program that uses only 3-wire devices.
- [ ] **Test fault**: a short touch does nothing; holding two seconds stops the program, the screen says `PLC stopped: Test fault`, every output gets its fault shutdown, and it stays stopped until the program restarts.
- [ ] Out-of-memory shutdown and an abrupt end of the application: record what the software cannot control.

## Limits

- [ ] Measure peak memory while loading and the worst-case scan time at the program limits, with 20 ms scans, to set supported operating bounds.

Do not describe the software stop path as a safety-rated emergency stop. Publishing the student hardware workflow requires these results and resolution of any failures.
