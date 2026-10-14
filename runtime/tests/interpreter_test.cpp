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
  bad = latch(); bad.version = 2;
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
  std::cout << "PLC core acceptance and validation checks passed\n";
}
