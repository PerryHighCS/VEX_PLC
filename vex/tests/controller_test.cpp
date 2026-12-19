#include "plc_vex/hardware.hpp"
#include <algorithm>
#include <cstdlib>
#include <fstream>
#include <functional>
#include <iostream>
#include <iterator>
#include <limits>
#include <vector>
using namespace plc;
using namespace plc_vex;
namespace {
void check(bool condition, const char* label) {
  if (!condition) { std::cerr << "FAIL: " << label << '\n'; std::exit(1); }
}
struct Storage : ProgramStorage {
  std::string bytes;
  FileError result = FileError::none;
  std::size_t limit = 0;
  FileError read(const char* name, std::size_t bound, std::string& target) override {
    check(std::string(name) == program_filename, "program filename");
    limit = bound; target = bytes; return result;
  }
};
struct Event { std::string op; std::size_t tag; double value; StopMode stop = StopMode::coast; };
struct Driver : DeviceDriver {
  Values inputs{};
  std::vector<Event> events;
  std::size_t missing = max_tags, fail_attach = max_tags, fail_read = max_tags, fail_write = max_tags;
  std::size_t attaches = 0;
  bool attach(std::size_t tag, const HardwareBinding&) override { ++attaches; events.push_back({"attach",tag,0}); return tag != fail_attach; }
  bool connected(std::size_t tag) override { return tag != missing; }
  std::size_t reads = 0;
  bool read(std::size_t tag, bool& value) override { ++reads; value = inputs[tag]; return tag != fail_read; }
  Integers analogs{};
  bool analog(std::size_t tag, std::int32_t& percent) override { ++reads; percent = analogs[tag]; return tag != fail_read; }
  Integers feedbacks{};
  bool feedback(std::size_t tag, std::int32_t& value) override { ++reads; value = feedbacks[tag]; return tag != fail_read; }
  bool zero(std::size_t tag) override { events.push_back({"zero",tag,0}); return tag != fail_write; }
  bool light(std::size_t tag, bool lit) override { events.push_back({"light",tag,double(lit)}); return tag != fail_write; }
  bool digital(std::size_t tag, bool value) override { events.push_back({"digital",tag,double(value)}); return tag != fail_write; }
  bool led(std::size_t tag, bool lit) override { events.push_back({"led",tag,double(lit)}); return tag != fail_write; }
  bool run(std::size_t tag, Direction dir, double speed) override { events.push_back({"run",tag,dir == Direction::reverse ? -speed : speed}); return tag != fail_write; }
  bool move(std::size_t tag, double degrees, double, StopMode stop) override { events.push_back({"move",tag,degrees,stop}); return tag != fail_write; }
  bool stop(std::size_t tag, StopMode mode) override { events.push_back({"stop",tag,0,mode}); return tag != fail_write; }
  bool servo(std::size_t tag, double percent) override { events.push_back({"servo",tag,percent}); return tag != fail_write; }
  void disable_servo(std::size_t tag) override { events.push_back({"disable",tag,0}); }
  void release() override { events.push_back({"release",0,0}); }
  std::size_t count(const char* op) const { std::size_t n=0; for (const auto& e : events) if (e.op==op) ++n; return n; }
};
}
int main(int argc, char** argv) {
  check(argc == 2, "fixture argument");
  std::ifstream file(argv[1], std::ios::binary);
  check(bool(file), "fixture file");
  Storage storage; storage.bytes.assign(std::istreambuf_iterator<char>(file), {});
  const auto valid = storage.bytes;
  Driver driver; VEXHardware hardware(driver); PLCController controller(hardware);
  Integers ints{};
  check(controller.load(storage) && storage.limit == max_program_bytes, "load with bounded storage");
  check(driver.count("run") == 0 && driver.count("move") == 0, "no startup actuation");
  const bool starts[] = {false,true,false,false,false,true,true};
  const bool stops[] = {false,false,false,true,false,false,true};
  const bool expected[] = {false,true,true,false,false,true,false};
  const auto settle = PLCController::input_settle_ms;
  driver.inputs[0]=true;
  const auto events = driver.events.size();
  check(controller.poll(0) && controller.poll(settle-1) && controller.scans()==0, "no scan while inputs settle");
  check(driver.reads==0 && driver.events.size()==events, "settling neither samples nor drives outputs");
  check(!controller.values()[2], "outputs stay off while inputs settle");
  for (std::size_t i=0; i<7; ++i) {
    driver.inputs[0]=starts[i]; driver.inputs[1]=stops[i];
    check(controller.poll(settle + i*20) && controller.values()[2] == expected[i], "controller latch including simultaneous Stop");
  }
  check(controller.scans()==7, "scan count");
  check(controller.poll(settle+120) && controller.poll(settle+139) && controller.scans()==7, "equal/early polls do not scan");
  check(controller.poll(2000) && controller.scans()==8, "overrun produces one scan, no catch-up burst");
  check(!controller.poll(1999) && controller.status().error==ControllerError::clock && !controller.values()[2], "clock regression faults even before due");
  check(!controller.poll(3000), "fault stays latched");
  check(controller.load(storage) && controller.scans()==0 && controller.poll(5000) && controller.scans()==0, "reload resets time, state, and settling");
  driver.inputs[0]=true; driver.inputs[1]=false;
  check(!controller.poll(4999) && controller.status().error==ControllerError::clock, "clock regression faults while settling");
  check(controller.load(storage) && controller.poll(0) && controller.poll(settle) && controller.values()[2], "energize after settling");
  storage.bytes="{";
  check(!controller.load(storage) && controller.status().error==ControllerError::program && !controller.values()[2], "bad reload stops previous program");
  check(driver.events.back().op=="release" || driver.events.back().op=="stop", "shutdown before parse");
  check(!controller.poll(settle+40), "cannot resume old program");
  for (auto error : {FileError::missing,FileError::oversized,FileError::read_failed}) {
    storage.bytes=valid; storage.result=error;
    check(!controller.load(storage) && controller.status().file==error, "storage failures remain stopped");
  }
  storage.result=FileError::none; storage.bytes=valid;
  driver.fail_attach=2;
  check(!controller.load(storage) && controller.status().io.tag==2, "partial initialization failure");
  check(driver.events.back().op=="stop", "partial device receives shutdown");
  driver.fail_attach=max_tags;
  check(controller.load(storage), "recover initialization");
  driver.missing=2;
  check(controller.poll(0) && !controller.poll(settle) && controller.status().io.error==IoError::unavailable, "disconnected output stops controller");
  driver.missing=max_tags;
  check(controller.load(storage), "recover disconnect"); driver.fail_read=0;
  check(controller.poll(0) && !controller.poll(settle) && controller.status().io.error==IoError::read_failed, "read failure stops");
  driver.fail_read=max_tags;
  check(controller.load(storage), "recover read"); driver.fail_write=2;
  check(controller.poll(0) && !controller.poll(settle) && controller.status().io.error==IoError::write_failed, "write failure stops");
  driver.fail_write=max_tags;
  check(controller.load(storage) && controller.poll(0) && controller.poll(settle) && controller.scans()==1, "recover write");
  controller.stop(); check(!controller.running() && !controller.values()[2], "explicit stop");

  LoadedProgram program;
  check(bool(load_program(valid,program)), "policy fixture");
  auto& binding=program.hardware[2];
  binding.mode=MotorMode::position; binding.target_position_deg=-360.5; binding.stop_mode=StopMode::hold;
  check(bool(hardware.configure(program)), "configure position");
  driver.events.clear(); Values outputs{};
  check(bool(hardware.write(outputs, ints)), "position initial OFF");
  outputs[2]=true;
  check(bool(hardware.write(outputs, ints)) && bool(hardware.write(outputs, ints)), "position held ON");
  check(driver.count("move")==1 && driver.events.back().value==-360.5 && driver.events.back().stop==StopMode::hold, "one move per rising ON");
  outputs[2]=false; check(bool(hardware.write(outputs, ints)), "position cancellation");
  check(driver.events.back().op=="stop" && driver.events.back().stop==StopMode::hold, "normal OFF uses configured stop");
  outputs[2]=true; check(bool(hardware.write(outputs, ints)) && driver.count("move")==2, "position retrigger");
  hardware.shutdown(); check(driver.events.back().stop==StopMode::coast, "fault stop uses coast independent of normal hold");
  check(!hardware.write(outputs, ints), "fault rejects later normal writes");

  binding.device=Device::servo; binding.port=8; binding.on_position_pct=25.5; binding.off_position_pct=75.5;
  driver.events.clear(); check(bool(hardware.configure(program)) && driver.count("servo")==0, "servo never receives startup position");
  outputs[2]=false; check(bool(hardware.write(outputs, ints)) && driver.events.back().value==75.5, "servo normal OFF");
  outputs[2]=true; check(bool(hardware.write(outputs, ints)) && driver.events.back().value==25.5, "servo normal ON");
  hardware.shutdown(); check(driver.events.back().op=="disable", "servo fault disables instead of moving to OFF");
  binding.device=Device::three_wire_motor; binding.direction=Direction::reverse; binding.velocity_pct=42.5;
  check(bool(hardware.configure(program)) && bool(hardware.write(outputs, ints)), "three-wire motor");
  check(driver.events.back().op=="run" && driver.events.back().value==-42.5, "MC29 direction and velocity");
  binding.device=Device::digital_output;
  check(bool(hardware.configure(program)) && bool(hardware.write(outputs, ints)) && driver.events.back().value==1, "digital output ON");
  hardware.shutdown(); check(driver.events.back().op=="digital" && driver.events.back().value==0, "digital fault low");
  binding.device=Device::led;
  check(bool(hardware.configure(program)) && driver.events.back().op=="led" && driver.events.back().value==0, "LED starts off");
  driver.events.clear(); // Configuring shuts down the previous digital output.
  check(bool(hardware.write(outputs, ints)) && driver.events.back().op=="led" && driver.events.back().value==1, "LED ON lights");
  outputs[2]=false; check(bool(hardware.write(outputs, ints)) && driver.events.back().value==0, "LED OFF");
  outputs[2]=true; check(bool(hardware.write(outputs, ints)), "LED relight before fault");
  hardware.shutdown(); check(driver.events.back().op=="led" && driver.events.back().value==0, "LED fault off");
  check(driver.count("digital")==0, "LED never uses digital output polarity");

  // Direction from a tag: reverse while the tag is ON, switching while the motor runs.
  binding = {}; binding.device=Device::motor; binding.port=1; binding.velocity_pct=30; binding.direction_tag=0;
  check(bool(hardware.configure(program)), "configure direction from tag");
  outputs = {}; outputs[2]=true;
  check(bool(hardware.write(outputs, ints)) && driver.events.back().op=="run" && driver.events.back().value==30, "direction tag OFF runs forward");
  outputs[0]=true;
  check(bool(hardware.write(outputs, ints)) && driver.events.back().op=="run" && driver.events.back().value==-30, "direction tag ON runs reverse");
  outputs[2]=false;
  check(bool(hardware.write(outputs, ints)) && driver.events.back().op=="stop", "run tag OFF stops whatever the direction");
  binding.direction_tag=2;
  check(!hardware.configure(program), "a motor cannot take its direction from its own tag");
  binding.direction_tag=max_tags;
  check(!hardware.configure(program), "direction tag out of range");
  binding.direction_tag=no_tag; binding.direction=Direction::forward;
  // Stop mode from a tag: brake while ON, coast while OFF; a fault coasts either way.
  binding.stop_mode=StopMode::hold; binding.stop_tag=0;
  check(bool(hardware.configure(program)), "configure stop mode from tag");
  outputs = {};
  check(bool(hardware.write(outputs, ints)) && driver.events.back().op=="stop" && driver.events.back().stop==StopMode::coast, "stop tag OFF coasts");
  outputs[0]=true;
  check(bool(hardware.write(outputs, ints)) && driver.events.back().op=="stop" && driver.events.back().stop==StopMode::brake, "stop tag ON brakes");
  outputs[2]=true;
  check(bool(hardware.write(outputs, ints)) && driver.events.back().op=="run", "the run tag still runs it");
  driver.events.clear(); hardware.shutdown();
  check(driver.events.back().op=="stop" && driver.events.back().stop==StopMode::coast, "fault coasts despite the stop tag");
  {
    // A direction or stop mode from an integer tag is refused before any device attaches, even when a caller
    // skips the loader. A program without types is all Boolean.
    auto typed = program;
    typed.program.tags.push_back(Role::internal);
    typed.program.types.resize(typed.program.tags.size() - 1, TagType::boolean);
    typed.program.types.push_back(TagType::integer);
    typed.program.initial.resize(typed.program.tags.size(), 0);
    typed.hardware.push_back({});
    const auto integer = static_cast<std::uint16_t>(typed.program.tags.size() - 1);
    auto& motor = typed.hardware[2];
    motor.stop_tag = no_tag; motor.direction_tag = integer;
    auto before = driver.attaches;
    check(!hardware.configure(typed) && driver.attaches == before, "direction from an integer tag rejected before attach");
    motor.direction_tag = no_tag; motor.stop_tag = integer;
    check(!hardware.configure(typed) && driver.attaches == before, "stop mode from an integer tag rejected before attach");
    // A timer's or counter's done bit is not a Boolean tag either. Each runs from its own instruction, so the
    // program is valid, and only the motor setting is refused.
    for (const auto kind : {TagType::timer, TagType::counter}) {
      typed.program.types.back() = kind;
      Instruction run{kind == TagType::timer ? Opcode::on_delay : Opcode::count_up, integer};
      run.left.number = 5;
      typed.program.networks.push_back({{{Opcode::read, 0}, run}, 99});
      check(bool(validate(typed.program)), "a program with a running timer or counter is valid");
      motor.stop_tag = no_tag; motor.direction_tag = no_tag;
      check(bool(hardware.configure(typed)), "a timer or counter beside a motor configures");
      before = driver.attaches;
      motor.direction_tag = integer;
      check(!hardware.configure(typed) && driver.attaches == before, "direction from a timer or counter rejected before attach");
      motor.direction_tag = no_tag; motor.stop_tag = integer;
      check(!hardware.configure(typed) && driver.attaches == before, "stop mode from a timer or counter rejected before attach");
      typed.program.networks.pop_back();
    }
    typed.program.types.back() = TagType::integer;
    motor.stop_tag = 0;
    check(bool(hardware.configure(typed)), "a Boolean stop tag beside an integer tag configures");

    // Number settings from an integer tag, read from the committed integers on each write.
    motor.stop_tag = no_tag; motor.velocity_tag = integer; motor.direction = Direction::forward;
    check(bool(hardware.configure(typed)), "speed from an integer tag configures");
    Values on{}; on[2] = true; Integers n{};
    n[integer] = 40; check(bool(hardware.write(on, n)) && driver.events.back().op=="run" && driver.events.back().value==40, "speed follows the tag");
    n[integer] = 250; check(bool(hardware.write(on, n)) && driver.events.back().value==100, "speed clamps at 100");
    n[integer] = -30; check(bool(hardware.write(on, n)) && driver.events.back().value==-30, "negative speed runs the other way");
    n[integer] = -500; check(bool(hardware.write(on, n)) && driver.events.back().value==-100, "speed clamps at -100");
    motor.direction = Direction::reverse; check(bool(hardware.configure(typed)), "reverse motor with speed tag");
    n[integer] = -20; check(bool(hardware.write(on, n)) && driver.events.back().value==20, "negative speed reverses a reverse motor");
    motor.velocity_tag = 0;
    check(!hardware.configure(typed), "speed from a Boolean tag rejected");
    motor.velocity_tag = max_tags;
    check(!hardware.configure(typed), "speed tag out of range");
    motor.velocity_tag = no_tag;
    // Position from a tag: a new move when the target or speed changes while ON, none while it stays the same.
    motor.mode = MotorMode::position; motor.direction = Direction::forward; motor.stop_mode = StopMode::hold;
    motor.target_tag = integer; motor.velocity_pct = 50;
    check(bool(hardware.configure(typed)), "target from an integer tag configures");
    driver.events.clear();
    n[integer] = 90; check(bool(hardware.write(on, n)) && driver.count("move")==1 && driver.events.back().value==90, "move to the tag's target");
    check(bool(hardware.write(on, n)) && driver.count("move")==1, "unchanged target does not reissue the move");
    n[integer] = -720; check(bool(hardware.write(on, n)) && driver.count("move")==2 && driver.events.back().value==-720, "changed target starts a new move");
    motor.velocity_tag = integer; motor.target_position_deg = 45; motor.target_tag = no_tag;
    check(bool(hardware.configure(typed)), "position speed from a tag configures");
    driver.events.clear();
    n[integer] = -60; check(bool(hardware.write(on, n)) && driver.count("move")==1 && driver.events.back().value==45, "position move with a speed tag");
    n[integer] = 60; check(bool(hardware.write(on, n)) && driver.count("move")==1, "same speed size does not reissue the move");
    n[integer] = 70; check(bool(hardware.write(on, n)) && driver.count("move")==2, "changed speed reissues the move");
    Values off{}; check(bool(hardware.write(off, n)) && driver.events.back().op=="stop", "OFF stops a tag-driven move");
    motor.target_tag = 0; check(!hardware.configure(typed), "target from a Boolean tag rejected");
    motor = {}; motor.device = Device::servo; motor.port = 8; motor.on_position_tag = integer; motor.off_position_pct = 10;
    check(bool(hardware.configure(typed)), "servo position from an integer tag configures");
    n[integer] = 64; check(bool(hardware.write(on, n)) && driver.events.back().op=="servo" && driver.events.back().value==64, "servo ON position follows the tag");
    n[integer] = 120; check(bool(hardware.write(on, n)) && driver.events.back().value==100, "servo position clamps at 100");
    n[integer] = -5; check(bool(hardware.write(on, n)) && driver.events.back().value==0, "servo position clamps at 0");
    check(bool(hardware.write(off, n)) && driver.events.back().value==10, "servo OFF uses its fixed position");
    motor.on_position_tag = no_tag; motor.off_position_tag = 1;
    check(!hardware.configure(typed), "servo position from a Boolean tag rejected");
    motor = program.hardware[2];
    auto untyped = program;
    untyped.program.types.clear(); untyped.program.initial.clear();
    check(bool(hardware.configure(untyped)), "no types means Boolean selector tags");

    // Analog sensors: the integer tag becomes an input read from a three-wire port, limited to 0-100.
    auto sensing = typed;
    sensing.hardware[2] = program.hardware[2];
    sensing.program.tags.back() = Role::input;
    auto& sensor = sensing.hardware.back();
    sensor = {}; sensor.device = Device::potentiometer; sensor.port = 5;
    check(bool(validate(sensing.program)) && bool(hardware.configure(sensing)), "a potentiometer input configures");
    Values bits{}; Integers readings{};
    driver.analogs[integer] = 64;
    check(bool(hardware.sample(bits, readings)) && readings[integer] == 64, "a potentiometer reading is sampled");
    driver.analogs[integer] = 140;
    check(bool(hardware.sample(bits, readings)) && readings[integer] == 100, "a reading above 100 is limited");
    driver.analogs[integer] = -3;
    check(bool(hardware.sample(bits, readings)) && readings[integer] == 0, "a reading below 0 is limited");
    driver.fail_read = integer;
    check(hardware.sample(bits, readings).error == IoError::read_failed, "a failed analog read is reported");
    driver.fail_read = max_tags;
    for (const auto device : {Device::light_sensor, Device::line_tracker}) {
      sensor.device = device;
      check(bool(hardware.configure(sensing)), "light sensor and line tracker configure");
    }
    sensor.device = Device::digital_input;
    check(!hardware.configure(sensing), "an integer input on a digital input is rejected");
    sensor.device = Device::potentiometer; sensing.program.types.back() = TagType::boolean;
    check(!hardware.configure(sensing), "a Boolean input on a potentiometer is rejected");
    sensing.program.types.back() = TagType::integer; sensing.program.tags.back() = Role::internal;
    check(!hardware.configure(sensing), "an internal tag on a potentiometer is rejected");
    sensing.program.tags.back() = Role::input; sensor.port = 1;
    check(!hardware.configure(sensing), "a potentiometer sharing a port is rejected");

    // A Smart Motor's position and speed: read from the driven motor's port, or from a port nothing drives.
    sensor = {}; sensor.device = Device::motor_position; sensor.port = sensing.hardware[2].port;
    check(bool(hardware.configure(sensing)), "a motor position shares its motor's Smart Port");
    driver.feedbacks[integer] = -1234;
    check(bool(hardware.sample(bits, readings)) && readings[integer] == -1234, "a motor position is sampled unlimited");
    driver.events.clear();
    check(bool(hardware.write(off, readings)) && driver.count("run") + driver.count("move") + driver.count("stop") == 1,
      "only the motor's own tag commands it");
    sensor.device = Device::motor_speed; sensor.port = 21;
    check(bool(hardware.configure(sensing)), "a motor speed reads a port nothing drives");
    driver.feedbacks[integer] = 150;
    check(bool(hardware.sample(bits, readings)) && readings[integer] == 150, "a motor speed is sampled");
    driver.events.clear();
    check(bool(hardware.write(off, readings)) && driver.events.size() == 1, "a motor that is only read is never commanded");
    driver.fail_read = integer;
    check(hardware.sample(bits, readings).error == IoError::read_failed, "a failed motor reading is reported");
    driver.fail_read = max_tags; driver.missing = integer;
    check(hardware.sample(bits, readings).error == IoError::unavailable, "an unplugged motor that is only read is a fault");
    driver.missing = max_tags;
    check(bool(hardware.configure(sensing)), "reconnect");
    sensor.port = 22;
    check(!hardware.configure(sensing), "a motor speed past Smart Port 21 is rejected");
    sensor.port = 21;
    // Every setting field, each naming a valid integer tag, as a servo's or motor's would.
    for (auto field : {&HardwareBinding::velocity_tag, &HardwareBinding::target_tag, &HardwareBinding::on_position_tag,
                       &HardwareBinding::off_position_tag}) {
      for (const auto device : {Device::motor_speed, Device::potentiometer}) {
        sensor.device = device; sensor.port = device == Device::motor_speed ? 21 : 5; sensor.*field = integer;
        check(!hardware.configure(sensing), "a reading with a number setting is rejected");
        sensor.*field = no_tag;
        check(bool(hardware.configure(sensing)), "a reading without settings configures");
      }
    }
    sensor.device = Device::motor_speed; sensor.port = 21; sensing.program.types.back() = TagType::boolean;
    check(!hardware.configure(sensing), "a Boolean input on a motor speed is rejected");
    sensing.program.types.back() = TagType::integer; sensing.program.tags.back() = Role::output;
    check(!hardware.configure(sensing), "an output on a motor speed is rejected");
  }
  binding.stop_tag=2;
  check(!hardware.configure(program), "a motor cannot take its stop mode from its own tag");
  binding.stop_tag=max_tags;
  check(!hardware.configure(program), "stop mode tag out of range");
  binding.stop_tag=0; binding.mode=MotorMode::position; binding.target_position_deg=90;
  check(!hardware.configure(program), "stop mode tag in position mode rejected");
  binding.mode=MotorMode::run; binding.device=Device::three_wire_motor; binding.port=8;
  check(!hardware.configure(program), "stop mode tag on an MC29 rejected");
  binding = {}; binding.device=Device::motor; binding.port=1; binding.velocity_pct=30;
  {
    // A forward/reverse pair: two output tags on Smart Port 3.
    LoadedProgram paired;
    paired.program.tags = {Role::output, Role::output};
    paired.program.networks = {{{{Opcode::constant,0,1},{Opcode::write,0,1}},1}, {{{Opcode::constant,0,2},{Opcode::write,1,2}},2}};
    paired.hardware.resize(2);
    paired.hardware[0].device=Device::motor; paired.hardware[0].port=3; paired.hardware[0].velocity_pct=40;
    paired.hardware[0].stop_mode=StopMode::brake; paired.hardware[0].partner=1;
    paired.hardware[1]=paired.hardware[0]; paired.hardware[1].direction=Direction::reverse; paired.hardware[1].velocity_pct=60; paired.hardware[1].partner=0;
    const auto attaches=driver.attaches;
    check(bool(hardware.configure(paired)) && driver.attaches==attaches+1, "a pair attaches one motor");
    Values pair{};
    const auto command = [&](bool forward, bool reverse) {
      pair[0]=forward; pair[1]=reverse; driver.events.clear();
      check(bool(hardware.write(pair, ints)), "pair write");
      check(driver.events.size()==1 && driver.events[0].tag==0, "one command, to the shared motor");
      return driver.events[0];
    };
    auto e = command(true, false);
    check(e.op=="run" && e.value==40, "forward tag runs forward at its speed");
    e = command(false, true);
    check(e.op=="run" && e.value==-60, "reverse tag runs reverse at its speed");
    e = command(true, true);
    check(e.op=="stop" && e.stop==StopMode::brake, "both ON stops");
    e = command(false, false);
    check(e.op=="stop" && e.stop==StopMode::brake, "both OFF stops");
    driver.events.clear(); hardware.shutdown();
    check(driver.events.size()==1 && driver.events[0].op=="stop" && driver.events[0].stop==StopMode::coast, "fault stops the shared motor once");
    paired.hardware[1].direction=Direction::forward;
    check(!hardware.configure(paired), "pair with the same direction rejected");
    paired.hardware[1].direction=Direction::reverse; paired.hardware[1].partner=no_tag;
    check(!hardware.configure(paired), "shared port without a partner rejected");

    // Zeroing a Smart Motor's position: Move, in position mode on port 5, Home zeroing it, and Dial on port 6, which
    // nothing drives.
    LoadedProgram homing;
    homing.program.tags = {Role::output, Role::output, Role::output};
    homing.program.networks = {{{{Opcode::constant,0,1},{Opcode::write,0,1}},1}, {{{Opcode::constant,0,2},{Opcode::write,1,2}},2},
      {{{Opcode::constant,0,3},{Opcode::write,2,3}},3}};
    homing.hardware.resize(3);
    auto& move = homing.hardware[0];
    move.device = Device::motor; move.port = 5; move.mode = MotorMode::position; move.target_position_deg = 90; move.velocity_pct = 50;
    move.stop_mode = StopMode::hold;
    homing.hardware[1].device = Device::motor_zero; homing.hardware[1].port = 5;
    homing.hardware[2].device = Device::motor_zero; homing.hardware[2].port = 6;
    check(bool(hardware.configure(homing)), "a zero shares its motor's port, or names one nothing drives");
    Values out{};
    const auto zeroing = [&](bool moving, bool home, bool dial) {
      out[0] = moving; out[1] = home; out[2] = dial; driver.events.clear();
      check(bool(hardware.write(out, ints)), "zero write");
      std::string ops;
      for (const auto& event : driver.events) ops += event.op + std::to_string(event.tag) + " ";
      return ops;
    };
    check(zeroing(true, false, false) == "move0 ", "turning ON starts a move");
    check(zeroing(true, false, false).empty(), "an unchanged move is not sent again");
    check(zeroing(true, true, false) == "zero1 move0 ", "a zero comes first, and the move that is ON starts again from it");
    check(zeroing(true, true, false).empty(), "a zero staying ON does nothing more");
    check(zeroing(true, false, false).empty(), "a zero turning OFF does nothing");
    check(zeroing(true, false, true) == "zero2 ", "a zero on another port leaves the move alone");
    check(zeroing(false, true, false) == "zero1 stop0 ", "a zero never starts a motor that is OFF");
    driver.events.clear(); hardware.shutdown();
    check(driver.events.size() == 1 && driver.events[0].op == "stop", "a fault commands no zero");
    check(bool(hardware.configure(homing)), "reconfigure");
    driver.fail_write = 1; out = {}; out[1] = true;
    check(hardware.write(out, ints).error == IoError::write_failed && hardware.write(out, ints).error == IoError::unavailable,
      "a failed zero stops the controller");
    driver.fail_write = max_tags;
    check(bool(hardware.configure(homing)), "reconfigure");
    driver.missing = 2; out = {};
    check(hardware.write(out, ints).error == IoError::unavailable, "a missing motor that is only zeroed is a fault");
    driver.missing = max_tags;
    homing.program.tags[1] = Role::input;
    check(!hardware.configure(homing), "an input on a motor zero is rejected");
    homing.program.tags[1] = Role::output; homing.hardware[1].port = 22;
    check(!hardware.configure(homing), "a motor zero past Smart Port 21 is rejected");
    homing.hardware[1].port = 5; homing.hardware[1].partner = 0;
    check(!hardware.configure(homing), "a motor zero with a partner is rejected");

    // Smart Port sensors: Lamp (a bit, tag 0) lights the Optical Sensor on port 4, read as Bright (1) and Hue (2); Far
    // (3) is a Distance Sensor on port 7, and Angle (4) a Rotation Sensor on port 8.
    LoadedProgram seeing;
    seeing.program.tags = {Role::output, Role::input, Role::input, Role::input, Role::input};
    seeing.program.types = {TagType::boolean, TagType::integer, TagType::integer, TagType::integer, TagType::integer};
    seeing.program.initial = {0, 0, 0, 0, 0};
    seeing.program.networks = {{{{Opcode::constant,0,1},{Opcode::write,0,1}},1}};
    seeing.hardware.resize(5);
    seeing.hardware[0].device = Device::led; seeing.hardware[0].port = 1;
    for (std::size_t i : {1, 2}) {
      seeing.hardware[i].device = i == 1 ? Device::optical_brightness : Device::optical_hue;
      seeing.hardware[i].port = 4; seeing.hardware[i].light_tag = 0;
    }
    seeing.hardware[3].device = Device::distance; seeing.hardware[3].port = 7;
    seeing.hardware[4].device = Device::rotation_angle; seeing.hardware[4].port = 8;
    check(bool(validate(seeing.program)), "sensor program validates");
    driver.events.clear();
    check(bool(hardware.configure(seeing)), "Smart Port sensors configure, two readings sharing the Optical Sensor");
    check(driver.count("light") == 1 && driver.events.back().op == "light" && driver.events.back().value == 0,
      "startup turns the light off once for the sensor");
    Values seen{}; Integers sensed{};
    driver.feedbacks[1] = 140; driver.feedbacks[2] = 360; driver.feedbacks[3] = 9999; driver.feedbacks[4] = -1;
    check(bool(hardware.sample(seen, sensed)) && sensed[1] == 100 && sensed[2] == 0 && sensed[3] == 9999 && sensed[4] == 359,
      "brightness stops at 100, hue and angle wrap, and distance is as read");
    driver.feedbacks[1] = -2; driver.feedbacks[2] = 725; driver.feedbacks[4] = 90;
    check(bool(hardware.sample(seen, sensed)) && sensed[1] == 0 && sensed[2] == 5 && sensed[4] == 90, "brightness stops at 0");
    const auto lighting = [&](bool lamp) {
      seen = {}; seen[0] = lamp; driver.events.clear();
      check(bool(hardware.write(seen, sensed)), "light write");
      std::string ops;
      for (const auto& event : driver.events) if (event.op == "light") ops += event.op + std::to_string(event.tag) + "=" + std::to_string(int(event.value)) + " ";
      return ops;
    };
    check(lighting(false).empty(), "a light already off is not sent again");
    check(lighting(true) == "light1=1 ", "the light tag turning ON lights the sensor once");
    check(lighting(true).empty(), "a light staying on is not sent again");
    check(lighting(false) == "light1=0 ", "the light tag turning OFF darkens it");
    lighting(true); driver.events.clear(); hardware.shutdown();
    check(driver.count("light") == 1 && driver.events[1].op == "light" && driver.events[1].value == 0, "a fault turns the light off");
    seeing.hardware[1].light_tag = seeing.hardware[2].light_tag = no_tag; seeing.hardware[1].light = seeing.hardware[2].light = true;
    check(bool(hardware.configure(seeing)) && lighting(false) == "light1=1 " && lighting(true).empty(), "a fixed light stays on");
    driver.fail_read = 3;
    check(hardware.sample(seen, sensed).error == IoError::read_failed, "a failed sensor reading is reported");
    driver.fail_read = max_tags;
    check(bool(hardware.configure(seeing)), "reconfigure");
    driver.missing = 4;
    check(hardware.sample(seen, sensed).error == IoError::unavailable, "an unplugged sensor is a fault");
    driver.missing = max_tags;
    driver.fail_write = 1;
    check(bool(hardware.configure(seeing)) && hardware.write(seen, sensed).error == IoError::write_failed, "a failed light stops the controller");
    driver.fail_write = max_tags;
    // A failed OFF leaves the light unknown, so shutdown sends OFF again; a failed shutdown OFF is tried by the port's
    // other reading, and again by the next shutdown, until one succeeds.
    auto tagged = seeing;
    tagged.hardware[1].light = tagged.hardware[2].light = false; tagged.hardware[1].light_tag = tagged.hardware[2].light_tag = 0;
    check(bool(hardware.configure(tagged)) && lighting(true) == "light1=1 ", "light on");
    driver.fail_write = 1; seen = {}; driver.events.clear();
    check(hardware.write(seen, sensed).error == IoError::write_failed, "a failed OFF stops the controller");
    std::string offs;
    for (const auto& event : driver.events) if (event.op == "light") offs += std::to_string(event.tag) + "=" + std::to_string(int(event.value)) + " ";
    check(offs == "1=0 1=0 2=0 ", "after a failed OFF, shutdown turns the light off, through the other reading when the first fails");
    driver.fail_write = max_tags; driver.events.clear(); hardware.shutdown();
    check(driver.count("light") == 0, "a light known to be off is not sent again");
    const auto rejects = [&](const char* label, const std::function<void(LoadedProgram&)>& change) {
      auto changed = seeing; change(changed);
      check(!hardware.configure(changed), label);
    };
    rejects("readings of one Optical Sensor with different lights", [](LoadedProgram& p) { p.hardware[2].light = false; });
    rejects("readings of one Optical Sensor with different light tags", [](LoadedProgram& p) { p.hardware[1].light_tag = 0; });
    rejects("a light from an integer tag", [](LoadedProgram& p) { p.hardware[1].light_tag = p.hardware[2].light_tag = 3; });
    rejects("a light tag out of range", [](LoadedProgram& p) { p.hardware[1].light_tag = p.hardware[2].light_tag = max_tags; });
    rejects("a light on a distance", [](LoadedProgram& p) { p.hardware[3].light = true; });
    rejects("a light tag on a rotation", [](LoadedProgram& p) { p.hardware[4].light_tag = 0; });
    rejects("a speed tag on a distance", [](LoadedProgram& p) { p.hardware[3].velocity_tag = 1; });
    rejects("two kinds of sensor on one port", [](LoadedProgram& p) { p.hardware[4].port = 7; });
    rejects("a sensor on a Smart Motor's port", [](LoadedProgram& p) {
      p.hardware[0] = {}; p.hardware[0].device = Device::motor; p.hardware[0].port = 7; p.hardware[0].velocity_pct = 50; });
    rejects("a motor reading on a sensor's port", [](LoadedProgram& p) { p.hardware[3].device = Device::motor_speed; p.hardware[3].port = 4; });
    rejects("a sensor past Smart Port 21", [](LoadedProgram& p) { p.hardware[3].port = 22; });
    rejects("a Boolean input on a distance", [](LoadedProgram& p) { p.program.types[3] = TagType::boolean; });
    rejects("an output on a rotation", [](LoadedProgram& p) { p.program.tags[4] = Role::output; });
    paired.hardware[1].partner=0; paired.hardware[1].stop_mode=StopMode::hold;
    check(!hardware.configure(paired), "pair with different stop modes rejected");
  }

  // Typed configurations cannot bypass the adapter's independent validation.
  const auto before=driver.attaches;
  binding.port=1; binding.device=Device::servo;
  check(!hardware.configure(program) && driver.attaches==before, "shared port conflict rejected before attach");
  binding.port=8; binding.on_position_pct=std::numeric_limits<double>::quiet_NaN();
  check(!hardware.configure(program), "nonfinite typed settings rejected");
  binding.on_position_pct=50; binding.device=static_cast<Device>(99);
  check(!hardware.configure(program), "unknown typed device rejected");
  program.hardware[2] = {Device::digital_output,8};
  program.program.tags.push_back(Role::output);
  program.program.types.push_back(TagType::boolean);
  program.program.initial.push_back(0);
  program.program.networks.push_back({{{Opcode::constant,0,7},{Opcode::write,3,7}},7});
  program.hardware.push_back({Device::servo,7});
  check(bool(hardware.configure(program)), "multiple outputs configure");
  driver.events.clear(); driver.fail_write=2;
  check(!hardware.write(outputs, ints) && driver.events.back().op=="disable" && driver.events.back().tag==3, "shutdown continues past failed first output");
  driver.fail_write=max_tags;
  hardware.release(); driver.events.clear(); hardware.shutdown();
  check(driver.events.empty(), "release leaves no stale device commands");

  // The Test fault button stops a program through the fault path, and it stays stopped until loaded again.
  {
    storage.bytes = valid; storage.result = FileError::none;
    Driver bench; VEXHardware bench_hardware(bench); PLCController bench_controller(bench_hardware);
    check(bench_controller.load(storage), "load for the test fault");
    bench.inputs[0] = true;
    check(bench_controller.poll(0) && bench_controller.poll(settle) && bench_controller.values()[2], "running before the test fault");
    const auto commands = bench.events.size();
    bench_controller.test_fault();
    check(!bench_controller.running() && bench_controller.status().error == ControllerError::test, "test fault stops the program");
    check(bench.events.size() > commands && bench.events.back().op != "release", "test fault sends every output its fault shutdown");
    check(!bench_controller.values()[2], "test fault leaves outputs off");
    check(!bench_controller.poll(settle + 20) && !bench_controller.running(), "test fault latches");
    bench_controller.test_fault();
    check(bench_controller.status().error == ControllerError::test, "a second test fault changes nothing");
    check(bench_controller.load(storage) && bench_controller.running(), "loading again restarts after a test fault");
  }
  // A DIV by zero fails the scan: the controller stops with a scan error naming the instruction, sends every
  // output its fault shutdown, and stays stopped.
  {
    storage.bytes = R"({"format":"vex-plc","version":2,"name":"synthetic-divide-by-zero","scanIntervalMs":20,
      "tags":[{"name":"I0","type":"bool","role":"input"},{"name":"Q0","type":"bool","role":"output"},
        {"name":"Zero","type":"int","role":"internal"}],
      "networks":[{"sourceNodeId":1,"evaluate":[["CONST",true],["WRITE","Q0"]],"instructionSourceNodeIds":[1,1]},
        {"sourceNodeId":2,"evaluate":[["READ","I0"],["DIV",1,"Zero","Zero"]],"instructionSourceNodeIds":[2,42]}],
      "hardware":{"I0":{"device":"digitalInput","port":"A"},"Q0":{"device":"led","port":"H"}}})";
    Driver bench; VEXHardware bench_hardware(bench); PLCController bench_controller(bench_hardware);
    check(bench_controller.load(storage), "load the division program");
    check(bench_controller.poll(0) && bench_controller.poll(settle) && bench_controller.values()[1], "runs while the DIV's rung is off");
    bench.inputs[0] = true;
    check(!bench_controller.poll(settle + 20) && !bench_controller.running(), "a division by zero stops the program");
    const auto& status = bench_controller.status();
    check(status.error == ControllerError::scan && status.scan.error == Error::divide_by_zero && status.scan.source_node_id == 42,
      "the stop names the division and its source");
    check(bench.events.back().op == "led" && bench.events.back().value == 0 && !bench_controller.values()[1], "a division by zero turns outputs off");
    check(!bench_controller.poll(settle + 40) && !bench_controller.running(), "a division by zero latches");
    storage.bytes = valid;
  }
  std::cout << "Controller/adapter checks passed: latch, scheduling, reloads, faults, command policies\n";
}
