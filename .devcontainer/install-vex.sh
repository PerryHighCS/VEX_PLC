#!/usr/bin/env bash
# Download the official V5 SDK and Linux toolchain into this container's volume.
set -euo pipefail

base=https://content.vexrobotics.com/vexos/public
sdk=V5_20240802_15_00_00
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

fetch() { # URL, SHA-256, output file
  curl --fail --location --silent --show-error --output "$3" "$1"
  echo "$2  $3" | sha256sum --check --quiet
}

echo "Downloading the official VEX V5 SDK and toolchain (about 41 MB)..."
fetch "$base/V5/vscode/sdk/cpp/$sdk.zip" \
  51fc8695402dd39d5713d20bda5d23699e85913d595e47cd550112ec290730a2 "$work/sdk.zip"
fetch "$base/vscode/toolchain/linux/toolchain_linux64.zip" \
  751bca4e560d8930fbfc58a99f2aa7460a27e987bad4d08a07faedfc23469dc1 "$work/toolchain.zip"

unzip -q "$work/sdk.zip" -d "$work"
unzip -q "$work/toolchain.zip" -d "$work"
# The toolchain archive does not mark its programs executable.
chmod +x "$work"/toolchain_linux64/{clang,gcc,tools}/bin/*
"$work/toolchain_linux64/clang/bin/clang" --version

rm -rf "${VEX_SDK_PATH:?}" "${VEX_TOOLCHAIN_PATH:?}"
mv "$work/$sdk" "$VEX_SDK_PATH"
mv "$work/toolchain_linux64" "$VEX_TOOLCHAIN_PATH"
echo "Installed. Run: npm run build:vex"
