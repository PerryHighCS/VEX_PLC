#include "plc/interpreter.hpp"
#include <cstdlib>
#include <iostream>

using namespace plc;
void check(bool condition, const char* message) {
  if (!condition) { std::cerr << "FAIL: " << message << '\n'; std::exit(1); }
}
Program latch() {
  return {1, {Role::input, Role::input, Role::output}, {
    {2, {{Opcode::read, 0}, {Opcode::read, 2}, {Opcode::logical_or},
         {Opcode::read, 1}, {Opcode::logical_not}, {Opcode::logical_and}}, 6}
  }};
}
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
  bad = latch(); bad.networks[0].evaluate = {{Opcode::read, 3}};
  check(!static_cast<bool>(validate(bad)), "reject unknown tag");
  bad = latch(); bad.version = 3;
  check(!static_cast<bool>(core.load(bad)) && !core.values()[2], "invalid load clears state");
  bad = latch(); bad.networks[0].evaluate = {{static_cast<Opcode>(99)}};
  check(!static_cast<bool>(validate(bad)), "reject unknown opcode");
  bad = latch(); bad.networks[0].evaluate.assign(max_stack_depth + 1, {Opcode::constant, 1});
  check(!static_cast<bool>(validate(bad)), "bound stack depth");
  bad = latch(); bad.networks[0].evaluate.assign(max_instructions + 1, {Opcode::constant, 1});
  check(!static_cast<bool>(validate(bad)), "bound instruction count");

  Program snapshot{1, {Role::input, Role::output, Role::output}, {
    {1, {{Opcode::read, 0}}}, {2, {{Opcode::read, 1}}}
  }};
  check(static_cast<bool>(core.load(snapshot)), "load snapshot program");
  inputs[0] = true;
  check(static_cast<bool>(core.scan(inputs, 3, 0)), "first snapshot scan");
  check(core.values()[1] && !core.values()[2], "network reads previous output");
  check(static_cast<bool>(core.scan(inputs, 3, 20)) && core.values()[2], "propagate next scan");
  Program rail{1, {Role::output}, {{0, {{Opcode::constant, 1}}}}};
  check(static_cast<bool>(core.load(rail)), "load constant rail");
  check(static_cast<bool>(core.scan(inputs, 1, 0)) && core.values()[0], "constant rail energizes coil");

  // Version 2: networks run in order and writes are visible immediately.
  const auto v2 = [](std::vector<Role> tags, std::vector<Network> networks) { return Program{2, std::move(tags), std::move(networks)}; };
  const Network first{no_tag, {{Opcode::read, 0}, {Opcode::write, 1}}, 1};
  const Network second{no_tag, {{Opcode::read, 1}, {Opcode::write, 2}}, 2};
  const std::vector<Role> roles{Role::input, Role::internal, Role::output};
  check(static_cast<bool>(core.load(v2(roles, {first, second}))), "load ordered program");
  inputs = {}; inputs[0] = true;
  check(static_cast<bool>(core.scan(inputs, 3, 0)) && core.values()[2], "later network sees a write in the same scan");
  check(static_cast<bool>(core.load(v2(roles, {second, first}))), "load reversed networks");
  check(static_cast<bool>(core.scan(inputs, 3, 0)) && core.values()[1] && !core.values()[2], "earlier network waits for the next scan");
  check(static_cast<bool>(core.scan(inputs, 3, 20)) && core.values()[2], "earlier network sees the write next scan");
  check(static_cast<bool>(core.reset()) && !core.values()[1] && !core.values()[2], "ordered reset");

  auto seal = v2({Role::input, Role::input, Role::output}, {{no_tag, {{Opcode::read, 0}, {Opcode::read, 2},
    {Opcode::logical_or}, {Opcode::read, 1}, {Opcode::logical_not}, {Opcode::logical_and}, {Opcode::write, 2}}, 6}});
  check(static_cast<bool>(core.load(seal)), "load ordered latch");
  for (std::size_t i = 0; i < 7; ++i) {
    inputs[0] = starts[i]; inputs[1] = stops[i];
    check(static_cast<bool>(core.scan(inputs, 3, i * 20)) && core.values()[2] == expected[i], "ordered latch sequence");
  }

  // One condition drives both coils, even though the first coil changes its tag.
  const auto shared = v2({Role::output, Role::output}, {{no_tag, {{Opcode::read, 0}, {Opcode::logical_not},
    {Opcode::duplicate}, {Opcode::write, 0}, {Opcode::write, 1}}, 1}});
  check(static_cast<bool>(core.load(shared)), "load shared condition");
  for (std::size_t i = 0; i < 4; ++i)
    check(static_cast<bool>(core.scan(inputs, 2, i * 20)) && core.values()[0] == (i % 2 == 0) &&
      core.values()[1] == core.values()[0], "shared condition is evaluated once");

  auto reject = [&](std::vector<Instruction> code, const char* label) {
    check(!static_cast<bool>(validate(v2({Role::input, Role::output}, {{no_tag, std::move(code), 9}}))), label);
  };
  reject({{Opcode::constant, 1}}, "ordered network without a write");
  reject({{Opcode::write, 1}}, "write without a value");
  reject({{Opcode::duplicate}, {Opcode::write, 1}}, "duplicate without a value");
  reject({{Opcode::constant, 1}, {Opcode::write, 0}}, "write to an input");
  reject({{Opcode::constant, 1}, {Opcode::write, 2}}, "write to an unknown tag");
  reject({{Opcode::constant, 1}, {Opcode::duplicate}, {Opcode::write, 1}}, "value left on the stack");
  reject({{Opcode::constant, 1}, {Opcode::duplicate}, {Opcode::write, 1}, {Opcode::write, 1}}, "second write to a tag");
  bad = latch(); bad.version = 2;
  check(!static_cast<bool>(validate(bad)), "ordered network cannot use write_tag");
  bad = latch(); bad.networks[0].evaluate.push_back({Opcode::duplicate});
  check(!static_cast<bool>(validate(bad)), "version 1 rejects duplicate");
  bad = latch(); bad.networks[0].evaluate = {{Opcode::constant, 1}, {Opcode::constant, 1}, {Opcode::write, 2}};
  check(!static_cast<bool>(validate(bad)), "version 1 rejects write");
  std::cout << "PLC core acceptance and validation checks passed\n";
}
