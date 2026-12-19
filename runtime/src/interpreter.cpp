#include "plc/interpreter.hpp"
#include <limits>

namespace plc {
std::int32_t scaled(std::int64_t offset, std::int64_t span, std::int64_t width, std::int32_t base) {
  constexpr std::int64_t low = std::numeric_limits<std::int32_t>::min(), high = std::numeric_limits<std::int32_t>::max();
  const bool negative = (offset < 0) != (span < 0) != (width < 0);
  // Each is a difference of two 32-bit numbers, so below 2^33 in size, and their product below 2^66: multiply the
  // sizes as two 64-bit halves, since the Brain has no 128-bit integers.
  const std::uint64_t a = offset < 0 ? 0 - static_cast<std::uint64_t>(offset) : static_cast<std::uint64_t>(offset);
  const std::uint64_t b = span < 0 ? 0 - static_cast<std::uint64_t>(span) : static_cast<std::uint64_t>(span);
  const std::uint64_t d = width < 0 ? 0 - static_cast<std::uint64_t>(width) : static_cast<std::uint64_t>(width);
  if (a == 0 || b == 0) return base;
  const std::uint64_t a0 = a & 0xFFFFFFFFu, a1 = a >> 32, b0 = b & 0xFFFFFFFFu, b1 = b >> 32;
  const std::uint64_t low_part = a0 * b0, cross = a1 * b0 + a0 * b1;
  const std::uint64_t lo = low_part + (cross << 32);
  const std::uint64_t hi = a1 * b1 + (cross >> 32) + (lo < low_part ? 1 : 0);
  // A quotient of 2^64 or more is far past any 32-bit result.
  const std::int64_t far = negative ? low - high : high - low;
  if (hi >= d) return static_cast<std::int32_t>(base + far < low ? low : base + far > high ? high : base + far);
  // Long division, one bit at a time; the remainder stays below d, under 2^34, so shifting it never overflows.
  std::uint64_t quotient = 0, remainder = hi;
  for (int bit = 63; bit >= 0; --bit) {
    remainder = (remainder << 1) | ((lo >> bit) & 1u);
    quotient <<= 1;
    if (remainder >= d) { remainder -= d; quotient |= 1u; }
  }
  // Round the whole result, base included, to the nearest whole number. The remainder is below d, under 2^34, so
  // doubling it never overflows. Only an exact half depends on the base: it rounds away from zero, so it goes up
  // in size when the whole result has the offset's sign, and down when the base outweighs the offset.
  bool up = remainder * 2 > d;
  if (remainder * 2 == d && quotient <= static_cast<std::uint64_t>(high - low)) {
    const std::int64_t twice = 2 * static_cast<std::int64_t>(quotient) + 1;
    up = (2 * static_cast<std::int64_t>(base) + (negative ? -twice : twice) < 0) == negative;
  }
  if (up) ++quotient;
  if (quotient > static_cast<std::uint64_t>(high - low)) return static_cast<std::int32_t>(negative ? low : high);
  const std::int64_t exact = base + (negative ? -static_cast<std::int64_t>(quotient) : static_cast<std::int64_t>(quotient));
  return static_cast<std::int32_t>(exact < low ? low : exact > high ? high : exact);
}

Result validate(const Program& program) {
  if (program.tags.empty() || program.tags.size() > max_tags ||
      program.networks.empty() || program.networks.size() > max_networks) {
    return {Error::invalid_program};
  }
  const auto count = program.tags.size();
  if ((!program.types.empty() && program.types.size() != count) || (!program.initial.empty() && program.initial.size() != count))
    return {Error::invalid_program};
  const auto type = [&](std::size_t tag) { return program.types.empty() ? TagType::boolean : program.types[tag]; };
  const auto integer = [&](std::size_t tag) { return type(tag) == TagType::integer; };
  for (std::size_t i = 0; i < count; ++i) {
    const auto role = program.tags[i];
    if (role != Role::input && role != Role::output && role != Role::internal)
      return {Error::invalid_program};
    const auto kind = type(i);
    if (kind != TagType::boolean && kind != TagType::integer && kind != TagType::timer && kind != TagType::counter)
      return {Error::invalid_program};
    // Integer tags are internal or inputs (analog sensors); timer and counter tags are internal. Only internal
    // integer tags have a start value.
    if (kind != TagType::boolean && role != Role::internal && !(integer(i) && role == Role::input)) return {Error::invalid_program};
    if ((!integer(i) || role == Role::input) && !program.initial.empty() && program.initial[i] != 0) return {Error::invalid_program};
  }
  // A number, or a tag with a value: an integer tag, or a timer's or counter's value.
  const auto value = [&](const Operand& operand) {
    return operand.tag == no_tag || (operand.tag < count && type(operand.tag) != TagType::boolean);
  };
  // Each non-input Boolean tag has exactly one WRITE, or any number of SET and RESET. Integer tags
  // take any number of MOVEs, or none, keeping their start value. Each timer and counter is run by
  // exactly one instruction of its kind; RES does not count.
  enum class Writer : std::uint8_t { none, write, latch, move, timer, counter };
  std::array<Writer, max_tags> writers{};
  const auto claim = [&](std::uint16_t tag, Writer kind) {
    if (tag >= count || program.tags[tag] == Role::input) return false;
    const auto needed = kind == Writer::move ? TagType::integer : kind == Writer::timer ? TagType::timer :
      kind == Writer::counter ? TagType::counter : TagType::boolean;
    if (type(tag) != needed) return false;
    if (writers[tag] != Writer::none && ((kind != Writer::latch && kind != Writer::move) || writers[tag] != kind)) return false;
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
      // Only LIMIT and SCALE have more values, and only as many as they read, so nothing unchecked is ever read.
      const std::size_t extra = instruction.opcode == Opcode::scale ? 3 : instruction.opcode == Opcode::limit ? 1 : 0;
      for (std::size_t i = 0; i < instruction.more.size(); ++i) {
        const auto& operand = instruction.more[i];
        if (i < extra ? !value(operand) : operand.tag != no_tag || operand.number != 0) return invalid;
      }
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
      case Opcode::add:
      case Opcode::subtract:
      case Opcode::multiply:
      case Opcode::divide:
      case Opcode::modulo:
      case Opcode::limit:
      case Opcode::scale:
        if (!value(instruction.right)) return invalid;
        [[fallthrough]];
      case Opcode::absolute:
        // ABS has one value; its unused right side must be empty, so nothing unchecked is ever read.
        if (instruction.opcode == Opcode::absolute && (instruction.right.tag != no_tag || instruction.right.number != 0)) return invalid;
        [[fallthrough]];
      case Opcode::move:
        // MOVE and math store into an integer tag, or set a counter's count; a counter's own instruction still runs it.
        if (depth < 1 || !value(instruction.left)) return invalid;
        if (instruction.operand < count && type(instruction.operand) == TagType::counter) { --depth; writes = true; break; }
        if (!claim(instruction.operand, Writer::move)) return invalid;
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
      case Opcode::on_delay:
      case Opcode::off_delay:
      case Opcode::pulse:
      case Opcode::count_up:
      case Opcode::count_down: {
        const bool timer = instruction.opcode == Opcode::on_delay || instruction.opcode == Opcode::off_delay || instruction.opcode == Opcode::pulse;
        if (depth < 1 || !value(instruction.left) || !claim(instruction.operand, timer ? Writer::timer : Writer::counter)) return invalid;
        --depth;
        writes = true;
        break;
      }
      case Opcode::reset_block:
        if (depth < 1 || instruction.operand >= count || (type(instruction.operand) != TagType::timer && type(instruction.operand) != TagType::counter))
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
  // Integer tags need no writer; every other tag that is not an input does, including each timer and counter.
  for (std::size_t i = 0; i < count; ++i) {
    if (program.tags[i] != Role::input && !integer(i) && writers[i] == Writer::none) return {Error::invalid_program};
  }
  return {};
}

// Every value off or zero, no edge memory, and every timer and counter at rest.
void Interpreter::clear() {
  values_.fill(false);
  integers_.fill(0);
  edges_.reset();
  timing_.reset();
  before_.reset();
  started_.fill(0);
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
  // Each timer's or counter's own instruction, so RES and MOVE know its kind and preset.
  blocks_.fill(Opcode::read);
  for (const auto& network : program_.networks) {
    for (const auto& instruction : network.evaluate) {
      switch (instruction.opcode) {
      case Opcode::on_delay: case Opcode::off_delay: case Opcode::pulse: case Opcode::count_up: case Opcode::count_down:
        blocks_[instruction.operand] = instruction.opcode;
        presets_[instruction.operand] = instruction.left;
        break;
      default: break;
      }
    }
  }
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

Result Interpreter::fail(Error error, std::int64_t source_node_id) {
  clear();
  status_ = {error, source_node_id};
  return status_;
}

Result Interpreter::scan(const Values& inputs, std::size_t tag_count, std::uint64_t now_ms) {
  static const Integers none{};
  return scan(inputs, none, tag_count, now_ms);
}
Result Interpreter::scan(const Values& inputs, const Integers& readings, std::size_t tag_count, std::uint64_t now_ms) {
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
  for (std::size_t i = 0; i < tag_count; ++i) {
    if (program_.tags[i] == Role::input && !program_.types.empty() && program_.types[i] == TagType::integer) numbers[i] = readings[i];
  }
  const auto value = [&](const Operand& operand) { return operand.tag == no_tag ? operand.number : numbers[operand.tag]; };
  // A negative preset counts as 0.
  const auto preset = [&](const Operand& operand) { const auto p = value(operand); return p < 0 ? 0 : p; };
  // A running timer's value: the time since it started, never past its preset. Reaching it ends the timing.
  const auto elapse = [&](std::uint16_t tag, std::int32_t limit) {
    const auto since = now_ms - started_[tag];
    numbers[tag] = since >= static_cast<std::uint64_t>(limit) ? limit : static_cast<std::int32_t>(since);
    if (numbers[tag] >= limit) timing_[tag] = false;
  };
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
      case Opcode::move:
      case Opcode::absolute:
      case Opcode::add:
      case Opcode::subtract:
      case Opcode::multiply:
      case Opcode::divide:
      case Opcode::modulo:
      case Opcode::limit:
      case Opcode::scale: {
        if (!stack[--depth]) break;
        const auto tag = instruction.operand;
        if (instruction.opcode == Opcode::move) numbers[tag] = value(instruction.left);
        else if (instruction.opcode == Opcode::limit) {
          const auto low = value(instruction.right), high = value(instruction.more[0]);
          const auto raised = value(instruction.left) > low ? value(instruction.left) : low;
          numbers[tag] = raised < high ? raised : high;
        } else if (instruction.opcode == Opcode::scale) {
          const std::int64_t width = std::int64_t{value(instruction.more[0])} - value(instruction.right);
          if (width == 0) return fail(Error::divide_by_zero, instruction.source_node_id);
          numbers[tag] = scaled(std::int64_t{value(instruction.left)} - value(instruction.right),
            std::int64_t{value(instruction.more[2])} - value(instruction.more[1]), width, value(instruction.more[1]));
        } else {
          const std::int64_t a = value(instruction.left), b = instruction.opcode == Opcode::absolute ? 0 : value(instruction.right);
          if ((instruction.opcode == Opcode::divide || instruction.opcode == Opcode::modulo) && b == 0)
            return fail(Error::divide_by_zero, instruction.source_node_id);
          // In 64 bits none of these overflow; C++ division rounds toward zero, and % keeps a's sign.
          const std::int64_t exact = instruction.opcode == Opcode::add ? a + b : instruction.opcode == Opcode::subtract ? a - b :
            instruction.opcode == Opcode::multiply ? a * b : instruction.opcode == Opcode::divide ? a / b :
            instruction.opcode == Opcode::modulo ? a % b : a < 0 ? -a : a;
          constexpr std::int64_t low = std::numeric_limits<std::int32_t>::min(), high = std::numeric_limits<std::int32_t>::max();
          numbers[tag] = static_cast<std::int32_t>(exact < low ? low : exact > high ? high : exact);
        }
        // A counter's done bit follows its new count.
        if (blocks_[tag] == Opcode::count_up) next[tag] = numbers[tag] >= preset(presets_[tag]);
        else if (blocks_[tag] == Opcode::count_down) next[tag] = numbers[tag] <= 0;
        break;
      }
      case Opcode::on_delay: {
        const auto tag = instruction.operand;
        if (!stack[--depth]) { timing_[tag] = false; numbers[tag] = 0; next[tag] = false; break; }
        if (!timing_[tag]) { timing_[tag] = true; started_[tag] = now_ms; }
        // Timing continues while the input stays on, so a preset raised meanwhile is still reached.
        const auto limit = preset(instruction.left);
        const auto since = now_ms - started_[tag];
        numbers[tag] = since >= static_cast<std::uint64_t>(limit) ? limit : static_cast<std::int32_t>(since);
        next[tag] = numbers[tag] >= limit;
        break;
      }
      case Opcode::off_delay: {
        const auto tag = instruction.operand;
        const auto limit = preset(instruction.left);
        if (stack[--depth]) { timing_[tag] = false; numbers[tag] = 0; next[tag] = true; break; }
        if (next[tag] && !timing_[tag]) { timing_[tag] = true; started_[tag] = now_ms; }
        if (timing_[tag]) {
          elapse(tag, limit);
          if (!timing_[tag]) next[tag] = false;
        }
        // A finished timer keeps its value, but never above a preset lowered since.
        if (numbers[tag] > limit) numbers[tag] = limit;
        break;
      }
      case Opcode::pulse: {
        const auto tag = instruction.operand;
        const bool in = stack[--depth];
        // The first scan only records the input, so nothing pulses at start.
        const bool rising = scans_ != 0 && in && !before_[tag];
        before_[tag] = in;
        const auto limit = preset(instruction.left);
        if (rising && !timing_[tag]) { timing_[tag] = true; started_[tag] = now_ms; next[tag] = true; }
        if (timing_[tag]) {
          elapse(tag, limit);
          if (!timing_[tag]) next[tag] = false;
        }
        if (!timing_[tag] && !in) numbers[tag] = 0;
        if (numbers[tag] > limit) numbers[tag] = limit;
        break;
      }
      case Opcode::count_up:
      case Opcode::count_down: {
        const auto tag = instruction.operand;
        const bool in = stack[--depth];
        const bool rising = scans_ != 0 && in && !before_[tag];
        before_[tag] = in;
        auto& count = numbers[tag];
        if (instruction.opcode == Opcode::count_up) {
          if (rising && count < std::numeric_limits<std::int32_t>::max()) ++count;
          next[tag] = count >= preset(instruction.left);
        } else {
          if (rising && count > std::numeric_limits<std::int32_t>::min()) --count;
          next[tag] = count <= 0;
        }
        break;
      }
      case Opcode::reset_block: {
        if (!stack[--depth]) break;
        const auto tag = instruction.operand;
        timing_[tag] = false;
        switch (blocks_[tag]) {
        case Opcode::count_up: numbers[tag] = 0; next[tag] = 0 >= preset(presets_[tag]); break;
        case Opcode::count_down: numbers[tag] = preset(presets_[tag]); next[tag] = numbers[tag] <= 0; break;
        default: numbers[tag] = 0; next[tag] = false; break;
        }
        break;
      }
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
