# Physical VEX acceptance record

Status: programs uploaded from the editor run on the Brain, and every ladder example tried so far behaves as designed. What physical outputs do on a fault is still unverified: native controller tests use a fake driver and cannot establish it. Compilation and desktop tests are recorded separately in [VEX setup](../vex/README.md). Leave an item unchecked until it is observed on hardware.

With each result, record the date, Brain firmware, VEX SDK version, application commit, devices and cartridges, wiring, and who ran it. Describe what the devices did (stopping, movement, light), not just the tag values.

Students upload programs from the editor, which embeds them in the Brain application.

## Brain application and transfer

- [x] Download and launch the Brain application with the official VEX tools.
- [x] Transfer a browser-packaged binary through a USB-connected V5 Controller over VEXnet. The utility reported 100% and listed `motorLatch` in slot 3.
- [x] Upload from the editor and **Download from Brain** through a USB-connected Controller, in about 3 seconds (reported by the user, 2026-12-17; firmware versions not recorded).
- [x] Upload from the editor directly to the Brain over USB (reported by the user, 2026-12-17). The Brain shows two USB serial ports and only the first works; the second, its user port for program output, never answers, and the editor now says to choose the other port.
- [x] **Download from Brain** over direct USB: record the read time and compare the diagram with the project saved before upload. The read time is acceptable, though slower than an upload, which is sent compressed (reported by the user, 2026-12-19; the exact time and the diagram comparison were not recorded separately).
- [ ] After an upload through a Controller, the Controller reconnects to the Brain.
- [ ] The Brain shows the uploaded program's name in the chosen slot, with the chosen icon. Check each built-in icon.
- [x] The PLC brain badge looks right on the Brain screen while a program runs (reported by the user, 2026-12-17).
- [ ] Tag monitor: every tag shows by name, grouped as inputs, outputs, and internal tags; OFF is white on black and ON is black on white, readable at arm's length. An integer tag shows its value at the right of its cell, readable, including a negative ten-digit value: load the **Integer display test** example, and press each button. Pressing and releasing buttons updates the screen promptly, and the PLC badge stays clear. Integer display checked 2026-12-18: values readable, including -2147483648, at 50 scans per second; the rest of this item is still open.
- [x] Timers and counters (reported by the user, 2026-12-19), with **Load example › Timer and counter test** on 2 buttons and 2 LEDs (hold both buttons first, since a down counter starts at 0 and that loads its preset of 5):
  - The on-delay and pulse timers reach 5000, their preset, and the lights follow them. Counters count, Reset works, and the tag monitor shows values and done bits.
  - Restarting the program returns every timer and counter to rest.
  - Test fault turns off an LED that a timer drives, and it stays off after the restart.
  - The scan rate stays at 50 per second with the test's three timers and two counters.
  - **Timed runs**, a timer and counter in a motor latch, works.
