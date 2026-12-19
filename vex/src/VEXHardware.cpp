#include "plc_vex/hardware.hpp"
#include <cmath>

namespace plc_vex {
using namespace plc;
namespace {
bool percent(double n) { return std::isfinite(n) && n >= 0 && n <= 100; }
bool valid_stop(StopMode s) { return s == StopMode::coast || s == StopMode::brake || s == StopMode::hold; }
bool valid_direction(Direction d) { return d == Direction::forward || d == Direction::reverse; }
double clamp(double n, double low, double high) { return n < low ? low : n > high ? high : n; }
Direction flip(Direction d) { return d == Direction::forward ? Direction::reverse : Direction::forward; }
}
VEXHardware::~VEXHardware() { release(); }
IoStatus VEXHardware::configure(const LoadedProgram& program) {
  release();
  const auto size = program.program.tags.size();
  if (!validate(program.program) || size != program.hardware.size() || size > max_tags)
    return {IoError::invalid_configuration};
  std::array<std::uint16_t, 8> threewire;
  std::array<std::uint16_t, 21> smart, device;
  threewire.fill(no_tag); smart.fill(no_tag); device.fill(no_tag);
  // A tag that sets a motor's direction or stop mode is ON or OFF. No types means every tag is Boolean.
  const auto boolean = [&](std::uint16_t tag) { return program.program.types.empty() || program.program.types[tag] == TagType::boolean; };
  // A number setting from a tag needs an integer tag.
  const auto number = [&](std::uint16_t tag) {
    return tag == no_tag || (tag < size && !program.program.types.empty() && program.program.types[tag] == TagType::integer);
  };
  // Revalidate all typed bindings before constructing any SDK devices.
  for (std::size_t i = 0; i < size; ++i) {
    const auto& b = program.hardware[i];
    const auto role = program.program.tags[i];
    if (role == Role::internal) {
      if (b.device != Device::none) return {IoError::invalid_configuration, i};
      continue;
    }
    // A Boolean input needs a digital input, an integer input a reading (an analog sensor, or a Smart Motor's
    // position or speed), and an output neither.
    const bool integer = !program.program.types.empty() && program.program.types[i] == TagType::integer;
    if (role == Role::input ? (integer ? !reading(b.device) : b.device != Device::digital_input) :
        b.device == Device::digital_input || reading(b.device)) return {IoError::invalid_configuration, i};
    switch (b.device) {
    case Device::digital_input: case Device::digital_output: case Device::led:
    case Device::potentiometer: case Device::light_sensor: case Device::line_tracker:
    case Device::motor_position: case Device::motor_speed: case Device::motor_zero:
    case Device::distance: case Device::optical_brightness: case Device::optical_hue:
    case Device::rotation_angle: case Device::rotation_position: break;
    case Device::three_wire_motor:
      if (!percent(b.velocity_pct) || (b.direction_tag == no_tag && !valid_direction(b.direction))) return {IoError::invalid_configuration, i};
      break;
    case Device::servo:
      if (!percent(b.on_position_pct) || !percent(b.off_position_pct)) return {IoError::invalid_configuration, i};
      break;
    case Device::motor:
      if (!percent(b.velocity_pct) || !valid_stop(b.stop_mode) ||
          (b.mode != MotorMode::run && b.mode != MotorMode::position) ||
          (b.mode == MotorMode::run && b.direction_tag == no_tag && !valid_direction(b.direction)) ||
          (b.mode == MotorMode::position && (b.direction_tag != no_tag || b.stop_tag != no_tag)) ||
          (b.mode == MotorMode::position && !std::isfinite(b.target_position_deg))) return {IoError::invalid_configuration, i};
      break;
    default: return {IoError::invalid_configuration, i};
    }
    if (b.port == 0 || b.port > (plc::smart(b.device) ? 21 : 8)) return {IoError::invalid_configuration, i};
    if (!number(b.velocity_tag) || !number(b.target_tag) || !number(b.on_position_tag) || !number(b.off_position_tag))
      return {IoError::invalid_configuration, i};
    if (b.direction_tag != no_tag && (b.direction_tag >= size || b.direction_tag == i || !boolean(b.direction_tag)))
      return {IoError::invalid_configuration, i};
    if (b.stop_tag != no_tag && (b.device != Device::motor || b.stop_tag >= size || b.stop_tag == i || !boolean(b.stop_tag)))
      return {IoError::invalid_configuration, i};
    // A reading and a motor zero take no settings, except an Optical Sensor's light; nothing else has a light.
    if ((reading(b.device) || b.device == Device::motor_zero) && (b.partner != no_tag || b.direction_tag != no_tag || b.stop_tag != no_tag || b.velocity_tag != no_tag ||
        b.target_tag != no_tag || b.on_position_tag != no_tag || b.off_position_tag != no_tag)) return {IoError::invalid_configuration, i};
    if (!optical(b.device) && (b.light || b.light_tag != no_tag)) return {IoError::invalid_configuration, i};
    if (b.light_tag != no_tag && (b.light_tag >= size || b.light_tag == i || !boolean(b.light_tag)))
      return {IoError::invalid_configuration, i};
    if (plc::smart(b.device)) {
      // A Smart Port holds one device, which any number of its readings, and a motor's zeros, may name. Readings of one
      // Optical Sensor agree on its light.
      auto& first = device[b.port - 1];
      if (first == no_tag) first = static_cast<std::uint16_t>(i);
      else {
        const auto& other = program.hardware[first];
        if (smart_family(other.device) != smart_family(b.device) ||
            (optical(b.device) && (other.light != b.light || other.light_tag != b.light_tag))) return {IoError::invalid_configuration, i};
      }
      if (b.device != Device::motor) continue;
    }
    // A port has one tag, or the two tags of a forward/reverse pair that name each other.
    if (b.partner != no_tag && (b.partner >= size || b.partner == i || program.hardware[b.partner].partner != i ||
        !motor_pair(b, program.hardware[b.partner]))) return {IoError::invalid_configuration, i};
    auto& owner = b.device == Device::motor ? smart[b.port - 1] : threewire[b.port - 1];
    if (owner != no_tag && owner != b.partner) return {IoError::invalid_configuration, i};
    if (owner == no_tag) owner = static_cast<std::uint16_t>(i);
  }
  count_ = size;
  for (std::size_t i = 0; i < count_; ++i) {
    bindings_[i] = program.hardware[i];
    if (bindings_[i].device == Device::none) continue;
    // A pair shares one device, attached once for the lower tag.
    if (bindings_[i].partner < i) continue;
    // Include a partially attached device in cleanup if attach fails.
    attached_[i] = true;
    if (!driver_.attach(i, bindings_[i]) || !driver_.connected(i)) {
      shutdown(); return {IoError::unavailable, i};
    }
  }
  shutdown(); // Startup uses fault-neutral commands; first successful scan applies ordinary OFF.
  enabled_ = true;
  return {};
}
IoStatus VEXHardware::sample(Values& values, Integers& readings) {
  values.fill(false);
  readings.fill(0);
  if (!enabled_) return {IoError::unavailable};
  for (std::size_t i = 0; i < count_; ++i) {
    if (!attached_[i]) continue;
    if (!driver_.connected(i)) return {IoError::unavailable, i};
    if (bindings_[i].device == Device::digital_input && !driver_.read(i, values[i])) return {IoError::read_failed, i};
    if (analog(bindings_[i].device)) {
      std::int32_t percent = 0;
      if (!driver_.analog(i, percent)) return {IoError::read_failed, i};
      readings[i] = percent < 0 ? 0 : percent > 100 ? 100 : percent;
    }
    const auto d = bindings_[i].device;
    if (feedback(d) || smart_sensor(d)) {
      std::int32_t value = 0;
      if (!driver_.feedback(i, value)) return {IoError::read_failed, i};
      // Rounding can give 360 for 359.6°, and a reading may fall outside its range; hue and angle wrap, brightness stops.
      if (d == Device::optical_hue || d == Device::rotation_angle) value = (value % 360 + 360) % 360;
      if (d == Device::optical_brightness) value = value < 0 ? 0 : value > 100 ? 100 : value;
      readings[i] = value;
    }
  }
  return {};
}
IoStatus VEXHardware::write(const Values& values, const Integers& integers) {
  if (!enabled_) return {IoError::unavailable};
  // Check availability before sending any normal output commands.
  for (std::size_t i = 0; i < count_; ++i)
    if (attached_[i] && !driver_.connected(i)) return {IoError::unavailable, i};
  // A zero tag turning ON sets its motor's position to 0 before any motor is commanded, so a position move that is ON
  // on that port starts again, measured from the new zero.
  std::array<bool, 22> zeroed{};
  for (std::size_t i = 0; i < count_; ++i) {
    if (bindings_[i].device != Device::motor_zero || !values[i] || prior_[i]) continue;
    if (!driver_.zero(i)) { shutdown(); return {IoError::write_failed, i}; }
    zeroed[bindings_[i].port] = true;
  }
  for (std::size_t i = 0; i < count_; ++i) {
    const auto& b = bindings_[i];
    bool ok = true;
    switch (b.device) {
    case Device::digital_output: ok = driver_.digital(i, values[i]); break;
    case Device::led: ok = driver_.led(i, values[i]); break;
    case Device::three_wire_motor:
    case Device::motor: {
      if (b.partner < i) break; // The pair's lower tag commands the shared device.
      bool on = values[i];
      auto direction = b.direction_tag == no_tag ? b.direction : values[b.direction_tag] ? Direction::reverse : Direction::forward;
      // A speed from a tag is clamped to -100...100.
      const auto speed = [&](const HardwareBinding& m) { return m.velocity_tag == no_tag ? m.velocity_pct : clamp(integers[m.velocity_tag], -100, 100); };
      auto velocity = speed(b);
      if (b.partner != no_tag) {
        // Exactly one tag of a pair ON runs the motor its way; both ON, like neither, stops it.
        const auto& other = bindings_[b.partner];
        if (values[b.partner]) {
          if (on) on = false;
          else { on = true; direction = other.direction; velocity = speed(other); }
        }
      }
      // Running, a negative speed turns the motor the other way; a move uses the speed's size.
      if (velocity < 0) { velocity = -velocity; direction = flip(direction); }
      const auto stop = b.device != Device::motor ? StopMode::coast :
        b.stop_tag == no_tag ? b.stop_mode : values[b.stop_tag] ? StopMode::brake : StopMode::coast;
      if (!on) ok = driver_.stop(i, stop);
      else if (b.device == Device::three_wire_motor || b.mode == MotorMode::run) ok = driver_.run(i, direction, velocity);
      else {
        // A move starts when the tag turns ON, when its target or speed changes while it stays ON, or when its port is zeroed.
        const double target = b.target_tag == no_tag ? b.target_position_deg : integers[b.target_tag];
        if (!prior_[i] || target != moved_to_[i] || velocity != moved_at_[i] || zeroed[b.port]) {
          ok = driver_.move(i, target, velocity, b.stop_mode);
          moved_to_[i] = target; moved_at_[i] = velocity;
        }
      }
      break;
    }
    case Device::optical_brightness: case Device::optical_hue: {
      // The port's light, sent when it changes. Readings of one sensor agree on it, so the first sends it.
      const bool lit = b.light_tag == no_tag ? b.light : values[b.light_tag];
      // A failed command leaves the light unknown, so the fault shutdown that follows still turns it off.
      if (lit_[b.port] != lit) { ok = driver_.light(i, lit); lit_[b.port] = ok ? lit : -1; }
      break;
    }
    case Device::servo: {
      // A position from a tag is clamped to 0-100.
      const auto tag = values[i] ? b.on_position_tag : b.off_position_tag;
      ok = driver_.servo(i, tag != no_tag ? clamp(integers[tag], 0, 100) : values[i] ? b.on_position_pct : b.off_position_pct);
      break;
    }
    default: break;
    }
    if (!ok) { shutdown(); return {IoError::write_failed, i}; }
  }
  prior_ = values;
  return {};
}
void VEXHardware::shutdown() {
  enabled_ = false;
  for (std::size_t i = 0; i < count_; ++i) {
    if (!attached_[i]) continue;
    switch (bindings_[i].device) {
    case Device::motor: driver_.stop(i, StopMode::coast); break;
    case Device::three_wire_motor: driver_.stop(i, StopMode::coast); break;
    case Device::digital_output: driver_.digital(i, false); break;
    case Device::led: driver_.led(i, false); break;
    case Device::servo: driver_.disable_servo(i); break;
    case Device::optical_brightness: case Device::optical_hue:
      // Only a light known to be off is skipped; after a failure, the port's other readings, and later shutdowns, try again.
      if (lit_[bindings_[i].port] != 0 && driver_.light(i, false)) lit_[bindings_[i].port] = 0;
      break;
    default: break;
    }
  }
  prior_.fill(false);
}
void VEXHardware::release() {
  shutdown(); driver_.release();
  count_ = 0; attached_.fill(false); prior_.fill(false); lit_.fill(-1);
}
} // namespace plc_vex
