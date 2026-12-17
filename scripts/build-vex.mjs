import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const project = fileURLToPath(new URL('../vex/', import.meta.url));
if (!existsSync(path.join(project, 'makefile'))) {
  console.error('VEX project is not configured yet. Follow vex/README.md to initialize the official V5 C++ project.');
  process.exit(1);
}
const args = process.argv.slice(2);
const sd = args.includes('--sd');
const webTemplate = args.includes('--web-template');
if (args.some(arg => arg !== '--sd' && arg !== '--web-template') || (sd && webTemplate)) {
  console.error('Usage: npm run build:vex -- [--sd | --web-template]');
  process.exit(1);
}

const sdk = process.env.VEX_SDK_PATH;
const tools = process.env.VEX_TOOLCHAIN_PATH;
if (!sdk || !tools || !existsSync(sdk) || !existsSync(tools)) {
  console.error('Set VEX_SDK_PATH and VEX_TOOLCHAIN_PATH to your installed official SDK/toolchain directories. See vex/README.md.');
  process.exit(1);
}
const executable = name => `${name}${process.platform === 'win32' ? '.exe' : ''}`;
const required = [
  path.join(sdk, 'vexv5', 'include', 'v5.h'),
  path.join(sdk, 'vexv5', 'lscript.ld'),
  path.join(tools, 'clang', 'bin', executable('clang')),
  ...['ld', 'objcopy', 'size', 'ar'].map(name => path.join(tools, 'gcc', 'bin', executable(`arm-none-eabi-${name}`))),
];
const missing = required.filter(file => !existsSync(file));
if (missing.length) {
  console.error(`Incomplete VEX SDK/toolchain layout. Missing:\n${missing.join('\n')}\nSee vex/README.md.`);
  process.exit(1);
}
const bundledMake = path.join(tools, 'tools', 'bin', executable('make'));
const result = spawnSync(process.env.MAKE_BIN || (existsSync(bundledMake) ? bundledMake : 'make'), [
  'P=vex-plc', ...(sd ? ['PROGRAM_SOURCE=sd'] : []), `T=${sdk}`, `OS=${process.platform === 'win32' ? 'Windows_NT' : process.platform === 'darwin' ? 'Darwin' : 'Linux'}`,
], {
  cwd: project, stdio: 'inherit', shell: false,
  env: { ...process.env, PATH: [path.join(tools, 'clang', 'bin'), path.join(tools, 'gcc', 'bin'), process.env.PATH || ''].join(path.delimiter) },
});
if (result.error) console.error(`Unable to run make: ${result.error.message}`);
if (result.status === 0 && webTemplate) {
  const target = fileURLToPath(new URL('../web/public/vex/', import.meta.url));
  mkdirSync(target, { recursive: true });
  copyFileSync(path.join(project, 'build', 'vex-plc.bin'), path.join(target, 'plc-template.bin'));
}
process.exit(result.status ?? 1);
