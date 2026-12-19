// The Brain's tag monitor against a fake screen: layout, paging, change detection, and the Test fault hold.
#include "plc_vex/monitor.hpp"
#include <cstdlib>
#include <iostream>
#include <tuple>
using namespace plc;
using namespace plc_vex;
namespace {
void check(bool condition, const char* label) {
  if (!condition) { std::cerr << "FAIL: " << label << '\n'; std::exit(1); }
}
struct Drawn { std::string text; Ink ink, background; int x, y; };
struct FakeScreen : Screen {
  std::vector<Rect> fills;
  std::vector<Drawn> texts;
  void fill(const Rect& area, Ink) override {
    check(area.x >= 0 && area.y >= 0 && area.x + area.width <= TagMonitor::screen_width &&
      area.y + area.height <= TagMonitor::screen_height, "drawing stays on the screen");
    check(!area.overlaps(TagMonitor::badge) || (area.width == TagMonitor::screen_width && area.height == TagMonitor::screen_height),
      "only clearing the whole screen touches the PLC badge");
    fills.push_back(area);
  }
  void text(int x, int y, const std::string& text, Ink ink, Ink background) override {
    check(!Rect{x, y - 20, 10 * static_cast<int>(text.size()), 20}.overlaps(TagMonitor::badge), "text stays off the PLC badge");
    check(x + 10 * static_cast<int>(text.size()) <= TagMonitor::screen_width, "text fits on the screen");
    texts.push_back({text, ink, background, x, y});
  }
  const Drawn* find(const std::string& text) const {
    for (auto it = texts.rbegin(); it != texts.rend(); ++it) if (it->text == text) return &*it;
    return nullptr;
  }
  bool starts(const std::string& text) const {
    for (const auto& drawn : texts) if (drawn.text.rfind(text, 0) == 0) return true;
    return false;
  }
  void clear() { fills.clear(); texts.clear(); }
};
LoadedProgram program(const std::vector<std::pair<std::string, Role>>& tags) {
  LoadedProgram loaded;
  loaded.name = "Monitor test";
  for (const auto& tag : tags) { loaded.tag_names.push_back(tag.first); loaded.program.tags.push_back(tag.second); }
  return loaded;
}
} // namespace

