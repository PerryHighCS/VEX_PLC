import { limits, type Program } from '../ir/types';

/** Add validated hardware bindings to a compiled program, keeping it within the file limit. */
export function bindHardware(program: Omit<Program, 'hardware'>, hardware: Program['hardware']):
  { ok: true; program: Program } | { ok: false; message: string } {
  const bound = { ...program, hardware };
  // Match the pretty-printed download, including its final newline.
  if (new TextEncoder().encode(`${JSON.stringify(bound, null, 2)}\n`).length > limits.programBytes) {
    return { ok: false, message: 'The compiled program exceeds the 1 MiB file limit. Reduce the diagram size.' };
  }
  return { ok: true, program: bound };
}
