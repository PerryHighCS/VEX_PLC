#include "plc_vex/monitor.hpp"
#include "plc_vex/sdk.hpp"
#include <cstdio>
#include <new>

// Static lifetime avoids placing bounded runtime/driver storage on the task stack.
static vex::brain brain;
static plc_vex::VEXDriver driver(brain);
static plc_vex::VEXHardware hardware(driver);
static plc_vex::PLCController controller(hardware);
extern "C" {
extern const char plc_embedded_program[];
extern const std::uint32_t plc_embedded_program_size;
}

class EmbeddedStorage final : public plc_vex::ProgramStorage {
public:
  plc_vex::FileError read(const char*, std::size_t limit, std::string& bytes) override {
    bytes.clear();
    if (plc_embedded_program_size > limit) return plc_vex::FileError::oversized;
    bytes.assign(plc_embedded_program, plc_embedded_program_size);
    return plc_vex::FileError::none;
  }
};

static EmbeddedStorage storage;

// The Brain screen, for the tag monitor.
class BrainScreen final : public plc_vex::Screen {
public:
  void fill(const plc_vex::Rect& area, plc_vex::Ink ink) override {
    // drawRectangle fills with its color but outlines with the pen, so both are set: the whole area is one ink.
    brain.Screen.setPenColor(color(ink));
    brain.Screen.drawRectangle(area.x, area.y, area.width, area.height, color(ink));
  }
  void text(int x, int baseline, const std::string& text, plc_vex::Ink ink, plc_vex::Ink background) override {
    brain.Screen.setFont(vex::fontType::mono20);
    brain.Screen.setPenColor(color(ink));
    brain.Screen.setFillColor(color(background));
    brain.Screen.printAt(x, baseline, true, "%s", text.c_str());
  }
private:
  static vex::color color(plc_vex::Ink ink) {
    switch (ink) {
    case plc_vex::Ink::white: return vex::color::white;
    case plc_vex::Ink::gray: return vex::color(0x4a5550);
    case plc_vex::Ink::green: return vex::color(0x7fcf9f);
    default: return vex::color::black;
    }
  }
};
static BrainScreen screen;
static plc_vex::TagMonitor monitor(screen);

// Draw the PLC badge in the running application. The VEXos slot icon is separate.
// Coordinates are those of web/public/plc-brain.svg, whose 96 x 96 box sits in the bottom right corner.
static void drawPlcBadge() {
  constexpr int left = 380, top = 142;
  const auto use = [](const vex::color& color) {
    brain.Screen.setPenColor(color);
    brain.Screen.setFillColor(color);
  };
  const auto circle = [](int x, int y, int radius) { brain.Screen.drawCircle(left + x, top + y, radius); };
  const auto box = [](int x, int y, int width, int height) { brain.Screen.drawRectangle(left + x, top + y, width, height); };
  // A cubic curve, stamped with dots for an even width and round ends.
  const auto fold = [&](const int (&x)[4], const int (&y)[4]) {
    constexpr int steps = 16;
    for (int i = 0; i <= steps; ++i) {
      const int t = i, u = steps - i;
      const int weight[4] = {u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t};
      int sum_x = 0, sum_y = 0;
      for (int k = 0; k < 4; ++k) { sum_x += weight[k] * x[k]; sum_y += weight[k] * y[k]; }
      constexpr int whole = steps * steps * steps;
      circle((sum_x + whole / 2) / whole, (sum_y + whole / 2) / whole, 2);
    }
  };
  const auto green = vex::color(0x287550);

  // The two halves are mirror images about x = 48.
  static const int lobes[][3] = {{35, 23, 11}, {22, 34, 12}, {18, 53, 14}, {22, 69, 13}, {39, 76, 9}};
  for (int outline = 4; outline >= 0; outline -= 4) {
    use(outline ? vex::color(0x17241e) : green);
    for (const auto& lobe : lobes) {
      circle(lobe[0], lobe[1], lobe[2] + outline);
      circle(96 - lobe[0], lobe[1], lobe[2] + outline);
    }
  }
  box(22, 24, 52, 52);

  use(vex::color(0xa4d4b3));
  fold({48, 48, 48, 48}, {18, 23, 28, 33});
  fold({48, 48, 48, 48}, {64, 70, 75, 81});
  fold({23, 23, 28, 34}, {20, 27, 30, 30});
  fold({73, 73, 68, 62}, {20, 27, 30, 30});
  fold({15, 22, 28, 33}, {68, 72, 71, 67});
  fold({81, 74, 68, 63}, {68, 72, 71, 67});

  use(vex::color::white);
  box(15, 36, 6, 25); box(21, 36, 7, 14); circle(28, 43, 7);  // P
  box(39, 36, 6, 25); box(45, 55, 12, 6);                     // L
  circle(70, 46, 10); circle(70, 51, 10); box(60, 46, 10, 6); // C
  box(70, 36, 11, 6); box(70, 55, 11, 6);
  use(green);
  box(21, 41, 7, 4); circle(28, 43, 2);
  box(66, 45, 4, 7); box(70, 42, 12, 13); circle(70, 46, 4); circle(70, 51, 4);

  brain.Screen.setPenColor(vex::color::white);
  brain.Screen.setFillColor(vex::color::black);
}

