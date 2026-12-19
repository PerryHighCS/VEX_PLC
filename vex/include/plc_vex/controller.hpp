#pragma once
#include "plc/loader.hpp"

namespace plc_vex {
constexpr const char* program_filename = "program.vex-plc.json";
enum class FileError { none, missing, oversized, read_failed };
class ProgramStorage {
public:
  virtual ~ProgramStorage() = default;
  // Implementations must enforce limit while reading, not after unbounded allocation.
  virtual FileError read(const char* filename, std::size_t limit, std::string& bytes) = 0;
};
enum class IoError { none, invalid_configuration, unavailable, read_failed, write_failed };
struct IoStatus {
  IoError error = IoError::none;
  std::size_t tag = plc::max_tags;
  explicit operator bool() const { return error == IoError::none; }
};
class Hardware {
public:
  virtual ~Hardware() = default;
  virtual IoStatus configure(const plc::LoadedProgram&) = 0;
  // Boolean inputs into values; integer inputs (analog sensors' readings, 0–100) into readings.
  virtual IoStatus sample(plc::Values&, plc::Integers&) = 0;
  // Integers are the committed integer values, for motor and servo settings taken from integer tags.
  virtual IoStatus write(const plc::Values&, const plc::Integers&) = 0;
  // Attempt shutdown of every configured output even if a device is unavailable.
  virtual void shutdown() = 0;
  virtual void release() = 0;
};
// test: stopped from the Brain's Test fault button, through the same path as a real fault.
enum class ControllerError { none, file, program, hardware, clock, scan, stopped, test };
struct ControllerStatus {
  ControllerError error = ControllerError::stopped;
  FileError file = FileError::none;
  plc::LoadStatus load;
  IoStatus io;
  plc::Result scan;
};
class PLCController {
public:
  explicit PLCController(Hardware& hardware) : hardware_(hardware) {}
  ~PLCController();
  PLCController(const PLCController&) = delete;
  PLCController& operator=(const PLCController&) = delete;
  bool load(ProgramStorage& storage);
  // A 3-wire port reads OFF until the Brain first samples it after configuration.
  // The first scan waits this long after the first poll, so it sees real inputs.
  static constexpr std::uint64_t input_settle_ms = 100;
  // One scan at most; caller supplies monotonic ms and owns sleeping/scheduling.
  bool poll(std::uint64_t now_ms);
  void stop();
  // Stop a running program as a fault does: every output gets its fault shutdown, and it stays
  // stopped until the program is loaded again. Does nothing when stopped.
  void test_fault();
  bool running() const { return running_; }
  const ControllerStatus& status() const { return status_; }
  const plc::LoadedProgram& program() const { return loaded_; }
  const plc::Values& values() const { return interpreter_.values(); }
  const plc::Integers& integers() const { return interpreter_.integers(); }
  std::uint64_t scans() const { return interpreter_.scans(); }
private:
  bool fail(ControllerError error);
  Hardware& hardware_;
  plc::Interpreter interpreter_;
  plc::LoadedProgram loaded_;
  ControllerStatus status_;
  bool running_ = false, has_poll_ = false, has_scan_ = false;
  std::uint64_t first_poll_ = 0, last_poll_ = 0, last_scan_ = 0;
};
} // namespace plc_vex
