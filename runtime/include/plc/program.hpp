#pragma once

#include <cstddef>
#include <cstdint>
#include <vector>

namespace plc {
constexpr std::size_t max_tags = 256;
constexpr std::size_t max_networks = 256;
constexpr std::size_t max_instructions = 8192;
constexpr std::size_t max_stack_depth = 128;

enum class Role { input, output, internal };
enum class Opcode { read, constant, logical_not, logical_and, logical_or, duplicate, write, set, reset, rise, fall };
struct Instruction {
  Opcode opcode;
  // Tag index for READ/WRITE/SET/RESET; 0/1 for CONST; for RISE/FALL, the edge
  // memory slot, numbered 0, 1, 2... in program order.
  std::uint16_t operand = 0;
  std::int64_t source_node_id = -1;
};
struct Network {
  std::vector<Instruction> evaluate;
  std::int64_t source_node_id = -1;
};
// Networks run in order and each WRITE is visible to later READs (IR v2).
struct Program {
  std::vector<Role> tags;
  std::vector<Network> networks;
};
} // namespace plc
