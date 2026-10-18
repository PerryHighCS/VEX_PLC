#include "plc/interpreter.hpp"
#include <iostream>

// Test-only transport for compiler/download contract tests. This is not the SD JSON loader.
int main() {
  std::size_t tag_count, network_count, scan_count;
  plc::Program program;
  if (!(std::cin >> program.version >> tag_count >> network_count) ||
      tag_count > plc::max_tags || network_count > plc::max_networks) return 1;
  for (std::size_t i = 0; i < tag_count; ++i) {
    int role;
    if (!(std::cin >> role) || role < 0 || role > 2) return 1;
    program.tags.push_back(static_cast<plc::Role>(role));
  }
  std::size_t total = 0;
  for (std::size_t i = 0; i < network_count; ++i) {
    std::size_t target, count;
    std::int64_t source;
    if (!(std::cin >> target >> source >> count) || target >= tag_count || count > plc::max_instructions - total) return 1;
    total += count;
    plc::Network network{static_cast<std::uint16_t>(target), {}, source};
    for (std::size_t j = 0; j < count; ++j) {
      int opcode;
      unsigned operand;
      std::int64_t node;
      if (!(std::cin >> opcode >> operand >> node) || opcode < 0 || opcode > 4 || operand > 65535) return 1;
      network.evaluate.push_back({static_cast<plc::Opcode>(opcode), static_cast<std::uint16_t>(operand), node});
    }
    program.networks.push_back(network);
  }
  plc::Interpreter interpreter;
  if (!interpreter.load(program) || !(std::cin >> scan_count) || scan_count > 1000) return 1;
  for (std::size_t i = 0; i < scan_count; ++i) {
    std::uint64_t now;
    plc::Values inputs{};
    if (!(std::cin >> now)) return 1;
    for (std::size_t tag = 0; tag < tag_count; ++tag) {
      int value;
      if (!(std::cin >> value) || (value != 0 && value != 1)) return 1;
      inputs[tag] = value != 0;
    }
    if (!interpreter.scan(inputs, tag_count, now)) return 1;
    for (std::size_t tag = 0; tag < tag_count; ++tag) std::cout << (interpreter.values()[tag] ? 1 : 0) << ' ';
    std::cout << '\n';
  }
}
