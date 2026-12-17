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
// duplicate and write exist only in version 2 programs.
enum class Opcode { read, constant, logical_not, logical_and, logical_or, duplicate, write };
struct Instruction {
  Opcode opcode;
  std::uint16_t operand = 0; // Tag index for READ/WRITE; 0/1 for CONST.
  std::int64_t source_node_id = -1;
};
// Version 2 networks write through instructions and leave write_tag at no_tag.
constexpr std::uint16_t no_tag = 0xFFFF;
struct Network {
  std::uint16_t write_tag;
  std::vector<Instruction> evaluate;
  std::int64_t source_node_id = -1;
};
// Version 1: every READ sees the previous scan; networks commit together.
// Version 2: networks run in order and each WRITE is visible to later READs.
struct Program {
  std::uint32_t version = 1;
  std::vector<Role> tags;
  std::vector<Network> networks;
};
} // namespace plc
