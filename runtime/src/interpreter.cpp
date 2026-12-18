#include "plc/interpreter.hpp"

namespace plc {
Result validate(const Program& program) {
  if (program.tags.empty() || program.tags.size() > max_tags ||
      program.networks.empty() || program.networks.size() > max_networks) {
    return {Error::invalid_program};
  }
  const auto count = program.tags.size();
  if ((!program.types.empty() && program.types.size() != count) || (!program.initial.empty() && program.initial.size() != count))
    return {Error::invalid_program};
  const auto integer = [&](std::size_t tag) { return !program.types.empty() && program.types[tag] == TagType::integer; };
  for (std::size_t i = 0; i < count; ++i) {
    const auto role = program.tags[i];
    if (role != Role::input && role != Role::output && role != Role::internal)
      return {Error::invalid_program};
    if (!program.types.empty() && program.types[i] != TagType::boolean && program.types[i] != TagType::integer)
      return {Error::invalid_program};
    // Integer tags are internal for now; Boolean tags start OFF.
    if (integer(i) ? role != Role::internal : !program.initial.empty() && program.initial[i] != 0)
      return {Error::invalid_program};
  }
  const auto value = [&](const Operand& operand) { return operand.tag == no_tag || (operand.tag < count && integer(operand.tag)); };
  // Each non-input Boolean tag has exactly one WRITE, or any number of SET and RESET. Integer tags
  // take any number of MOVEs, or none, keeping their start value.
  enum class Writer : std::uint8_t { none, write, latch, move };
  std::array<Writer, max_tags> writers{};
  const auto claim = [&](std::uint16_t tag, Writer kind) {
    if (tag >= count || program.tags[tag] == Role::input || integer(tag) != (kind == Writer::move)) return false;
    if (writers[tag] != Writer::none && (kind == Writer::write || writers[tag] != kind)) return false;
    writers[tag] = kind;
    return true;
  };
  std::size_t edges = 0;
  std::size_t total = 0;
  for (const auto& network : program.networks) {
    bool writes = false;
    if (network.evaluate.size() > max_instructions - total)
      return {Error::invalid_program, network.source_node_id};
    total += network.evaluate.size();
    std::size_t depth = 0;
    for (const auto& instruction : network.evaluate) {
      const Result invalid{Error::invalid_program, instruction.source_node_id};
      switch (instruction.opcode) {
      case Opcode::read:
        if (instruction.operand >= count || integer(instruction.operand)) return invalid;
        ++depth;
        break;
      case Opcode::equal:
      case Opcode::not_equal:
      case Opcode::greater:
      case Opcode::greater_equal:
      case Opcode::less:
      case Opcode::less_equal:
        if (!value(instruction.left) || !value(instruction.right)) return invalid;
        ++depth;
        break;
      case Opcode::move:
        if (depth < 1 || !value(instruction.left) || !claim(instruction.operand, Writer::move)) return invalid;
        --depth;
        writes = true;
        break;
      case Opcode::constant:
        if (instruction.operand > 1) return invalid;
        ++depth;
        break;
      case Opcode::logical_not:
        if (depth < 1) return invalid;
        break;
      case Opcode::rise:
      case Opcode::fall:
        if (depth < 1 || instruction.operand != edges) return invalid;
        ++edges;
        break;
      case Opcode::logical_and:
      case Opcode::logical_or:
        if (depth < 2) return invalid;
        --depth;
        break;
      case Opcode::duplicate:
        if (depth < 1) return invalid;
        ++depth;
        break;
      case Opcode::write:
      case Opcode::set:
      case Opcode::reset:
        if (depth < 1 || !claim(instruction.operand, instruction.opcode == Opcode::write ? Writer::write : Writer::latch))
          return invalid;
        --depth;
        writes = true;
        break;
      default: return invalid;
      }
      if (depth > max_stack_depth) return invalid;
    }
    if (depth != 0 || !writes) return {Error::invalid_program, network.source_node_id};
  }
  for (std::size_t i = 0; i < count; ++i) {
    if (program.tags[i] != Role::input && !integer(i) && writers[i] == Writer::none) return {Error::invalid_program};
  }
  return {};
}

// Every value off or zero, and no edge memory.
void Interpreter::clear() {
  values_.fill(false);
  integers_.fill(0);
  edges_.reset();
}

void Interpreter::unload() {
  loaded_ = false;
  program_ = {};
  clear();
  scans_ = 0;
  has_timestamp_ = false;
  timestamp_ = 0;
  status_ = {Error::not_loaded};
}

Result Interpreter::load(const Program& program) {
  // Preserve load(program) for a caller's independent in-memory program.
  loaded_ = false;
  clear();
  scans_ = 0;
  has_timestamp_ = false;
  status_ = validate(program);
  if (!status_) { program_ = {}; return status_; }
  program_ = program;
  loaded_ = true;
  return reset();
}

Result Interpreter::reset() {
  clear();
  // Integer tags start at their start values.
  if (loaded_) {
    for (std::size_t i = 0; i < program_.initial.size(); ++i) integers_[i] = program_.initial[i];
  }
  scans_ = 0;
  has_timestamp_ = false;
  timestamp_ = 0;
  status_ = loaded_ ? Result{} : Result{Error::not_loaded};
  return status_;
}

Result Interpreter::fail(Error error) {
  clear();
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
  // Reads see earlier writes of this scan; values commit together at the end.
  auto next = snapshot;
  auto numbers = integers_;
  const auto value = [&](const Operand& operand) { return operand.tag == no_tag ? operand.number : numbers[operand.tag]; };
  std::array<bool, max_stack_depth> stack{};
  for (const auto& network : program_.networks) {
    std::size_t depth = 0;
    for (const auto& instruction : network.evaluate) {
      switch (instruction.opcode) {
      case Opcode::read: stack[depth++] = next[instruction.operand]; break;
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
      case Opcode::set: if (stack[--depth]) next[instruction.operand] = true; break;
      case Opcode::reset: if (stack[--depth]) next[instruction.operand] = false; break;
      case Opcode::equal: stack[depth++] = value(instruction.left) == value(instruction.right); break;
      case Opcode::not_equal: stack[depth++] = value(instruction.left) != value(instruction.right); break;
      case Opcode::greater: stack[depth++] = value(instruction.left) > value(instruction.right); break;
      case Opcode::greater_equal: stack[depth++] = value(instruction.left) >= value(instruction.right); break;
      case Opcode::less: stack[depth++] = value(instruction.left) < value(instruction.right); break;
      case Opcode::less_equal: stack[depth++] = value(instruction.left) <= value(instruction.right); break;
      case Opcode::move: if (stack[--depth]) numbers[instruction.operand] = value(instruction.left); break;
      case Opcode::rise:
      case Opcode::fall: {
        // The first scan only records the value, so nothing pulses at start.
        const bool now = stack[depth - 1];
        const bool before = scans_ == 0 ? now : edges_[instruction.operand];
        edges_[instruction.operand] = now;
        stack[depth - 1] = instruction.opcode == Opcode::rise ? now && !before : before && !now;
        break;
      }
      }
    }
  }
  values_ = next;
  integers_ = numbers;
  timestamp_ = now_ms;
  has_timestamp_ = true;
  ++scans_;
  return {};
}
} // namespace plc
