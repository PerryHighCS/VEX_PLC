# Development container

An optional Linux environment with Node 24, npm 12, CMake, a C++ compiler, and Playwright's Chromium. Working directly on the host remains supported; see the [project README](../README.md).

## Start

1. Install a Docker runtime, such as Docker Desktop or Colima, and the VS Code **Dev Containers** extension.
2. Open the repository in VS Code and run **Dev Containers: Reopen in Container**. The first start downloads the image, npm packages, and Chromium.
3. Run the usual commands, such as `npm test` and `npm run test:e2e`.

Linux `node_modules`, the native `build/` directory, browsers, and VEX tools live in Docker volumes, so they do not replace the host's copies. `web/dist` and `vex/build` are shared with the host.

## Claude Code and Codex

VS Code installs both extensions in the container. Using them is optional, and each needs its own sign-in the first time. Logins, settings, and history stay in Docker volumes on your computer and survive a container rebuild. The host's logins and history are not shared with the container.

To remove a saved login, sign out in the tool or delete its `vex-plc-claude-…` or `vex-plc-codex-…` volume.

## GitHub CLI

The container includes `gh` for pull requests and check results. Using it is optional. Sign in once:

```sh
gh auth login --hostname github.com --git-protocol https --web
```

The login is stored in plain text in the `vex-plc-gh-…` Docker volume and survives a container rebuild. Remove it with `gh auth logout`.

## Upload to a Brain

Run `npm run dev` in the container, then open <http://localhost:5173/VEX_PLC/> in Chrome or Edge **on the host**. Web Serial runs in that browser, so the container needs no USB access. Use a localhost address: browsers block Web Serial on plain HTTP network addresses.

VS Code forwards the port. If port 5173 is already in use on the host, stop the other server first. The `devcontainer` command-line tool does not forward ports by itself.

Run the VEX extension's Build/Download and `vexcom` on the host, where the USB serial port is available.

## Build the Brain application

The VEX SDK and toolchain are not part of the image or repository. Download them from VEX into the container's volume once:

```sh
bash .devcontainer/install-vex.sh
npm run build:vex
```

The script checks pinned SHA-256 values and installs SDK `V5_20240802_15_00_00` and the Linux x64 toolchain (Clang 8.0.0). `VEX_SDK_PATH` and `VEX_TOOLCHAIN_PATH` are already set.

VEX's extension also names a Linux arm64 toolchain, but its download returned 404 on 2026-12-17. On Apple silicon the x64 toolchain runs through emulation, which the Docker VM must support. Colima enables it through its default `binfmt` setting.

With these versions, the container build is byte-identical to the macOS arm64 build, so `npm run build:vex -- --web-template` can be run in either place.

## Checked

On 2026-12-17, with Colima on Apple silicon and the `@devcontainers/cli` 0.93.0: `npm test`, `npm run test:e2e`, `npm run build:vex`, and the development server inside the container. Not yet checked: VS Code's port forwarding and an upload to a physical Brain from the host browser, Docker Desktop, and Windows or Linux hosts.