static void display() {
  brain.Screen.clearScreen(); brain.Screen.setCursor(1, 1);
  brain.Screen.setFont(vex::fontType::mono20);
  brain.Screen.setPenColor(vex::color::white);
  brain.Screen.setFillColor(vex::color::black);
  if (controller.running()) {
    monitor.show(controller.program());
    drawPlcBadge();
  } else {
    const auto& status = controller.status();
    const char* reason = "Stopped";
    switch (status.error) {
    case plc_vex::ControllerError::file: reason = "Embedded program error"; break;
    case plc_vex::ControllerError::program: reason = "Invalid program"; break;
    case plc_vex::ControllerError::hardware: reason = "Hardware error"; break;
    case plc_vex::ControllerError::clock: reason = "Clock regressed"; break;
    case plc_vex::ControllerError::scan: reason = "Scan failed"; break;
    case plc_vex::ControllerError::test: reason = "Test fault"; break;
    default: break;
    }
    brain.Screen.print("PLC stopped: %s", reason);
    brain.Screen.newLine();
    if (!status.load) brain.Screen.print("%s", status.load.message.c_str());
    else if (status.error == plc_vex::ControllerError::file) {
      brain.Screen.print("Embedded program exceeds 1 MiB.");
    } else if (status.error == plc_vex::ControllerError::test) {
      brain.Screen.print("The Test fault button was held.");
      // The controller sends each output its shutdown; it cannot confirm a device received it.
      brain.Screen.newLine(); brain.Screen.print("Sent the fault shutdown to every output.");
      brain.Screen.newLine(); brain.Screen.print("Check that each device stopped.");
    } else if (status.error == plc_vex::ControllerError::scan && status.scan.error == plc::Error::divide_by_zero) {
      brain.Screen.print("Division by zero: a DIV or MOD divided by 0.");
    } else if (status.io.tag < controller.program().tag_names.size()) {
      brain.Screen.print("Check tag %s (I/O error %d)", controller.program().tag_names[status.io.tag].c_str(), static_cast<int>(status.io.error));
    }
    const auto source = status.load.source_node_id >= 0 ? status.load.source_node_id : status.scan.source_node_id;
    if (source >= 0) {
      brain.Screen.newLine(); brain.Screen.print("Source: %lld", static_cast<long long>(source));
    }
    brain.Screen.newLine();
    brain.Screen.print(status.error == plc_vex::ControllerError::test ? "Restart the program to run again." : "Fix the issue and restart.");
  }
}
int main() {
  // Keep the opcode list in the binary for the editor to read (see plc::opcode_marker).
  asm volatile("" : : "r"(plc::opcode_marker) : "memory");
  asm volatile("" : : "r"(plc::feature_marker) : "memory");
  asm volatile("" : : "r"(plc::runtime_marker) : "memory");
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
      // Read the tags only between scans, through the controller's read-only view, and draw right after a
      // scan, so the bounded screen work uses the time before the next one.
      static std::uint64_t drawn_after = 0;
      if (controller.running() && controller.scans() != drawn_after) {
        drawn_after = controller.scans();
        monitor.update(controller.values(), controller.integers(), epoch + now, controller.scans());
      }
      if (controller.running()) {
        const bool pressing = brain.Screen.pressing();
        if (monitor.touch(pressing, pressing ? brain.Screen.xPosition() : 0, pressing ? brain.Screen.yPosition() : 0, epoch + now) ==
            plc_vex::TagMonitor::Action::test_fault) {
          controller.test_fault();
        }
      }
    }
    if (was_running != controller.running()) { display(); was_running = controller.running(); }
    vex::this_thread::sleep_for(1);
  }
}
