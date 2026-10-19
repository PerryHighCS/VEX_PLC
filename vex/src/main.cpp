#include "plc_vex/sdk.hpp"
#include <cstdio>
#include <new>

// Static lifetime avoids placing bounded runtime/driver storage on the task stack.
static vex::brain brain;
static plc_vex::VEXDriver driver(brain);
static plc_vex::VEXHardware hardware(driver);
static plc_vex::PLCController controller(hardware);
static plc_vex::VEXStorage storage(brain);

static void display() {
  brain.Screen.clearScreen(); brain.Screen.setCursor(1, 1);
  if (controller.running()) {
    brain.Screen.print("PLC running: %s", controller.program().name.c_str());
    brain.Screen.newLine(); brain.Screen.print("Scan interval: %lu ms", static_cast<unsigned long>(controller.program().scan_interval_ms));
  } else {
    const auto& status = controller.status();
    const char* reason = "Stopped";
    switch (status.error) {
    case plc_vex::ControllerError::file: reason = "SD file error"; break;
    case plc_vex::ControllerError::program: reason = "Invalid program"; break;
    case plc_vex::ControllerError::hardware: reason = "Hardware error"; break;
    case plc_vex::ControllerError::clock: reason = "Clock regressed"; break;
    case plc_vex::ControllerError::scan: reason = "Scan failed"; break;
    default: break;
    }
    brain.Screen.print("PLC stopped: %s", reason);
    brain.Screen.newLine();
    if (!status.load) brain.Screen.print("%s", status.load.message.c_str());
    else if (status.error == plc_vex::ControllerError::file) {
      const char* detail = status.file == plc_vex::FileError::missing ? "SD card or program file missing" :
        status.file == plc_vex::FileError::oversized ? "Program exceeds 1 MiB" : "SD read failed; check card";
      brain.Screen.print("%s", detail);
    } else if (status.io.tag < controller.program().tag_names.size()) {
      brain.Screen.print("Check tag %s (I/O error %d)", controller.program().tag_names[status.io.tag].c_str(), static_cast<int>(status.io.error));
    }
    const auto source = status.load.source_node_id >= 0 ? status.load.source_node_id : status.scan.source_node_id;
    if (source >= 0) {
      brain.Screen.newLine(); brain.Screen.print("Source: %lld", static_cast<long long>(source));
    }
    brain.Screen.newLine(); brain.Screen.print("Fix the issue and restart.");
  }
}
int main() {
  // The official SDK disables exceptions. OOM cannot recover, but outputs must
  // still receive shutdown commands before this task remains halted.
  std::set_new_handler([] {
    controller.stop();
    brain.Screen.clearScreen(); brain.Screen.setCursor(1, 1);
    brain.Screen.print("PLC stopped: out of memory. Restart.");
    while (true) vex::this_thread::sleep_for(20);
  });
  controller.load(storage); display();
  // Load once at startup. Faults latch; restart the application to reload.
  bool was_running = controller.running();
  while (true) {
    if (controller.running()) {
      // SDK system time wraps at uint32 milliseconds; extend wraps monotonically.
      static std::uint32_t previous = 0;
      static std::uint64_t epoch = 0;
      const auto now = static_cast<std::uint32_t>(vex::timer::system());
      if (now < previous) epoch += (std::uint64_t{1} << 32);
      previous = now;
      controller.poll(epoch + now);
    }
    if (was_running != controller.running()) { display(); was_running = controller.running(); }
    vex::this_thread::sleep_for(1);
  }
}
