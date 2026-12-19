#pragma once
#include "plc/loader.hpp"
#include <cstdint>
#include <limits>
#include <string>
#include <vector>

namespace plc_vex {
struct Rect {
  int x = 0, y = 0, width = 0, height = 0;
  bool contains(int px, int py) const { return px >= x && px < x + width && py >= y && py < y + height; }
  bool overlaps(const Rect& other) const {
    return x < other.x + other.width && other.x < x + width && y < other.y + other.height && other.y < y + height;
  }
};
enum class Ink { black, white, gray, green };

// The drawing the monitor needs, so it can be tested with a fake screen. Text uses a 10 x 20 pixel
// monospaced font, drawn opaque on its background; y is the text's baseline.
class Screen {
public:
  virtual ~Screen() = default;
  virtual void fill(const Rect& area, Ink ink) = 0;
  virtual void text(int x, int baseline, const std::string& text, Ink ink, Ink background) = 0;
};

// The running program's tags on the Brain screen, grouped by role in declaration order: a tag that is
// OFF is white on black, and one that is ON is black on white. An integer tag is white on black, with its
// value at the right of the cell, shortened when large, and its name cut to fit beside it. A timer or counter
// shows its value the same way, black on white while its done bit is ON. Tapping a cell shows its tag's whole
// name and exact value in the header, until another tap, a page change, or detail_ms. It reads values only from the caller,
// after a scan, and redraws only tags that changed, at most every redraw_ms. Each update draws at most
// cells_per_update tags, and a page change draws its frame in one update and its tags in later ones, so
// the screen work after a scan stays short and bounded; the rest waits for the next scan.
// A Test fault button, held for test_fault_hold_ms, asks the caller to stop the program as a fault would.
// Letting go too soon shows how long to hold it, for hint_ms.
class TagMonitor {
public:
  static constexpr int screen_width = 480, screen_height = 240;
  // The PLC badge, drawn by the caller in the bottom right corner; nothing here draws over it.
  static constexpr Rect badge{380, 142, 96, 96};
  static constexpr Rect header{0, 0, screen_width, 28};
  static constexpr Rect test_button{368, 32, 108, 44};
  static constexpr Rect previous_button{368, 84, 52, 50};
  static constexpr Rect next_button{424, 84, 52, 50};
  static constexpr int columns = 3, rows = 8, cell_width = 120, cell_height = 26, grid_top = 30;
  static constexpr std::uint64_t redraw_ms = 100, rate_ms = 1000, test_fault_hold_ms = 2000, hint_ms = 1500, detail_ms = 10000;
  static constexpr std::size_t cells_per_update = 8;
  // Characters that fit in a tag's cell, and the most a value takes, so a name always keeps the rest but one.
  static constexpr std::size_t name_chars = 10, value_chars = 4;

  struct Cell { std::size_t tag; std::size_t page; Rect area; };
  // continued: a role whose tags began on an earlier page; its heading repeats at the top of each later one.
  struct Heading { plc::Role role; std::size_t page; Rect area; bool continued = false; };
  enum class Action { none, test_fault };

  explicit TagMonitor(Screen& screen) : screen_(screen) {}
  // Lay out the program's tags and draw the first page. The caller draws the badge afterwards.
  void show(const plc::LoadedProgram& program);
  // After a scan: redraw tags on this page whose value changed, and the scan rate once a second.
  // Returns how many tags were drawn.
  std::size_t update(const plc::Values& values, const plc::Integers& integers, std::uint64_t now_ms, std::uint64_t scans);
  // For a program with no integer tags.
  std::size_t update(const plc::Values& values, std::uint64_t now_ms, std::uint64_t scans) { return update(values, plc::Integers{}, now_ms, scans); }
  // The touch screen's state, polled. A press on an arrow pages at the next update; Test fault acts only once held long enough.
  // A press on a cell shows that tag in the header from the next update; a press on it again, or elsewhere off the buttons, clears it.
  Action touch(bool pressing, int x, int y, std::uint64_t now_ms);

  std::size_t page() const { return page_; }
  // The tag shown in the header, or no_tag.
  static constexpr std::size_t no_tag = static_cast<std::size_t>(-1);
  std::size_t detail() const { return detail_; }
  std::size_t pages() const { return pages_; }
  const std::vector<Cell>& cells() const { return cells_; }
  const std::vector<Heading>& headings() const { return headings_; }
  // A name cut to fit its cell, ending in "." when cut. Counts UTF-8 characters, never splitting one.
  static std::string fit(const std::string& name, std::size_t chars);
  // A value in at most value_chars characters: exact when it fits, else in thousands (k), millions (M), or
  // billions (G), cut toward zero, so it never looks past a threshold it has not reached: 12k, 1.2M, -12k, -.1M.
  static std::string shorten(std::int64_t value);
  // An integer tag's cell text: its name cut to fit beside its shortened value.
  struct Label { std::string name, value; };
  static Label label(const std::string& name, std::int32_t value);

private:
  void draw_page();
  void draw_header(std::uint64_t rate, bool has_rate);
  // The page number at the right of the header, when there is more than one page; returns where it starts.
  int draw_page_number();
  void draw_detail(std::int64_t state);
  // A cell's state as one number, to tell when it changed: a Boolean's 0 or 1, an integer's value, or a
  // timer's or counter's value and done bit.
  std::int64_t state(std::size_t tag, const plc::Values& values, const plc::Integers& integers) const;
  void draw_cell(const Cell& cell, std::int64_t state);
  enum class TestLabel { ready, holding, hint };
  void draw_test_button(TestLabel label);
  Screen& screen_;
  std::string name_;
  std::vector<std::string> names_;
  std::vector<plc::TagType> types_;
  std::vector<Cell> cells_;
  std::vector<Heading> headings_;
  std::vector<std::int64_t> drawn_;  // not_drawn until drawn on this page, else the value shown.
  static constexpr std::int64_t not_drawn = std::numeric_limits<std::int64_t>::min();
  std::size_t page_ = 0, pages_ = 1;
  bool shown_ = false, has_drawn_ = false, pressed_ = false, holding_ = false, faulted_ = false, hinting_ = false;
  // page_pending_: a page was chosen and its frame not yet drawn. behind_: a redraw pass hit its limit and
  // continues from next_cell_ at the next update, before any earlier cell is revisited.
  bool page_pending_ = false, behind_ = false;
  std::size_t next_cell_ = 0;
  std::uint64_t last_draw_ = 0, rate_start_ = 0, rate_scans_ = 0, hold_start_ = 0, hint_start_ = 0;
  // The tag in the header, since when, and the state drawn there; header_pending_: the header changes at the next update.
  std::size_t detail_ = no_tag;
  std::uint64_t detail_start_ = 0, last_detail_ = 0, rate_ = 0;
  std::int64_t detail_drawn_ = not_drawn;
  bool header_pending_ = false, has_rate_ = false;
  bool has_rate_start_ = false;
};
} // namespace plc_vex
