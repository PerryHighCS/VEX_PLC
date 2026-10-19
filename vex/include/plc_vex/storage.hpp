#pragma once
#include "controller.hpp"
#include <algorithm>

namespace plc_vex {
// Card supplies the official SDcard API. Keeping the bounded read algorithm
// SDK-independent lets native tests exercise races and short reads directly.
template<class Card>
FileError read_sd_program(Card& card, const char* filename, std::size_t limit, std::string& bytes) {
  bytes.clear();
  limit = std::min(limit, plc::max_program_bytes);
  if (!card.isInserted() || !card.exists(filename)) return FileError::missing;
  const auto size = card.size(filename);
  if (size < 0) return FileError::read_failed;
  if (static_cast<std::size_t>(size) > limit) return FileError::oversized;
  // One extra byte detects growth between stat and bounded read.
  bytes.resize(static_cast<std::size_t>(size) + 1);
  const auto read = card.loadfile(filename,
    reinterpret_cast<std::uint8_t*>(&bytes[0]), static_cast<std::int32_t>(bytes.size()));
  if (!card.isInserted() || read != size || card.size(filename) != size) {
    bytes.clear(); return FileError::read_failed;
  }
  bytes.resize(static_cast<std::size_t>(read));
  return FileError::none;
}
} // namespace plc_vex
