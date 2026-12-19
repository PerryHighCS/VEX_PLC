#include "plc_vex/sdk.hpp"
#include <cmath>
#include <new>

namespace plc_vex {
namespace {
vex::brakeType brake(plc::StopMode mode) {
  switch (mode) {
  case plc::StopMode::brake: return vex::brakeType::brake;
  case plc::StopMode::hold: return vex::brakeType::hold;
  default: return vex::brakeType::coast;
  }
}
}
vex::triport::port& VEXDriver::port(std::uint8_t number) {
  switch (number) {
  case 1: return brain_.ThreeWirePort.A; case 2: return brain_.ThreeWirePort.B;
  case 3: return brain_.ThreeWirePort.C; case 4: return brain_.ThreeWirePort.D;
  case 5: return brain_.ThreeWirePort.E; case 6: return brain_.ThreeWirePort.F;
  case 7: return brain_.ThreeWirePort.G; default: return brain_.ThreeWirePort.H;
  }
}
bool VEXDriver::attach(std::size_t tag, const plc::HardwareBinding& b) {
  auto& e = entries_[tag]; e.binding = b;
  switch (b.device) {
  case plc::Device::digital_input:
    e.input.reset(new vex::bumper(port(b.port))); break;
  case plc::Device::potentiometer: e.pot.reset(new vex::pot(port(b.port))); break;
  case plc::Device::light_sensor: e.light.reset(new vex::light(port(b.port))); break;
  case plc::Device::line_tracker: e.line.reset(new vex::line(port(b.port))); break;
  case plc::Device::digital_output:
    e.output.reset(new vex::digital_out(port(b.port))); e.output->set(false); break;
  case plc::Device::led:
    // A new output starts low, which lights the LED. Leave the port alone, and
    // the LED dark, until the program first turns it on.
    break;
  case plc::Device::three_wire_motor:
    e.legacy_motor.reset(new vex::motor29(port(b.port))); e.legacy_motor->stop(); break;
  case plc::Device::servo:
    // No SDK servo constructor before all configuration/device checks succeed.
    port(b.port).type(vex::triportType::digitalInput); break;
  case plc::Device::motor:
    // SDK ports are zero-based; v1 assumes the standard 18:1 cartridge.
    e.motor.reset(new vex::motor(b.port - 1, vex::gearSetting::ratio18_1, false));
    e.motor->stop(vex::brakeType::coast);
    if (!e.motor->installed()) return false;
    e.motor->resetPosition();
    e.motor->setStopping(brake(b.stop_mode));
    break;
  case plc::Device::motor_position: case plc::Device::motor_speed: case plc::Device::motor_zero:
    // A reading only: the motor, driven by another tag or by hand, is never commanded here. Its position counts
    // from 0 at start, like a driven motor's.
    e.sensed.reset(new vex::motor(b.port - 1, vex::gearSetting::ratio18_1, false));
    if (!e.sensed->installed()) return false;
    e.sensed->resetPosition();
    break;
  case plc::Device::distance:
    e.distance.reset(new vex::distance(b.port - 1));
    if (!e.distance->installed()) return false;
    break;
  case plc::Device::optical_brightness: case plc::Device::optical_hue:
    e.optical.reset(new vex::optical(b.port - 1));
    if (!e.optical->installed()) return false;
    break;
  case plc::Device::rotation_angle: case plc::Device::rotation_position:
    // The angle is absolute; the position counts from 0 at start, like a motor's.
    e.rotation.reset(new vex::rotation(b.port - 1));
    if (!e.rotation->installed()) return false;
    e.rotation->resetPosition();
    break;
  default: return false;
  }
  return true;
}
bool VEXDriver::connected(std::size_t tag) {
  const auto& e = entries_[tag];
  // Passive three-wire devices have no installed/disconnect detection.
  if (plc::linked(e.binding.device)) return e.sensed && e.sensed->installed();
  if (e.binding.device == plc::Device::distance) return e.distance && e.distance->installed();
  if (plc::optical(e.binding.device)) return e.optical && e.optical->installed();
  if (plc::smart_sensor(e.binding.device)) return e.rotation && e.rotation->installed();
  return e.binding.device != plc::Device::motor || (e.motor && e.motor->installed());
}
bool VEXDriver::read(std::size_t tag, bool& value) {
  auto& e = entries_[tag]; if (!e.input) return false;
  value = e.input->pressing(); return true;
}
bool VEXDriver::analog(std::size_t tag, std::int32_t& percent) {
  auto& e = entries_[tag];
  // A potentiometer's percent is of the raw 12-bit range, the same for both potentiometer models.
  if (e.pot) { percent = e.pot->value(vex::percentUnits::pct); return true; }
  if (e.light) { percent = e.light->brightness(vex::percentUnits::pct); return true; }
  if (e.line) { percent = e.line->reflectivity(vex::percentUnits::pct); return true; }
  return false;
}
bool VEXDriver::feedback(std::size_t tag, std::int32_t& value) {
  auto& e = entries_[tag];
  double reading;
  switch (e.binding.device) {
  case plc::Device::motor_position: if (!e.sensed) return false; reading = e.sensed->position(vex::rotationUnits::deg); break;
  case plc::Device::motor_speed: if (!e.sensed) return false; reading = e.sensed->velocity(vex::velocityUnits::rpm); break;
  case plc::Device::distance:
    // Nothing in view reads as far away.
    if (!e.distance) return false;
    reading = e.distance->isObjectDetected() ? e.distance->objectDistance(vex::distanceUnits::mm) : 9999;
    break;
  case plc::Device::optical_brightness: if (!e.optical) return false; reading = e.optical->brightness(); break;
  case plc::Device::optical_hue: if (!e.optical) return false; reading = e.optical->hue(); break;
  case plc::Device::rotation_angle: if (!e.rotation) return false; reading = e.rotation->angle(vex::rotationUnits::deg); break;
  case plc::Device::rotation_position: if (!e.rotation) return false; reading = e.rotation->position(vex::rotationUnits::deg); break;
  default: return false;
  }
  if (!std::isfinite(reading)) return false;
  // Whole units, stopping at the 32-bit range rather than wrapping.
  const double limited = reading < -2147483648.0 ? -2147483648.0 : reading > 2147483647.0 ? 2147483647.0 : reading;
  value = static_cast<std::int32_t>(std::llround(limited));
  return true;
}
bool VEXDriver::zero(std::size_t tag) {
  auto& e = entries_[tag];
  if (!e.sensed || e.binding.device != plc::Device::motor_zero) return false;
  // The position belongs to the motor, so every handle on its port, and its own moves, count from here.
  e.sensed->resetPosition();
  return true;
}
bool VEXDriver::light(std::size_t tag, bool lit) {
  auto& e = entries_[tag]; if (!e.optical) return false;
  if (lit) { e.optical->setLightPower(100, vex::percentUnits::pct); e.optical->setLight(vex::ledState::on); }
  else e.optical->setLight(vex::ledState::off);
  return true;
}
bool VEXDriver::digital(std::size_t tag, bool value) {
  auto& e = entries_[tag]; if (!e.output) return false;
  e.output->set(value); return true;
}
bool VEXDriver::led(std::size_t tag, bool lit) {
  auto& e = entries_[tag];
  if (e.binding.device != plc::Device::led) return false;
  if (!e.led) {
    if (!lit) return true; // Not an output yet, so already dark.
    e.led = new (&e.led_storage) vex::led(port(e.binding.port));
  }
  // VEX 3-wire LEDs light when the port is low; the SDK class owns that inversion.
  if (lit) e.led->on(); else e.led->off();
  return true;
}
bool VEXDriver::run(std::size_t tag, plc::Direction direction, double velocity) {
  auto& e = entries_[tag];
  const auto dir = direction == plc::Direction::forward ? vex::directionType::fwd : vex::directionType::rev;
  if (e.motor) { e.motor->spin(dir, velocity, vex::velocityUnits::pct); return true; }
  if (e.legacy_motor) { e.legacy_motor->spin(dir, velocity, vex::velocityUnits::pct); return true; }
  return false;
}
bool VEXDriver::move(std::size_t tag, double degrees, double velocity, plc::StopMode mode) {
  auto& e = entries_[tag]; if (!e.motor) return false;
  e.motor->setStopping(brake(mode));
  // Return value describes motion completion for a waiting call; this call is
  // intentionally nonblocking. Availability is checked before each scan.
  e.motor->spinToPosition(degrees, vex::rotationUnits::deg, velocity, vex::velocityUnits::pct, false);
  return true;
}
bool VEXDriver::stop(std::size_t tag, plc::StopMode mode) {
  auto& e = entries_[tag];
  if (e.motor) { e.motor->stop(brake(mode)); return true; }
  if (e.legacy_motor) { e.legacy_motor->stop(); return true; }
  return false;
}
bool VEXDriver::servo(std::size_t tag, double percent) {
  auto& e = entries_[tag];
  if (e.binding.device != plc::Device::servo) return false;
  if (!e.servo) e.servo = new (&e.servo_storage) vex::servo(port(e.binding.port));
  // SDK percentage overload is integral; explicit nearest-percent rounding.
  e.servo->setPosition(static_cast<std::int32_t>(std::lround(percent)), vex::percentUnits::pct);
  return true;
}
void VEXDriver::disable_servo(std::size_t tag) {
  auto& e = entries_[tag];
  if (e.servo) { e.servo->~servo(); e.servo = nullptr; }
  if (e.binding.device == plc::Device::servo) port(e.binding.port).type(vex::triportType::digitalInput);
}
void VEXDriver::release() {
  for (std::size_t i = 0; i < entries_.size(); ++i) {
    auto& e = entries_[i];
    // Defensive cleanup also handles partially attached devices.
    if (e.motor) e.motor->stop(vex::brakeType::coast);
    if (e.legacy_motor) e.legacy_motor->stop();
    if (e.output) e.output->set(false);
    if (e.led) { e.led->off(); e.led->~led(); e.led = nullptr; }
    disable_servo(i);
    e.motor.reset(); e.legacy_motor.reset(); e.output.reset(); e.input.reset();
    if (e.optical) e.optical->setLight(vex::ledState::off);
    e.pot.reset(); e.light.reset(); e.line.reset(); e.sensed.reset();
    e.distance.reset(); e.optical.reset(); e.rotation.reset();
    e.binding = {};
  }
}
} // namespace plc_vex
