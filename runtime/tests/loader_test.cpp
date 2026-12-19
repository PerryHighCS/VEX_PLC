#include "plc/loader.hpp"
#include "nlohmann/json.hpp"
#include <cstdlib>
#include <functional>
#include <iostream>

using Json = nlohmann::json;
using namespace plc;
namespace {
std::size_t cases = 0;
void check(bool condition, const std::string& label) {
  if (!condition) { std::cerr << "FAIL: " << label << '\n'; std::exit(1); }
}
Json fixture() {
  return Json::parse(R"({"format":"vex-plc","version":2,"name":"motorLatch","scanIntervalMs":20,
    "tags":[{"name":"I0","type":"bool","role":"input"},{"name":"I1","type":"bool","role":"input"},
      {"name":"Q0","type":"bool","role":"output","initial":false}],
    "networks":[{"sourceNodeId":6,"evaluate":[["READ","I0"],["READ","Q0"],["OR"],["READ","I1"],["NOT"],["AND"],["WRITE","Q0"]],
      "instructionSourceNodeIds":[1,2,3,4,5,6,6]}],
    "hardware":{"I0":{"device":"digitalInput","port":"A"},"I1":{"device":"digitalInput","port":"B"},
      "Q0":{"device":"motor","port":1,"velocityPct":50,"mode":"run","direction":"forward","stopMode":"coast"}}})");
}
LoadedProgram accept(const Json& json, const std::string& label) {
  LoadedProgram loaded;
  const auto result = load_program(json.dump(), loaded);
  check(static_cast<bool>(result), label + ": " + result.message);
  ++cases; return loaded;
}
LoadStatus reject_text(const std::string& bytes, const std::string& label) {
  auto loaded = accept(fixture(), "seed prior metadata");
  const auto status = load_program(bytes, loaded);
  check(!static_cast<bool>(status), label + ": must reject");
  check(!status.message.empty(), label + ": diagnostic");
  check(loaded.program.tags.empty() && loaded.program.networks.empty() && loaded.hardware.empty() && loaded.tag_names.empty() && loaded.name.empty(), label + ": clear partial/old output");
  ++cases; return status;
}
void reject_change(const std::string& label, const std::function<void(Json&)>& change) {
  auto json = fixture(); change(json); reject_text(json.dump(), label);
}
void add_output(Json& json, const std::string& name) {
  json["tags"].push_back({{"name", name}, {"type", "bool"}, {"role", "output"}});
  json["networks"].push_back({{"sourceNodeId", 7}, {"evaluate", Json::array({Json::array({"CONST", false}), Json::array({"WRITE", name})})},
    {"instructionSourceNodeIds", Json::array({7, 7})}});
}
void set_expression(Json& json, std::size_t pushes) {
  auto& network = json["networks"][0];
  network["evaluate"] = Json::array(); network["instructionSourceNodeIds"] = Json::array();
  for (std::size_t i = 0; i < pushes; ++i) { network["evaluate"].push_back(Json::array({"CONST", false})); network["instructionSourceNodeIds"].push_back(42); }
  for (std::size_t i = 1; i < pushes; ++i) { network["evaluate"].push_back(Json::array({"AND"})); network["instructionSourceNodeIds"].push_back(42); }
  network["evaluate"].push_back(Json::array({"WRITE", "Q0"})); network["instructionSourceNodeIds"].push_back(42);
}
} // namespace

