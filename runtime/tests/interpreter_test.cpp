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
  rejects(typed({Role::internal}, {I}, {{Opcode::constant, 1}, {Opcode::move, 0, 0, Operand{7}}}), "MOVE from a missing tag");
  rejects(typed({Role::output}, {I}, {{Opcode::constant, 1}, {Opcode::move, 0, 0, number(1)}}), "integer output");
  rejects(typed({Role::input, Role::output}, {I, B}, {{Opcode::constant, 1}, {Opcode::write, 1}}), "integer input");
  rejects(typed({Role::output}, {B}, {{Opcode::constant, 1}, {Opcode::write, 0}}, {1}), "Boolean tag that starts ON");
  rejects(typed({Role::internal, Role::output}, {I}, {{Opcode::constant, 1}, {Opcode::write, 1}}), "types for some tags only");
  rejects(typed({Role::output}, {B}, {{Opcode::constant, 1}, {Opcode::write, 0}}, {0, 0}), "start values for more tags");
  rejects(typed({Role::internal, Role::output}, {I, B}, {{Opcode::constant, 1}, {Opcode::move, 0, 0, number(1)}, {Opcode::equal, 0, 1, Operand{0}, number(1)}}),
    "a compare left on the stack");
  std::cout << "PLC core acceptance and validation checks passed\n";
}
