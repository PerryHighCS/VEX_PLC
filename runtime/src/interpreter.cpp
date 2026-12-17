#include "plc/interpreter.hpp"

namespace plc {
Result validate(const Program& program) {
  if ((program.version != 1 && program.version != 2) || program.tags.empty() || program.tags.size() > max_tags ||
      program.networks.empty() || program.networks.size() > max_networks) {
    return {Error::invalid_program};
  }
  for (auto role : program.tags) {
    if (role != Role::input && role != Role::output && role != Role::internal)
      return {Error::invalid_program};
  }
  std::array<bool, max_tags> writers{};
  // Exactly one writer per tag, and never an input.
  const auto claim = [&](std::uint16_t tag) {
    if (tag >= program.tags.size() || program.tags[tag] == Role::input || writers[tag]) return false;
    return writers[tag] = true;
  };
  const bool ordered = program.version == 2;
  std::size_t total = 0;
  for (const auto& network : program.networks) {
    if (ordered ? network.write_tag != no_tag : !claim(network.write_tag))
      return {Error::invalid_program, network.source_node_id};
    bool writes = false;
    if (network.evaluate.size() > max_instructions - total)
      return {Error::invalid_program, network.source_node_id};
    total += network.evaluate.size();
    std::size_t depth = 0;
    for (const auto& instruction : network.evaluate) {
      const Result invalid{Error::invalid_program, instruction.source_node_id};
      switch (instruction.opcode) {
      case Opcode::read:
        if (instruction.operand >= program.tags.size()) return invalid;
        ++depth;
        break;
      case Opcode::constant:
        if (instruction.operand > 1) return invalid;
        ++depth;
        break;
      case Opcode::logical_not:
        if (depth < 1) return invalid;
        break;
      case Opcode::logical_and:
      case Opcode::logical_or:
        if (depth < 2) return invalid;
        --depth;
        break;
      case Opcode::duplicate:
        if (!ordered || depth < 1) return invalid;
        ++depth;
        break;
      case Opcode::write:
        if (!ordered || depth < 1 || !claim(instruction.operand)) return invalid;
        --depth;
        writes = true;
        break;
      default: return invalid;
      }
      if (depth > max_stack_depth) return invalid;
    }
    if (ordered ? depth != 0 || !writes : depth != 1) return {Error::invalid_program, network.source_node_id};
  }
  for (std::size_t i = 0; i < program.tags.size(); ++i) {
    if (program.tags[i] != Role::input && !writers[i]) return {Error::invalid_program};
  }
  return {};
}

void Interpreter::unload() {
  loaded_ = false;
  program_ = {};
  values_.fill(false);
  scans_ = 0;
  has_timestamp_ = false;
  timestamp_ = 0;
  status_ = {Error::not_loaded};
}

Result Interpreter::load(const Program& program) {
  // Preserve load(program) for a caller's independent in-memory program.
  loaded_ = false;
  values_.fill(false);
  scans_ = 0;
  has_timestamp_ = false;
  status_ = validate(program);
  if (!status_) { program_ = {}; return status_; }
  program_ = program;
  loaded_ = true;
  return reset();
}

Result Interpreter::reset() {
  values_.fill(false);
  scans_ = 0;
  has_timestamp_ = false;
  timestamp_ = 0;
  status_ = loaded_ ? Result{} : Result{Error::not_loaded};
  return status_;
}

Result Interpreter::fail(Error error) {
  values_.fill(false);
  status_ = {error};
  return status_;
}

Result Interpreter::scan(const Values& inputs, std::size_t tag_count, std::uint64_t now_ms) {
  if (!loaded_) return fail(Error::not_loaded);
  if (!status_) return status_; // Faults require explicit reset or reload.
  if (tag_count != program_.tags.size()) return fail(Error::invalid_inputs);
  if (has_timestamp_ && now_ms < timestamp_) return fail(Error::clock_regressed);
  auto snapshot = values_;
  for (std::size_t i = 0; i < tag_count; ++i) {
    if (program_.tags[i] == Role::input) snapshot[i] = inputs[i];
  }
  auto next = snapshot;
  // Version 1 reads the fixed snapshot; version 2 reads earlier writes of this scan.
  const bool ordered = program_.version == 2;
  const Values& visible = ordered ? next : snapshot;
  std::array<bool, max_stack_depth> stack{};
  for (const auto& network : program_.networks) {
    std::size_t depth = 0;
    for (const auto& instruction : network.evaluate) {
      switch (instruction.opcode) {
      case Opcode::read: stack[depth++] = visible[instruction.operand]; break;
      case Opcode::constant: stack[depth++] = instruction.operand != 0; break;
      case Opcode::logical_not: stack[depth - 1] = !stack[depth - 1]; break;
      case Opcode::logical_and: {
        const bool right = stack[--depth]; stack[depth - 1] = stack[depth - 1] && right; break;
      }
      case Opcode::logical_or: {
        const bool right = stack[--depth]; stack[depth - 1] = stack[depth - 1] || right; break;
      }
      case Opcode::duplicate: stack[depth] = stack[depth - 1]; ++depth; break;
      case Opcode::write: next[instruction.operand] = stack[--depth]; break;
      }
    }
    if (!ordered) next[network.write_tag] = stack[0];
  }
  values_ = next;
  timestamp_ = now_ms;
  has_timestamp_ = true;
  ++scans_;
  return {};
}
} // namespace plc
