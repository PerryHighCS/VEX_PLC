#include "plc_vex/hardware.hpp"
#include <cmath>

namespace plc_vex {
using namespace plc;
namespace {
bool percent(double n) { return std::isfinite(n) && n >= 0 && n <= 100; }
bool valid_stop(StopMode s) { return s == StopMode::coast || s == StopMode::brake || s == StopMode::hold; }
bool valid_direction(Direction d) { return d == Direction::forward || d == Direction::reverse; }
}
VEXHardware::~VEXHardware() { release(); }
IoStatus VEXHardware::configure(const LoadedProgram& program) {
  release();
  const auto size = program.program.tags.size();
  if (!validate(program.program) || size != program.hardware.size() || size > max_tags)
    return {IoError::invalid_configuration};
  std::array<bool, 8> threewire{};
  std::array<bool, 21> smart{};
  // Revalidate all typed bindings before constructing any SDK devices.
  for (std::size_t i = 0; i < size; ++i) {
    const auto& b = program.hardware[i];
    const auto role = program.program.tags[i];
    if (role == Role::internal) {
      if (b.device != Device::none) return {IoError::invalid_configuration, i};
      continue;
    }
    if ((role == Role::input) != (b.device == Device::digital_input)) return {IoError::invalid_configuration, i};
    switch (b.device) {
    case Device::digital_input: case Device::digital_output: case Device::led: break;
    case Device::three_wire_motor:
      if (!percent(b.velocity_pct) || !valid_direction(b.direction)) return {IoError::invalid_configuration, i};
      break;
    case Device::servo:
      if (!percent(b.on_position_pct) || !percent(b.off_position_pct)) return {IoError::invalid_configuration, i};
      break;
    case Device::motor:
      if (!percent(b.velocity_pct) || !valid_stop(b.stop_mode) ||
          (b.mode != MotorMode::run && b.mode != MotorMode::position) ||
          (b.mode == MotorMode::run && !valid_direction(b.direction)) ||
          (b.mode == MotorMode::position && !std::isfinite(b.target_position_deg))) return {IoError::invalid_configuration, i};
      break;
    default: return {IoError::invalid_configuration, i};
    }
    if (b.port == 0 || b.port > (b.device == Device::motor ? 21 : 8)) return {IoError::invalid_configuration, i};
    bool& used = b.device == Device::motor ? smart[b.port - 1] : threewire[b.port - 1];
    if (used) return {IoError::invalid_configuration, i};
    used = true;
  }
  count_ = size;
  for (std::size_t i = 0; i < count_; ++i) {
    bindings_[i] = program.hardware[i];
    if (bindings_[i].device == Device::none) continue;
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
IoStatus VEXHardware::sample(Values& values) {
  values.fill(false);
  if (!enabled_) return {IoError::unavailable};
  for (std::size_t i = 0; i < count_; ++i) {
    if (!attached_[i]) continue;
    if (!driver_.connected(i)) return {IoError::unavailable, i};
    if (bindings_[i].device == Device::digital_input && !driver_.read(i, values[i])) return {IoError::read_failed, i};
  }
  return {};
}
IoStatus VEXHardware::write(const Values& values) {
  if (!enabled_) return {IoError::unavailable};
  // Check availability before sending any normal output commands.
  for (std::size_t i = 0; i < count_; ++i)
    if (attached_[i] && !driver_.connected(i)) return {IoError::unavailable, i};
  for (std::size_t i = 0; i < count_; ++i) {
    const auto& b = bindings_[i];
    bool ok = true;
    switch (b.device) {
    case Device::digital_output: ok = driver_.digital(i, values[i]); break;
    case Device::led: ok = driver_.led(i, values[i]); break;
    case Device::three_wire_motor:
      ok = values[i] ? driver_.run(i, b.direction, b.velocity_pct) : driver_.stop(i, StopMode::coast); break;
    case Device::motor:
      if (!values[i]) ok = driver_.stop(i, b.stop_mode);
      else if (b.mode == MotorMode::run) ok = driver_.run(i, b.direction, b.velocity_pct);
      else if (!prior_[i]) ok = driver_.move(i, b.target_position_deg, b.velocity_pct, b.stop_mode);
      break;
    case Device::servo: ok = driver_.servo(i, values[i] ? b.on_position_pct : b.off_position_pct); break;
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
    default: break;
    }
  }
  prior_.fill(false);
}
void VEXHardware::release() {
  shutdown(); driver_.release();
  count_ = 0; attached_.fill(false); prior_.fill(false);
}
} // namespace plc_vex
