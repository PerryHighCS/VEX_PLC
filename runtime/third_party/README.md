# Vendored dependency

[nlohmann/json](https://github.com/nlohmann/json) by Niels Lohmann and contributors is pinned to **v3.12.0**, under the [MIT license](nlohmann/LICENSE.MIT). Both files are unmodified upstream copies:

| Local file | Upstream source | SHA-256 |
| --- | --- | --- |
| `nlohmann/json.hpp` | [v3.12.0 single header](https://raw.githubusercontent.com/nlohmann/json/v3.12.0/single_include/nlohmann/json.hpp) | `aaf127c04cb31c406e5b04a63f1ae89369fccde6d8fa7cdda1ed4f32dfc5de63` |
| `nlohmann/LICENSE.MIT` | [v3.12.0 license](https://raw.githubusercontent.com/nlohmann/json/v3.12.0/LICENSE.MIT) | `46a65cffd1ea955132d95a8dd921640714a8d6b537d2e4e482d31145ae95b603` |

The loader uses the library's [SAX interface](https://json.nlohmann.me/features/parsing/sax_interface/) for JSON syntax/UTF-8 parsing. Our bounded document builder rejects duplicate decoded keys and limits nesting, tokens, strings, and container sizes; our schema validator resolves the PLC program and validates hardware configuration. The interpreter has no JSON dependency during scans.

Vendoring makes native builds independent of network access. To update, replace both files from a reviewed upstream release, update the version and hashes here, and run native, contract, and browser download checks. Do not manually patch the generated single header.
