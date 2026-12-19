#include "plc/loader.hpp"
#include <cerrno>
#include "nlohmann/json.hpp"
#include <algorithm>
#include <array>
#include <cmath>
#include <limits>
#include <map>
#include <new>

namespace plc {
namespace {
using Json = nlohmann::json;
constexpr std::uint64_t max_source_id = 9007199254740991ULL;

// SAX builds a bounded document, preserving strict JSON parsing while rejecting
// duplicate decoded keys before a DOM could silently replace their values.
class BoundedJson final : public nlohmann::json_sax<Json> {
  struct Frame { Json* value = nullptr; std::string key; bool has_key = false; };
  std::array<Frame, max_json_depth> frames_{};
  std::size_t depth_ = 0, tokens_ = 0, strings_ = 0;
  bool reject(const char* message) {
    status = {LoadError::resource_limit, message}; return false;
  }
  bool token() { return ++tokens_ <= max_json_tokens || reject("JSON token limit exceeded."); }
  bool text(const std::string& value) {
    if (value.size() > max_name_bytes) return reject("JSON strings and keys may contain at most 128 UTF-8 bytes.");
    strings_ += value.size();
    return strings_ <= max_program_bytes || reject("JSON string budget exceeded.");
  }
  Json* add(Json value) {
    if (!token()) return nullptr;
    if (depth_ == 0) { document = std::move(value); return &document; }
    auto& frame = frames_[depth_ - 1];
    if (frame.value->is_array()) {
      if (frame.value->size() >= max_instructions) { reject("JSON array limit exceeded."); return nullptr; }
      frame.value->push_back(std::move(value));
      return &frame.value->back();
    }
    if (!frame.has_key) { status = {LoadError::invalid_json, "Object value without a key."}; return nullptr; }
    auto& slot = (*frame.value)[frame.key];
    slot = std::move(value); frame.has_key = false; return &slot;
  }
  bool start(Json value) {
    if (depth_ >= max_json_depth) return reject("JSON nesting limit exceeded.");
    auto* inserted = add(std::move(value));
    if (!inserted) return false;
    frames_[depth_++] = {inserted, {}, false}; return true;
  }
public:
  Json document;
  LoadStatus status;
  bool null() override { return add(nullptr) != nullptr; }
  bool boolean(bool value) override { return add(value) != nullptr; }
  bool number_integer(number_integer_t value) override { return add(value) != nullptr; }
  bool number_unsigned(number_unsigned_t value) override { return add(value) != nullptr; }
  bool number_float(number_float_t value, const string_t&) override {
    if (!std::isfinite(value)) { status = {LoadError::invalid_json, "Non-finite JSON number."}; return false; }
    return add(value) != nullptr;
  }
  bool string(string_t& value) override { return text(value) && add(std::move(value)) != nullptr; }
  bool binary(binary_t&) override { status = {LoadError::invalid_json, "Binary JSON is not supported."}; return false; }
  bool start_object(std::size_t) override { return start(Json::object()); }
  bool end_object() override { --depth_; return true; }
  bool start_array(std::size_t) override { return start(Json::array()); }
  bool end_array() override { --depth_; return true; }
  bool key(string_t& value) override {
    if (!token() || !text(value)) return false;
    auto& frame = frames_[depth_ - 1];
    if (frame.value->contains(value)) { status = {LoadError::invalid_json, "Duplicate JSON object key: " + value}; return false; }
    if (frame.value->size() >= max_tags) return reject("JSON object member limit exceeded.");
    frame.key = value; frame.has_key = true;
    // Reserve the key immediately so duplicate detection includes null values.
    (*frame.value)[value] = nullptr;
    return true;
  }
  bool parse_error(std::size_t position, const std::string&, const Json::exception&) override {
    status = {LoadError::invalid_json, "Invalid JSON syntax or UTF-8.", -1, position}; return false;
  }
};

// Match ECMAScript trim used by the web compiler, without a locale dependency.
StringView trimmed(StringView value) {
  static const StringView spaces[] = {
    " ", "\t", "\n", "\r", "\f", "\v", u8"\u00A0", u8"\u1680", u8"\u2000", u8"\u2001",
    u8"\u2002", u8"\u2003", u8"\u2004", u8"\u2005", u8"\u2006", u8"\u2007", u8"\u2008",
    u8"\u2009", u8"\u200A", u8"\u2028", u8"\u2029", u8"\u202F", u8"\u205F", u8"\u3000", u8"\uFEFF"
  };
  bool changed = true;
  while (changed) {
    changed = false;
    for (auto space : spaces) {
      if (value.size() >= space.size() && value.substr(0, space.size()) == space) { value.remove_prefix(space.size()); changed = true; }
      if (value.size() >= space.size() && value.substr(value.size() - space.size()) == space) { value.remove_suffix(space.size()); changed = true; }
    }
  }
  return value;
}

} // namespace

bool motor_pair(const HardwareBinding& a, const HardwareBinding& b) {
  if (a.device != b.device || a.port != b.port) return false;
  if (a.direction_tag != no_tag || b.direction_tag != no_tag || a.direction == b.direction) return false;
  if (a.device == Device::three_wire_motor) return true;
  return a.device == Device::motor && a.mode == MotorMode::run && b.mode == MotorMode::run &&
    a.stop_mode == b.stop_mode && a.stop_tag == b.stop_tag;
}

namespace {
class Validator {
  const Json& root_;
  LoadedProgram& output_;
  std::map<std::string, std::uint16_t> indices_;
  std::int64_t source_ = -1;
  std::size_t edges_ = 0;
  bool fail(const std::string& message, LoadError code = LoadError::invalid_schema) {
    if (status) status = {code, message, source_};
    return false;
  }
  bool object(const Json& value, std::initializer_list<const char*> keys, const std::string& path) {
    if (!value.is_object()) return fail(path + ": expected an object.");
    for (auto it = value.begin(); it != value.end(); ++it) {
      if (std::none_of(keys.begin(), keys.end(), [&](const char* key) { return it.key() == key; }))
        return fail(path + ": unknown field " + it.key() + ".");
    }
    return true;
  }
  const Json* field(const Json& object_value, const char* key, const std::string& path) {
    auto it = object_value.find(key);
    if (it == object_value.end()) { fail(path + ": missing " + key + "."); return nullptr; }
    return &*it;
  }
  bool text(const Json& value, const char* key, std::string& target, const std::string& path) {
    auto* item = field(value, key, path);
    if (!item) return false;
    if (!item->is_string()) return fail(path + "." + key + ": expected a string.");
    target = item->get_ref<const std::string&>(); return true;
  }
  bool integer(const Json& value, std::uint64_t& target, std::uint64_t maximum, const std::string& path) {
    if (value.is_number_unsigned()) {
      target = value.get<std::uint64_t>();
      if (target <= maximum) return true;
    } else if (value.is_number_integer()) {
      const auto number = value.get<std::int64_t>();
      if (number >= 0 && static_cast<std::uint64_t>(number) <= maximum) { target = static_cast<std::uint64_t>(number); return true; }
    } else if (value.is_number_float()) {
      const double number = value.get<double>();
      if (std::isfinite(number) && number >= 0 && number <= static_cast<double>(maximum) && std::floor(number) == number) {
        target = static_cast<std::uint64_t>(number); return true;
      }
    }
    return fail(path + ": expected a bounded nonnegative integer.");
  }
  bool reference(const Json& value, std::int64_t& target, const std::string& path) {
    std::uint64_t number;
    if (!integer(value, number, max_source_id, path)) return false;
    target = static_cast<std::int64_t>(number); return true;
  }
  // A whole number from -2,147,483,648 to 2,147,483,647: an integer tag's value.
  bool number32(const Json& value, std::int32_t& target, const std::string& path) {
    constexpr auto low = std::numeric_limits<std::int32_t>::min(), high = std::numeric_limits<std::int32_t>::max();
    if (value.is_number_unsigned()) {
      if (value.get<std::uint64_t>() <= static_cast<std::uint64_t>(high)) { target = static_cast<std::int32_t>(value.get<std::uint64_t>()); return true; }
    } else if (value.is_number_integer()) {
      const auto number = value.get<std::int64_t>();
      if (number >= low && number <= high) { target = static_cast<std::int32_t>(number); return true; }
    } else if (value.is_number_float()) {
      const double number = value.get<double>();
      if (std::isfinite(number) && number >= low && number <= high && std::floor(number) == number) {
        target = static_cast<std::int32_t>(number); return true;
      }
    }
    return fail(path + ": expected a whole number from -2147483648 to 2147483647.");
  }
  // An integer value: a whole number, or the name of an integer, timer, or counter tag. The core checks the tag's type.
  bool operand(const Json& value, Operand& target, const std::string& path) {
    if (!value.is_string()) return number32(value, target.number, path);
    const auto tag = indices_.find(value.get_ref<const std::string&>());
    if (tag == indices_.end()) return fail(path + ": undeclared tag.");
    target.tag = tag->second;
    return true;
  }
  // A tag that sets a motor's direction or stop mode is ON or OFF.
  bool boolean_tag(std::uint16_t tag, const std::string& path) {
    if (output_.program.types[tag] == TagType::boolean) return true;
    const auto type = output_.program.types[tag];
    const char* kind = type == TagType::integer ? "an integer" : type == TagType::timer ? "a timer" : "a counter";
    return fail(path + ": " + output_.tag_names[tag] + " is " + kind + " tag; a motor setting needs a Boolean tag.");
  }
  // A number setting, or { "tag": name } naming an integer tag that sets it each scan.
  bool setting(const Json& value, const char* key, double& number, std::uint16_t& tag, double minimum, double maximum, const std::string& path) {
    const auto* item = field(value, key, path);
    if (!item) return false;
    if (!item->is_object()) return numeric(value, key, number, minimum, maximum, path);
    const auto where = path + "." + key;
    std::string name;
    if (!object(*item, {"tag"}, where) || !text(*item, "tag", name, where)) return false;
    const auto found = indices_.find(name);
    if (found == indices_.end()) return fail(where + ": undeclared tag " + name + ".");
    if (output_.program.types[found->second] != TagType::integer)
      return fail(where + ": " + name + " is not an integer tag; a number setting needs an integer tag.");
    tag = found->second;
    return true;
  }
  bool numeric(const Json& value, const char* key, double& target, double minimum, double maximum, const std::string& path) {
    const auto* item = field(value, key, path);
    if (!item) return false;
    if (!item->is_number()) return fail(path + "." + key + ": expected a number.");
    target = item->get<double>();
    if (!std::isfinite(target) || target < minimum || target > maximum) return fail(path + "." + key + ": number is out of range.");
    return true;
  }
  bool tags() {
    const auto* values = field(root_, "tags", "program");
    if (!values) return false;
    if (!values->is_array() || values->empty() || values->size() > max_tags) return fail("tags: expected 1–256 declarations.");
    for (const auto& value : *values) {
      std::string name, type, role;
      if (!object(value, {"name", "type", "role", "initial"}, "tag") ||
          !text(value, "name", name, "tag") || !text(value, "type", type, "tag") || !text(value, "role", role, "tag")) return false;
      if (name.empty() || name.size() > max_name_bytes || trimmed(name).size() != name.size()) return fail("tag: invalid name.");
      Role resolved;
      if (role == "input") resolved = Role::input;
      else if (role == "output") resolved = Role::output;
      else if (role == "internal") resolved = Role::internal;
      else return fail("tag " + name + ": unknown role.");
      std::int32_t start = 0;
      if (type == "bool") {
        if (value.contains("initial") && (!value["initial"].is_boolean() || value["initial"].get<bool>())) return fail("tag " + name + ": initial must be false.");
      } else if (type == "int") {
        // An integer input is an analog sensor's reading, with no start value. Integer tags are never outputs.
        if (resolved == Role::output) return fail("tag " + name + ": integer tags cannot be outputs.");
        if (resolved == Role::input && value.contains("initial")) return fail("tag " + name + ": an integer input has no initial value.");
        if (value.contains("initial") && !number32(value["initial"], start, "tag " + name + ".initial")) return false;
      } else if (type == "timer" || type == "counter") {
        if (resolved != Role::internal) return fail("tag " + name + ": " + type + " tags must be internal.");
        if (value.contains("initial")) return fail("tag " + name + ": a " + type + " has no initial value.");
      } else return fail("tag " + name + ": type must be bool, int, timer, or counter.");
      if (!indices_.emplace(name, static_cast<std::uint16_t>(output_.tag_names.size())).second) return fail("tag " + name + ": duplicate declaration.");
      output_.tag_names.push_back(name); output_.program.tags.push_back(resolved);
      output_.program.types.push_back(type == "int" ? TagType::integer : type == "timer" ? TagType::timer :
        type == "counter" ? TagType::counter : TagType::boolean);
      output_.program.initial.push_back(start);
    }
    output_.hardware.resize(output_.tag_names.size()); return true;
  }
  bool networks() {
    const auto* values = field(root_, "networks", "program");
    if (!values) return false;
    if (!values->is_array() || values->empty() || values->size() > max_networks) return fail("networks: expected 1–256 networks.");
    std::size_t total = 0;
    for (const auto& value : *values) {
      source_ = -1;
      if (!object(value, {"sourceNodeId", "evaluate", "instructionSourceNodeIds"}, "network")) return false;
      const auto* source = field(value, "sourceNodeId", "network");
      if (!source || !reference(*source, source_, "network.sourceNodeId")) return false;
      const auto* instructions = field(value, "evaluate", "network");
      const auto* sources = field(value, "instructionSourceNodeIds", "network");
      if (!instructions || !sources) return false;
      if (!instructions->is_array() || instructions->empty() || instructions->size() > max_instructions - total)
        return fail("network.evaluate: invalid instruction count.");
      total += instructions->size();
      if (!sources->is_array() || sources->size() != instructions->size()) return fail("network: source references must match instruction count.");
      Network network{{}, source_};
      network.evaluate.reserve(instructions->size());
      for (std::size_t i = 0; i < instructions->size(); ++i) {
        if (!reference((*sources)[i], source_, "instructionSourceNodeIds")) return false;
        const auto& instruction = (*instructions)[i];
        if (!instruction.is_array() || instruction.empty() || !instruction[0].is_string()) return fail("instruction: expected an opcode tuple.");
        const auto& opcode = instruction[0].get_ref<const std::string&>();
        Instruction resolved{Opcode::read, 0, source_};
        if (opcode == "READ" || opcode == "WRITE" || opcode == "SET" || opcode == "RESET" || opcode == "RES") {
          if (instruction.size() != 2 || !instruction[1].is_string()) return fail(opcode + ": expected exactly one tag name.");
          auto tag = indices_.find(instruction[1].get_ref<const std::string&>());
          if (tag == indices_.end()) return fail(opcode + ": undeclared tag.");
          if (opcode == "WRITE") resolved.opcode = Opcode::write;
          else if (opcode == "SET") resolved.opcode = Opcode::set;
          else if (opcode == "RESET") resolved.opcode = Opcode::reset;
          else if (opcode == "RES") resolved.opcode = Opcode::reset_block;
          resolved.operand = tag->second;
        } else if (opcode == "EQ" || opcode == "NE" || opcode == "GT" || opcode == "GE" || opcode == "LT" || opcode == "LE") {
          if (instruction.size() != 3) return fail(opcode + ": expected two values.");
          resolved.opcode = opcode == "EQ" ? Opcode::equal : opcode == "NE" ? Opcode::not_equal : opcode == "GT" ? Opcode::greater :
            opcode == "GE" ? Opcode::greater_equal : opcode == "LT" ? Opcode::less : Opcode::less_equal;
          if (!operand(instruction[1], resolved.left, opcode) || !operand(instruction[2], resolved.right, opcode)) return false;
        } else if (opcode == "MOVE" || opcode == "ABS") {
          if (instruction.size() != 3 || !instruction[2].is_string()) return fail(opcode + ": expected a value and an integer or counter tag.");
          const auto tag = indices_.find(instruction[2].get_ref<const std::string&>());
          if (tag == indices_.end()) return fail(opcode + ": undeclared tag.");
          resolved.opcode = opcode == "MOVE" ? Opcode::move : Opcode::absolute;
          resolved.operand = tag->second;
          if (!operand(instruction[1], resolved.left, opcode)) return false;
        } else if (opcode == "ADD" || opcode == "SUB" || opcode == "MUL" || opcode == "DIV" || opcode == "MOD") {
          if (instruction.size() != 4 || !instruction[3].is_string()) return fail(opcode + ": expected two values and an integer or counter tag.");
          const auto tag = indices_.find(instruction[3].get_ref<const std::string&>());
          if (tag == indices_.end()) return fail(opcode + ": undeclared tag.");
          resolved.opcode = opcode == "ADD" ? Opcode::add : opcode == "SUB" ? Opcode::subtract : opcode == "MUL" ? Opcode::multiply :
            opcode == "DIV" ? Opcode::divide : Opcode::modulo;
          resolved.operand = tag->second;
          if (!operand(instruction[1], resolved.left, opcode) || !operand(instruction[2], resolved.right, opcode)) return false;
        } else if (opcode == "LIMIT" || opcode == "SCALE") {
          // LIMIT value, low, high, tag; SCALE value, input low, input high, output low, output high, tag.
          const std::size_t values = opcode == "LIMIT" ? 3 : 5;
          if (instruction.size() != values + 2 || !instruction[values + 1].is_string())
            return fail(opcode + ": expected " + (values == 3 ? "three" : "five") + " values and an integer or counter tag.");
          const auto tag = indices_.find(instruction[values + 1].get_ref<const std::string&>());
          if (tag == indices_.end()) return fail(opcode + ": undeclared tag.");
          resolved.opcode = opcode == "LIMIT" ? Opcode::limit : Opcode::scale;
          resolved.operand = tag->second;
          Operand* slots[] = {&resolved.left, &resolved.right, &resolved.more[0], &resolved.more[1], &resolved.more[2]};
          for (std::size_t v = 0; v < values; ++v) if (!operand(instruction[v + 1], *slots[v], opcode)) return false;
        } else if (opcode == "TON" || opcode == "TOF" || opcode == "TP" || opcode == "CTU" || opcode == "CTD") {
          if (instruction.size() != 3 || !instruction[1].is_string()) return fail(opcode + ": expected a tag and a preset.");
          const auto tag = indices_.find(instruction[1].get_ref<const std::string&>());
          if (tag == indices_.end()) return fail(opcode + ": undeclared tag.");
          resolved.opcode = opcode == "TON" ? Opcode::on_delay : opcode == "TOF" ? Opcode::off_delay : opcode == "TP" ? Opcode::pulse :
            opcode == "CTU" ? Opcode::count_up : Opcode::count_down;
          resolved.operand = tag->second;
          if (!operand(instruction[2], resolved.left, opcode + " preset")) return false;
        } else if (opcode == "CONST") {
          if (instruction.size() != 2 || !instruction[1].is_boolean()) return fail("CONST: expected exactly one Boolean.");
          resolved.opcode = Opcode::constant; resolved.operand = instruction[1].get<bool>() ? 1 : 0;
        } else {
          if (instruction.size() != 1) return fail("instruction: operator takes no operands.");
          if (opcode == "NOT") resolved.opcode = Opcode::logical_not;
          else if (opcode == "AND") resolved.opcode = Opcode::logical_and;
          else if (opcode == "OR") resolved.opcode = Opcode::logical_or;
          else if (opcode == "DUP") resolved.opcode = Opcode::duplicate;
          else if (opcode == "RISE" || opcode == "FALL") {
            // Every edge instruction keeps its own memory, numbered in program order.
            resolved.opcode = opcode == "RISE" ? Opcode::rise : Opcode::fall;
            resolved.operand = static_cast<std::uint16_t>(edges_++);
          }
          else return fail("instruction: unsupported opcode " + opcode + ".");
        }
        network.evaluate.push_back(resolved);
      }
      output_.program.networks.push_back(std::move(network));
    }
    source_ = -1;
    const auto result = validate(output_.program);
    if (!result) { source_ = result.source_node_id; return fail("Program violates stack, writer, tag, or type rules.", LoadError::invalid_program); }
    return true;
  }
  bool binding(const Json& value, HardwareBinding& target, const std::string& path) {
    if (!value.is_object()) return fail(path + ": expected an object.");
    std::string device;
    if (!text(value, "device", device, path)) return false;
    if (device == "digitalInput" || device == "digitalOutput" || device == "led" ||
        device == "potentiometer" || device == "lightSensor" || device == "lineTracker") {
      if (!object(value, {"device", "port"}, path)) return false;
      target.device = device == "digitalInput" ? Device::digital_input : device == "led" ? Device::led :
        device == "potentiometer" ? Device::potentiometer : device == "lightSensor" ? Device::light_sensor :
        device == "lineTracker" ? Device::line_tracker : Device::digital_output;
    } else if (device == "motorPosition" || device == "motorSpeed" || device == "motorZero") {
      if (!object(value, {"device", "port"}, path)) return false;
      target.device = device == "motorPosition" ? Device::motor_position : device == "motorSpeed" ? Device::motor_speed : Device::motor_zero;
    } else if (device == "distance" || device == "rotationAngle" || device == "rotationPosition") {
      if (!object(value, {"device", "port"}, path)) return false;
      target.device = device == "distance" ? Device::distance : device == "rotationAngle" ? Device::rotation_angle : Device::rotation_position;
    } else if (device == "opticalBrightness" || device == "opticalHue") {
      if (!object(value, {"device", "port", "light"}, path)) return false;
      target.device = device == "opticalBrightness" ? Device::optical_brightness : Device::optical_hue;
      const auto* light = field(value, "light", path);
      if (!light) return false;
      if (light->is_object()) {
        // { "tag": name }: lit while that tag is ON.
        std::string name;
        if (!object(*light, {"tag"}, path + ".light") || !text(*light, "tag", name, path + ".light")) return false;
        const auto tag = indices_.find(name);
        if (tag == indices_.end()) return fail(path + ": undeclared light tag " + name + ".");
        if (!boolean_tag(tag->second, path + ".light")) return false;
        target.light_tag = tag->second;
      } else {
        std::string state;
        if (!text(value, "light", state, path)) return false;
        if (state == "on") target.light = true;
        else if (state != "off") return fail(path + ": unknown light setting.");
      }
    } else if (device == "threeWireMotor") {
      if (!object(value, {"device", "port", "velocityPct", "direction"}, path)) return false;
      target.device = Device::three_wire_motor;
    } else if (device == "servo") {
      if (!object(value, {"device", "port", "onPositionPct", "offPositionPct"}, path)) return false;
      target.device = Device::servo;
      if (!setting(value, "onPositionPct", target.on_position_pct, target.on_position_tag, 0, 100, path) ||
          !setting(value, "offPositionPct", target.off_position_pct, target.off_position_tag, 0, 100, path)) return false;
    } else if (device == "motor") {
      target.device = Device::motor;
      std::string mode, stop;
      if (!text(value, "mode", mode, path)) return false;
      const auto* stop_setting = field(value, "stopMode", path);
      if (!stop_setting) return false;
      if (mode == "run") {
        if (!object(value, {"device", "port", "mode", "direction", "stopMode", "velocityPct"}, path)) return false;
      } else if (mode == "position") {
        if (!object(value, {"device", "port", "mode", "targetPositionDeg", "stopMode", "velocityPct"}, path)) return false;
        target.mode = MotorMode::position;
        if (!setting(value, "targetPositionDeg", target.target_position_deg, target.target_tag,
            -std::numeric_limits<double>::max(), std::numeric_limits<double>::max(), path)) return false;
      } else return fail(path + ": unknown motor mode.");
      if (stop_setting->is_object()) {
        // { "tag": name }: brake while that tag is ON, coast while it is OFF. Run mode only.
        if (target.mode != MotorMode::run) return fail(path + ": a motor moving to a position needs a fixed stop mode.");
        std::string name;
        if (!object(*stop_setting, {"tag"}, path + ".stopMode") || !text(*stop_setting, "tag", name, path + ".stopMode")) return false;
        const auto tag = indices_.find(name);
        if (tag == indices_.end()) return fail(path + ": undeclared stop mode tag " + name + ".");
        if (!boolean_tag(tag->second, path + ".stopMode")) return false;
        target.stop_tag = tag->second;
      } else if (!text(value, "stopMode", stop, path)) return false;
      else if (stop == "coast") target.stop_mode = StopMode::coast;
      else if (stop == "brake") target.stop_mode = StopMode::brake;
      else if (stop == "hold") target.stop_mode = StopMode::hold;
      else return fail(path + ": unknown stop mode.");
    } else return fail(path + ": unsupported device " + device + ".");
    if (smart(target.device)) {
      const auto* port = field(value, "port", path);
      std::uint64_t number;
      if (!port || !integer(*port, number, 21, path + ".port")) return false;
      if (number == 0) return fail(path + ": Smart Ports must be 1–21.");
      target.port = static_cast<std::uint8_t>(number);
    } else {
      std::string port;
      if (!text(value, "port", port, path)) return false;
      if (port.size() != 1 || port[0] < 'A' || port[0] > 'H') return fail(path + ": three-wire ports must be A–H.");
      target.port = static_cast<std::uint8_t>(port[0] - 'A' + 1);
    }
    if (target.device == Device::motor || target.device == Device::three_wire_motor) {
      if (!setting(value, "velocityPct", target.velocity_pct, target.velocity_tag, 0, 100, path)) return false;
      if (target.device == Device::three_wire_motor || target.mode == MotorMode::run) {
        const auto* setting = field(value, "direction", path);
        if (!setting) return false;
        if (setting->is_object()) {
          // { "tag": name }: reverse while that tag is ON.
          std::string name;
          if (!object(*setting, {"tag"}, path + ".direction") || !text(*setting, "tag", name, path + ".direction")) return false;
          const auto tag = indices_.find(name);
          if (tag == indices_.end()) return fail(path + ": undeclared direction tag " + name + ".");
          if (!boolean_tag(tag->second, path + ".direction")) return false;
          target.direction_tag = tag->second;
        } else {
          std::string direction;
          if (!text(value, "direction", direction, path)) return false;
          if (direction == "forward") target.direction = Direction::forward;
          else if (direction == "reverse") target.direction = Direction::reverse;
          else return fail(path + ": unknown direction.");
        }
      }
    }
    return true;
  }
  bool hardware() {
    const auto* values = field(root_, "hardware", "program");
    if (!values) return false;
    if (!values->is_object()) return fail("hardware: expected an object.");
    std::array<std::uint16_t, 8> triport; std::array<std::uint16_t, 21> smart, device;
    triport.fill(no_tag); smart.fill(no_tag); device.fill(no_tag);
    for (auto it = values->begin(); it != values->end(); ++it) {
      const auto tag = indices_.find(it.key());
      if (tag == indices_.end()) return fail("hardware: undeclared tag " + it.key() + ".");
      const auto role = output_.program.tags[tag->second];
      if (role == Role::internal) return fail("hardware: internal tags cannot have physical bindings.");
      auto& resolved = output_.hardware[tag->second];
      const std::string path = "hardware." + it.key();
      if (!binding(it.value(), resolved, path)) return false;
      // A Boolean input needs a digital input, an integer input a reading (an analog sensor, or a Smart Motor's
      // position or speed), and an output neither.
      const bool integer = output_.program.types[tag->second] == TagType::integer;
      const bool fits = role != Role::input ? resolved.device != Device::digital_input && !reading(resolved.device) :
        integer ? reading(resolved.device) : resolved.device == Device::digital_input;
      if (!fits) return fail(path + ": incompatible device and tag role.");
      if (resolved.direction_tag == tag->second) return fail(path + ": a motor cannot take its direction from its own tag.");
      if (resolved.stop_tag == tag->second) return fail(path + ": a motor cannot take its stop mode from its own tag.");
      if (plc::smart(resolved.device)) {
        // A Smart Port holds one device, which any number of its readings, and a motor's zeros, may name.
        auto& first = device[resolved.port - 1];
        if (first == no_tag) first = tag->second;
        else {
          const auto& other = output_.hardware[first];
          if (smart_family(other.device) != smart_family(resolved.device))
            return fail(path + ": Smart Port " + std::to_string(resolved.port) + " already has another kind of device.");
          if (optical(resolved.device) && (other.light != resolved.light || other.light_tag != resolved.light_tag))
            return fail(path + ": readings of one Optical Sensor need the same light setting.");
        }
        if (resolved.device != Device::motor) continue;
      }
      auto& owner = resolved.device == Device::motor ? smart[resolved.port - 1] : triport[resolved.port - 1];
      if (owner == no_tag) { owner = tag->second; continue; }
      auto& first = output_.hardware[owner];
      if (first.partner != no_tag) return fail(path + ": port is assigned to more than two tags.");
      if (!motor_pair(first, resolved))
        return fail(path + ": port is assigned more than once. Only a forward/reverse motor pair may share a port.");
      first.partner = tag->second;
      resolved.partner = owner;
    }
    for (std::size_t i = 0; i < output_.tag_names.size(); ++i) {
      if (output_.program.tags[i] != Role::internal && output_.hardware[i].device == Device::none)
        return fail("hardware: missing binding for " + output_.tag_names[i] + ".");
    }
    return true;
  }
public:
  LoadStatus status;
  Validator(const Json& root, LoadedProgram& output) : root_(root), output_(output) {}
  bool run() {
    if (!object(root_, {"format", "version", "name", "scanIntervalMs", "tags", "networks", "hardware"}, "program")) return false;
    std::string format;
    if (!text(root_, "format", format, "program")) return false;
    if (format != "vex-plc") return fail("format: expected vex-plc.");
    const auto* version = field(root_, "version", "program");
    std::uint64_t version_number;
    if (!version || !integer(*version, version_number, max_source_id, "version")) return false;
    if (version_number != 2) return fail("Unsupported program version.", LoadError::unsupported_version);
    if (!text(root_, "name", output_.name, "program") || trimmed(output_.name).empty()) return fail("name: expected a nonblank program name.");
    const auto* interval = field(root_, "scanIntervalMs", "program");
    std::uint64_t interval_number;
    if (!interval || !integer(*interval, interval_number, max_scan_interval_ms, "scanIntervalMs")) return false;
    if (interval_number < min_scan_interval_ms) return fail("scanIntervalMs: expected 20–1000 milliseconds.");
    output_.scan_interval_ms = static_cast<std::uint32_t>(interval_number);
    return tags() && networks() && hardware();
  }
};
} // namespace

LoadStatus load_program(StringView bytes, LoadedProgram& output) {
  output = {};
  if (bytes.size() > max_program_bytes) return {LoadError::oversized, "Program file exceeds 1 MiB."};
#if defined(__cpp_exceptions)
  try {
#endif
    BoundedJson parsed;
    const char* first = bytes.data() ? bytes.data() : "";
    if (!Json::sax_parse(first, first + bytes.size(), &parsed)) return parsed.status ?
      LoadStatus{LoadError::invalid_json, "Invalid JSON."} : parsed.status;
    LoadedProgram candidate;
    Validator validator(parsed.document, candidate);
    if (!validator.run()) return validator.status;
    output = std::move(candidate);
    return {};
#if defined(__cpp_exceptions)
  } catch (const std::bad_alloc&) {
    return {LoadError::resource_limit, "Out of memory."};
  }
#endif
}

LoadStatus load_program_into(Interpreter& interpreter, StringView bytes, LoadedProgram& output) {
  interpreter.unload();
  auto status = load_program(bytes, output);
  if (!status) return status;
#if defined(__cpp_exceptions)
  try {
#endif
    const auto result = interpreter.load(output.program);
    if (result) return {};
    status = {LoadError::invalid_program, "Interpreter rejected the loaded program.", result.source_node_id};
#if defined(__cpp_exceptions)
  } catch (const std::bad_alloc&) {
    status = {LoadError::resource_limit, "Out of memory."};
  }
#endif
  output = {}; interpreter.unload(); return status;
}
} // namespace plc