- [x] Scan rate with many timers and counters: with 200 timers and 50 counters (254 tags and 253 rungs, near the 256 limits), the header stays at 50 per second while idle, while Hold runs every timer, and while Press is pressed repeatedly (reported by the user, 2026-12-19). Turning the monitor's page hides the rate until it is measured again, as designed, and it comes back at 50 per second. The program was a temporary file, not a kept example.
- [ ] Shortened values and tapping (#34): with **Load example › Math test**, after each press of Press, Total reads `1.0G`, `2.0G`, then `2.1G`, Negative `-1G`, `-2G`, then `-2G`, and every name stays readable beside its value. Tap Total: the header shows `Total: 2147483647` in place of the program name and scan rate, and follows the value. Tap it again, or a heading, and the header returns; it also returns after 10 seconds and on a page change. Holding **Test fault** still works while a tag is in the header.
- [ ] Tag monitor paging: with more tags than fit, the page number shows and the arrows page through them by touch.
- [ ] Scan rate with the monitor on: with 20 ms scans the header shows about 50/s, both while nothing changes and while buttons are pressed repeatedly. Record the numbers.

## Ladder logic

- [x] **Motor latch** example: Start turns the output on, it stays on after release, and Stop turns it off (reported by the user, 2026-12-17).
- [x] **Motor latch** example with a Smart Motor: pressing Start and Stop together stops the motor, and holding either does not change the result over repeated scans (reported by the user, 2026-12-19).
- [x] **Rung order test**: holding the button lights `InOrder` (reported by the user, 2026-12-17; the state of `OutOfOrder` not recorded). With rung 3 moved above rung 2, both LEDs light and go off on release, so the test catches a wrong order (reported by the user, 2026-12-17).
- [x] Set and reset coils, and rising and falling edge contacts (reported by the user, 2026-12-17):
  - **Edge test**: the light is on from press to release. With the button held while the program starts, it stays off until the next press. The first try failed, because the first scan ran before the Brain had sampled the new 3-wire input; the controller now waits 100 ms before the first scan, and the rebuilt binary works.
  - **Set and reset latch**: Start and Stop work, and both together stop the motor.
  - **Push on, push off**: each press switches the light once, however long it is held.
- [x] One rung driving two outputs changes both together: a Smart Motor and an LED on parallel coils (reported by the user, 2026-12-18).
- [ ] Button polarity, and what an unplugged button reads, match the wiring.
- [x] Math (reported by the user, 2026-12-19), with **Load example › Math test** on 2 buttons and 2 LEDs. On the tag monitor, after each press of Press: Total is 1000000000, 2000000000, then 2147483647 (the limit), and AtLimit lights at the third. Negative is 0 − Total; Double stops at -2147483648 from the second press; Quotient and Rest are Total ÷ 7 and the remainder (306783378 and 1 at the limit); Size is 2147483647 at the limit. Holding Hold stops the program: both LEDs go off, the screen says `PLC stopped: Scan failed` and `Division by zero` with the source ID of rung 5's Divide coil, and it stays stopped until the program restarts. Native tests do not establish any of this on a Brain. **Boxes of six** splits presses into boxes of 6 with DIV and MOD.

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
- [ ] Settings from integer tags, with **Speed steps** on a Smart Motor and then an MC29 motor: each press of Faster or Slower changes the speed by 25 while Run is held; at 125 the motor runs at full speed, and below 0 it runs the other way. Then set a Smart Motor's target from an integer tag, in position mode: changing the target while the tag is ON starts a new move, and an unchanged target does not restart a finished one. Set a servo's ON position from an integer tag and check that it follows the value, limited to 0–100.
- [x] Analog sensors, with **Analog sensor test**: the tag monitor shows each reading from 0 to 100. Turn the potentiometer end to end; cover and light the light sensor, and record which way brightness moves its reading; pass the line tracker over white and black, and record which reads higher. Each LED lights above 50%. Record how much a still reading wavers, and what an unplugged sensor reads. All three sensors pass on a Brain (reported by the user, 2026-12-19). Still to record: which way brightness moves the light sensor's reading, whether white or black reads higher on the line tracker, how much a still reading wavers, and what an unplugged sensor reads.
- [x] Smart Motor position and speed, with **Motor feedback test**: Motor on one port, and a second Smart Motor on another, turned by hand. Holding Run, the tag monitor shows Turned counting up in degrees from 0 at start, and Spin near the motor's rpm at 50%; TurnedPast comes on past 360 and stays on. Fast stays off at 50%, about 100 rpm; set Motor's velocity to 100% and check that Fast comes on above 150 rpm. Releasing Run, Spin returns to about 0. Turning the second motor by hand changes Dial, forward counting up, and DialPast is on past 90; the Brain never drives it. Point Dial at Motor's port too and check that both read the same position. Unplug either motor while running: the program stops with a fault. Record how much Spin wavers at a steady speed. These checks pass on a Brain, and at 50% Spin reads 100 ± about 5 rpm (reported by the user, 2026-12-19).
- [x] Zeroing a Smart Motor's position. In **Motor feedback test**, turn Motor past a turn, then press Reset: Turned drops to near 0 (exactly 0 with the motor still) and counts up again from there, with no jolt to the motor whether it is running or not. In **Quarter turns**, each press of Step turns the motor 90° further and holds it there, including a press while it is still moving; Stop stops it. Restart the program: the position starts from 0 again. Unplug the motor while running: the program stops with a fault. Zeroing works on a Brain (reported by the user, 2026-12-19).
- [x] Distance and Optical Sensors, with **Smart sensor test**: a Distance Sensor on port 1 and an Optical Sensor on port 2, as the example sets them, a button, and 4 LEDs. Far reads millimeters to a hand or card and 9999 with nothing in view; record the nearest and farthest readings and how much a still reading wavers; Near lights closer than 200 mm. Bright reads 0–100% and Lit lights above 50%; holding Shine lights the sensor's light, and Bright rises with something close. Hue reads near 120 for green, near 0 or 359 for red, and near 240 for blue; Green lights for green. Unplug each sensor while running: the program stops with a fault. With Shine held, unplug another sensor: the Optical light goes off. With **Stop short of a wall**, Start runs the motor until something comes within 200 mm, and Start does not run it while something is that close. These pass on a Brain (reported by the user, 2026-12-19): a still Distance reading wavers about ±3 mm, Green lights for a green object with the light on and off, Shine lights the light, and unplugging a sensor faults. Still to record: whether the light is at full power, the Distance range and 9999 with nothing in view, hue for red and blue, and **Stop short of a wall**.
- [ ] Rotation Sensor, with **Smart sensor test**, on port 3: Angle runs 0–359 and wraps, and Half is on past 180; Turns counts from 0 at start, forward up (record which way is forward), and Past lights past 360. Restart: Turns starts from 0 again, and Angle does not. Unplug it while running: the program stops with a fault. No Rotation Sensor was available on 2026-12-19.
- [x] **Fan above a setting** and **Speed knob** with a potentiometer: the fan turns on above 60% and off below 40%, and the motor speed follows the knob while Run is held. Both work on a Brain (reported by the user, 2026-12-19).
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
