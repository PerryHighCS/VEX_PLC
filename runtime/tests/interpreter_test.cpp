#include "plc/interpreter.hpp"
#include <cstdlib>
#include <iostream>

using namespace plc;
void check(bool condition, const char* message) {
  if (!condition) { std::cerr << "FAIL: " << message << '\n'; std::exit(1); }
}
Program latch() {
  return {{Role::input, Role::input, Role::output}, {
    {{{Opcode::read, 0}, {Opcode::read, 2}, {Opcode::logical_or},
      {Opcode::read, 1}, {Opcode::logical_not}, {Opcode::logical_and}, {Opcode::write, 2}}, 6}
  }};
}
Program ordered(std::vector<Role> tags, std::vector<Network> networks) { return {std::move(tags), std::move(networks)}; }
int main() {
  Interpreter core;
  check(static_cast<bool>(core.load(latch())), "load latch");
  check(!core.values()[2], "initially off");
  const bool starts[] = {false, true, false, false, false, true, true};
  const bool stops[] =  {false, false, false, true, false, false, true};
  const bool expected[] = {false, true, true, false, false, true, false};
  Values inputs{};
  for (std::size_t i = 0; i < 7; ++i) {
    inputs[0] = starts[i]; inputs[1] = stops[i];
    check(static_cast<bool>(core.scan(inputs, 3, i * 20)), "scan succeeds");
    check(core.values()[2] == expected[i], "latch acceptance sequence and stop precedence");
  }
  check(core.scans() == 7, "scan inspection");
  inputs[0] = true; inputs[1] = false;
  check(static_cast<bool>(core.scan(inputs, 3, 140)), "restart");
  check(core.scan(inputs, 3, 100).error == Error::clock_regressed, "reject regressed clock");
  check(!core.values()[2], "fault clears output");
  check(!static_cast<bool>(core.scan(inputs, 3, 160)), "fault remains latched");
  check(static_cast<bool>(core.reset()) && !core.values()[2], "reset state");
  check(core.scan(inputs, 2, 0).error == Error::invalid_inputs, "reject wrong input count");

  auto bad = latch();
  bad.networks.push_back(bad.networks[0]);
  check(validate(bad).error == Error::invalid_program, "reject duplicate writers");
  bad = latch(); bad.networks[0].evaluate = {{Opcode::logical_and, 0, 42}};
  check(validate(bad).source_node_id == 42, "underflow reports source");
  bad = latch(); bad.networks[0].evaluate = {{Opcode::read, 3}, {Opcode::write, 2}};
  check(!static_cast<bool>(validate(bad)), "reject unknown tag");
  check(!static_cast<bool>(core.load(bad)) && !core.values()[2], "invalid load clears state");
  bad = latch(); bad.networks[0].evaluate = {{static_cast<Opcode>(99)}};
  check(!static_cast<bool>(validate(bad)), "reject unknown opcode");
  bad = latch(); bad.networks[0].evaluate.assign(max_stack_depth + 1, {Opcode::constant, 1});
  check(!static_cast<bool>(validate(bad)), "bound stack depth");
  bad = latch(); bad.networks[0].evaluate.assign(max_instructions + 1, {Opcode::constant, 1});
  check(!static_cast<bool>(validate(bad)), "bound instruction count");

  Program rail{{Role::output}, {{{{Opcode::constant, 1}, {Opcode::write, 0}}, 0}}};
  check(static_cast<bool>(core.load(rail)), "load constant rail");
  check(static_cast<bool>(core.scan(inputs, 1, 0)) && core.values()[0], "constant rail energizes coil");

  // Networks run in order and writes are visible immediately.
  const auto v2 = ordered;
  const Network first{{{Opcode::read, 0}, {Opcode::write, 1}}, 1};
  const Network second{{{Opcode::read, 1}, {Opcode::write, 2}}, 2};
  const std::vector<Role> roles{Role::input, Role::internal, Role::output};
  check(static_cast<bool>(core.load(v2(roles, {first, second}))), "load ordered program");
  inputs = {}; inputs[0] = true;
  check(static_cast<bool>(core.scan(inputs, 3, 0)) && core.values()[2], "later network sees a write in the same scan");
  check(static_cast<bool>(core.load(v2(roles, {second, first}))), "load reversed networks");
  check(static_cast<bool>(core.scan(inputs, 3, 0)) && core.values()[1] && !core.values()[2], "earlier network waits for the next scan");
  check(static_cast<bool>(core.scan(inputs, 3, 20)) && core.values()[2], "earlier network sees the write next scan");
  check(static_cast<bool>(core.reset()) && !core.values()[1] && !core.values()[2], "ordered reset");


  // One condition drives both coils, even though the first coil changes its tag.
  const auto shared = v2({Role::output, Role::output}, {{{{Opcode::read, 0}, {Opcode::logical_not},
    {Opcode::duplicate}, {Opcode::write, 0}, {Opcode::write, 1}}, 1}});
  check(static_cast<bool>(core.load(shared)), "load shared condition");
  for (std::size_t i = 0; i < 4; ++i)
    check(static_cast<bool>(core.scan(inputs, 2, i * 20)) && core.values()[0] == (i % 2 == 0) &&
      core.values()[1] == core.values()[0], "shared condition is evaluated once");

  auto reject = [&](std::vector<Instruction> code, const char* label) {
    check(!static_cast<bool>(validate(v2({Role::input, Role::output}, {{std::move(code), 9}}))), label);
  };
  reject({{Opcode::constant, 1}}, "ordered network without a write");
  reject({{Opcode::write, 1}}, "write without a value");
  reject({{Opcode::duplicate}, {Opcode::write, 1}}, "duplicate without a value");
  reject({{Opcode::constant, 1}, {Opcode::write, 0}}, "write to an input");
  reject({{Opcode::constant, 1}, {Opcode::write, 2}}, "write to an unknown tag");
  reject({{Opcode::constant, 1}, {Opcode::duplicate}, {Opcode::write, 1}}, "value left on the stack");
  reject({{Opcode::constant, 1}, {Opcode::duplicate}, {Opcode::write, 1}, {Opcode::write, 1}}, "second write to a tag");
  reject({{Opcode::constant, 1}, {Opcode::constant, 1}, {Opcode::write, 1}}, "two values for one write");
  reject({{Opcode::constant, 1}, {Opcode::set, 0}}, "set an input");
  reject({{Opcode::constant, 1}, {Opcode::duplicate}, {Opcode::write, 1}, {Opcode::set, 1}}, "write and set one tag");
  reject({{Opcode::constant, 1}, {Opcode::duplicate}, {Opcode::reset, 1}, {Opcode::write, 1}}, "reset and write one tag");
  reject({{Opcode::rise}, {Opcode::write, 1}}, "edge without a value");
  reject({{Opcode::read, 0}, {Opcode::rise, 1}, {Opcode::write, 1}}, "edge memory out of order");
  reject({{Opcode::read, 0}, {Opcode::rise}, {Opcode::read, 0}, {Opcode::fall}, {Opcode::logical_or}, {Opcode::write, 1}},
    "two edges sharing one memory");

  // Set and reset: [I0] (S Q0), [I1] (R Q0). Several set/reset coils may share a tag; the later rung wins.
  const auto latching = v2({Role::input, Role::input, Role::output, Role::input}, {
    {{{Opcode::read, 0}, {Opcode::set, 2}}, 1},
    {{{Opcode::read, 3}, {Opcode::set, 2}}, 2},
    {{{Opcode::read, 1}, {Opcode::reset, 2}}, 3},
  });
  check(static_cast<bool>(core.load(latching)), "load set and reset");
  const bool sets[] =   {false, true, false, false, true, false, false};
  const bool resets[] = {false, false, false, true, true, false, false};
  const bool others[] = {false, false, false, false, false, false, true};
  const bool held[] =   {false, true, true, false, false, false, true};
  for (std::size_t i = 0; i < 7; ++i) {
    inputs = {}; inputs[0] = sets[i]; inputs[1] = resets[i]; inputs[3] = others[i];
    check(static_cast<bool>(core.scan(inputs, 4, i * 20)) && core.values()[2] == held[i],
      "set holds, reset clears, reset wins when later, a second set works");
  }
  check(static_cast<bool>(core.reset()) && !core.values()[2], "set tags start off after reset");
  // A rung may both set and read its own tag in the same scan.
  const auto toggled = v2({Role::input, Role::output, Role::output}, {
    {{{Opcode::read, 0}, {Opcode::set, 1}}, 1}, {{{Opcode::read, 1}, {Opcode::write, 2}}, 2}});
  check(static_cast<bool>(core.load(toggled)), "load set then read");
  inputs = {}; inputs[0] = true;
  check(static_cast<bool>(core.scan(inputs, 3, 0)) && core.values()[1] && core.values()[2], "later rung reads a set tag in the same scan");

  // Edges: [RISE I0] (Q0), [FALL I0] (Q1), and a second RISE on I0 with its own memory.
  const auto edges = v2({Role::input, Role::output, Role::output, Role::output}, {
    {{{Opcode::read, 0}, {Opcode::rise, 0}, {Opcode::write, 1}}, 1},
    {{{Opcode::read, 0}, {Opcode::fall, 1}, {Opcode::write, 2}}, 2},
    {{{Opcode::read, 0}, {Opcode::rise, 2}, {Opcode::write, 3}}, 3},
  });
  check(static_cast<bool>(core.load(edges)), "load edges");
  const bool level[] = {true, true, false, false, true, false, true};
  const bool rose[] =  {false, false, false, false, true, false, true};
  const bool fell[] =  {false, false, true, false, false, true, false};
  for (std::size_t i = 0; i < 7; ++i) {
    inputs = {}; inputs[0] = level[i];
    check(static_cast<bool>(core.scan(inputs, 4, i * 20)), "edge scan");
    check(core.values()[1] == rose[i] && core.values()[3] == rose[i], "rising edge pulses one scan, never at start");
    check(core.values()[2] == fell[i], "falling edge pulses one scan, never at start");
  }
  check(static_cast<bool>(core.reset()), "reset edges");
  check(static_cast<bool>(core.scan(inputs, 4, 0)) && !core.values()[1], "after reset the first scan records without a pulse");
  inputs[0] = false;
  check(core.scan(inputs, 4, 0) && core.scan(inputs, 3, 0).error == Error::invalid_inputs, "fault");
  check(static_cast<bool>(core.reset()), "reset after fault");
  inputs[0] = true;
  check(static_cast<bool>(core.scan(inputs, 4, 0)) && !core.values()[1], "no pulse on the first scan after a fault");

  // An edge on a tag written earlier in the scan sees the new value at once.
  const auto chained = v2({Role::input, Role::internal, Role::output}, {
    {{{Opcode::read, 0}, {Opcode::write, 1}}, 1}, {{{Opcode::read, 1}, {Opcode::rise, 0}, {Opcode::write, 2}}, 2}});
  check(static_cast<bool>(core.load(chained)), "load chained edge");
  inputs = {};
  check(static_cast<bool>(core.scan(inputs, 3, 0)) && !core.values()[2], "chained edge, first scan");
  inputs[0] = true;
  check(static_cast<bool>(core.scan(inputs, 3, 20)) && core.values()[2], "chained edge pulses in the same scan");
  check(static_cast<bool>(core.scan(inputs, 3, 40)) && !core.values()[2], "chained edge pulse ends");

  // Integer tags: tag 0 is a Boolean input, 1 an integer counter that starts at 5, 2 an integer limit of 7,
  // 3 a Boolean output. Rung 1 moves the limit into the counter while the input is ON; rung 2 compares.
  const auto I = TagType::integer, B = TagType::boolean;
  const Operand counter{1}, limit{2};
  const auto number = [](std::int32_t n) { Operand operand; operand.number = n; return operand; };
  auto integers = ordered({Role::input, Role::internal, Role::internal, Role::output}, {
    {{{Opcode::constant, 1}, {Opcode::read, 0}, {Opcode::logical_and}, {Opcode::move, 1, 3, limit}}, 1},
    {{{Opcode::equal, 0, 4, counter, limit}, {Opcode::write, 3}}, 2}});
  integers.types = {B, I, I, B};
  integers.initial = {0, 5, 7, 0};
  check(static_cast<bool>(core.load(integers)), "load integer tags");
  check(core.integers()[1] == 5 && core.integers()[2] == 7, "integer tags start at their start values");
  inputs = {};
  check(static_cast<bool>(core.scan(inputs, 4, 0)) && core.integers()[1] == 5 && !core.values()[3], "MOVE does nothing while its rung is off");
  inputs[0] = true;
  check(static_cast<bool>(core.scan(inputs, 4, 20)) && core.integers()[1] == 7 && core.values()[3], "MOVE copies, and a later rung compares the new value");
  inputs[0] = false;
  check(static_cast<bool>(core.scan(inputs, 4, 40)) && core.integers()[1] == 7 && core.values()[3], "a moved value stays after the rung turns off");
  check(static_cast<bool>(core.reset()) && core.integers()[1] == 5 && core.integers()[2] == 7 && !core.values()[3], "reset restores start values");
  core.unload();
  check(core.integers()[1] == 0 && core.integers()[2] == 0, "unload clears integers");
  check(static_cast<bool>(core.load(integers)), "reload integer tags");
  check(!static_cast<bool>(core.scan(inputs, 3, 0)) && core.integers()[1] == 0 && core.integers()[2] == 0, "a fault clears integers");
  check(static_cast<bool>(core.reset()) && core.integers()[1] == 5, "reset after a fault restores start values");

  // Integer inputs: tag 0 is an analog reading, 1 an internal copy, 2 a Boolean output ON above 60.
  auto analog = ordered({Role::input, Role::internal, Role::output}, {
    {{{Opcode::constant, 1}, {Opcode::move, 1, 1, Operand{0}}}, 1},
    {{{Opcode::greater, 0, 2, Operand{0}, number(60)}, {Opcode::write, 2}}, 2}});
  analog.types = {I, I, B};
  analog.initial = {0, 0, 0};
  check(static_cast<bool>(core.load(analog)), "load an integer input");
  Integers readings{};
  inputs = {};
  readings[0] = 75; readings[1] = 999; // Only input slots are read.
  check(static_cast<bool>(core.scan(inputs, readings, 3, 0)) && core.integers()[0] == 75 && core.integers()[1] == 75 && core.values()[2],
    "an integer input is copied at the start of the scan");
  readings[0] = 40;
  check(static_cast<bool>(core.scan(inputs, readings, 3, 20)) && core.integers()[0] == 40 && !core.values()[2], "a new reading on the next scan");
  check(static_cast<bool>(core.scan(inputs, 3, 40)) && core.integers()[0] == 0, "Boolean-only scans read integer inputs as 0");
  check(static_cast<bool>(core.reset()) && core.integers()[0] == 0, "reset clears an integer input");
  auto written = analog;
  written.networks[0].evaluate[1] = {Opcode::move, 0, 0, number(5)};
  check(!static_cast<bool>(core.load(written)), "nothing may write an integer input");
  auto started = analog; started.initial[0] = 5;
  check(!static_cast<bool>(core.load(started)), "an integer input has no start value");
  auto output = analog; output.tags[1] = Role::output;
  check(!static_cast<bool>(core.load(output)), "an integer tag cannot be an output");
  auto timer_input = analog; timer_input.types[0] = TagType::timer;
  check(!static_cast<bool>(core.load(timer_input)), "a timer cannot be an input");

  // Every compare, at both ends of the 32-bit range, with tags or fixed numbers on either side.
  const std::int32_t low = -2147483647 - 1, high = 2147483647;
  const struct { Opcode op; std::int32_t a, b; bool expected; } compares[] = {
    {Opcode::equal, 3, 3, true}, {Opcode::equal, 3, -3, false}, {Opcode::not_equal, 3, -3, true}, {Opcode::not_equal, low, low, false},
    {Opcode::greater, high, low, true}, {Opcode::greater, 2, 2, false}, {Opcode::greater_equal, 2, 2, true}, {Opcode::greater_equal, low, high, false},
    {Opcode::less, -1, 0, true}, {Opcode::less, 0, -1, false}, {Opcode::less_equal, low, low, true}, {Opcode::less_equal, high, low, false}};
  for (const auto& c : compares) {
    for (int tagged = 0; tagged < 2; ++tagged) {
      auto compare = ordered({Role::internal, Role::output}, {{{{c.op, 0, 1, tagged ? Operand{0} : number(c.a), number(c.b)}, {Opcode::write, 1}}, 1}});
      compare.types = {I, B};
      compare.initial = {c.a, 0};
      check(static_cast<bool>(core.load(compare)) && static_cast<bool>(core.scan(inputs, 2, 0)) && core.values()[1] == c.expected, "compare result");
    }
  }
  // Several MOVEs may write one tag; the last to run wins. An integer tag no MOVE writes keeps its start value.
  auto moves = ordered({Role::internal, Role::internal, Role::output}, {
    {{{Opcode::constant, 1}, {Opcode::move, 0, 1, number(low)}}, 1},
    {{{Opcode::constant, 1}, {Opcode::move, 0, 2, Operand{1}}}, 2},
    {{{Opcode::greater, 0, 3, Operand{1}, number(0)}, {Opcode::write, 2}}, 3}});
  moves.types = {I, I, B};
  moves.initial = {0, high, 0};
  check(static_cast<bool>(core.load(moves)) && static_cast<bool>(core.scan(inputs, 3, 0)) && core.integers()[0] == high && core.values()[2], "last MOVE wins");

  // Math, at the edges of the 32-bit range: the exact result, clamped to the nearest limit.
  const struct { Opcode op; std::int32_t a, b, expected; } sums[] = {
    {Opcode::add, 2, 3, 5}, {Opcode::add, high, 1, high}, {Opcode::add, low, -1, low}, {Opcode::add, high, low, -1},
    {Opcode::subtract, 2, 3, -1}, {Opcode::subtract, low, 1, low}, {Opcode::subtract, high, -1, high}, {Opcode::subtract, 0, low, high},
    {Opcode::multiply, -4, 5, -20}, {Opcode::multiply, 65536, 65536, high}, {Opcode::multiply, low, -1, high}, {Opcode::multiply, high, -2, low},
    // DIV rounds toward zero; MOD keeps the sign of the number divided, so (a DIV b) * b + (a MOD b) = a whenever
    // the quotient fits. low DIV -1 does not: it clamps to high, and high * -1 + 0 is not low.
    {Opcode::divide, 7, 2, 3}, {Opcode::divide, -7, 2, -3}, {Opcode::divide, 7, -2, -3}, {Opcode::divide, low, -1, high}, {Opcode::divide, low, 1, low},
    {Opcode::modulo, 7, 3, 1}, {Opcode::modulo, -7, 3, -1}, {Opcode::modulo, 7, -3, 1}, {Opcode::modulo, low, -1, 0}, {Opcode::modulo, low, high, -1},
    // ABS has one value; the smallest number's absolute value is clamped.
    {Opcode::absolute, -5, 0, 5}, {Opcode::absolute, 5, 0, 5}, {Opcode::absolute, 0, 0, 0}, {Opcode::absolute, high, 0, high}, {Opcode::absolute, low, 0, high}};
  for (const auto& m : sums) {
    for (int tagged = 0; tagged < 2; ++tagged) {
      // Tag 0 holds a, tag 1 the result; rung 2 lights tag 2 when it is as expected.
      auto math = ordered({Role::internal, Role::internal, Role::output}, {
        {{{Opcode::constant, 1}, {m.op, 1, 1, tagged ? Operand{0} : number(m.a), m.op == Opcode::absolute ? Operand{} : number(m.b)}}, 1},
        {{{Opcode::equal, 0, 2, Operand{1}, number(m.expected)}, {Opcode::write, 2}}, 2}});
      math.types = {I, I, B};
      math.initial = {m.a, 0, 0};
      check(static_cast<bool>(core.load(math)) && static_cast<bool>(core.scan(inputs, 3, 0)) && core.integers()[1] == m.expected && core.values()[2],
        "math result");
    }
  }
  // LIMIT keeps a value between a low and a high limit, as IEC MIN(MAX(value, low), high): a low above the high
  // limit gives the high limit. SCALE maps a value from one range onto another, rounding halves away from zero and
  // extending past the ends; the result stops at the 32-bit limits.
  const struct { Opcode op; std::int32_t v[5]; std::int32_t expected; } ranged[] = {
    {Opcode::limit, {5, 0, 10}, 5}, {Opcode::limit, {-3, 0, 10}, 0}, {Opcode::limit, {15, 0, 10}, 10}, {Opcode::limit, {0, 0, 10}, 0},
    {Opcode::limit, {10, 0, 10}, 10}, {Opcode::limit, {5, 10, 0}, 0}, {Opcode::limit, {low, low, high}, low}, {Opcode::limit, {high, -1, 1}, 1},
    {Opcode::scale, {50, 0, 100, -100, 100}, 0}, {Opcode::scale, {0, 0, 100, -100, 100}, -100}, {Opcode::scale, {100, 0, 100, -100, 100}, 100},
    {Opcode::scale, {25, 0, 100, -100, 100}, -50}, {Opcode::scale, {1, 0, 3, 0, 10}, 3}, {Opcode::scale, {2, 0, 3, 0, 10}, 7},
    {Opcode::scale, {1, 0, 2, 0, 1}, 1}, {Opcode::scale, {-1, 0, 2, 0, 1}, -1}, {Opcode::scale, {150, 0, 100, 0, 10}, 15},
    {Opcode::scale, {25, 100, 0, 0, 10}, 8}, {Opcode::scale, {200, 200, 2000, 20, 100}, 20}, {Opcode::scale, {2000, 200, 2000, 20, 100}, 100},
    {Opcode::scale, {1100, 200, 2000, 20, 100}, 60}, {Opcode::scale, {high, low, high, low, high}, high}, {Opcode::scale, {low, low, high, low, high}, low},
    {Opcode::scale, {0, low, high, low, high}, 0}, {Opcode::scale, {high, 0, 1, 0, high}, high}, {Opcode::scale, {low, 0, 1, 0, high}, low},
    {Opcode::scale, {high, low, high, high, low}, low}, {Opcode::scale, {7, 7, 9, 5, 5}, 5},
    // Halves round the whole result, output low included, away from zero: -0.5, 0.5, -1.5, and 1.5.
    {Opcode::scale, {1, 0, 2, -1, 0}, -1}, {Opcode::scale, {1, 0, 2, 1, 0}, 1}, {Opcode::scale, {1, 0, 2, -3, 0}, -2},
    {Opcode::scale, {1, 0, 2, 3, 0}, 2}, {Opcode::scale, {3, 0, 2, -1, 0}, 1}, {Opcode::scale, {-1, 0, 2, 1, 0}, 2}};
  for (const auto& m : ranged) {
    for (int tagged = 0; tagged < 2; ++tagged) {
      // Tags 0-4 hold the values, tag 5 the result; rung 2 lights tag 6 when it is as expected.
      const auto at = [&](std::uint16_t i) { return tagged ? Operand{i} : number(m.v[i]); };
      Instruction instruction{m.op, 5, 1, at(0), at(1)};
      instruction.more[0] = at(2);
      if (m.op == Opcode::scale) { instruction.more[1] = at(3); instruction.more[2] = at(4); }
      auto math = ordered({Role::internal, Role::internal, Role::internal, Role::internal, Role::internal, Role::internal, Role::output}, {
        {{{Opcode::constant, 1}, instruction}, 1},
        {{{Opcode::equal, 0, 2, Operand{5}, number(m.expected)}, {Opcode::write, 6}}, 2}});
      math.types = {I, I, I, I, I, I, B};
      math.initial = {m.v[0], m.v[1], m.v[2], m.v[3], m.v[4], 0, 0};
      check(static_cast<bool>(core.load(math)) && static_cast<bool>(core.scan(inputs, 7, 0)) && core.integers()[5] == m.expected && core.values()[6],
        m.op == Opcode::limit ? "LIMIT result" : "SCALE result");
    }
  }
#ifdef __SIZEOF_INT128__
  {
    // SCALE is exact: compare it with 128-bit arithmetic, which GCC and Clang have and the Brain and MSVC do not.
    std::uint64_t seed = 0x9E3779B97F4A7C15u;
    const auto next = [&] { seed ^= seed << 13; seed ^= seed >> 7; seed ^= seed << 17; return seed; };
    // Mostly small numbers, sometimes the whole range, so both rounding and saturation come up.
    const auto pick = [&]() -> std::int32_t {
      const auto r = next();
      return (r & 3) == 0 ? static_cast<std::int32_t>(r >> 32) : static_cast<std::int32_t>(static_cast<std::int64_t>(r >> 40 & 0x3FF) - 512);
    };
    std::size_t wrong = 0;
    for (int i = 0; i < 200000; ++i) {
      const std::int64_t value = pick(), in_low = pick(), in_high = pick(), out_low = pick(), out_high = pick();
      if (in_low == in_high) continue;
      // The whole result as one fraction, out_low included, rounded to the nearest whole number, halves away from zero.
      const __int128 d = in_high - in_low;
      const __int128 n = static_cast<__int128>(value - in_low) * (out_high - out_low) + static_cast<__int128>(out_low) * d;
      const __int128 size_n = n < 0 ? -n : n, size_d = d < 0 ? -d : d;
      __int128 q = size_n / size_d;
      if (2 * (size_n % size_d) >= size_d) ++q;
      __int128 exact = (n < 0) != (d < 0) ? -q : q;
      if (exact > high) exact = high;
      if (exact < low) exact = low;
      if (scaled(value - in_low, out_high - out_low, in_high - in_low, static_cast<std::int32_t>(out_low)) != static_cast<std::int32_t>(exact)) ++wrong;
    }
    check(wrong == 0, "SCALE matches exact arithmetic");
  }
#endif
  // SCALE over an input range of zero width fails the scan, as DIV by zero does.
  {
    Instruction flat{Opcode::scale, 1, 88, number(3), Operand{0}};
    flat.more = {Operand{0}, number(0), number(10)};
    auto scaling = ordered({Role::internal, Role::internal, Role::output}, {{{{Opcode::constant, 1}, {Opcode::write, 2}}, 1}, {{{Opcode::constant, 1}, flat}, 2}});
    scaling.types = {I, I, B};
    scaling.initial = {4, 0, 0};
    const auto failed = core.load(scaling) ? core.scan(inputs, 3, 0) : Result{Error::invalid_program};
    check(failed.error == Error::divide_by_zero && failed.source_node_id == 88, "SCALE over an empty range fails at its source");
  }
  // Math into a counter sets its count, and the done bit follows it, as MOVE does.
  {
    const auto C = TagType::counter;
    auto counted = ordered({Role::input, Role::internal, Role::output}, {
      {{{Opcode::read, 0}, {Opcode::count_up, 1, 1, number(3)}}, 1},
      {{{Opcode::constant, 1}, {Opcode::add, 1, 2, Operand{1}, number(1)}}, 2},
      {{{Opcode::read, 1}, {Opcode::write, 2}}, 3}});
    counted.types = {B, C, B};
    inputs = {};
    check(static_cast<bool>(core.load(counted)) && static_cast<bool>(core.scan(inputs, 3, 0)) && core.integers()[1] == 1 && !core.values()[2],
      "ADD into a counter adds to its count");
    check(static_cast<bool>(core.scan(inputs, 3, 20)) && static_cast<bool>(core.scan(inputs, 3, 40)) && core.integers()[1] == 3 && core.values()[2],
      "a counter's done bit follows a count that math changed");
  }
  // DIV and MOD by zero fail the scan at their source, commit nothing, and clear every value; a rung that is
  // off does not divide.
  for (const auto op : {Opcode::divide, Opcode::modulo}) {
    auto dividing = ordered({Role::input, Role::internal, Role::internal, Role::output}, {
      {{{Opcode::constant, 1}, {Opcode::write, 3}}, 1},
      {{{Opcode::constant, 1}, {Opcode::move, 1, 4, number(9)}}, 2},
      {{{Opcode::read, 0}, {op, 2, 77, Operand{1}, Operand{2}}}, 3}});
    dividing.types = {B, I, I, B};
    dividing.initial = {0, 5, 0, 0};
    inputs = {};
    check(static_cast<bool>(core.load(dividing)) && static_cast<bool>(core.scan(inputs, 4, 0)) && core.values()[3] && core.integers()[1] == 9,
      "an unpowered DIV or MOD by zero does not fail");
    inputs[0] = true;
    const auto failed = core.scan(inputs, 4, 20);
    check(failed.error == Error::divide_by_zero && failed.source_node_id == 77, "DIV or MOD by zero fails at its source");
    check(!core.values()[3] && core.integers()[1] == 0, "a failed scan clears every value");
    check(core.scan(inputs, 4, 40).error == Error::divide_by_zero, "the fault stays until reset");
    check(static_cast<bool>(core.reset()) && core.integers()[1] == 5, "reset after a division by zero restores start values");
  }

  // Type and role rules.
  const auto rejects = [&](Program program, const char* label) { check(!static_cast<bool>(validate(program)), label); };
  auto typed = [&](std::vector<Role> roles, std::vector<TagType> types, std::vector<Instruction> code, std::vector<std::int32_t> initial = {}) {
    auto program = ordered(std::move(roles), {{std::move(code), 1}});
    program.types = std::move(types);
    program.initial = std::move(initial);
    return program;
  };
  check(static_cast<bool>(validate(typed({Role::internal, Role::output}, {I, B}, {{Opcode::greater, 0, 1, Operand{0}, number(1)}, {Opcode::write, 1}}))),
    "an unwritten integer tag is valid");
  rejects(typed({Role::internal, Role::output}, {I, B}, {{Opcode::read, 0}, {Opcode::write, 1}}), "READ of an integer tag");
  rejects(typed({Role::internal}, {I}, {{Opcode::constant, 1}, {Opcode::write, 0}}), "WRITE to an integer tag");
  rejects(typed({Role::internal}, {I}, {{Opcode::constant, 1}, {Opcode::set, 0}}), "SET of an integer tag");
  rejects(typed({Role::internal, Role::output}, {B, B}, {{Opcode::constant, 1}, {Opcode::move, 0, 0, number(1)}, {Opcode::constant, 1}, {Opcode::write, 1}}),
    "MOVE to a Boolean tag");
  rejects(typed({Role::internal, Role::output}, {B, B}, {{Opcode::equal, 0, 1, Operand{0}, number(1)}, {Opcode::write, 1}, {Opcode::constant, 1}, {Opcode::write, 0}}),
    "compare of a Boolean tag");
  rejects(typed({Role::internal, Role::output}, {I, B}, {{Opcode::equal, 0, 1, Operand{9}, number(1)}, {Opcode::write, 1}}), "compare of a missing tag");
  rejects(typed({Role::internal}, {I}, {{Opcode::move, 0, 0, number(1)}}), "MOVE with nothing on the stack");
  rejects(typed({Role::internal}, {I}, {{Opcode::add, 0, 0, number(1), number(1)}}), "math with nothing on the stack");
  rejects(typed({Role::internal, Role::internal}, {I, B}, {{Opcode::constant, 1}, {Opcode::absolute, 0, 0, Operand{1}}}), "ABS of a Boolean tag");
  rejects(typed({Role::internal}, {I}, {{Opcode::constant, 1}, {Opcode::absolute, 0, 0, number(-5), Operand{256}}}), "ABS with a right side past the tags");
  rejects(typed({Role::internal}, {I}, {{Opcode::constant, 1}, {Opcode::absolute, 0, 0, number(-5), number(3)}}), "ABS with a right-side number");
  {
    // LIMIT reads one more value, and SCALE three; nothing else reads any, so each unused slot must be empty.
    const auto with = [&](Opcode op, std::array<Operand, 3> more, TagType last = TagType::integer) {
      Instruction instruction{op, 0, 0, number(1), number(2)};
      instruction.more = more;
      return typed({Role::internal, Role::internal}, {I, last}, {{Opcode::constant, 1}, instruction});
    };
    check(static_cast<bool>(validate(with(Opcode::limit, {number(3)}))) && static_cast<bool>(validate(with(Opcode::scale, {Operand{1}, number(4), number(5)}))),
      "LIMIT and SCALE with their values are valid");
    rejects(with(Opcode::limit, {number(3), number(4)}), "LIMIT with a fourth value");
    rejects(with(Opcode::limit, {Operand{}, Operand{}, Operand{1}}), "LIMIT with a fifth value");
    rejects(with(Opcode::limit, {Operand{1}}, TagType::boolean), "LIMIT with a Boolean high limit");
    rejects(with(Opcode::scale, {number(3), number(4), Operand{9}}), "SCALE from a missing tag");
    rejects(with(Opcode::scale, {number(3), Operand{1}, number(5)}, TagType::boolean), "SCALE from a Boolean tag");
    rejects(with(Opcode::add, {number(3)}), "ADD with a third value");
    rejects(with(Opcode::move, {Operand{}, number(1)}), "MOVE with a fourth value");
    Instruction compare{Opcode::equal, 0, 0, Operand{0}, number(1)};
    compare.more[2] = number(1);
    rejects(typed({Role::internal, Role::output}, {I, B}, {compare, {Opcode::write, 1}}), "a compare with more values");
  }
  rejects(typed({Role::internal, Role::output}, {B, B}, {{Opcode::constant, 1}, {Opcode::add, 0, 0, number(1), number(1)}, {Opcode::constant, 1}, {Opcode::write, 1}}),
    "math into a Boolean tag");
  rejects(typed({Role::internal, Role::internal}, {I, B}, {{Opcode::constant, 1}, {Opcode::subtract, 0, 0, number(1), Operand{1}}}), "math from a Boolean tag");
  rejects(typed({Role::internal}, {I}, {{Opcode::constant, 1}, {Opcode::multiply, 0, 0, number(1), Operand{9}}}), "math from a missing tag");
  rejects(typed({Role::internal}, {I}, {{Opcode::constant, 1}, {Opcode::move, 0, 0, Operand{7}}}), "MOVE from a missing tag");
  rejects(typed({Role::output}, {I}, {{Opcode::constant, 1}, {Opcode::move, 0, 0, number(1)}}), "integer output");
  check(static_cast<bool>(validate(typed({Role::input, Role::output}, {I, B}, {{Opcode::constant, 1}, {Opcode::write, 1}}))),
    "an integer input (an analog sensor) is valid");
  rejects(typed({Role::output}, {B}, {{Opcode::constant, 1}, {Opcode::write, 0}}, {1}), "Boolean tag that starts ON");
  rejects(typed({Role::internal, Role::output}, {I}, {{Opcode::constant, 1}, {Opcode::write, 1}}), "types for some tags only");
  rejects(typed({Role::output}, {B}, {{Opcode::constant, 1}, {Opcode::write, 0}}, {0, 0}), "start values for more tags");
  rejects(typed({Role::internal, Role::output}, {I, B}, {{Opcode::constant, 1}, {Opcode::move, 0, 0, number(1)}, {Opcode::equal, 0, 1, Operand{0}, number(1)}}),
    "a compare left on the stack");

  // Timers and counters. Tags: 0 the input, 1 the reset, 2 the timer or counter, 3 an output copying its
  // done bit, 4 an integer preset. Rung 1 runs it, rung 2 resets it, rung 3 reads its done bit.
  const auto T = TagType::timer, C = TagType::counter;
  const auto block = [&](Opcode opcode, TagType kind, Operand preset, std::int32_t preset_tag = 0) {
    auto program = ordered({Role::input, Role::input, Role::internal, Role::output, Role::internal}, {
      {{{Opcode::read, 0}, {opcode, 2, 2, preset}}, 1},
      {{{Opcode::read, 1}, {Opcode::reset_block, 2, 3}}, 3},
      {{{Opcode::read, 2}, {Opcode::write, 3}}, 4},
    });
    program.types = {B, B, kind, B, I};
    program.initial = {0, 0, 0, 0, preset_tag};
    return program;
  };
  struct Step { bool in, reset; std::uint64_t at; bool done; std::int32_t value; const char* label; };
  const auto run = [&](const Program& program, std::initializer_list<Step> steps) {
    Interpreter machine;
    check(static_cast<bool>(machine.load(program)), "load a timer or counter");
    Values given{};
    for (const auto& step : steps) {
      given[0] = step.in; given[1] = step.reset;
      check(static_cast<bool>(machine.scan(given, 5, step.at)), step.label);
      // The output copies the done bit on a later rung, so it sees this scan's change.
      if (machine.values()[2] != step.done || machine.values()[3] != step.done || machine.integers()[2] != step.value) {
        std::cerr << "at " << step.at << ": done " << machine.values()[2] << ", value " << machine.integers()[2] << '\n';
        check(false, step.label);
      }
    }
    return machine;
  };
  run(block(Opcode::on_delay, T, number(100)), {
    {false, false, 0, false, 0, "TON: off at rest"},
    {true, false, 20, false, 0, "TON: starts timing when its input turns on"},
    {true, false, 80, false, 60, "TON: counts the time since"},
    {true, false, 120, true, 100, "TON: done at the preset"},
    {true, false, 500, true, 100, "TON: never counts past the preset"},
    {false, false, 520, false, 0, "TON: input off returns it to rest"},
    {true, false, 540, false, 0, "TON: starts again"},
    {true, true, 600, false, 0, "TON: RES on a later rung beats it in the same scan"},
    {true, false, 640, false, 0, "TON: input still on starts timing again after RES"},
    {true, false, 740, true, 100, "TON: done again"},
  });
  run(block(Opcode::on_delay, T, number(-5)), {{true, false, 0, true, 0, "TON: a negative preset counts as 0"}});
  {
    // A preset from an integer tag, read each time the timer runs.
    auto program = block(Opcode::on_delay, T, Operand{4}, 50);
    run(program, {{true, false, 0, false, 0, "TON preset from a tag: starts"}, {true, false, 50, true, 50, "TON preset from a tag: done"}});
  }
  run(block(Opcode::off_delay, T, number(100)), {
    {false, false, 0, false, 0, "TOF: does not start while already off"},
    {true, false, 20, true, 0, "TOF: on with its input"},
    {false, false, 40, true, 0, "TOF: starts timing when its input turns off"},
    {false, false, 100, true, 60, "TOF: stays on while timing"},
    {false, false, 140, false, 100, "TOF: off at the preset"},
    {false, false, 300, false, 100, "TOF: keeps its value at the preset"},
    {true, false, 320, true, 0, "TOF: on again with its input"},
    {false, false, 340, true, 0, "TOF: times again"},
    {false, true, 360, false, 0, "TOF: RES ends it"},
    {false, false, 500, false, 0, "TOF: does not restart after RES"},
  });
  run(block(Opcode::pulse, T, number(100)), {
    {true, false, 0, false, 0, "TP: an input already on at start does not pulse"},
    {false, false, 20, false, 0, "TP: off"},
    {true, false, 40, true, 0, "TP: pulses when its input turns on"},
    {false, false, 60, true, 20, "TP: the pulse continues after the input turns off"},
    {false, false, 140, false, 0, "TP: ends at the preset; input off returns the value to 0"},
    {true, false, 160, true, 0, "TP: pulses again"},
    {true, false, 260, false, 100, "TP: ends at the preset; the value stays while the input is on"},
    {true, false, 280, false, 100, "TP: a held input does not pulse again"},
    {false, false, 300, false, 0, "TP: input off returns the value to 0"},
    {true, false, 320, true, 0, "TP: pulses"},
    {false, false, 340, true, 20, "TP: input off during the pulse"},
    {true, false, 360, true, 40, "TP: turning on during a pulse does not restart it"},
    {true, false, 420, false, 100, "TP: ends 100 ms after it started"},
    {false, false, 440, false, 0, "TP: off"},
    {true, false, 460, true, 0, "TP: pulses"},
    {true, true, 480, false, 0, "TP: RES ends the pulse"},
    {true, false, 500, false, 0, "TP: a held input does not pulse again after RES"},
  });
  run(block(Opcode::count_up, C, number(3)), {
    {true, false, 0, false, 0, "CTU: an input already on at start does not count"},
    {false, false, 20, false, 0, "CTU: off"},
    {true, false, 40, false, 1, "CTU: counts when its input turns on"},
    {true, false, 60, false, 1, "CTU: a held input counts once"},
    {false, false, 80, false, 1, "CTU: off"},
    {true, false, 100, false, 2, "CTU: 2"},
    {false, false, 120, false, 2, "CTU: off"},
    {true, false, 140, true, 3, "CTU: done at the preset"},
    {false, false, 160, true, 3, "CTU: off"},
    {true, false, 180, true, 4, "CTU: counts past the preset, still done"},
    {false, true, 200, false, 0, "CTU: RES returns it to 0"},
    {true, true, 220, false, 0, "CTU: RES on a later rung beats a count in the same scan"},
    {false, false, 240, false, 0, "CTU: off"},
    {true, false, 260, false, 1, "CTU: counts again"},
  });
  run(block(Opcode::count_up, C, number(0)), {{false, false, 0, true, 0, "CTU: a preset of 0 is done at once"}});
  {
    // MOVE sets a counter's count, and its done bit follows: here the second input moves in a number just
    // below the largest 32-bit one, so a press reaches the limit and counting stops there.
    auto loading = block(Opcode::count_up, C, number(5));
    loading.networks[1].evaluate[1] = {Opcode::move, 2, 3, number(2147483646)};
    run(loading, {
      {false, false, 0, false, 0, "CTU with MOVE: off"},
      {false, true, 20, true, 2147483646, "MOVE sets a counter's count, and its done bit follows"},
      {true, false, 40, true, 2147483647, "CTU: counts up to the largest number"},
      {false, false, 60, true, 2147483647, "CTU: off"},
      {true, false, 80, true, 2147483647, "CTU: counting stops there"},
    });
    auto down = block(Opcode::count_down, C, number(5));
    down.networks[1].evaluate[1] = {Opcode::move, 2, 3, number(1)};
    run(down, {
      {false, false, 0, true, 0, "CTD with MOVE: done at 0"},
      {false, true, 20, false, 1, "MOVE sets a down counter's count, and its done bit follows"},
    });
  }
  run(block(Opcode::count_down, C, Operand{4}, 2), {
    {false, false, 0, true, 0, "CTD: starts at 0, which is done"},
    {false, true, 20, false, 2, "CTD: RES loads the preset from its tag"},
    {true, false, 40, false, 1, "CTD: counts down when its input turns on"},
    {false, false, 60, false, 1, "CTD: off"},
    {true, false, 80, true, 0, "CTD: done at 0"},
    {false, false, 100, true, 0, "CTD: off"},
    {true, false, 120, true, -1, "CTD: counts below 0"},
  });
  {
    // MOVE preloads a down counter next to the smallest 32-bit number: counting stops there.
    auto lowest = block(Opcode::count_down, C, number(5));
    lowest.networks[1].evaluate[1] = {Opcode::move, 2, 3, number(-2147483647)};
    run(lowest, {
      {false, true, 0, true, -2147483647, "CTD at the limit: MOVE preloads the count"},
      {true, false, 20, true, -2147483647 - 1, "CTD at the limit: counts down to the smallest number"},
      {false, false, 40, true, -2147483647 - 1, "CTD at the limit: off"},
      {true, false, 60, true, -2147483647 - 1, "CTD at the limit: counting stops there"},
    });
  }
  // A negative preset counts as 0 for counters too: RES loads a down counter with 0, and an up counter
  // is done at 0 or more.
  run(block(Opcode::count_down, C, number(-5)), {{false, true, 0, true, 0, "CTD: RES loads a negative preset as 0"}});
  {
    auto negative = block(Opcode::count_up, C, number(-5));
    negative.networks[1].evaluate[1] = {Opcode::move, 2, 3, number(-1)};
    run(negative, {
      {false, false, 0, true, 0, "CTU: a negative preset counts as 0"},
      {false, true, 20, false, -1, "CTU: a count below 0 is not done against a negative preset"},
    });
  }
  {
    // A finished timer's value never stays above a preset lowered since: here the second input moves 10
    // into the preset tag, on a later rung, so the timer sees it the next scan. Its done bit is unchanged.
    const auto lowered = [&](Opcode opcode) {
      auto program = block(opcode, T, Operand{4}, 100);
      program.networks[1].evaluate[1] = {Opcode::move, 4, 3, number(10)};
      return program;
    };
    run(lowered(Opcode::off_delay), {
      {false, false, 0, false, 0, "TOF lowered: off"},
      {true, false, 20, true, 0, "TOF lowered: on"},
      {false, false, 40, true, 0, "TOF lowered: times"},
      {false, false, 140, false, 100, "TOF lowered: finished at 100"},
      {false, true, 160, false, 100, "TOF lowered: the preset drops to 10 after it runs"},
      {false, false, 180, false, 10, "TOF lowered: its value follows the lower preset"},
    });
    run(lowered(Opcode::pulse), {
      {false, false, 0, false, 0, "TP lowered: off"},
      {true, false, 20, true, 0, "TP lowered: pulses"},
      {true, false, 120, false, 100, "TP lowered: finished at 100 with its input on"},
      {true, true, 140, false, 100, "TP lowered: the preset drops to 10 after it runs"},
      {true, false, 160, false, 10, "TP lowered: its value follows the lower preset, with no new pulse"},
    });
  }
  {
    // Reset, and a fault, return timers and counters to rest; the first scan after them records the input again.
    auto machine = run(block(Opcode::count_up, C, number(1)), {
      {false, false, 0, false, 0, "count: off"}, {true, false, 20, true, 1, "count: 1"}});
    check(static_cast<bool>(machine.reset()) && machine.integers()[2] == 0 && !machine.values()[2], "reset returns a counter to rest");
    Values held{}; held[0] = true;
    check(static_cast<bool>(machine.scan(held, 5, 0)) && machine.integers()[2] == 0, "after reset, a held input does not count");
    check(!static_cast<bool>(machine.scan(held, 4, 20)) && machine.integers()[2] == 0 && !machine.values()[2], "a fault returns a counter to rest");
  }

  // Timer and counter rules.
  const auto Tm = [&](std::vector<Instruction> code, TagType kind = TagType::timer, Role role = Role::internal) {
    return typed({Role::input, role, Role::output, Role::internal}, {B, kind, B, I}, std::move(code));
  };
  const Instruction in{Opcode::read, 0};
  check(static_cast<bool>(validate(Tm({in, {Opcode::on_delay, 1, 1, number(5)}, in, {Opcode::reset_block, 1}, {Opcode::read, 1},
    {Opcode::greater, 0, 1, Operand{1}, Operand{1}}, {Opcode::logical_and}, {Opcode::write, 2}}))),
    "a timer with RES, its done bit read, and its value compared");
  check(static_cast<bool>(validate(Tm({in, {Opcode::on_delay, 1, 1, Operand{3}}, {Opcode::constant, 1}, {Opcode::write, 2}}))),
    "a preset from an integer tag");
  check(static_cast<bool>(validate(Tm({in, {Opcode::count_down, 1, 1, Operand{1}}, {Opcode::constant, 1}, {Opcode::write, 2}}, C))),
    "a preset from a counter's own value");
  check(static_cast<bool>(validate(Tm({in, {Opcode::count_up, 1, 1, number(1)}, in, {Opcode::move, 3, 1, Operand{1}}, {Opcode::constant, 1}, {Opcode::write, 2}}, C))),
    "MOVE copies a counter's value into an integer tag");
  rejects(Tm({in, {Opcode::reset_block, 1}, {Opcode::constant, 1}, {Opcode::write, 2}}), "a timer with only RES");
  check(static_cast<bool>(validate(Tm({in, {Opcode::count_up, 1, 1, number(5)}, in, {Opcode::move, 1, 1, number(3)}, in, {Opcode::move, 1, 1, Operand{3}},
    {Opcode::constant, 1}, {Opcode::write, 2}}, C))), "any number of MOVEs into a counter");
  rejects(Tm({in, {Opcode::move, 1, 1, number(3)}, {Opcode::constant, 1}, {Opcode::write, 2}}, C), "a counter with only MOVE");
  rejects(Tm({in, {Opcode::on_delay, 1, 1, number(5)}, in, {Opcode::pulse, 1, 1, number(5)}, {Opcode::constant, 1}, {Opcode::write, 2}}), "two instructions running one timer");
  rejects(Tm({in, {Opcode::count_up, 1, 1, number(5)}, in, {Opcode::count_up, 1, 1, number(5)}, {Opcode::constant, 1}, {Opcode::write, 2}}, C), "two instructions running one counter");
  rejects(Tm({in, {Opcode::count_up, 1, 1, number(5)}, {Opcode::constant, 1}, {Opcode::write, 2}}), "a counter instruction on a timer");
  rejects(Tm({in, {Opcode::on_delay, 1, 1, number(5)}, {Opcode::constant, 1}, {Opcode::write, 2}}, C), "a timer instruction on a counter");
  rejects(Tm({in, {Opcode::on_delay, 2, 1, number(5)}, {Opcode::constant, 1}, {Opcode::write, 2}}), "a timer instruction on a Boolean tag");
  rejects(Tm({in, {Opcode::on_delay, 1, 1, number(5)}, in, {Opcode::reset_block, 2}, {Opcode::constant, 1}, {Opcode::write, 2}}), "RES on a Boolean tag");
  rejects(Tm({in, {Opcode::on_delay, 1, 1, number(5)}, in, {Opcode::reset_block, 3}, {Opcode::constant, 1}, {Opcode::write, 2}}), "RES on an integer tag");
  rejects(Tm({in, {Opcode::on_delay, 1, 1, Operand{0}}, {Opcode::constant, 1}, {Opcode::write, 2}}), "a preset from a Boolean tag");
  rejects(Tm({in, {Opcode::on_delay, 1, 1, number(5)}, in, {Opcode::write, 1}, {Opcode::constant, 1}, {Opcode::write, 2}}), "WRITE to a timer");
  rejects(Tm({in, {Opcode::on_delay, 1, 1, number(5)}, in, {Opcode::set, 1}, {Opcode::constant, 1}, {Opcode::write, 2}}), "SET on a timer");
  rejects(Tm({in, {Opcode::on_delay, 1, 1, number(5)}, in, {Opcode::move, 1, 1, number(1)}, {Opcode::constant, 1}, {Opcode::write, 2}}), "MOVE into a timer");
  rejects(Tm({{Opcode::on_delay, 1, 1, number(5)}, {Opcode::constant, 1}, {Opcode::write, 2}}), "a timer with no input");
  rejects(Tm({in, {Opcode::on_delay, 1, 1, number(5)}, {Opcode::constant, 1}, {Opcode::write, 2}}, T, Role::output), "a timer output tag");
  {
    auto program = Tm({in, {Opcode::on_delay, 1, 1, number(5)}, {Opcode::constant, 1}, {Opcode::write, 2}});
    program.initial = {0, 1, 0, 0};
    rejects(program, "a timer with a start value");
  }
  std::cout << "PLC core acceptance and validation checks passed\n";
}
