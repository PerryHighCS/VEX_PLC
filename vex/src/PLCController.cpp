#include "plc_vex/controller.hpp"
#include <new>

namespace plc_vex {
PLCController::~PLCController() { stop(); hardware_.release(); }
bool PLCController::fail(ControllerError error) {
  running_ = false;
  hardware_.shutdown();
  interpreter_.unload();
  status_.error = error;
  return false;
}
void PLCController::stop() { fail(ControllerError::stopped); }
void PLCController::test_fault() { if (running_) fail(ControllerError::test); }
bool PLCController::load(ProgramStorage& storage) {
  stop();
  hardware_.release();
  loaded_ = {};
  status_ = {};
  has_poll_ = has_scan_ = false;
#if defined(__cpp_exceptions)
  try {
#endif
    std::string bytes;
    status_.file = storage.read(program_filename, plc::max_program_bytes, bytes);
    if (status_.file != FileError::none) return fail(ControllerError::file);
    status_.load = plc::load_program_into(interpreter_, bytes, loaded_);
    if (!status_.load) return fail(ControllerError::program);
    status_.io = hardware_.configure(loaded_);
    if (!status_.io) return fail(ControllerError::hardware);
    status_.error = ControllerError::none;
    running_ = true;
    return true;
#if defined(__cpp_exceptions)
  } catch (const std::bad_alloc&) {
    loaded_ = {};
    status_.load = {plc::LoadError::resource_limit, "Out of memory while loading the controller."};
    return fail(ControllerError::program);
  }
#endif
}
bool PLCController::poll(std::uint64_t now_ms) {
  if (!running_) return false;
  if (has_poll_ && now_ms < last_poll_) return fail(ControllerError::clock);
  if (!has_poll_) first_poll_ = now_ms;
  last_poll_ = now_ms; has_poll_ = true;
  if (now_ms - first_poll_ < input_settle_ms) return true;
  if (has_scan_ && now_ms - last_scan_ < loaded_.scan_interval_ms) return true;
  plc::Values inputs{};
  plc::Integers readings{};
  status_.io = hardware_.sample(inputs, readings);
  if (!status_.io) return fail(ControllerError::hardware);
  status_.scan = interpreter_.scan(inputs, readings, loaded_.program.tags.size(), now_ms);
  if (!status_.scan) return fail(ControllerError::scan);
  status_.io = hardware_.write(interpreter_.values(), interpreter_.integers());
  if (!status_.io) return fail(ControllerError::hardware);
  last_scan_ = now_ms; has_scan_ = true;
  return true;
}
} // namespace plc_vex