int main() {
  // Grouped by role in declaration order, whatever order the tags were declared in.
  FakeScreen screen; TagMonitor monitor(screen);
  const auto latch = program({{"Motor", Role::output}, {"Start", Role::input}, {"Run", Role::internal}, {"Stop", Role::input}});
  monitor.show(latch);
  check(monitor.pages() == 1 && monitor.headings().size() == 3, "one page, a heading per role");
  check(monitor.headings()[0].role == Role::input && monitor.headings()[1].role == Role::output && monitor.headings()[2].role == Role::internal,
    "inputs, then outputs, then internal bits");
  std::vector<std::size_t> order;
  for (const auto& cell : monitor.cells()) order.push_back(cell.tag);
  check((order == std::vector<std::size_t>{1, 3, 0, 2}), "tags in declaration order within each role");
  check(monitor.cells()[0].area.y > monitor.headings()[0].area.y && monitor.cells()[2].area.y > monitor.headings()[1].area.y,
    "each role's tags sit below its heading");
  check(screen.find("Monitor test") && screen.find("Running") && screen.find("Test fault"), "name, state, and the Test fault button");
  check(!screen.find("Source: embedded"), "no source line");
  for (const auto& cell : monitor.cells()) check(!cell.area.overlaps(TagMonitor::badge), "cells keep the badge clear");

  // OFF is white on black, ON is black on white; only changes are drawn, at most every redraw_ms.
  Values values{};
  screen.clear();
  check(monitor.update(values, 1000, 0) == 4, "first update draws every tag");
  check(screen.find("Start")->ink == Ink::white && screen.find("Start")->background == Ink::black, "OFF is white on black");
  values[1] = true;
  check(monitor.update(values, 1050, 2) == 0, "no redraw within redraw_ms");
  screen.clear();
  check(monitor.update(values, 1100, 5) == 1, "only the changed tag is redrawn");
  check(screen.texts.size() == 1 && screen.find("Start")->ink == Ink::black && screen.find("Start")->background == Ink::white, "ON is black on white");
  check(monitor.update(values, 1300, 15) == 0, "nothing changed, nothing drawn");
  screen.clear();
  monitor.update(values, 2000, 50);
  check(screen.find("Running 50/s"), "scan rate once a second");

  // Long names are cut to fit their cell.
  check(TagMonitor::fit("OutOfOrder", 10) == "OutOfOrder" && TagMonitor::fit("ConveyorBelt", 10) == "ConveyorB.", "names cut with a dot");
  // Characters, not bytes: \u00e9 is two bytes in UTF-8 and is never split.
  check(TagMonitor::fit("ABCDEFGH\u00e9Z", 10) == "ABCDEFGH\u00e9Z", "a ten-character name with a two-byte letter fits");
  check(TagMonitor::fit("ABCDEFGH\u00e9ZZ", 10) == "ABCDEFGH\u00e9.", "a cut keeps the two-byte letter whole");
  check(TagMonitor::fit("\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9", 10) == "\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9.", "a cut between two-byte letters");

  // A short touch on Test fault does nothing; holding it for two seconds asks for the fault, once.
  const auto& test = TagMonitor::test_button;
  const int tx = test.x + 5, ty = test.y + 5;
  check(monitor.touch(true, tx, ty, 3000) == TagMonitor::Action::none && screen.find("Holding"), "press shows the hold");
  check(monitor.touch(true, tx, ty, 4000) == TagMonitor::Action::none, "not yet");
  // Letting go too soon says how long to hold, inside the button, then the button returns.
  check(monitor.touch(false, tx, ty, 4100) == TagMonitor::Action::none && screen.texts.back().text == "Hold 2 sec", "an early release cancels, with a hint");
  check(screen.texts.back().x + 10 * static_cast<int>(screen.texts.back().text.size()) <= test.x + test.width, "the hint fits the button");
  check(monitor.touch(false, 0, 0, 4100 + TagMonitor::hint_ms - 1) == TagMonitor::Action::none && screen.texts.back().text == "Hold 2 sec", "the hint stays a moment");
  check(monitor.touch(false, 0, 0, 4100 + TagMonitor::hint_ms) == TagMonitor::Action::none && screen.texts.back().text == "Test fault", "then the button returns");
  check(monitor.touch(true, tx, ty, 4500 + TagMonitor::hint_ms) == TagMonitor::Action::none && screen.texts.back().text == "Holding", "press again");
  check(monitor.touch(true, 10, 200, 6000) == TagMonitor::Action::none && screen.texts.back().text == "Test fault", "sliding off cancels, without a hint");
  check(monitor.touch(true, tx, ty, 7500) == TagMonitor::Action::none, "sliding back does not resume a hold");
  check(monitor.touch(false, 0, 0, 7600) == TagMonitor::Action::none, "release");
  check(monitor.touch(true, tx, ty, 8000) == TagMonitor::Action::none, "press");
  check(monitor.touch(true, tx, ty, 9999) == TagMonitor::Action::none, "just short of two seconds");
  check(monitor.touch(true, tx, ty, 10000) == TagMonitor::Action::test_fault, "held for two seconds");
  check(monitor.touch(true, tx, ty, 10500) == TagMonitor::Action::none, "asks once per hold");
  check(monitor.touch(false, tx, ty, 10600) == TagMonitor::Action::none && screen.texts.back().text == "Test fault", "release after the fault, without a hint");
  // A hint is cut short by a new press.
  monitor.touch(true, tx, ty, 11000); monitor.touch(false, tx, ty, 11100);
  check(screen.texts.back().text == "Hold 2 sec", "hint after a tap");
  check(monitor.touch(true, tx, ty, 11200) == TagMonitor::Action::none && screen.texts.back().text == "Holding", "a press during the hint holds");
  monitor.touch(true, tx, ty, 11300 + TagMonitor::hint_ms);
  check(screen.texts.back().text == "Holding", "the ended hint does not redraw over a hold");
  monitor.touch(false, tx, ty, 11400 + TagMonitor::hint_ms);

  // Many tags page; a heading never ends a page; touching the arrows pages and redraws.
  std::vector<std::pair<std::string, Role>> many;
  for (int i = 0; i < 40; ++i) many.push_back({"In" + std::to_string(i), Role::input});
  for (int i = 0; i < 2; ++i) many.push_back({"Out" + std::to_string(i), Role::output});
  for (int i = 0; i < 30; ++i) many.push_back({"Bit" + std::to_string(i), Role::internal});
  monitor.show(program(many));
  check(monitor.pages() == 4, "72 tags with headings take four pages");
  // Every page starts with the heading of the role its first tag belongs to, marked continued when the role began earlier.
  for (std::size_t page = 0; page < monitor.pages(); ++page) {
    const TagMonitor::Heading* top = nullptr;
    for (const auto& heading : monitor.headings()) if (heading.page == page && heading.area.y == TagMonitor::grid_top) top = &heading;
    check(top != nullptr, "each page starts with a heading");
    for (const auto& cell : monitor.cells()) {
      if (cell.page != page) continue;
      check(many[cell.tag].second == top->role, "a page's first heading names its first tags' role");
      break;
    }
    std::size_t began = page;
    for (const auto& heading : monitor.headings()) if (heading.role == top->role && !heading.continued) began = heading.page;
    check(top->continued == (began < page), "a heading is marked continued exactly when its role began on an earlier page");
  }
  check(monitor.headings()[1].continued && monitor.headings()[1].role == Role::input && monitor.headings()[1].page == 1, "inputs continue on page 2");
  for (const auto& heading : monitor.headings()) {
    check(heading.area.y < TagMonitor::grid_top + (TagMonitor::rows - 1) * TagMonitor::cell_height, "a heading never ends a page");
  }
  for (const auto& cell : monitor.cells()) check(!cell.area.overlaps(TagMonitor::badge), "every page keeps the badge clear");
  check(screen.find("1/4") && screen.find(">"), "page number and arrows");
  Values none{};
  // Each update draws at most cells_per_update tags; the rest follow in the next updates, without waiting.
  check(monitor.update(none, 20000, 0) == TagMonitor::cells_per_update, "a bounded first update");
  check(monitor.update(none, 20001, 0) == TagMonitor::cells_per_update, "the next update continues at once");
  check(monitor.update(none, 20002, 0) == 21 - 2 * TagMonitor::cells_per_update, "and finishes the page: 21 inputs");
  check(monitor.update(none, 20003, 0) == 0, "then waits for changes");
  const auto& next = TagMonitor::next_button;
  screen.clear();
  monitor.touch(true, next.x + 5, next.y + 5, 20010); monitor.touch(false, 0, 0, 20020);
  check(monitor.page() == 1 && screen.fills.empty() && screen.texts.empty(), "a touch on an arrow draws nothing itself");
  check(monitor.update(none, 20030, 0) == 0 && screen.find("2/4") && !screen.find("In21"), "the next update draws the new page's frame");
  std::size_t total = 0;
  for (std::uint64_t now = 20031, drawn = 1; drawn; ++now) { drawn = monitor.update(none, now, 0); check(drawn <= TagMonitor::cells_per_update, "bounded"); total += drawn; }
  check(total == 19 && screen.find("In21"), "then its 19 tags, a few at a time");
  const auto& previous = TagMonitor::previous_button;
  monitor.touch(true, previous.x + 5, previous.y + 5, 20100); monitor.touch(false, 0, 0, 20110);
  monitor.touch(true, previous.x + 5, previous.y + 5, 20200);
  check(monitor.page() == 3, "previous wraps to the last page");
  check(monitor.touch(true, previous.x + 5, previous.y + 5, 20300) == TagMonitor::Action::none && monitor.page() == 3,
    "holding an arrow pages once");

  // Tags that change every scan cannot starve later ones: a pass resumes where it stopped and is throttled.
  std::vector<std::pair<std::string, Role>> nine;
  for (int i = 0; i < 9; ++i) nine.push_back({"Busy" + std::to_string(i), Role::input});
  monitor.show(program(nine));
  Values busy{};
  check(monitor.update(busy, 40000, 0) == TagMonitor::cells_per_update, "a pass draws the first eight");
  for (int i = 0; i < 8; ++i) busy[i] = !busy[i];  // The first eight change while the pass is pending.
  screen.clear();
  check(monitor.update(busy, 40020, 1) == 1 && screen.find("Busy8") && !screen.find("Busy0"), "the pass finishes with the ninth, not the first eight again");
  check(monitor.update(busy, 40040, 2) == 0, "the next pass waits out redraw_ms");
  check(monitor.update(busy, 40100, 5) == TagMonitor::cells_per_update, "then starts again with the eight changes");
  for (std::uint64_t now = 40120; now < 41000; now += 20) {
    for (int i = 0; i < 8; ++i) busy[i] = !busy[i];
    busy[8] = now == 40500;
    check(monitor.update(busy, now, 0) <= TagMonitor::cells_per_update, "bounded while busy");
  }
  check(screen.find("Busy8") && screen.find("Busy8")->background == Ink::black, "the ninth keeps up with its changes");

  // One page has no arrows, and they do nothing.
  monitor.show(latch);
  monitor.touch(true, next.x + 5, next.y + 5, 30000);
  check(monitor.page() == 0, "no paging with one page");

  // Integer tags: white on black, the value right-aligned, the name cut to fit beside it, redrawn when the value changes.
  check(TagMonitor::label("Count", 42).name == "Count" && TagMonitor::label("Count", 42).value == "42", "short name and value");
  check(TagMonitor::label("Elapsed time", -999).name == "Elap." && TagMonitor::label("Elapsed time", -999).value == "-999",
    "a long name is cut to fit beside the value");
  // Values longer than four characters are shortened, cut toward zero, so every name keeps at least five.
  const std::pair<std::int64_t, const char*> shortened[] = {
    {9999, "9999"}, {10000, "10k"}, {-999, "-999"}, {-1000, "-1k"}, {-1999, "-1k"}, {12345, "12k"}, {-12345, "-12k"},
    {999999, "999k"}, {1000000, "1.0M"}, {1999999, "1.9M"}, {12345678, "12M"}, {999999999, "999M"},
    {-99999, "-99k"}, {-100000, "-.1M"}, {-999999, "-.9M"}, {-1000000, "-1M"}, {-9999999, "-9M"}, {-99999999, "-99M"},
    {-100000000, "-.1G"}, {1000000000, "1.0G"}, {2147483647, "2.1G"}, {-2147483647 - 1, "-2G"}};
  for (const auto& [value, text] : shortened) check(TagMonitor::shorten(value) == text, text);
  for (std::int64_t value = -2147483648LL; value <= 2147483647LL; value += 9973) {
    const auto label = TagMonitor::label("LongerName", static_cast<std::int32_t>(value));
    check(label.value.size() <= TagMonitor::value_chars && label.name.size() + 1 + label.value.size() <= TagMonitor::name_chars && label.name.size() >= 5,
      "every value leaves the name five characters");
  }
  check(TagMonitor::label("Total", -2147483647 - 1).name == "Total" && TagMonitor::label("Total", -2147483647 - 1).value == "-2G",
    "the widest value leaves the name whole");
  auto counting = program({{"Start", Role::input}, {"Count", Role::internal}, {"Run", Role::internal}});
  counting.program.types = {TagType::boolean, TagType::integer, TagType::boolean};
  screen.clear();
  monitor.show(counting);
  Values bits{};
  Integers numbers{};
  numbers[1] = -7;
  monitor.update(bits, numbers, 40000, 0);
  const auto* value = screen.find("-7");
  const auto* name = screen.find("Count");
  const auto& cell = monitor.cells()[1].area;
  check(value && value->ink == Ink::white && value->background == Ink::black, "an integer is white on black");
  check(value->x + 20 == cell.x + cell.width - 6 && name && name->x == cell.x + 6 && name->y == value->y, "name at the left, value at the right");
  screen.clear();
  check(monitor.update(bits, numbers, 40200, 10) == 0, "an unchanged integer is not redrawn");
  numbers[1] = 2147483647;
  check(monitor.update(bits, numbers, 40400, 20) == 1 && screen.find("2.1G") && screen.find("Count"), "a changed integer is redrawn, its name beside it");
  numbers[1] = 1;
  screen.clear();
  monitor.update(bits, numbers, 40600, 30);
  check(screen.find("1") && screen.find("Count") && screen.find("1")->ink == Ink::white, "a value of 1 is a number, not ON");

  // Timers and counters show their value like an integer, black on white while their done bit is ON, and
  // redraw when either changes. A negative count keeps its done bit apart from its value.
  auto blocks = program({{"Start", Role::input}, {"Delay", Role::internal}, {"Parts", Role::internal}});
  blocks.program.types = {TagType::boolean, TagType::timer, TagType::counter};
  screen.clear();
  monitor.show(blocks);
  bits = {}; numbers = {};
  numbers[1] = 1500; numbers[2] = -3; bits[2] = true;
  monitor.update(bits, numbers, 50000, 0);
  check(screen.find("1500") && screen.find("1500")->ink == Ink::white && screen.find("Delay"), "a timing timer shows its value, white on black");
  check(screen.find("-3") && screen.find("-3")->ink == Ink::black && screen.find("-3")->background == Ink::white, "a done counter is black on white");
  screen.clear();
  bits[1] = true;
  check(monitor.update(bits, numbers, 50200, 10) == 1 && screen.find("1500")->ink == Ink::black, "a done bit turning ON redraws, value unchanged");
  screen.clear();
  bits[2] = false;
  check(monitor.update(bits, numbers, 50400, 20) == 1 && screen.find("-3")->ink == Ink::white, "a done bit turning OFF redraws a negative count");
  // Tapping a cell shows its tag's whole name and exact value in the header, redrawn as it changes.
  auto detailed = program({{"Start", Role::input}, {"Accumulated total", Role::internal}, {"Delay", Role::internal}});
  detailed.program.types = {TagType::boolean, TagType::integer, TagType::timer};
  monitor.show(detailed);
  bits = {}; numbers = {};
  numbers[1] = 2147483647;
  monitor.update(bits, numbers, 60000, 0);
  const auto centre = [&](std::size_t n) { const auto& area = monitor.cells()[n].area; return std::pair{area.x + area.width / 2, area.y + area.height / 2}; };
  int px = 0, py = 0;
  std::tie(px, py) = centre(1);
  monitor.touch(true, px, py, 60010);
  monitor.touch(false, 0, 0, 60020);
  check(monitor.detail() == 1, "a tap picks the tag");
  screen.clear();
  monitor.update(bits, numbers, 60030, 1);
  check(screen.find("Accumulated total: 2147483647") && screen.find("Accumulated total: 2147483647")->y == 19, "the header shows the whole name and exact value");
  check(!screen.starts("Running"), "the tag takes the header's place");
  numbers[1] = -5;
  screen.clear();
  monitor.update(bits, numbers, 60200, 2);
  check(screen.find("Accumulated total: -5") != nullptr, "the header follows the value");
  screen.clear();
  monitor.update(bits, numbers, 60400, 3);
  check(!screen.find("Accumulated total: -5"), "an unchanged value is not redrawn");
  // Another cell takes its place: a bit shows ON or OFF, a timer its value and done bit.
  std::tie(px, py) = centre(0);
  monitor.touch(true, px, py, 60500); monitor.touch(false, 0, 0, 60510);
  monitor.update(bits, numbers, 60600, 4);
  check(screen.find("Start: OFF") != nullptr, "a bit shows OFF");
  std::tie(px, py) = centre(2);
  numbers[2] = 250; bits[2] = true;
  monitor.touch(true, px, py, 60700); monitor.touch(false, 0, 0, 60710);
  monitor.update(bits, numbers, 60800, 5);
  check(screen.find("Delay: 250 done") != nullptr, "a timer shows its value and done bit");
  // The same cell again puts the header back, as does a tap off the cells, or the time running out.
  monitor.touch(true, px, py, 60900); monitor.touch(false, 0, 0, 60910);
  screen.clear();
  monitor.update(bits, numbers, 61000, 6);
  check(monitor.detail() == TagMonitor::no_tag && screen.find("Monitor test") && screen.starts("Running"), "the same cell again clears it");
  monitor.touch(true, px, py, 61100); monitor.touch(false, 0, 0, 61110);
  monitor.touch(true, 5, monitor.headings()[0].area.y + 5, 61200); monitor.touch(false, 0, 0, 61210);
  check(monitor.detail() == TagMonitor::no_tag, "a tap on a heading clears it");
  // With one page there are no arrows: a tap where they would be is off the tags, and clears it.
  monitor.touch(true, px, py, 61220); monitor.touch(false, 0, 0, 61230);
  monitor.touch(true, TagMonitor::next_button.x + 5, TagMonitor::next_button.y + 5, 61240); monitor.touch(false, 0, 0, 61250);
  check(monitor.detail() == TagMonitor::no_tag, "a tap where the arrows would be clears it on one page");
  monitor.touch(true, px, py, 61300); monitor.touch(false, 0, 0, 61310);
  monitor.update(bits, numbers, 61400, 7);
  screen.clear();
  monitor.update(bits, numbers, 61300 + TagMonitor::detail_ms, 8);
  check(monitor.detail() == TagMonitor::no_tag && screen.starts("Running"), "it clears after detail_ms");
  // The Test fault button still works, and does not clear the tag.
  monitor.touch(true, px, py, 80000); monitor.touch(false, 0, 0, 80010);
  monitor.touch(true, TagMonitor::test_button.x + 5, TagMonitor::test_button.y + 5, 80020);
  check(monitor.detail() == 2, "Test fault leaves the tag in the header");
  monitor.touch(false, 0, 0, 80030);
  // A page change clears it, and a long name is cut to leave the value and page number whole.
  std::vector<std::pair<std::string, Role>> long_names;
  for (int n = 0; n < 30; ++n) long_names.push_back({"A very long tag name number " + std::to_string(n), Role::internal});
  auto paged = program(long_names);
  paged.program.types.assign(30, TagType::integer);
  monitor.show(paged);
  bits = {}; numbers = {};
  numbers[0] = -2147483647 - 1;
  monitor.update(bits, numbers, 90000, 0);
  std::tie(px, py) = centre(0);
  monitor.touch(true, px, py, 90010); monitor.touch(false, 0, 0, 90020);
  screen.clear();
  monitor.update(bits, numbers, 90100, 1);
  bool cut = false;
  for (const auto& text : screen.texts) cut = cut || (text.text.find(": -2147483648") != std::string::npos && text.text.find(". :") == std::string::npos
    && text.text.size() * 10 + 4 <= 476u - 30u - 10u && text.text.find("A very long tag name") == 0);
  check(cut, "a long name is cut beside the exact value, clear of the page number");
  check(screen.find("1/2") != nullptr, "the page number stays");
  monitor.touch(true, TagMonitor::next_button.x + 5, TagMonitor::next_button.y + 5, 90200); monitor.touch(false, 0, 0, 90210);
  check(monitor.detail() == TagMonitor::no_tag, "a page change clears it");
  std::cout << "Monitor checks passed: layout, paging, change detection, integers, shortened values, timers and counters, tags in the header, Test fault hold\n";
}
