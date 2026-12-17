#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# Some Docker VMs report a different owner for the shared folder, which Git rejects.
if ! git config --global --get-all safe.directory | grep -Fxq "$PWD"; then
  git config --global --add safe.directory "$PWD"
fi

# Docker creates volumes mounted inside the workspace as root.
sudo chown node:node node_modules build

npm ci
(cd web && npx playwright install --with-deps chromium)
