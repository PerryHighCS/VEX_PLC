#pragma once

#include "interpreter.hpp"
#include <string>
#include "string_view.hpp"

namespace plc {
constexpr std::size_t max_program_bytes = 1048576;
constexpr std::size_t max_name_bytes = 128;
constexpr std::size_t max_json_depth = 16;
constexpr std::size_t max_json_tokens = 65536;
constexpr std::uint32_t min_scan_interval_ms = 20;
constexpr std::uint32_t max_scan_interval_ms = 1000;
// Every opcode this loader accepts. The Brain binary carries this text so the
// editor can refuse a program that an older binary would reject on the Brain.
constexpr char opcode_marker[] = "VEXPLC_OPCODES READ CONST NOT AND OR DUP WRITE SET RESET RISE FALL EQ NE GT GE LT LE MOVE TON TOF TP CTU CTD RES ADD SUB MUL DIV MOD ABS LIMIT SCALE;";
// Other features, read the same way: a direction from a tag, forward/reverse pairs, a Smart Motor
// stop mode from a tag, integer tags, timer and counter tags (which a program may declare without using), and a
// speed, target, or servo position from an integer tag, analog sensors as integer inputs, and a Smart Motor's
// position or speed as an integer input, a Boolean output that zeroes its position, and Distance, Optical, and Rotation
// Sensor readings.
constexpr char feature_marker[] = "VEXPLC_FEATURES DIRECTION_TAG MOTOR_PAIR STOP_TAG INT_TAG TIMER_COUNTER NUMBER_TAG ANALOG_INPUT MOTOR_FEEDBACK MOTOR_ZERO SMART_SENSOR;";
// The Brain application's version. Uploads stamp it into the slot's .ini file, so the editor can offer to
// upgrade programs packaged with an older application. Raise it, and the editor's runtimeVersion in
// web/src/packaging/v5.ts, whenever a change to runtime/ or vex/ changes the application.
constexpr char runtime_marker[] = "VEXPLC_RUNTIME 12;";

// Analog sensors (potentiometer, light_sensor, line_tracker) give integer inputs a reading of 0–100%. A Smart
// Motor's motor_position (degrees since start) and motor_speed (rpm) read the motor on a Smart Port, driven or not, and
// motor_zero, on a Boolean output, sets its position to 0 each time the output turns ON. Smart Port sensors give integer
// inputs a Distance Sensor's millimeters, an Optical Sensor's brightness or hue, or a Rotation Sensor's angle or position.
enum class Device { none, digital_input, digital_output, led, three_wire_motor, servo, motor, potentiometer, light_sensor, line_tracker,
  motor_position, motor_speed, motor_zero, distance, optical_brightness, optical_hue, rotation_angle, rotation_position };
inline bool analog(Device d) { return d == Device::potentiometer || d == Device::light_sensor || d == Device::line_tracker; }
inline bool feedback(Device d) { return d == Device::motor_position || d == Device::motor_speed; }
inline bool optical(Device d) { return d == Device::optical_brightness || d == Device::optical_hue; }
// A Distance, Optical, or Rotation Sensor reading.
inline bool smart_sensor(Device d) {
  return d == Device::distance || optical(d) || d == Device::rotation_angle || d == Device::rotation_position;
}
// A device that gives an integer input its reading.
inline bool reading(Device d) { return analog(d) || feedback(d) || smart_sensor(d); }
// A device that names a Smart Motor's port beside whatever else uses it: a reading, or a zero.
inline bool linked(Device d) { return feedback(d) || d == Device::motor_zero; }
// A device on a Smart Port, 1–21, rather than a three-wire port, A–H.
inline bool smart(Device d) { return d == Device::motor || linked(d) || smart_sensor(d); }
// The kind of device on a Smart Port, which every tag naming that port must share: 0 for a three-wire device, 1 a
// Smart Motor (its motor, reading, and zero tags), 2 a Distance Sensor, 3 an Optical Sensor, 4 a Rotation Sensor.
inline int smart_family(Device d) {
  return d == Device::motor || linked(d) ? 1 : d == Device::distance ? 2 : optical(d) ? 3 :
    d == Device::rotation_angle || d == Device::rotation_position ? 4 : 0;
}
enum class Direction { forward, reverse };
enum class StopMode { coast, brake, hold };
enum class MotorMode { run, position };
struct HardwareBinding {
  Device device = Device::none;
  // One-based: A–H become 1–8; Smart Ports remain 1–21.
  std::uint8_t port = 0;
  double velocity_pct = 0;
  // Number settings from an integer tag, read from the committed values each scan; no_tag means the number applies.
  std::uint16_t velocity_tag = no_tag;
  Direction direction = Direction::forward;
  // Reverse while this tag is ON, forward while it is OFF; no_tag means the fixed direction applies.
  std::uint16_t direction_tag = no_tag;
  // The other tag of a forward/reverse pair sharing this port, or no_tag.
  std::uint16_t partner = no_tag;
  StopMode stop_mode = StopMode::coast;
  // Smart Motors in run mode: brake while this tag is ON, coast while it is OFF; no_tag means stop_mode applies.
  std::uint16_t stop_tag = no_tag;
  MotorMode mode = MotorMode::run;
  double target_position_deg = 0;
  std::uint16_t target_tag = no_tag;
  double on_position_pct = 0;
  std::uint16_t on_position_tag = no_tag;
  double off_position_pct = 0;
  std::uint16_t off_position_tag = no_tag;
  // Optical Sensors: the white LED is lit, or lit while light_tag is ON when it is not no_tag.
  bool light = false;
  std::uint16_t light_tag = no_tag;
};
// Two motor tags may share a port only as a forward/reverse pair: the same device in run mode,
// fixed opposite directions, and for Smart Motors the same stop setting (mode or tag).
bool motor_pair(const HardwareBinding& a, const HardwareBinding& b);
struct LoadedProgram {
  Program program;
  std::string name;
  std::uint32_t scan_interval_ms = 20;
  // Both vectors use the same tag indices as Program::tags. Internal tags use Device::none.
  std::vector<std::string> tag_names;
  std::vector<HardwareBinding> hardware;
};
enum class LoadError { none, oversized, invalid_json, resource_limit, invalid_schema, unsupported_version, invalid_program };
struct LoadStatus {
  LoadError error = LoadError::none;
  std::string message;
  std::int64_t source_node_id = -1;
  std::size_t byte_offset = 0;
  explicit operator bool() const { return error == LoadError::none; }
};

// Parse caller-owned bytes; never accesses files, clocks, or hardware. Failure clears output.
LoadStatus load_program(StringView bytes, LoadedProgram& output);
// Safe reload entry point: unload first, then parse, validate, and activate atomically.
// On failure the interpreter remains unloaded with all software outputs false.
LoadStatus load_program_into(Interpreter& interpreter, StringView bytes, LoadedProgram& output);
} // namespace plc
