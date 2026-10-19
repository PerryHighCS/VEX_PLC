#pragma once
// The official V5 SDK ships libstdc++ 4.9.3: C++17 syntax is available,
// but its non-owning string view lives in the experimental namespace.
#if defined(PLC_VEX_LEGACY_STDLIB)
#include <experimental/string_view>
namespace plc { using StringView = std::experimental::string_view; }
#else
#include <string_view>
namespace plc { using StringView = std::string_view; }
#endif
