#pragma once
#include "controller.hpp"

namespace plc_vex {
// SDK calls are isolated here; command policy and controller use no SDK types.
class DeviceDriver {
public:
  virtual ~DeviceDriver() = default;
  virtual bool attach(std::size_t tag, const plc::HardwareBinding&) = 0;
  virtual bool connected(std::size_t tag) = 0;
  virtual bool read(std::size_t tag, bool& value) = 0;
  // An analog sensor's reading in percent, as the SDK reports it; the caller limits it to 0–100.
  virtual bool analog(std::size_t tag, std::int32_t& percent) = 0;
  // A Smart Port reading, rounded to whole units, for a motor_position (degrees since start), motor_speed (rpm),
  // distance (mm, 9999 with no object), optical_brightness (percent), optical_hue (degrees), rotation_angle (degrees),
  // or rotation_position (degrees since start) tag. The caller limits brightness to 0–100 and wraps hue and angle to
  // 0–359. The driver reads a motor without commanding it.
  virtual bool feedback(std::size_t tag, std::int32_t& value) = 0;
  // Turn an optical tag's Optical Sensor light on, at full power, or off.
  virtual bool light(std::size_t tag, bool lit) = 0;
  // Set a motor_zero tag's motor position to 0, without moving or stopping it.
  virtual bool zero(std::size_t tag) = 0;
  virtual bool digital(std::size_t tag, bool value) = 0;
  // Logical state: true lights the LED. The driver owns the electrical polarity.
  virtual bool led(std::size_t tag, bool lit) = 0;
  virtual bool run(std::size_t tag, plc::Direction, double velocity_pct) = 0;
  virtual bool move(std::size_t tag, double degrees, double velocity_pct, plc::StopMode) = 0;
  virtual bool stop(std::size_t tag, plc::StopMode) = 0;
  virtual bool servo(std::size_t tag, double percent) = 0;
  virtual void disable_servo(std::size_t tag) = 0;
  virtual void release() = 0;
};
class VEXHardware final : public Hardware {
public:
  explicit VEXHardware(DeviceDriver& driver) : driver_(driver) {}
  ~VEXHardware() override;
  VEXHardware(const VEXHardware&) = delete;
  VEXHardware& operator=(const VEXHardware&) = delete;
  IoStatus configure(const plc::LoadedProgram&) override;
  IoStatus sample(plc::Values&, plc::Integers&) override;
  IoStatus write(const plc::Values&, const plc::Integers&) override;
  void shutdown() override;
  void release() override;
private:
  DeviceDriver& driver_;
  std::array<plc::HardwareBinding, plc::max_tags> bindings_{};
  plc::Values prior_{};
  // The last position move each motor was sent, so a changed target or speed starts a new one.
  std::array<double, plc::max_tags> moved_to_{}, moved_at_{};
  std::array<bool, plc::max_tags> attached_{};
  // Each Smart Port's Optical Sensor light as last commanded: -1 unknown, so the next write sends it.
  std::array<signed char, 22> lit_{};
  std::size_t count_ = 0;
  bool enabled_ = false;
};
} // namespace plc_vex