int main() {
  auto json = fixture();
  auto loaded = accept(json, "latch loads");
  check(loaded.name == "motorLatch" && loaded.scan_interval_ms == 20, "metadata");
  check(loaded.tag_names == std::vector<std::string>({"I0", "I1", "Q0"}), "tag names");
  check(loaded.hardware[0].device == Device::digital_input && loaded.hardware[0].port == 1, "normalize A to port 1");
  check(loaded.hardware[2].device == Device::motor && loaded.hardware[2].port == 1 && loaded.hardware[2].velocity_pct == 50, "motor binding");
  check(loaded.program.networks[0].evaluate[0].source_node_id == 1, "source references retained");
  Interpreter interpreter;
  check(static_cast<bool>(load_program_into(interpreter, json.dump(), loaded)), "activate file");
  const bool starts[] = {false, true, false, false, false, true, true};
  const bool stops[] = {false, false, false, true, false, false, true};
  const bool expected[] = {false, true, true, false, false, true, false};
  Values inputs{};
  for (std::size_t i = 0; i < 7; ++i) {
    inputs[0] = starts[i]; inputs[1] = stops[i];
    check(static_cast<bool>(interpreter.scan(inputs, 3, i * 20)) && interpreter.values()[2] == expected[i], "parsed latch sequence");
  }
  inputs[0] = true; inputs[1] = false;
  check(static_cast<bool>(interpreter.scan(inputs, 3, 140)) && interpreter.values()[2], "energize before failed reload");
  check(!static_cast<bool>(load_program_into(interpreter, "{", loaded)), "failed reload");
  check(!interpreter.values()[2] && interpreter.scans() == 0 && interpreter.status().error == Error::not_loaded, "failed reload unloads old state");
  check(interpreter.scan(inputs, 3, 160).error == Error::not_loaded, "cannot run prior program after failed reload");
  check(loaded.tag_names.empty(), "failed activation clears metadata");
  check(static_cast<bool>(load_program_into(interpreter, json.dump(), loaded)) && !interpreter.values()[2], "successful reload resets state");

  // Strict syntax, UTF-8, duplicate decoded keys, and bounded parsing.
  for (const std::string invalid : {"", "null", "[]", "{}", "{", "{\"x\":}", "{\"x\":1,}", "{\"x\":01}", "{\"x\":NaN}", "{\"x\":1e999}", "{\"x\":\"\\ud800\"}", "{\"x\":1 \"y\":2}"}) reject_text(invalid, "invalid syntax/schema");
  check(reject_text(json.dump() + " {}", "trailing document").error == LoadError::invalid_json, "reject trailing bytes");
  check(reject_text(R"({"format":null,"\u0066ormat":"vex-plc"})", "escaped duplicate key").error == LoadError::invalid_json, "duplicate key code");
  check(reject_text(R"({"hardware":{"Q0":{},"\u00510":{}}})", "nested duplicate key").error == LoadError::invalid_json, "nested duplicate code");
  const auto syntax = reject_text("{\"x\":", "syntax position");
  check(syntax.byte_offset > 0, "syntax byte offset");
  check(reject_text(std::string("{\"x\":\"") + char(0xc0) + char(0xaf) + "\"}", "invalid UTF-8").error == LoadError::invalid_json, "UTF-8 validation");
  check(reject_text(std::string(max_program_bytes + 1, ' '), "oversized file").error == LoadError::oversized, "size checked before parse");
  std::string exact = json.dump(); exact.resize(max_program_bytes, ' ');
  check(static_cast<bool>(load_program(exact, loaded)), "exact file byte limit");
  check(reject_text(std::string(max_json_depth + 1, '[') + "0" + std::string(max_json_depth + 1, ']'), "deep JSON").error == LoadError::resource_limit, "nesting bounded");
  std::string large_array = "[";
  for (std::size_t i = 0; i <= max_instructions; ++i) { if (i) large_array += ','; large_array += '0'; }
  large_array += ']';
  check(reject_text(large_array, "array budget").error == LoadError::resource_limit, "array bound");
  std::string tokens = "[";
  for (int i = 0; i < 8192; ++i) { if (i) tokens += ','; tokens += "[0,0,0,0,0,0,0,0]"; }
  tokens += ']';
  check(reject_text(tokens, "token budget").error == LoadError::resource_limit, "token bound");

  for (const char* required : {"format", "version", "name", "scanIntervalMs", "tags", "networks", "hardware"})
    reject_change(std::string("missing ") + required, [=](Json& d) { d.erase(required); });
  reject_change("unknown root key", [](Json& d) { d["plant"] = Json::object(); });
  reject_change("wrong format", [](Json& d) { d["format"] = "plc.v1"; });
  auto version = fixture(); version["version"] = 3;
  check(reject_text(version.dump(), "unsupported version").error == LoadError::unsupported_version, "version error code");
  for (Json value : {Json(-1), Json(1.5), Json(true), Json("1"), Json(nullptr)}) reject_change("bad version", [&](Json& d) { d["version"] = value; });
  for (Json value : {Json(0), Json(19), Json(1001), Json(20.5), Json("20"), Json(true)}) reject_change("bad interval", [&](Json& d) { d["scanIntervalMs"] = value; });
  json = fixture(); json["scanIntervalMs"] = 1000; accept(json, "maximum interval");
  json = fixture(); json["name"] = std::string(128, 'x'); accept(json, "maximum name");
  reject_change("long name", [](Json& d) { d["name"] = std::string(129, 'x'); });
  reject_change("blank name", [](Json& d) { d["name"] = u8"\u00a0 \u3000"; });
  reject_change("long UTF-8 name", [](Json& d) { std::string s; for (int i = 0; i < 33; ++i) s += u8"🚀"; d["name"] = s; });

  reject_change("empty tags", [](Json& d) { d["tags"] = Json::array(); });
  reject_change("tags object", [](Json& d) { d["tags"] = Json::object(); });
  reject_change("duplicate tags", [](Json& d) { d["tags"].push_back(d["tags"][0]); });
  reject_change("wrong tag type", [](Json& d) { d["tags"][0]["type"] = "number"; });
  reject_change("unknown tag role", [](Json& d) { d["tags"][0]["role"] = "sensor"; });
  reject_change("tag whitespace", [](Json& d) { d["tags"][0]["name"] = " I0"; });
  reject_change("tag Unicode whitespace", [](Json& d) { d["tags"][0]["name"] = u8"I0\u00a0"; });
  reject_change("true initial", [](Json& d) { d["tags"][2]["initial"] = true; });
  reject_change("numeric initial", [](Json& d) { d["tags"][2]["initial"] = 0; });
  reject_change("unknown tag field", [](Json& d) { d["tags"][0]["typo"] = false; });
  json = fixture(); std::swap(json["tags"][0], json["tags"][2]);
  loaded = accept(json, "resolve reordered tags");
  check(loaded.program.networks[0].evaluate.back().operand == 0 && loaded.program.networks[0].evaluate[0].operand == 2, "resolved indices follow declarations");
  json = fixture(); json["tags"][0]["name"] = u8"départ"; json["networks"][0]["evaluate"][0][1] = u8"départ";
  json["hardware"][u8"départ"] = json["hardware"]["I0"]; json["hardware"].erase("I0"); accept(json, "escaped UTF-8 names resolve");

  for (const Json tuple : {Json::array(), Json::array({"READ"}), Json::array({"READ", "missing"}), Json::array({"READ", 1}),
      Json::array({"CONST", 1}), Json::array({"CONST", true, 1}), Json::array({"AND", true}), Json::array({"TON"}), Json::array({42}), Json::object()}) {
    reject_change("invalid tuple", [&](Json& d) { d["networks"][0]["evaluate"][0] = tuple; });
  }
  reject_change("sources count", [](Json& d) { d["networks"][0]["instructionSourceNodeIds"] = Json::array(); });
  for (Json value : {Json(-1), Json(1.5), Json(true), Json("1"), Json(9007199254740992ULL)}) {
    reject_change("invalid source reference", [&](Json& d) { d["networks"][0]["instructionSourceNodeIds"][0] = value; });
    reject_change("invalid network reference", [&](Json& d) { d["networks"][0]["sourceNodeId"] = value; });
  }
  reject_change("network write field", [](Json& d) { d["networks"][0]["write"] = "Q0"; });
  for (const Json tuple : {Json::array({"WRITE"}), Json::array({"WRITE", "missing"}), Json::array({"WRITE", 1}),
      Json::array({"WRITE", "Q0", 1}), Json::array({"DUP", "Q0"})})
    reject_change("invalid write tuple", [&](Json& d) { d["networks"][0]["evaluate"].back() = tuple; });
  const auto input_write = [&] { auto d = fixture(); d["networks"][0]["evaluate"].back()[1] = "I0";
    d["networks"][0]["instructionSourceNodeIds"].back() = 42; return reject_text(d.dump(), "write to an input tag"); }();
  check(input_write.error == LoadError::invalid_program && input_write.source_node_id == 42, "bad write reports its element");
  reject_change("missing write", [](Json& d) { d["networks"][0]["evaluate"].erase(6); d["networks"][0]["instructionSourceNodeIds"].erase(6); });
  reject_change("duplicate writers", [](Json& d) { d["networks"].push_back(d["networks"][0]); });
  json = fixture(); json["networks"][0]["evaluate"] = Json::array({Json::array({"AND"})}); json["networks"][0]["instructionSourceNodeIds"] = Json::array({42});
  auto underflow = reject_text(json.dump(), "stack underflow");
  check(underflow.error == LoadError::invalid_program && underflow.source_node_id == 42, "stack failure reports instruction node");
  json = fixture(); set_expression(json, max_stack_depth); accept(json, "maximum stack depth");
  set_expression(json, max_stack_depth + 1); reject_text(json.dump(), "stack overflow");
  json = fixture(); json["networks"][0]["evaluate"].push_back(Json::array({"CONST", false})); json["networks"][0]["instructionSourceNodeIds"].push_back(6);
  reject_text(json.dump(), "extra stack result");

  // Every opcode in the marker the editor reads from the Brain binary is one the loader accepts.
  {
    const std::string marker = opcode_marker;
    check(marker.rfind("VEXPLC_OPCODES ", 0) == 0 && marker.back() == ';', "opcode marker format");
    std::size_t listed = 0;
    for (std::size_t at = 15; at < marker.size() - 1;) {
      const auto end = marker.find_first_of(" ;", at);
      const auto op = marker.substr(at, end - at);
      at = end + 1; ++listed;
      auto d = fixture();
      Json tuple = Json::array({op});
      if (op == "READ" || op == "WRITE" || op == "SET" || op == "RESET" || op == "RES") tuple.push_back("Q0");
      else if (op == "TON" || op == "TOF" || op == "TP" || op == "CTU" || op == "CTD") { tuple.push_back("Q0"); tuple.push_back(1); }
      else if (op == "CONST") tuple.push_back(true);
      else if (op == "MOVE" || op == "ABS") { tuple.push_back(1); tuple.push_back("Q0"); }
      else if (op == "ADD" || op == "SUB" || op == "MUL" || op == "DIV" || op == "MOD") { tuple.push_back(1); tuple.push_back(2); tuple.push_back("Q0"); }
      else if (op == "LIMIT" || op == "SCALE") { for (int v = 0; v < (op == "LIMIT" ? 3 : 5); ++v) tuple.push_back(v); tuple.push_back("Q0"); }
      else if (op == "EQ" || op == "NE" || op == "GT" || op == "GE" || op == "LT" || op == "LE") { tuple.push_back(1); tuple.push_back(2); }
      d["networks"][0]["evaluate"].back() = tuple;
      LoadedProgram ignored;
      const auto status = load_program(d.dump(), ignored);
      check(status.message.find("unsupported opcode") == std::string::npos, "marker opcode " + op + " is accepted");
    }
    check(listed == 32, "marker lists every opcode");
    auto d = fixture(); d["networks"][0]["evaluate"].back() = Json::array({"POW"});
    LoadedProgram ignored;
    check(load_program(d.dump(), ignored).message.find("unsupported opcode") != std::string::npos, "an unlisted opcode is unsupported");
  }

  // Set/reset coils and edge contacts. Each edge gets its own memory, numbered in program order.
  json = fixture();
  json["networks"][0]["evaluate"] = Json::parse(R"([["READ","I0"],["RISE"],["SET","Q0"]])");
  json["networks"][0]["instructionSourceNodeIds"] = Json::array({2, 2, 3});
  json["networks"].push_back(Json::parse(R"({"sourceNodeId":4,"evaluate":[["READ","I1"],["FALL"],["READ","I1"],["RISE"],["OR"],["RESET","Q0"]],
    "instructionSourceNodeIds":[5,5,6,6,4,7]})"));
  loaded = accept(json, "set, reset, and edges");
  const auto& first = loaded.program.networks[0].evaluate;
  const auto& second = loaded.program.networks[1].evaluate;
  check(first[1].opcode == Opcode::rise && first[1].operand == 0 && first[2].opcode == Opcode::set && first[2].operand == 2, "rise and set resolve");
  check(second[1].opcode == Opcode::fall && second[1].operand == 1 && second[3].operand == 2 && second[5].opcode == Opcode::reset, "edge memories number in order");
  for (const Json tuple : {Json::array({"SET"}), Json::array({"RESET", "missing"}), Json::array({"SET", true})})
    reject_change("invalid set or reset tuple", [&](Json& d) { d["networks"][0]["evaluate"].back() = tuple; });
  reject_change("edge with an operand", [](Json& d) { d["networks"][0]["evaluate"].insert(d["networks"][0]["evaluate"].begin() + 1, Json::array({"RISE", 0}));
    d["networks"][0]["instructionSourceNodeIds"].push_back(1); });
  reject_change("lowercase edge", [](Json& d) { d["networks"][0]["evaluate"].insert(d["networks"][0]["evaluate"].begin() + 1, Json::array({"rise"}));
    d["networks"][0]["instructionSourceNodeIds"].push_back(1); });
  json["networks"].push_back(Json::parse(R"({"sourceNodeId":8,"evaluate":[["READ","I0"],["WRITE","Q0"]],"instructionSourceNodeIds":[9,10]})"));
  const auto mixed = reject_text(json.dump(), "coil and set on one tag");
  check(mixed.error == LoadError::invalid_program && mixed.source_node_id == 10, "mixed writer reports the coil");

  // Maximum declaration/network limits with internal-only tags require no hardware.
  json = fixture(); json["tags"] = Json::array(); json["networks"] = Json::array(); json["hardware"] = Json::object();
  for (std::size_t i = 0; i < max_tags; ++i) {
    const std::string name = "M" + std::to_string(i);
    json["tags"].push_back({{"name", name}, {"type", "bool"}, {"role", "internal"}});
    json["networks"].push_back({{"sourceNodeId", i}, {"evaluate", Json::array({Json::array({"CONST", false}), Json::array({"WRITE", name})})},
      {"instructionSourceNodeIds", Json::array({i, i})}});
  }
  loaded = accept(json, "maximum tags and networks with internal bindings omitted");
  check(loaded.hardware[0].device == Device::none, "internal tag has no binding");
  auto extra = json; extra["tags"].push_back({{"name", "extra"}, {"type", "bool"}, {"role", "internal"}}); reject_text(extra.dump(), "too many tags");
  extra = json; extra["networks"].push_back(extra["networks"][0]); reject_text(extra.dump(), "too many networks");
  extra = json; extra["hardware"]["M0"] = {{"device", "digitalInput"}, {"port", "A"}}; reject_text(extra.dump(), "internal physical binding");
  extra = json; extra["networks"].erase(extra["networks"].begin()); reject_text(extra.dump(), "unwritten internal tag");

  json = fixture(); add_output(json, "Q1"); json["hardware"]["Q1"] = {{"device", "digitalOutput"}, {"port", "H"}};
  // The second network has two instructions, so this one gets the rest: CONST, NOTs, and WRITE.
  const auto fill = [&](std::size_t count) {
    auto& network = json["networks"][0]; network["evaluate"] = Json::array({Json::array({"CONST", false})}); network["instructionSourceNodeIds"] = Json::array({6});
    for (std::size_t i = 2; i < count; ++i) { network["evaluate"].push_back(Json::array({"NOT"})); network["instructionSourceNodeIds"].push_back(6); }
    network["evaluate"].push_back(Json::array({"WRITE", "Q0"})); network["instructionSourceNodeIds"].push_back(6);
  };
  fill(max_instructions - 2); accept(json, "maximum total instruction count");
  fill(max_instructions - 1); reject_text(json.dump(), "too many total instructions");

  for (Json port : {Json(0), Json(22), Json(1.5), Json("1"), Json(true), Json(nullptr)}) reject_change("invalid Smart Port", [&](Json& d) { d["hardware"]["Q0"]["port"] = port; });
  for (Json port : {Json("a"), Json("I"), Json("AA"), Json(1), Json(true)}) reject_change("invalid three-wire port", [&](Json& d) { d["hardware"]["I0"]["port"] = port; });
  reject_change("hardware array", [](Json& d) { d["hardware"] = Json::array(); });
  reject_change("missing binding", [](Json& d) { d["hardware"].erase("I0"); });
  reject_change("unknown hardware tag", [](Json& d) { d["hardware"]["missing"] = d["hardware"]["I0"]; });
  reject_change("input bound to motor", [](Json& d) { d["hardware"]["I0"] = d["hardware"]["Q0"]; });
  reject_change("output bound to input", [](Json& d) { d["hardware"]["Q0"] = d["hardware"]["I0"]; });
  reject_change("unknown device", [](Json& d) { d["hardware"]["Q0"]["device"] = "unknown"; });
  reject_change("duplicate input port", [](Json& d) { d["hardware"]["I1"]["port"] = "A"; });
  for (const std::string device : {"digitalOutput", "led", "threeWireMotor", "servo"}) {
    json = fixture();
    Json output = {{"device", device}, {"port", "H"}};
    if (device == "threeWireMotor") { output["velocityPct"] = 100; output["direction"] = "reverse"; }
    if (device == "servo") { output["onPositionPct"] = 100; output["offPositionPct"] = 0; }
    json["hardware"]["Q0"] = output;
    loaded = accept(json, "three-wire output " + device);
    check(loaded.hardware[2].port == 8, "normalize port H");
    if (device == "led") check(loaded.hardware[2].device == Device::led, "LED is distinct from digital output");
    if (device == "threeWireMotor") check(loaded.hardware[2].direction == Direction::reverse, "motor direction");
    if (device == "servo") check(loaded.hardware[2].on_position_pct == 100 && loaded.hardware[2].off_position_pct == 0, "servo endpoints");
    json["hardware"]["Q0"]["port"] = "A"; reject_text(json.dump(), "cross-device port conflict");
  }
  reject_change("duplicate Smart Port", [](Json& d) { add_output(d, "Q1"); d["hardware"]["Q1"] = d["hardware"]["Q0"]; });

  // Direction from a tag: { "tag": name } resolves to that tag's index.
  json = fixture(); json["hardware"]["Q0"]["direction"] = {{"tag", "I1"}};
  loaded = accept(json, "direction from a tag");
  check(loaded.hardware[2].direction_tag == 1, "direction tag resolves");
  check(loaded.hardware[0].direction_tag == no_tag && loaded.hardware[2].partner == no_tag, "no tag and no partner by default");
  reject_change("direction from its own tag", [](Json& d) { d["hardware"]["Q0"]["direction"] = {{"tag", "Q0"}}; });
  reject_change("undeclared direction tag", [](Json& d) { d["hardware"]["Q0"]["direction"] = {{"tag", "Nope"}}; });
  reject_change("direction tag extra field", [](Json& d) { d["hardware"]["Q0"]["direction"] = {{"tag", "I1"}, {"invert", true}}; });
  reject_change("direction tag not a name", [](Json& d) { d["hardware"]["Q0"]["direction"] = {{"tag", 1}}; });
  reject_change("direction tag in position mode", [](Json& d) {
    d["hardware"]["Q0"] = {{"device", "motor"}, {"port", 1}, {"mode", "position"}, {"targetPositionDeg", 90}, {"stopMode", "hold"},
      {"velocityPct", 50}, {"direction", {{"tag", "I1"}}}}; });

  // Stop mode from a tag: brake while ON, coast while OFF. Smart Motors in run mode only.
  json = fixture(); json["hardware"]["Q0"]["stopMode"] = {{"tag", "I1"}};
  loaded = accept(json, "stop mode from a tag");
  check(loaded.hardware[2].stop_tag == 1, "stop mode tag resolves");
  check(accept(fixture(), "fixed stop mode").hardware[2].stop_tag == no_tag, "no stop mode tag by default");
  reject_change("stop mode from its own tag", [](Json& d) { d["hardware"]["Q0"]["stopMode"] = {{"tag", "Q0"}}; });
  reject_change("undeclared stop mode tag", [](Json& d) { d["hardware"]["Q0"]["stopMode"] = {{"tag", "Nope"}}; });
  reject_change("stop mode tag extra field", [](Json& d) { d["hardware"]["Q0"]["stopMode"] = {{"tag", "I1"}, {"hold", true}}; });
  reject_change("stop mode tag in position mode", [](Json& d) {
    d["hardware"]["Q0"] = {{"device", "motor"}, {"port", 1}, {"mode", "position"}, {"targetPositionDeg", 90}, {"stopMode", {{"tag", "I1"}}},
      {"velocityPct", 50}}; });
  reject_change("stop mode tag on an MC29", [](Json& d) {
    d["hardware"]["Q0"] = {{"device", "threeWireMotor"}, {"port", "H"}, {"velocityPct", 50}, {"direction", "forward"}, {"stopMode", {{"tag", "I1"}}}}; });

  // A forward/reverse pair may share a port; anything else on a shared port is rejected.
  const auto pair = [](Json& d, Json second) { add_output(d, "Q1"); d["hardware"]["Q1"] = std::move(second); };
  auto reversed = fixture()["hardware"]["Q0"]; reversed["direction"] = "reverse"; reversed["velocityPct"] = 25;
  json = fixture(); pair(json, reversed);
  loaded = accept(json, "Smart Motor forward/reverse pair");
  check(loaded.hardware[2].partner == 3 && loaded.hardware[3].partner == 2, "pair partners name each other");
  json = fixture(); json["hardware"]["Q0"] = {{"device", "threeWireMotor"}, {"port", "H"}, {"velocityPct", 50}, {"direction", "forward"}};
  pair(json, {{"device", "threeWireMotor"}, {"port", "H"}, {"velocityPct", 70}, {"direction", "reverse"}});
  accept(json, "MC29 forward/reverse pair");
  reject_change("pair with the same direction", [&](Json& d) { auto same = reversed; same["direction"] = "forward"; pair(d, same); });
  reject_change("pair with different stop modes", [&](Json& d) { auto other = reversed; other["stopMode"] = "brake"; pair(d, other); });
  {
    json = fixture(); auto other = reversed; other["stopMode"] = {{"tag", "I0"}}; json["hardware"]["Q0"]["stopMode"] = {{"tag", "I0"}}; pair(json, other);
    accept(json, "pair sharing a stop mode tag");
  }
  reject_change("pair with one stop mode tag", [&](Json& d) { auto other = reversed; other["stopMode"] = {{"tag", "I0"}}; pair(d, other); });
  reject_change("pair with a direction tag", [&](Json& d) { auto other = reversed; other["direction"] = {{"tag", "I0"}}; pair(d, other); });
  reject_change("pair with a position move", [&](Json& d) {
    pair(d, {{"device", "motor"}, {"port", 1}, {"mode", "position"}, {"targetPositionDeg", 90}, {"stopMode", "coast"}, {"velocityPct", 50}}); });
  reject_change("three tags on one port", [&](Json& d) { pair(d, reversed); add_output(d, "Q2"); d["hardware"]["Q2"] = reversed; });
  {
    const std::string marker = feature_marker;
    check(marker == "VEXPLC_FEATURES DIRECTION_TAG MOTOR_PAIR STOP_TAG INT_TAG TIMER_COUNTER NUMBER_TAG ANALOG_INPUT MOTOR_FEEDBACK MOTOR_ZERO SMART_SENSOR;",
      "feature marker lists direction tags, motor pairs, stop tags, integer tags, timers and counters, and number settings from tags");
  }
  for (Json velocity : {Json(-1), Json(101), Json("50"), Json(true), Json(nullptr)}) reject_change("bad velocity", [&](Json& d) { d["hardware"]["Q0"]["velocityPct"] = velocity; });
  for (const char* stop : {"coast", "brake", "hold"}) { json = fixture(); json["hardware"]["Q0"]["stopMode"] = stop; accept(json, "stop mode"); }
  reject_change("unknown stop", [](Json& d) { d["hardware"]["Q0"]["stopMode"] = "stop"; });
  reject_change("unknown direction", [](Json& d) { d["hardware"]["Q0"]["direction"] = "left"; });
  reject_change("unknown mode", [](Json& d) { d["hardware"]["Q0"]["mode"] = "relative"; });
  json = fixture(); json["hardware"]["Q0"].erase("direction"); json["hardware"]["Q0"]["mode"] = "position"; json["hardware"]["Q0"]["targetPositionDeg"] = -360.5;
  loaded = accept(json, "position motor");
  check(loaded.hardware[2].mode == MotorMode::position && loaded.hardware[2].target_position_deg == -360.5, "position settings retained");
  auto missing_target = json; missing_target["hardware"]["Q0"].erase("targetPositionDeg"); reject_text(missing_target.dump(), "missing position target");
  json["hardware"]["Q0"]["direction"] = "forward"; reject_text(json.dump(), "inactive mode field");
  for (Json position : {Json(-1), Json(101), Json("50"), Json(true), Json(nullptr)}) {
    json = fixture(); json["hardware"]["Q0"] = {{"device", "servo"}, {"port", "H"}, {"onPositionPct", position}, {"offPositionPct", 0}};
    reject_text(json.dump(), "invalid servo position");
  }

  // Integer tags: a counter that starts at -3, compared with a fixed number, and a MOVE into it.
  const auto counting = [] {
    auto d = fixture();
    d["tags"].push_back({{"name", "Count"}, {"type", "int"}, {"role", "internal"}, {"initial", -3}});
    d["networks"].push_back({{"sourceNodeId", 7}, {"evaluate", Json::parse(R"([["CONST",true],["MOVE",2147483647,"Count"]])")},
      {"instructionSourceNodeIds", {7, 8}}});
    d["networks"][0]["evaluate"][3] = Json::array({"GE", "Count", -2147483648LL});
    return d;
  };
  loaded = accept(counting(), "integer tag, compare, and MOVE");
  check(loaded.program.types[3] == TagType::integer && loaded.program.types[0] == TagType::boolean, "tag types resolve");
  check(loaded.program.initial[3] == -3 && loaded.program.initial[2] == 0, "start values resolve");
  const auto& compare = loaded.program.networks[0].evaluate[3];
  check(compare.opcode == Opcode::greater_equal && compare.left.tag == 3 && compare.right.tag == no_tag && compare.right.number == -2147483647 - 1,
    "compare operands resolve");
  const auto& move = loaded.program.networks[1].evaluate[1];
  check(move.opcode == Opcode::move && move.operand == 3 && move.left.number == 2147483647 && move.source_node_id == 8, "MOVE resolves");
  {
    Interpreter interpreter;
    check(static_cast<bool>(load_program_into(interpreter, counting().dump(), loaded)) && interpreter.integers()[3] == -3, "loaded integer starts at its start value");
  }
  json = counting(); json["tags"][3].erase("initial");
  check(accept(json, "integer without a start value").program.initial[3] == 0, "integer starts at 0 by default");
  json = counting(); json["tags"][3]["initial"] = 4.0;
  check(accept(json, "integral start value").program.initial[3] == 4, "integral JSON number start value");
  const auto reject_counting = [&](const std::string& label, const std::function<void(Json&)>& change) {
    auto d = counting(); change(d);
    LoadedProgram ignored;
    check(!static_cast<bool>(load_program(d.dump(), ignored)), label + " is rejected");
    ++cases;
  };
  reject_counting("unknown tag type", [](Json& d) { d["tags"][3]["type"] = "real"; });
  reject_counting("integer input", [](Json& d) { d["tags"][3]["role"] = "input"; d["hardware"]["Count"] = {{"device", "digitalInput"}, {"port", "C"}}; });
  reject_counting("integer output", [](Json& d) { d["tags"][3]["role"] = "output"; d["hardware"]["Count"] = {{"device", "led"}, {"port", "C"}}; });
  reject_counting("start value above the range", [](Json& d) { d["tags"][3]["initial"] = 2147483648LL; });
  reject_counting("start value below the range", [](Json& d) { d["tags"][3]["initial"] = -2147483649LL; });
  reject_counting("fractional start value", [](Json& d) { d["tags"][3]["initial"] = 1.5; });
  reject_counting("Boolean start value for an integer", [](Json& d) { d["tags"][3]["initial"] = false; });
  reject_counting("start value as text", [](Json& d) { d["tags"][3]["initial"] = "1"; });
  reject_counting("compare with one value", [](Json& d) { d["networks"][0]["evaluate"][3] = Json::array({"GE", "Count"}); });
  reject_counting("compare with an undeclared tag", [](Json& d) { d["networks"][0]["evaluate"][3] = Json::array({"GE", "Nope", 1}); });
  reject_counting("compare with a Boolean tag", [](Json& d) { d["networks"][0]["evaluate"][3] = Json::array({"GE", "I1", 1}); });
  reject_counting("compare with a number out of range", [](Json& d) { d["networks"][0]["evaluate"][3] = Json::array({"GE", "Count", 2147483648LL}); });
  reject_counting("compare with a Boolean", [](Json& d) { d["networks"][0]["evaluate"][3] = Json::array({"GE", "Count", true}); });
  reject_counting("MOVE to a Boolean tag", [](Json& d) { d["networks"][1]["evaluate"][1] = Json::array({"MOVE", 1, "Q0"}); });
  reject_counting("MOVE to an undeclared tag", [](Json& d) { d["networks"][1]["evaluate"][1] = Json::array({"MOVE", 1, "Nope"}); });
  reject_counting("MOVE to a number", [](Json& d) { d["networks"][1]["evaluate"][1] = Json::array({"MOVE", 1, 2}); });
  reject_counting("MOVE with no value", [](Json& d) { d["networks"][1]["evaluate"][1] = Json::array({"MOVE", "Count"}); });
  // Math: two values and a destination, typed as MOVE's are.
  {
    auto d = counting(); d["networks"][1]["evaluate"][1] = Json::array({"DIV", "Count", -7, "Count"});
    const auto divided = accept(d, "DIV");
    const auto& math = divided.program.networks[1].evaluate[1];
    check(math.opcode == Opcode::divide && math.operand == 3 && math.left.tag == 3 && math.right.number == -7 && math.source_node_id == 8, "DIV resolves");
    const std::pair<const char*, Opcode> ops[] = {{"ADD", Opcode::add}, {"SUB", Opcode::subtract}, {"MUL", Opcode::multiply}, {"MOD", Opcode::modulo}};
    for (const auto& [name, op] : ops) {
      d = counting(); d["networks"][1]["evaluate"][1] = Json::array({name, 1, 2, "Count"});
      check(accept(d, name).program.networks[1].evaluate[1].opcode == op, std::string(name) + " resolves");
    }
    d = counting(); d["networks"][1]["evaluate"][1] = Json::array({"ABS", "Count", "Count"});
    const auto absolute = accept(d, "ABS");
    const auto& abs = absolute.program.networks[1].evaluate[1];
    check(abs.opcode == Opcode::absolute && abs.operand == 3 && abs.left.tag == 3, "ABS resolves");
    d = counting(); d["networks"][1]["evaluate"][1] = Json::array({"LIMIT", "Count", -5, 5, "Count"});
    const auto limited = accept(d, "LIMIT");
    const auto& limit = limited.program.networks[1].evaluate[1];
    check(limit.opcode == Opcode::limit && limit.operand == 3 && limit.left.tag == 3 && limit.right.number == -5 && limit.more[0].number == 5 &&
      limit.more[1].tag == no_tag && limit.more[2].number == 0, "LIMIT resolves");
    d = counting(); d["networks"][1]["evaluate"][1] = Json::array({"SCALE", "Count", 0, 100, -100, "Count", "Count"});
    const auto scaling = accept(d, "SCALE");
    const auto& scale = scaling.program.networks[1].evaluate[1];
    check(scale.opcode == Opcode::scale && scale.operand == 3 && scale.left.tag == 3 && scale.right.number == 0 && scale.more[0].number == 100 &&
      scale.more[1].number == -100 && scale.more[2].tag == 3, "SCALE resolves");
  }
  reject_counting("LIMIT with two values", [](Json& d) { d["networks"][1]["evaluate"][1] = Json::array({"LIMIT", 1, 2, "Count"}); });
  reject_counting("LIMIT with four values", [](Json& d) { d["networks"][1]["evaluate"][1] = Json::array({"LIMIT", 1, 2, 3, 4, "Count"}); });
  reject_counting("SCALE with three values", [](Json& d) { d["networks"][1]["evaluate"][1] = Json::array({"SCALE", 1, 2, 3, "Count"}); });
  reject_counting("SCALE to a Boolean tag", [](Json& d) { d["networks"][1]["evaluate"][1] = Json::array({"SCALE", 1, 2, 3, 4, 5, "Q0"}); });
  reject_counting("SCALE from a Boolean tag", [](Json& d) { d["networks"][1]["evaluate"][1] = Json::array({"SCALE", 1, 2, 3, "I1", 5, "Count"}); });
  reject_counting("LIMIT with a number out of range", [](Json& d) { d["networks"][1]["evaluate"][1] = Json::array({"LIMIT", 1, 2, 2147483648LL, "Count"}); });
  reject_counting("LIMIT without a destination", [](Json& d) { d["networks"][1]["evaluate"][1] = Json::array({"LIMIT", 1, 2, 3, 4}); });
  reject_counting("math to a Boolean tag", [](Json& d) { d["networks"][1]["evaluate"][1] = Json::array({"ADD", 1, 2, "Q0"}); });
  reject_counting("math to an undeclared tag", [](Json& d) { d["networks"][1]["evaluate"][1] = Json::array({"ADD", 1, 2, "Nope"}); });
  reject_counting("math with one value", [](Json& d) { d["networks"][1]["evaluate"][1] = Json::array({"ADD", 1, "Count"}); });
  reject_counting("math from a Boolean tag", [](Json& d) { d["networks"][1]["evaluate"][1] = Json::array({"SUB", 1, "I1", "Count"}); });
  reject_counting("math with a number out of range", [](Json& d) { d["networks"][1]["evaluate"][1] = Json::array({"MUL", 2147483648LL, 1, "Count"}); });
  reject_counting("ABS with two values", [](Json& d) { d["networks"][1]["evaluate"][1] = Json::array({"ABS", 1, 2, "Count"}); });
  reject_counting("ABS to a Boolean tag", [](Json& d) { d["networks"][1]["evaluate"][1] = Json::array({"ABS", -1, "Q0"}); });
  reject_counting("math with no stack value", [](Json& d) { d["networks"][1]["evaluate"] = Json::parse(R"([["MOD",1,2,"Count"]])"); d["networks"][1]["instructionSourceNodeIds"] = {8}; });
  reject_counting("READ of an integer tag", [](Json& d) { d["networks"][0]["evaluate"][3] = Json::array({"READ", "Count"}); });
  reject_counting("WRITE to an integer tag", [](Json& d) { d["networks"][1]["evaluate"][1] = Json::array({"WRITE", "Count"}); });
  reject_counting("direction from an integer tag", [](Json& d) { d["hardware"]["Q0"]["direction"] = {{"tag", "Count"}}; });
  reject_counting("stop mode from an integer tag", [](Json& d) { d["hardware"]["Q0"]["stopMode"] = {{"tag", "Count"}}; });

  // Analog sensors: an integer input read from a three-wire port, compared, and setting a motor's speed.
  const auto sensing = [&] {
    auto d = counting();
    d["tags"].push_back({{"name", "Level"}, {"type", "int"}, {"role", "input"}});
    d["networks"][0]["evaluate"][3] = Json::array({"GT", "Level", 50});
    d["hardware"]["Level"] = {{"device", "potentiometer"}, {"port", "C"}};
    d["hardware"]["Q0"]["velocityPct"] = {{"tag", "Level"}};
    return d;
  };
  loaded = accept(sensing(), "potentiometer input");
  check(loaded.program.tags[4] == Role::input && loaded.program.types[4] == TagType::integer && loaded.hardware[4].device == Device::potentiometer &&
    loaded.hardware[4].port == 3 && loaded.hardware[2].velocity_tag == 4, "analog input resolves");
  for (const auto& [name, device] : {std::pair{"lightSensor", Device::light_sensor}, std::pair{"lineTracker", Device::line_tracker}}) {
    json = sensing(); json["hardware"]["Level"]["device"] = name;
    check(accept(json, name).hardware[4].device == device, "analog sensor kind resolves");
  }
  const auto reject_sensing = [&](const std::string& label, const std::function<void(Json&)>& change) {
    auto d = sensing(); change(d);
    LoadedProgram ignored;
    check(!static_cast<bool>(load_program(d.dump(), ignored)), label + " is rejected");
    ++cases;
  };
  reject_sensing("integer input with a start value", [](Json& d) { d["tags"][4]["initial"] = 5; });
  reject_sensing("integer input on a digital input", [](Json& d) { d["hardware"]["Level"]["device"] = "digitalInput"; });
  reject_sensing("Boolean input on a potentiometer", [](Json& d) { d["hardware"]["I0"]["device"] = "potentiometer"; });
  reject_sensing("output on a light sensor", [](Json& d) { d["hardware"]["Q0"] = {{"device", "lightSensor"}, {"port", "H"}}; });
  reject_sensing("internal tag on a line tracker", [](Json& d) { d["hardware"]["Count"] = {{"device", "lineTracker"}, {"port", "D"}}; });
  reject_sensing("analog input without a binding", [](Json& d) { d["hardware"].erase("Level"); });
  reject_sensing("analog sensor with a setting", [](Json& d) { d["hardware"]["Level"]["velocityPct"] = 5; });
  reject_sensing("analog sensor on a Smart Port", [](Json& d) { d["hardware"]["Level"]["port"] = 3; });
  reject_sensing("analog sensor sharing a port", [](Json& d) { d["hardware"]["Level"]["port"] = "A"; });
  reject_sensing("unknown analog device", [](Json& d) { d["hardware"]["Level"]["device"] = "analogInput"; });
  reject_sensing("READ of an integer input", [](Json& d) { d["networks"][0]["evaluate"][3] = Json::array({"READ", "Level"}); });
  reject_sensing("MOVE into an integer input", [](Json& d) { d["networks"][1]["evaluate"][1] = Json::array({"MOVE", 1, "Level"}); });
  reject_sensing("integer output", [](Json& d) { d["tags"][4]["role"] = "output"; });

  // A Smart Motor's position and speed: integer inputs reading a Smart Port, driven (Q0 on port 1) or only read (port 7).
  const auto feeling = [&] {
    auto d = sensing();
    d["tags"].push_back({{"name", "Turned"}, {"type", "int"}, {"role", "input"}});
    d["tags"].push_back({{"name", "Spin"}, {"type", "int"}, {"role", "input"}});
    d["tags"].push_back({{"name", "Knob"}, {"type", "int"}, {"role", "input"}});
    d["networks"][0]["evaluate"][3] = Json::array({"GT", "Turned", 360});
    d["hardware"]["Turned"] = {{"device", "motorPosition"}, {"port", 1}};
    d["hardware"]["Spin"] = {{"device", "motorSpeed"}, {"port", 1}};
    d["hardware"]["Knob"] = {{"device", "motorPosition"}, {"port", 7}};
    return d;
  };
  loaded = accept(feeling(), "motor position and speed");
  check(loaded.hardware[5].device == Device::motor_position && loaded.hardware[5].port == 1 && loaded.hardware[6].device == Device::motor_speed &&
    loaded.hardware[6].port == 1 && loaded.hardware[7].device == Device::motor_position && loaded.hardware[7].port == 7 &&
    loaded.hardware[2].partner == no_tag, "position and speed share the motor's port, and read one nothing drives");
  json = feeling(); json["hardware"]["Spin"]["port"] = 7; json["hardware"]["Knob"]["device"] = "motorPosition";
  accept(json, "two readers of a port nothing drives");
  const auto reject_feeling = [&](const std::string& label, const std::function<void(Json&)>& change) {
    auto d = feeling(); change(d);
    LoadedProgram ignored;
    check(!static_cast<bool>(load_program(d.dump(), ignored)), label + " is rejected");
    ++cases;
  };
  reject_feeling("motor position on a three-wire port", [](Json& d) { d["hardware"]["Turned"]["port"] = "A"; });
  reject_feeling("motor speed on Smart Port 0", [](Json& d) { d["hardware"]["Spin"]["port"] = 0; });
  reject_feeling("motor speed on Smart Port 22", [](Json& d) { d["hardware"]["Spin"]["port"] = 22; });
  reject_feeling("motor position with a setting", [](Json& d) { d["hardware"]["Turned"]["velocityPct"] = 5; });
  reject_feeling("Boolean input on a motor position", [](Json& d) { d["hardware"]["I0"] = {{"device", "motorPosition"}, {"port", 2}}; });
  reject_feeling("output on a motor speed", [](Json& d) { d["hardware"]["Q0"] = {{"device", "motorSpeed"}, {"port", 2}}; });
  reject_feeling("MOVE into a motor position", [](Json& d) { d["networks"][1]["evaluate"][1] = Json::array({"MOVE", 1, "Turned"}); });

  // A Boolean output that zeroes a Smart Motor's position, on the driven motor's port or one nothing drives.
  const auto zeroing = [&] {
    auto d = feeling();
    d["tags"].push_back({{"name", "Home"}, {"type", "bool"}, {"role", "output"}});
    d["networks"].push_back(Json::parse(R"({"sourceNodeId":90,"evaluate":[["READ","I1"],["WRITE","Home"]],"instructionSourceNodeIds":[91,92]})"));
    d["hardware"]["Home"] = {{"device", "motorZero"}, {"port", 1}};
    return d;
  };
  loaded = accept(zeroing(), "motor zero");
  check(loaded.hardware[8].device == Device::motor_zero && loaded.hardware[8].port == 1 && loaded.hardware[2].partner == no_tag,
    "a zero shares the motor's port with its readings");
  json = zeroing(); json["hardware"]["Home"]["port"] = 7;
  accept(json, "a zero on a port that is only read");
  const auto reject_zeroing = [&](const std::string& label, const std::function<void(Json&)>& change) {
    auto d = zeroing(); change(d);
    LoadedProgram ignored;
    check(!static_cast<bool>(load_program(d.dump(), ignored)), label + " is rejected");
    ++cases;
  };
  reject_zeroing("motor zero on a three-wire port", [](Json& d) { d["hardware"]["Home"]["port"] = "A"; });
  reject_zeroing("motor zero past Smart Port 21", [](Json& d) { d["hardware"]["Home"]["port"] = 22; });
  reject_zeroing("motor zero with a setting", [](Json& d) { d["hardware"]["Home"]["stopMode"] = "hold"; });
  reject_zeroing("Boolean input on a motor zero", [](Json& d) { d["hardware"]["I1"] = {{"device", "motorZero"}, {"port", 2}}; });
  reject_zeroing("integer input on a motor zero", [](Json& d) { d["hardware"]["Turned"]["device"] = "motorZero"; });

  // Smart Port sensors: a Distance Sensor on port 9, an Optical Sensor's brightness and hue on port 10, lit from I0,
  // and a Rotation Sensor's angle and position on port 11.
  const auto seeing = [&] {
    auto d = zeroing();
    for (const char* name : {"Far", "Bright", "Hue", "Angle", "Turns"}) d["tags"].push_back({{"name", name}, {"type", "int"}, {"role", "input"}});
    d["hardware"]["Far"] = {{"device", "distance"}, {"port", 9}};
    d["hardware"]["Bright"] = {{"device", "opticalBrightness"}, {"port", 10}, {"light", {{"tag", "I0"}}}};
    d["hardware"]["Hue"] = {{"device", "opticalHue"}, {"port", 10}, {"light", {{"tag", "I0"}}}};
    d["hardware"]["Angle"] = {{"device", "rotationAngle"}, {"port", 11}};
    d["hardware"]["Turns"] = {{"device", "rotationPosition"}, {"port", 11}};
    return d;
  };
  loaded = accept(seeing(), "Smart Port sensors");
  check(loaded.hardware[9].device == Device::distance && loaded.hardware[9].port == 9 &&
    loaded.hardware[10].device == Device::optical_brightness && loaded.hardware[10].light_tag == 0 &&
    loaded.hardware[11].device == Device::optical_hue && loaded.hardware[11].port == 10 && loaded.hardware[11].light_tag == 0 &&
    loaded.hardware[12].device == Device::rotation_angle && loaded.hardware[13].device == Device::rotation_position &&
    loaded.hardware[13].port == 11, "sensor readings resolve, and two readings share each sensor's port");
  json = seeing(); json["hardware"]["Bright"]["light"] = "on"; json["hardware"]["Hue"]["light"] = "on";
  loaded = accept(json, "an Optical light that is always on");
  check(loaded.hardware[10].light && loaded.hardware[11].light && loaded.hardware[10].light_tag == no_tag, "a fixed light resolves");
  json = seeing(); json["hardware"]["Bright"]["light"] = "off"; json["hardware"].erase("Hue"); json["hardware"]["Hue"] = {{"device", "distance"}, {"port", 9}};
  loaded = accept(json, "an Optical light that is off, and two readings of a Distance Sensor");
  check(!loaded.hardware[10].light && loaded.hardware[10].light_tag == no_tag, "an unlit light resolves");
  const auto reject_seeing = [&](const std::string& label, const std::function<void(Json&)>& change) {
    auto d = seeing(); change(d);
    LoadedProgram ignored;
    check(!static_cast<bool>(load_program(d.dump(), ignored)), label + " is rejected");
    ++cases;
  };
  reject_seeing("distance on a three-wire port", [](Json& d) { d["hardware"]["Far"]["port"] = "A"; });
  reject_seeing("distance past Smart Port 21", [](Json& d) { d["hardware"]["Far"]["port"] = 22; });
  reject_seeing("distance with a setting", [](Json& d) { d["hardware"]["Far"]["light"] = "on"; });
  reject_seeing("rotation with a setting", [](Json& d) { d["hardware"]["Angle"]["velocityPct"] = 5; });
  reject_seeing("optical without a light", [](Json& d) { d["hardware"]["Bright"].erase("light"); });
  reject_seeing("unknown light setting", [](Json& d) { d["hardware"]["Bright"]["light"] = "dim"; });
  reject_seeing("light as a Boolean", [](Json& d) { d["hardware"]["Bright"]["light"] = true; });
  reject_seeing("light from an undeclared tag", [](Json& d) { d["hardware"]["Bright"]["light"] = {{"tag", "Nobody"}}; });
  reject_seeing("light from an integer tag", [](Json& d) { d["hardware"]["Bright"]["light"] = {{"tag", "Count"}}; });
  reject_seeing("light tag with another field", [](Json& d) { d["hardware"]["Bright"]["light"]["port"] = 1; });
  reject_seeing("readings of one Optical Sensor with different lights", [](Json& d) { d["hardware"]["Hue"]["light"] = "on"; });
  reject_seeing("readings of one Optical Sensor with different light tags", [](Json& d) { d["hardware"]["Hue"]["light"] = {{"tag", "I1"}}; });
  reject_seeing("a sensor on a Smart Motor's port", [](Json& d) { d["hardware"]["Far"]["port"] = 1; });
  reject_seeing("a Smart Motor on a sensor's port", [](Json& d) { d["hardware"]["Q0"]["port"] = 11; });
  reject_seeing("a motor reading on a sensor's port", [](Json& d) { d["hardware"]["Knob"]["port"] = 9; });
  reject_seeing("a motor zero on a sensor's port", [](Json& d) { d["hardware"]["Home"]["port"] = 10; });
  reject_seeing("two kinds of sensor on one port", [](Json& d) { d["hardware"]["Angle"]["port"] = 10; });
  reject_seeing("Boolean input on a distance", [](Json& d) { d["hardware"]["I1"] = {{"device", "distance"}, {"port", 12}}; });
  reject_seeing("output on a rotation angle", [](Json& d) { d["hardware"]["Home"] = {{"device", "rotationAngle"}, {"port", 12}}; });
  reject_seeing("MOVE into a distance", [](Json& d) { d["networks"][1]["evaluate"][1] = Json::array({"MOVE", 1, "Far"}); });

  // Number settings from an integer tag: speed, target, and servo positions.
  json = counting(); json["hardware"]["Q0"]["velocityPct"] = {{"tag", "Count"}};
  loaded = accept(json, "speed from an integer tag");
  check(loaded.hardware[2].velocity_tag == 3 && loaded.hardware[1].velocity_tag == no_tag, "speed tag resolves");
  json = counting(); json["hardware"]["Q0"] = {{"device", "motor"}, {"port", 1}, {"mode", "position"},
    {"targetPositionDeg", {{"tag", "Count"}}}, {"stopMode", "hold"}, {"velocityPct", {{"tag", "Count"}}}};
  loaded = accept(json, "target from an integer tag");
  check(loaded.hardware[2].target_tag == 3 && loaded.hardware[2].velocity_tag == 3, "target tag resolves");
  json = counting(); json["hardware"]["Q0"] = {{"device", "servo"}, {"port", "H"}, {"onPositionPct", {{"tag", "Count"}}}, {"offPositionPct", 10}};
  loaded = accept(json, "servo position from an integer tag");
  check(loaded.hardware[2].on_position_tag == 3 && loaded.hardware[2].off_position_tag == no_tag && loaded.hardware[2].off_position_pct == 10,
    "servo position tag resolves");
  json = counting(); json["hardware"]["Q0"] = {{"device", "threeWireMotor"}, {"port", "H"}, {"velocityPct", {{"tag", "Count"}}}, {"direction", "reverse"}};
  check(accept(json, "3-wire speed from an integer tag").hardware[2].velocity_tag == 3, "3-wire speed tag resolves");
  reject_counting("speed from a Boolean tag", [](Json& d) { d["hardware"]["Q0"]["velocityPct"] = {{"tag", "I1"}}; });
  reject_counting("speed from an undeclared tag", [](Json& d) { d["hardware"]["Q0"]["velocityPct"] = {{"tag", "Nope"}}; });
  reject_counting("speed tag with an extra field", [](Json& d) { d["hardware"]["Q0"]["velocityPct"] = {{"tag", "Count"}, {"scale", 2}}; });
  reject_counting("speed tag not a name", [](Json& d) { d["hardware"]["Q0"]["velocityPct"] = {{"tag", 3}}; });
  reject_counting("servo position from a Boolean tag", [](Json& d) {
    d["hardware"]["Q0"] = {{"device", "servo"}, {"port", "H"}, {"onPositionPct", 0}, {"offPositionPct", {{"tag", "Q0"}}}}; });
  {
    auto d = counting();
    d["tags"].push_back({{"name", "Wait"}, {"type", "timer"}, {"role", "internal"}});
    d["networks"].push_back({{"sourceNodeId", 20}, {"evaluate", Json::parse(R"([["READ","I0"],["TON","Wait",100]])")}, {"instructionSourceNodeIds", {20, 21}}});
    d["hardware"]["Q0"]["velocityPct"] = {{"tag", "Wait"}};
    LoadedProgram ignored;
    check(!static_cast<bool>(load_program(d.dump(), ignored)), "speed from a timer tag is rejected"); ++cases;
  }

  // Timers and counters: a timer run by TON from I0 and reset by I1, its done bit read, and a counter whose
  // preset comes from an integer tag, its value compared.
  const auto timing = [] {
    auto d = fixture();
    d["tags"].push_back({{"name", "Delay"}, {"type", "timer"}, {"role", "internal"}});
    d["tags"].push_back({{"name", "Parts"}, {"type", "counter"}, {"role", "internal"}});
    d["tags"].push_back({{"name", "Limit"}, {"type", "int"}, {"role", "internal"}, {"initial", 5}});
    d["networks"].push_back({{"sourceNodeId", 7}, {"evaluate", Json::parse(R"([["READ","I0"],["TON","Delay",1500]])")}, {"instructionSourceNodeIds", {7, 8}}});
    d["networks"].push_back({{"sourceNodeId", 9}, {"evaluate", Json::parse(R"([["READ","I1"],["RES","Delay"]])")}, {"instructionSourceNodeIds", {9, 10}}});
    d["networks"].push_back({{"sourceNodeId", 11}, {"evaluate", Json::parse(R"([["READ","Delay"],["CTU","Parts","Limit"]])")}, {"instructionSourceNodeIds", {11, 12}}});
    d["networks"][0]["evaluate"][3] = Json::array({"GE", "Parts", "Delay"});
    return d;
  };
  loaded = accept(timing(), "timer, counter, and RES");
  check(loaded.program.types[3] == TagType::timer && loaded.program.types[4] == TagType::counter, "timer and counter types resolve");
  const auto& ton = loaded.program.networks[1].evaluate[1];
  check(ton.opcode == Opcode::on_delay && ton.operand == 3 && ton.left.number == 1500 && ton.source_node_id == 8, "TON resolves");
  const auto& res = loaded.program.networks[2].evaluate[1];
  check(res.opcode == Opcode::reset_block && res.operand == 3 && res.source_node_id == 10, "RES resolves");
  const auto& ctu = loaded.program.networks[3].evaluate[1];
  check(ctu.opcode == Opcode::count_up && ctu.operand == 4 && ctu.left.tag == 5, "CTU resolves, with a preset from a tag");
  for (const char* opcode : {"TOF", "TP"}) {
    json = timing(); json["networks"][1]["evaluate"][1][0] = opcode; accept(json, opcode);
  }
  json = timing(); json["networks"][3]["evaluate"][1][0] = "CTD"; accept(json, "CTD");
  json = timing(); json["networks"].push_back({{"sourceNodeId", 13}, {"evaluate", Json::parse(R"([["READ","I1"],["MOVE","Limit","Parts"]])")},
    {"instructionSourceNodeIds", {13, 14}}});
  loaded = accept(json, "MOVE into a counter");
  check(loaded.program.networks[4].evaluate[1].opcode == Opcode::move && loaded.program.networks[4].evaluate[1].operand == 4, "MOVE into a counter resolves");
  const auto reject_timing = [&](const std::string& label, const std::function<void(Json&)>& change) {
    auto d = timing(); change(d);
    LoadedProgram ignored;
    check(!static_cast<bool>(load_program(d.dump(), ignored)), label + " is rejected");
    ++cases;
  };
  reject_timing("timer input tag", [](Json& d) { d["tags"][3]["role"] = "input"; d["hardware"]["Delay"] = {{"device", "digitalInput"}, {"port", "C"}}; });
  reject_timing("counter output tag", [](Json& d) { d["tags"][4]["role"] = "output"; d["hardware"]["Parts"] = {{"device", "led"}, {"port", "C"}}; });
  reject_timing("timer with a start value", [](Json& d) { d["tags"][3]["initial"] = 0; });
  reject_timing("TON with no preset", [](Json& d) { d["networks"][1]["evaluate"][1] = Json::array({"TON", "Delay"}); });
  reject_timing("TON on an undeclared tag", [](Json& d) { d["networks"][1]["evaluate"][1] = Json::array({"TON", "Nope", 1}); });
  reject_timing("TON with a Boolean preset", [](Json& d) { d["networks"][1]["evaluate"][1] = Json::array({"TON", "Delay", true}); });
  reject_timing("TON with a preset out of range", [](Json& d) { d["networks"][1]["evaluate"][1] = Json::array({"TON", "Delay", 2147483648LL}); });
  reject_timing("TON with a Boolean tag preset", [](Json& d) { d["networks"][1]["evaluate"][1] = Json::array({"TON", "Delay", "I0"}); });
  reject_timing("MOVE into a timer", [](Json& d) { d["networks"][2]["evaluate"][1] = Json::array({"MOVE", 1, "Delay"}); });
  reject_timing("TON on a counter", [](Json& d) { d["networks"][1]["evaluate"][1] = Json::array({"TON", "Parts", 1}); });
  reject_timing("a second timer instruction", [](Json& d) { d["networks"][2]["evaluate"][1] = Json::array({"TP", "Delay", 1}); });
  reject_timing("RES with a preset", [](Json& d) { d["networks"][2]["evaluate"][1] = Json::array({"RES", "Delay", 1}); });
  reject_timing("RES on a Boolean tag", [](Json& d) { d["networks"][2]["evaluate"][1] = Json::array({"RES", "I0"}); });
  reject_timing("direction from a timer", [](Json& d) { d["hardware"]["Q0"]["direction"] = {{"tag", "Delay"}}; });
  reject_timing("stop mode from a counter", [](Json& d) { d["hardware"]["Q0"]["stopMode"] = {{"tag", "Parts"}}; });

  // Only the ladder editor's ordered format (version 2) is supported.
  json = fixture(); json["version"] = 1;
  check(reject_text(json.dump(), "version 1").error == LoadError::unsupported_version, "version 1 is no longer supported");
  std::cout << "Loader checks passed (" << cases << " accepted/rejected fixtures), including parsed latch and safe reload\n";
}
