#include "plc/loader.hpp"
#include <iostream>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

// JSON bytes go through the production loader. Only scan inputs use a test transport.
int main() {
#ifdef _WIN32
  // The program arrives with its byte count, so line endings must not be translated.
  _setmode(_fileno(stdin), _O_BINARY);
#endif
  std::size_t byte_count;
  if (!(std::cin >> byte_count) || byte_count > plc::max_program_bytes || std::cin.get() != '\n') return 1;
  std::string bytes(byte_count, '\0');
  if (!std::cin.read(bytes.data(), static_cast<std::streamsize>(byte_count))) return 1;
  plc::Interpreter interpreter;
  plc::LoadedProgram loaded;
  const auto status = plc::load_program_into(interpreter, bytes, loaded);
  if (!status) {
    std::cerr << status.message << " (source " << status.source_node_id << ", byte " << status.byte_offset << ")\n";
    return 1;
  }
  const auto tag_count = loaded.tag_names.size();
  std::size_t scan_count;
  if (!(std::cin >> scan_count) || scan_count > 1000) return 1;
  for (std::size_t i = 0; i < scan_count; ++i) {
    std::uint64_t now;
    plc::Values inputs{};
    plc::Integers readings{};
    if (!(std::cin >> now)) return 1;
    // One value per tag: 0 or 1 for a Boolean tag, a 32-bit whole number for an integer tag. Only inputs are read.
    for (std::size_t tag = 0; tag < tag_count; ++tag) {
      long long value;
      if (!(std::cin >> value)) return 1;
      if (loaded.program.types[tag] == plc::TagType::integer) {
        if (value < -2147483648LL || value > 2147483647LL) return 1;
        readings[tag] = static_cast<std::int32_t>(value);
      } else if (value != 0 && value != 1) return 1;
      else inputs[tag] = value != 0;
    }
    if (const auto result = interpreter.scan(inputs, readings, tag_count, now); !result) {
      std::cerr << "scan " << i << " failed: error " << static_cast<int>(result.error) << " (source " << result.source_node_id << ")\n";
      return 1;
    }
    // Boolean tags print 0 or 1; integer tags print their value; timers and counters print value:done.
    for (std::size_t tag = 0; tag < tag_count; ++tag) {
      const auto type = loaded.program.types[tag];
      if (type == plc::TagType::integer) std::cout << interpreter.integers()[tag] << ' ';
      else if (type == plc::TagType::boolean) std::cout << (interpreter.values()[tag] ? 1 : 0) << ' ';
      else std::cout << interpreter.integers()[tag] << ':' << (interpreter.values()[tag] ? 1 : 0) << ' ';
    }
    std::cout << '\n';
  }
}
