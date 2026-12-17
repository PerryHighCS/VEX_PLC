#include "plc_vex/sdk.hpp"
#include "plc_vex/storage.hpp"
namespace plc_vex {
FileError VEXStorage::read(const char* filename, std::size_t limit, std::string& bytes) {
  return read_sd_program(brain_.SDcard, filename, limit, bytes);
}
} // namespace plc_vex
