import { gzipSync } from 'node:zlib';
import type { Page } from '@playwright/test';

/** A slot binary with only the parts the page looks for, compressed as uploads are. */
function slotFile(program: string, project: string): Uint8Array {
  const capacity = 1_048_576, marker = Buffer.from('VEXPLC_PAYLOAD_V2');
  const bytes = Buffer.alloc(marker.length + 12 + capacity);
  marker.copy(bytes);
  [capacity, Buffer.byteLength(program), Buffer.byteLength(project)].forEach((size, i) => bytes.writeUInt32LE(size, marker.length + 4 * i));
  bytes.write(program + project, marker.length + 12);
  return gzipSync(bytes);
}

/**
 * Give the page a synthetic Brain on USB that answers the packets used to read a slot.
 * It stops at the file details until the returned function is called. It is not evidence of how a real Brain behaves.
 */
/** A Brain on direct USB. A silent one never answers, like the Brain's second (user) port. */
export async function fakeBrain(page: Page, project: string, silent = false): Promise<() => Promise<void>> {
  const program = JSON.stringify({ format: 'vex-plc', version: 2, name: 'Stored' });
  await page.addInitScript(([stored, silent]: [number[], boolean]) => {
    const file = Uint8Array.from(stored), base = 0x03800000;
    const released = new Promise<void>(release => { Object.assign(window, { releaseBrain: release }); });
    const u16 = (n: number) => [n & 255, n >> 8 & 255];
    const u32 = (n: number) => [...u16(n & 0xffff), ...u16(n >>> 16)];
    /** Header, command, length, extended command, ACK, data, and a big-endian CRC-16. */
    function frame(command: number, data: number[]) {
      const length = data.length + 4;
      const bytes = [0xaa, 0x55, 0x56, ...(length < 128 ? [length] : [0x80 | length >> 8, length & 255]), command, 0x76, ...data];
      let crc = 0;
      for (const byte of bytes) {
        crc ^= byte << 8;
        for (let bit = 0; bit < 8; ++bit) crc = (crc & 0x8000 ? crc << 1 ^ 0x1021 : crc << 1) & 0xffff;
      }
      return Uint8Array.from([...bytes, crc >> 8, crc & 255]);
    }
    async function answer(request: Uint8Array): Promise<number[]> {
      const at = request[6] & 0x80 ? 8 : 7; // The request's data follows its length.
      const view = new DataView(request.buffer, request.byteOffset + at);
      switch (request[5]) {
        case 0x22: return Array<number>(17).fill(0); // System status: no bootloader.
        case 0x19: await released; return [0, ...u32(file.length), ...u32(base), ...u32(0), 0x62, 0x69, 0x6e, 0, ...u32(0), 1, 0, 0, 0];
        case 0x11: return [...u16(4096), ...u32(file.length), ...u32(0)];
        case 0x14: {
          const address = view.getUint32(0, true), size = view.getUint16(4, true);
          const part = new Uint8Array(size);
          part.set(file.subarray(address - base, address - base + size));
          return [...u32(address), ...part];
        }
        case 0x12: return [];
        default: throw new Error(`Unexpected packet ${request[5]}`);
      }
    }
    const port = Object.assign(new EventTarget(), {
      readable: null as ReadableStream | null, writable: null as WritableStream | null,
      getInfo: () => ({ usbVendorId: 10376, usbProductId: 1281 }),
      async open() {
        let send!: ReadableStreamDefaultController<Uint8Array>;
        port.readable = new ReadableStream<Uint8Array>({ start: controller => { send = controller; } });
        port.writable = new WritableStream<Uint8Array>({ write: request => {
          if (!silent) void answer(request).then(data => send.enqueue(frame(request[5], data)));
        } });
      },
      async close() { port.readable = null; port.writable = null; },
    });
    Object.defineProperty(navigator, 'serial', { configurable: true,
      value: Object.assign(new EventTarget(), { requestPort: async () => port, getPorts: async () => [port] }) });
  }, [[...slotFile(program, project)], silent] as [number[], boolean]);
  return () => page.evaluate(() => (window as unknown as { releaseBrain: () => void }).releaseBrain());
}
