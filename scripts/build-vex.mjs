import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const project = fileURLToPath(new URL('../vex/', import.meta.url));
if (!existsSync(path.join(project, 'makefile'))) {
  console.error('VEX project is not configured yet. Follow vex/README.md to initialize the official V5 C++ project.');
  process.exit(1);
}
const sdk = process.env.VEX_SDK_PATH;
const tools = process.env.VEX_TOOLCHAIN_PATH;
if (!sdk || !tools || !existsSync(sdk) || !existsSync(tools)) {
  console.error('Set VEX_SDK_PATH and VEX_TOOLCHAIN_PATH to your installed official SDK/toolchain directories. See vex/README.md.');
  process.exit(1);
}
const result = spawnSync(process.env.MAKE_BIN || 'make', [
  `P=${project}`, `T=${tools}`, `OS=${process.platform === 'win32' ? 'Windows_NT' : process.platform === 'darwin' ? 'Darwin' : 'Linux'}`,
  `SDK=${sdk}`,
], { cwd: project, stdio: 'inherit', shell: false });
if (result.error) console.error(`Unable to run make: ${result.error.message}`);
process.exit(result.status ?? 1);
