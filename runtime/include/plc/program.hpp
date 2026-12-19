#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <vector>

namespace plc {
constexpr std::size_t max_tags = 256;
constexpr std::size_t max_networks = 256;
constexpr std::size_t max_instructions = 8192;
constexpr std::size_t max_stack_depth = 128;

constexpr std::uint16_t no_tag = 0xFFFF;

enum class Role { input, output, internal };
// Boolean tags hold ON or OFF; integer tags hold a whole number in 32 bits. Timer and counter tags have
// both: a done bit, read as a Boolean, and a value (elapsed milliseconds, or a count), read as an integer.
enum class TagType : std::uint8_t { boolean, integer, timer, counter };
enum class Opcode {
  read, constant, logical_not, logical_and, logical_or, duplicate, write, set, reset, rise, fall,
  // Integer compares push a Boolean; MOVE pops one and, if it is true, stores a number in an integer tag or
  // a counter's count.
  equal, not_equal, greater, greater_equal, less, less_equal, move,
  // Math pops one and, if it is true, stores left op right, or ABS's |left|, where MOVE would. Results outside
  // 32 bits are clamped to the nearest limit; DIV and MOD by zero fail the scan. LIMIT stores left kept between
  // right and more[0], as IEC 61131-3 LIMIT does: MIN(MAX(left, right), more[0]). SCALE maps left from the range
  // right..more[0] onto more[1]..more[2], rounded to the nearest whole number (halves away from zero), without
  // clamping to the output range; an input range of zero width fails the scan as a division by zero.
  add, subtract, multiply, divide, modulo, absolute, limit, scale,
  // Timers and counters pop their input. RES pops one and, if it is true, returns a timer or counter to rest.
  on_delay, off_delay, pulse, count_up, count_down, reset_block
};
// An integer value: an integer tag's, or a fixed number when tag is no_tag.
struct Operand {
  std::uint16_t tag = no_tag;
  std::int32_t number = 0;
};
struct Instruction {
  Opcode opcode;
  // Tag index for READ/WRITE/SET/RESET, MOVE's or math's destination, and a timer's, counter's, or RES's tag; 0/1 for
  // CONST; for RISE/FALL, the edge memory slot, numbered 0, 1, 2... in program order.
  std::uint16_t operand = 0;
  std::int64_t source_node_id = -1;
  // A compare's or math's two sides; MOVE's value, and a timer's or counter's preset, is left.
  Operand left{}, right{};
  // LIMIT's high limit, and SCALE's input high end and output range; empty for every other instruction.
  std::array<Operand, 3> more{};
};
struct Network {
  std::vector<Instruction> evaluate;
  std::int64_t source_node_id = -1;
};
// Networks run in order and each WRITE is visible to later READs (IR v2).
struct Program {
  std::vector<Role> tags;
  std::vector<Network> networks;
  // One per tag, or empty when every tag is Boolean.
  std::vector<TagType> types;
  // Each tag's start value, one per tag, or empty when every tag starts at 0. Boolean tags start at 0 (OFF).
  std::vector<std::int32_t> initial;
};
} // namespace plc
