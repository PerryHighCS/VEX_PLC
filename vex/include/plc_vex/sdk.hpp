#pragma once
#include "hardware.hpp"
#include "v5.h"
#include "v5_vcs.h"
#include <memory>
#include <type_traits>

namespace plc_vex {
class VEXDriver final : public DeviceDriver {
public:
  explicit VEXDriver(vex::brain& brain) : brain_(brain) {}
  ~VEXDriver() override { release(); }
  bool attach(std::size_t, const plc::HardwareBinding&) override;
  bool connected(std::size_t) override;
  bool read(std::size_t, bool&) override;
  bool analog(std::size_t, std::int32_t&) override;
  bool feedback(std::size_t, std::int32_t&) override;
  bool zero(std::size_t) override;
  bool light(std::size_t, bool) override;
  bool digital(std::size_t, bool) override;
  bool led(std::size_t, bool) override;
  bool run(std::size_t, plc::Direction, double) override;
  bool move(std::size_t, double, double, plc::StopMode) override;
  bool stop(std::size_t, plc::StopMode) override;
  bool servo(std::size_t, double) override;
  void disable_servo(std::size_t) override;
  void release() override;
private:
  struct Entry {
    plc::HardwareBinding binding;
    std::unique_ptr<vex::bumper> input;
    std::unique_ptr<vex::pot> pot;
    std::unique_ptr<vex::light> light;
    std::unique_ptr<vex::line> line;
    std::unique_ptr<vex::digital_out> output;
    std::unique_ptr<vex::motor29> legacy_motor;
    std::unique_ptr<vex::motor> motor;
    // A motor_position, motor_speed, or motor_zero tag's own handle on the motor, which never runs or stops it: run and
    // stop use motor alone.
    std::unique_ptr<vex::motor> sensed;
    // Smart Port sensors, one handle per tag, so readings of one sensor share its port.
    std::unique_ptr<vex::distance> distance;
    std::unique_ptr<vex::optical> optical;
    std::unique_ptr<vex::rotation> rotation;
    // Construct the servo only when the first valid scan commands a position:
    // its SDK constructor can center it. Placement storage avoids scan allocation.
    typename std::aligned_storage<sizeof(vex::servo), alignof(vex::servo)>::type servo_storage;
    vex::servo* servo = nullptr;
    // Likewise constructed when first lit: a new output starts low, which lights it.
    typename std::aligned_storage<sizeof(vex::led), alignof(vex::led)>::type led_storage;
    vex::led* led = nullptr;
  };
  vex::triport::port& port(std::uint8_t);
  vex::brain& brain_;
  std::array<Entry, plc::max_tags> entries_{};
};
} // namespace plc_vex
