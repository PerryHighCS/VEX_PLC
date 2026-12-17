const marker = new TextEncoder().encode('VEXPLC_PAYLOAD_V1');
const capacity = 1048576;

function findPayloadSlot(bytes: Uint8Array): number {
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let slot = -1;
  for (let i = 0; i <= bytes.length - marker.length; i++) {
    if (!marker.every((byte, index) => bytes[i + index] === byte)) continue;
    const offset = i + marker.length;
    if (offset + 8 + capacity > bytes.length ||
        header.getUint32(offset, true) !== capacity ||
        header.getUint32(offset + 4, true) > capacity) {
      continue;
    }
    if (slot !== -1) throw new Error('The VEX PLC package has multiple program slots.');
    slot = offset;
  }
  if (slot === -1) throw new Error('This binary has no VEX PLC program slot.');
  return slot;
}

export function extractV5Program(bytes: Uint8Array): string {
  const slot = findPayloadSlot(bytes);
  const size = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(slot + 4, true);
  const json = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(slot + 8, slot + 8 + size));
  const program = JSON.parse(json);
  if (program?.format !== 'vex-plc' || program.version !== 1 || typeof program.name !== 'string') {
    throw new Error('The slot does not contain a VEX PLC v1 program.');
  }
  return json;
}

export function packageV5(template: ArrayBuffer, json: string): ArrayBuffer {
  const slot = findPayloadSlot(new Uint8Array(template));
  const payload = new TextEncoder().encode(json);
  if (payload.length === 0 || payload.length > capacity) {
    throw new Error('The compiled program must fit within 1 MiB.');
  }
  const result = template.slice(0);
  new DataView(result).setUint32(slot + 4, payload.length, true);
  const output = new Uint8Array(result);
  output.fill(0, slot + 8, slot + 8 + capacity);
  output.set(payload, slot + 8);
  return result;
}
