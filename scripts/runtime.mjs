import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const cmake = process.env.CMAKE_BIN || 'cmake';
const ctest = process.env.CTEST_BIN || 'ctest';
function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', shell: false });
  if (result.error) {
    console.error(`Cannot run ${command}. Install CMake and a C++ compiler; see runtime/README.md.`);
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
}
const mode = process.argv[2];
if (!['build', 'test'].includes(mode)) {
  console.error('Usage: node scripts/runtime.mjs build|test');
  process.exit(1);
}
const build = path.join(root, 'build/runtime');
run(cmake, ['-S', path.join(root, 'runtime'), '-B', build, '-DCMAKE_BUILD_TYPE=Debug']);
// Visual Studio and Xcode choose the configuration here instead of above.
run(cmake, ['--build', build, '--config', 'Debug', '--parallel']);
if (mode === 'test') run(ctest, ['--test-dir', build, '-C', 'Debug', '--output-on-failure']);
