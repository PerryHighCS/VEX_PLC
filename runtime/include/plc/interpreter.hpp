#pragma once

#include "program.hpp"
#include <array>
#include <bitset>

namespace plc {
enum class Error { none, invalid_program, not_loaded, invalid_inputs, clock_regressed, divide_by_zero };
struct Result {
  Error error = Error::none;
  std::int64_t source_node_id = -1;
  explicit operator bool() const { return error == Error::none; }
};
Result validate(const Program& program);
// SCALE's result: base + offset × span ÷ width, exactly, rounded to the nearest whole number (halves away from zero)
// and clamped to 32 bits. Each of offset, span, and width is a difference of two 32-bit numbers; width is not 0.
std::int32_t scaled(std::int64_t offset, std::int64_t span, std::int64_t width, std::int32_t base);

// The caller supplies one slot per declared tag; only input slots are sampled.
using Values = std::array<bool, max_tags>;
// Integer tags' values, and timers' and counters' values, by tag index; Boolean tags' slots stay 0.
// A timer's or counter's done bit is in Values.
using Integers = std::array<std::int32_t, max_tags>;
class Interpreter {
public:
  void unload();
  Result load(const Program& program);
  Result reset();
  // Boolean inputs only; integer inputs read 0.
  Result scan(const Values& inputs, std::size_t tag_count, std::uint64_t now_ms);
  // Boolean inputs, and integer inputs (analog sensors' readings), by tag index. Only input slots are read.
  Result scan(const Values& inputs, const Integers& numbers, std::size_t tag_count, std::uint64_t now_ms);
  const Values& values() const { return values_; }
  const Integers& integers() const { return integers_; }
  Result status() const { return status_; }
  std::uint64_t scans() const { return scans_; }
private:
  Result fail(Error error, std::int64_t source_node_id = -1);
  void clear();
  Program program_;
  Values values_{};
  Integers integers_{};
  // One bit per RISE/FALL: the value it saw on the previous scan.
  std::bitset<max_instructions> edges_{};
  // Per timer or counter tag: the instruction that runs it and its preset, found at load.
  std::array<Opcode, max_tags> blocks_{};
  std::array<Operand, max_tags> presets_{};
  // Per timer: whether it is timing, and since when. Per TP, CTU, or CTD: its input the last time it ran.
  std::bitset<max_tags> timing_{}, before_{};
  std::array<std::uint64_t, max_tags> started_{};
  bool loaded_ = false;
  bool has_timestamp_ = false;
  std::uint64_t timestamp_ = 0;
  std::uint64_t scans_ = 0;
  Result status_{Error::not_loaded};
};
} // namespace plc
