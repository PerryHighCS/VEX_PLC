#pragma once

#include "program.hpp"
#include <array>
#include <bitset>

namespace plc {
enum class Error { none, invalid_program, not_loaded, invalid_inputs, clock_regressed };
struct Result {
  Error error = Error::none;
  std::int64_t source_node_id = -1;
  explicit operator bool() const { return error == Error::none; }
};
Result validate(const Program& program);

// The caller supplies one slot per declared tag; only input slots are sampled.
using Values = std::array<bool, max_tags>;
// Integer tags' values, by tag index; Boolean tags' slots stay 0.
using Integers = std::array<std::int32_t, max_tags>;
class Interpreter {
public:
  void unload();
  Result load(const Program& program);
  Result reset();
  Result scan(const Values& inputs, std::size_t tag_count, std::uint64_t now_ms);
  const Values& values() const { return values_; }
  const Integers& integers() const { return integers_; }
  Result status() const { return status_; }
  std::uint64_t scans() const { return scans_; }
private:
  Result fail(Error error);
  void clear();
  Program program_;
  Values values_{};
  Integers integers_{};
  // One bit per RISE/FALL: the value it saw on the previous scan.
  std::bitset<max_instructions> edges_{};
  bool loaded_ = false;
  bool has_timestamp_ = false;
  std::uint64_t timestamp_ = 0;
  std::uint64_t scans_ = 0;
  Result status_{Error::not_loaded};
};
} // namespace plc
