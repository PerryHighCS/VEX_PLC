#include "plc_vex/monitor.hpp"
#include <cstdio>
#include <utility>

namespace plc_vex {
namespace {
std::string role_heading(plc::Role role, bool continued) {
  const char* name = role == plc::Role::input ? "Inputs" : role == plc::Role::output ? "Outputs" : "Internal";
  return continued ? std::string(name) + " (cont.)" : name;
}
// Text sits 19 pixels below the top of its 26-pixel row, leaving room for descenders.
constexpr int baseline = 19, inset = 6;
} // namespace

std::string TagMonitor::fit(const std::string& name, std::size_t chars) {
  // The byte where each character starts: a UTF-8 continuation byte is 10xxxxxx.
  std::vector<std::size_t> starts;
  for (std::size_t i = 0; i < name.size(); ++i) {
    if ((static_cast<unsigned char>(name[i]) & 0xC0) != 0x80) starts.push_back(i);
  }
  if (starts.size() <= chars) return name;
  return name.substr(0, starts[chars - 1]) + ".";
}

std::string TagMonitor::shorten(std::int64_t value) {
  auto exact = std::to_string(value);
  if (exact.size() <= value_chars) return exact;
  const std::string sign = value < 0 ? "-" : "";
  const std::uint64_t size = value < 0 ? 0 - static_cast<std::uint64_t>(value) : static_cast<std::uint64_t>(value);
  const std::pair<std::uint64_t, char> units[] = {{1000, 'k'}, {1000000, 'M'}, {1000000000, 'G'}};
  for (const auto& [unit, suffix] : units) {
    // The first that fits, in order: tenths (1.2M), whole units (12M), or tenths of a unit not yet reached (-.1M).
    std::vector<std::string> ways;
    const auto whole = size / unit, tenths = size * 10 / unit % 10;
    if (whole >= 1 && whole < 10) ways.push_back(sign + std::to_string(whole) + "." + std::to_string(tenths) + suffix);
    if (whole >= 1) ways.push_back(sign + std::to_string(whole) + suffix);
    if (whole == 0 && tenths >= 1) ways.push_back(sign + "." + std::to_string(tenths) + suffix);
    for (const auto& way : ways) if (way.size() <= value_chars) return way;
  }
  return exact;  // Out of reach for a 32-bit tag.
}

TagMonitor::Label TagMonitor::label(const std::string& name, std::int32_t value) {
  const auto number = shorten(value);
  // One space between the name and the value.
  return {fit(name, name_chars - number.size() - 1), number};
}

void TagMonitor::show(const plc::LoadedProgram& program) {
  name_ = program.name;
  names_ = program.tag_names;
  types_ = program.program.types;
  types_.resize(names_.size(), plc::TagType::boolean);
  cells_.clear(); headings_.clear();
  // Each role starts on a new row with its heading; a heading never ends a page.
  std::size_t page = 0, row = 0, column = 0;
  const auto next_row = [&] { column = 0; if (++row == rows) { row = 0; ++page; } };
  for (const auto role : {plc::Role::input, plc::Role::output, plc::Role::internal}) {
    bool any = false;
    for (std::size_t tag = 0; tag < program.program.tags.size(); ++tag) {
      if (program.program.tags[tag] != role) continue;
      if (!any) {
        if (column) next_row();
        if (row == rows - 1) next_row();
        headings_.push_back({role, page, {0, grid_top + static_cast<int>(row) * cell_height, columns * cell_width, cell_height}});
        next_row();
        any = true;
      }
      // A role that runs onto a new page repeats its heading there.
      if (row == 0 && column == 0 && page > 0 && headings_.back().page < page) {
        headings_.push_back({role, page, {0, grid_top, columns * cell_width, cell_height}, true});
        next_row();
      }
      cells_.push_back({tag, page, {static_cast<int>(column) * cell_width, grid_top + static_cast<int>(row) * cell_height, cell_width, cell_height}});
      if (++column == columns) next_row();
    }
  }
  pages_ = cells_.empty() ? 1 : cells_.back().page + 1;
  page_ = 0;
  shown_ = true; has_drawn_ = false; pressed_ = holding_ = faulted_ = hinting_ = false; has_rate_start_ = false;
  page_pending_ = behind_ = false;
  detail_ = no_tag; header_pending_ = false; has_rate_ = false;
  screen_.fill({0, 0, screen_width, screen_height}, Ink::black);
  draw_header(0, false);
  draw_test_button(TestLabel::ready);
  draw_page();
}

void TagMonitor::draw_header(std::uint64_t rate, bool has_rate) {
  rate_ = rate; has_rate_ = has_rate;
  if (detail_ != no_tag) return;  // The rate shows again once the tag leaves the header.
  screen_.fill(header, Ink::black);
  screen_.text(4, baseline, fit(name_, 20), Ink::white, Ink::black);
  char status[32];
  if (has_rate) std::snprintf(status, sizeof status, "Running %llu/s", static_cast<unsigned long long>(rate));
  else std::snprintf(status, sizeof status, "Running");
  screen_.text(214, baseline, status, Ink::green, Ink::black);
  draw_page_number();
}

int TagMonitor::draw_page_number() {
  if (pages_ <= 1) return screen_width - 4;
  char where[16];
  std::snprintf(where, sizeof where, "%u/%u", static_cast<unsigned>(page_ + 1), static_cast<unsigned>(pages_));
  const int x = 476 - 10 * static_cast<int>(std::string(where).size());
  screen_.text(x, baseline, where, Ink::white, Ink::black);
  return x;
}

void TagMonitor::draw_detail(std::int64_t state) {
  screen_.fill(header, Ink::black);
  const int right = draw_page_number() - (pages_ > 1 ? 10 : 0);
  // A bit's state, or the exact value, and a timer's or counter's done bit.
  const auto type = types_[detail_];
  std::string shown;
  if (type == plc::TagType::boolean) shown = state ? "ON" : "OFF";
  else if (type == plc::TagType::integer) shown = std::to_string(state);
  else shown = std::to_string((state - (state & 1)) / 2) + ((state & 1) ? " done" : "");
  const auto room = static_cast<std::size_t>((right - 4) / 10);
  const auto name = fit(names_[detail_], room > shown.size() + 2 ? room - shown.size() - 2 : 1);
  screen_.text(4, baseline, name + ": " + shown, Ink::white, Ink::black);
  detail_drawn_ = state;
}

void TagMonitor::draw_test_button(TestLabel label) {
  const bool held = label == TestLabel::holding;
  screen_.fill(test_button, held ? Ink::white : Ink::gray);
  const Ink ink = held ? Ink::black : Ink::white, back = held ? Ink::white : Ink::gray;
  if (held) screen_.text(test_button.x + 14, test_button.y + 28, "Holding", ink, back);
  else screen_.text(test_button.x + 4, test_button.y + 28, label == TestLabel::hint ? "Hold 2 sec" : "Test fault", ink, back);
}

void TagMonitor::draw_page() {
  // The grid, and the page buttons above the badge.
  screen_.fill({0, grid_top, columns * cell_width, screen_height - grid_top}, Ink::black);
  screen_.fill({previous_button.x, previous_button.y, next_button.x + next_button.width - previous_button.x, previous_button.height}, Ink::black);
  if (pages_ > 1) {
    for (const auto& button : {previous_button, next_button}) screen_.fill(button, Ink::gray);
    screen_.text(previous_button.x + 21, previous_button.y + 32, "<", Ink::white, Ink::gray);
    screen_.text(next_button.x + 21, next_button.y + 32, ">", Ink::white, Ink::gray);
  }
  for (const auto& heading : headings_) {
    if (heading.page == page_) screen_.text(heading.area.x + 2, heading.area.y + baseline, role_heading(heading.role, heading.continued), Ink::green, Ink::black);
  }
  drawn_.assign(names_.size(), not_drawn);
  has_drawn_ = false;  // A new page fills in at the next update, without waiting out redraw_ms.
  behind_ = false; next_cell_ = 0;
}

std::int64_t TagMonitor::state(std::size_t tag, const plc::Values& values, const plc::Integers& integers) const {
  switch (types_[tag]) {
  case plc::TagType::boolean: return values[tag] ? 1 : 0;
  case plc::TagType::integer: return integers[tag];
  default: return std::int64_t{integers[tag]} * 2 + (values[tag] ? 1 : 0);
  }
}

void TagMonitor::draw_cell(const Cell& cell, std::int64_t state) {
  const auto type = types_[cell.tag];
  const bool integer = type != plc::TagType::boolean;
  // A timer's or counter's state holds its value and, in the lowest bit, its done bit.
  const bool block = integer && type != plc::TagType::integer;
  const std::int64_t value = block ? (state - (state & 1)) / 2 : state;
  const bool on = block ? (state & 1) != 0 : !integer && state != 0;
  const Rect box{cell.area.x + 2, cell.area.y + 2, cell.area.width - 4, cell.area.height - 4};
  const Ink back = on ? Ink::white : Ink::black, ink = on ? Ink::black : Ink::white;
  screen_.fill(box, back);
  // An OFF tag keeps a gray outline, so it reads as a cell on the black screen.
  if (!on) {
    screen_.fill({box.x, box.y, box.width, 1}, Ink::gray);
    screen_.fill({box.x, box.y + box.height - 1, box.width, 1}, Ink::gray);
    screen_.fill({box.x, box.y, 1, box.height}, Ink::gray);
    screen_.fill({box.x + box.width - 1, box.y, 1, box.height}, Ink::gray);
  }
  if (!integer) {
    screen_.text(cell.area.x + inset, cell.area.y + baseline, fit(names_[cell.tag], name_chars), ink, back);
    return;
  }
  const auto text = label(names_[cell.tag], static_cast<std::int32_t>(value));
  if (!text.name.empty()) screen_.text(cell.area.x + inset, cell.area.y + baseline, text.name, ink, back);
  // The value is right-aligned; the longest, -2147483648, still starts inside the outline.
  const int right = cell.area.x + cell.area.width - inset;
  screen_.text(right - static_cast<int>(text.value.size()) * 10, cell.area.y + baseline, text.value, ink, back);
}

std::size_t TagMonitor::update(const plc::Values& values, const plc::Integers& integers, std::uint64_t now_ms, std::uint64_t scans) {
  if (!shown_) return 0;
  if (!has_rate_start_) { rate_start_ = now_ms; rate_scans_ = scans; has_rate_start_ = true; }
  else if (now_ms - rate_start_ >= rate_ms) {
    draw_header((scans - rate_scans_) * 1000 / (now_ms - rate_start_), true);
    rate_start_ = now_ms; rate_scans_ = scans;
  }
  // The tag in the header: shown or cleared at the first update after a tap, then redrawn as it changes.
  if (detail_ != no_tag && now_ms - detail_start_ >= detail_ms) { detail_ = no_tag; header_pending_ = true; }
  if (header_pending_ && !page_pending_) {
    header_pending_ = false;
    if (detail_ == no_tag) draw_header(rate_, has_rate_);
    else { draw_detail(state(detail_, values, integers)); last_detail_ = now_ms; }
  }
  else if (detail_ != no_tag && now_ms - last_detail_ >= redraw_ms) {
    const auto shown = state(detail_, values, integers);
    if (shown != detail_drawn_) { draw_detail(shown); last_detail_ = now_ms; }
  }
  // A new page: its frame now, its tags from the next update.
  if (page_pending_) {
    page_pending_ = false;
    draw_header(0, false); has_rate_start_ = false;
    draw_page();
    return 0;
  }
  // A redraw pass walks the page's cells once, at most cells_per_update a call. It resumes where it stopped,
  // so cells that keep changing cannot starve later ones, and a new pass starts at most every redraw_ms.
  if (!behind_) {
    if (has_drawn_ && now_ms - last_draw_ < redraw_ms) return 0;
    last_draw_ = now_ms;
    next_cell_ = 0;
  }
  std::size_t drawn = 0;
  behind_ = false;
  for (; next_cell_ < cells_.size(); ++next_cell_) {
    const Cell& cell = cells_[next_cell_];
    if (cell.page != page_) continue;
    const std::int64_t value = state(cell.tag, values, integers);
    if (drawn_[cell.tag] == value) continue;
    if (drawn == cells_per_update) { behind_ = true; break; }
    draw_cell(cell, value);
    drawn_[cell.tag] = value;
    ++drawn;
  }
  has_drawn_ = true;
  return drawn;
}

TagMonitor::Action TagMonitor::touch(bool pressing, int x, int y, std::uint64_t now_ms) {
  if (!shown_) return Action::none;
  const bool began = pressing && !pressed_;
  pressed_ = pressing;
  if (began) {
    if (test_button.contains(x, y)) {
      holding_ = true; faulted_ = hinting_ = false; hold_start_ = now_ms; draw_test_button(TestLabel::holding);
    }
    else if (pages_ > 1 && previous_button.contains(x, y)) { page_ = (page_ + pages_ - 1) % pages_; page_pending_ = true; detail_ = no_tag; }
    else if (pages_ > 1 && next_button.contains(x, y)) { page_ = (page_ + 1) % pages_; page_pending_ = true; detail_ = no_tag; }
    else if (!test_button.contains(x, y) && (pages_ <= 1 || (!previous_button.contains(x, y) && !next_button.contains(x, y)))) {
      // A cell shows its tag in the header; the same cell again, or anywhere else, puts the header back.
      std::size_t tapped = no_tag;
      for (const auto& cell : cells_) if (cell.page == page_ && cell.area.contains(x, y)) tapped = cell.tag;
      const auto before = detail_;
      detail_ = tapped == detail_ ? no_tag : tapped;
      detail_start_ = now_ms;
      if (detail_ != before) header_pending_ = true;
    }
    return Action::none;
  }
  if (!holding_) {
    if (hinting_ && now_ms - hint_start_ >= hint_ms) { hinting_ = false; draw_test_button(TestLabel::ready); }
    return Action::none;
  }
  // Lifting the finger, or sliding it off the button, cancels the hold. Lifting it too soon says how long to hold.
  if (!pressing || !test_button.contains(x, y)) {
    holding_ = false;
    hinting_ = !pressing && !faulted_;
    hint_start_ = now_ms;
    draw_test_button(hinting_ ? TestLabel::hint : TestLabel::ready);
    return Action::none;
  }
  if (!faulted_ && now_ms - hold_start_ >= test_fault_hold_ms) { faulted_ = true; return Action::test_fault; }
  return Action::none;
}
} // namespace plc_vex
