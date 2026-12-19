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
/**
 * A Brain on direct USB. A silent one never answers, like the Brain's second (user) port. It refuses uploads
 * unless acceptUploads is set; then it stores each uploaded file, as a Brain does.
 */
export async function fakeBrain(page: Page, project: string, silent = false,
  { acceptUploads = false, program = JSON.stringify({ format: 'vex-plc', version: 2, name: 'Stored', tags: [], networks: [], hardware: {} }),
    ini = '[program]\nversion     = "1"\nname        = "From the Brain"\nslot        = "2"\n' } = {}): Promise<() => Promise<void>> {
  await page.addInitScript(([stored, silent, acceptUploads, iniText]: [number[], boolean, boolean, string]) => {
    // Slot 3 holds the program, and its .ini names it, as a VEX upload leaves them.
    const ini = new TextEncoder().encode(iniText);
    const files: Record<string, { bytes: Uint8Array; base: number; time: number }> = {
      'slot_3.bin': { bytes: Uint8Array.from(stored), base: 0x03800000, time: 1 },
      'slot_3.ini': { bytes: ini, base: 0x03a00000, time: 1 },
    };
    // Another tool, such as VEXcode, writing slot 3 again: its program file gets a new time.
    Object.assign(window, { replaceSlotProgram: () => { files['slot_3.bin'] = { ...files['slot_3.bin'], time: files['slot_3.bin'].time + 1 }; } });
    let current = files['slot_3.bin'];
    // A file being uploaded: it replaces any file of that name when the transfer ends.
    let writing: { name: string; bytes: Uint8Array; base: number } | null = null;
    let clock = 1;
    Object.assign(window, {
      brainFile: (name: string) => files[name] && new TextDecoder('latin1').decode(files[name].bytes),
      brainBytes: (name: string) => files[name] && [...files[name].bytes],
    });
    const nameAt = (view: DataView, offset: number) => {
      const bytes = new Uint8Array(view.buffer, view.byteOffset + offset, 24);
      return new TextDecoder().decode(bytes.subarray(0, bytes.indexOf(0) < 0 ? 24 : bytes.indexOf(0)));
    };
    // holdBrain holds the next program reads again, after a release.
    let released!: Promise<void>;
    const hold = () => { released = new Promise<void>(release => { Object.assign(window, { releaseBrain: release }); }); };
    hold();
    Object.assign(window, { holdBrain: hold });
    const u16 = (n: number) => [n & 255, n >> 8 & 255];
    const u32 = (n: number) => [...u16(n & 0xffff), ...u16(n >>> 16)];
    /** Header, command, length, extended command, ACK, data, and a big-endian CRC-16. */
    /** ack is 0x76 for success; a fake Brain answers packets it does not know with a NACK. */
    function frame(command: number, data: number[], ack = 0x76) {
      const length = data.length + 4;
      const bytes = [0xaa, 0x55, 0x56, ...(length < 128 ? [length] : [0x80 | length >> 8, length & 255]), command, ack, ...data];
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
        case 0x16: return [...u16(Object.keys(files).length)]; // Directory file count.
        case 0x17: { // Directory entry: index, size, address, CRC, type, time, version, and a 32-byte name.
          const [name, file] = Object.entries(files)[view.getUint8(0)];
          const text = [...new TextEncoder().encode(name)];
          return [view.getUint8(0), ...u32(file.bytes.length), ...u32(file.base), ...u32(0), ...new TextEncoder().encode(name.slice(-3)), 0,
            ...u32(file.time), 1, 0, 0, 0, ...text, ...Array<number>(32 - text.length).fill(0)];
        }
        case 0x19: { // File details. The program's wait until the test releases them.
          const name = nameAt(view, 2);
          if (name.endsWith('.bin')) await released;
          const file = files[name];
          return [0, ...u32(file.bytes.length), ...u32(file.base), ...u32(0), ...new TextEncoder().encode(name.slice(-3)), 0, ...u32(0), 1, 0, 0, 0];
        }
        case 0x11: {
          if (view.getUint8(0) === 1) { // Write: size at 4, load address at 8.
            if (!acceptUploads) throw new Error('Uploads refused');
            writing = { name: nameAt(view, 28), bytes: new Uint8Array(view.getUint32(4, true)), base: view.getUint32(8, true) };
            return [...u16(4096), ...u32(writing.bytes.length), ...u32(0)];
          }
          current = files[nameAt(view, 28)];
          return [...u16(4096), ...u32(current.bytes.length), ...u32(0)];
        }
        case 0x13: { // Write a block: address, then data, padded to a multiple of four.
          if (!writing) throw new Error('No upload in progress');
          const offset = view.getUint32(0, true) - writing.base;
          // The payload runs from `at` to the two CRC bytes at the end; the data follows its 4-byte address.
          const data = request.subarray(at + 4, request.length - 2);
          writing.bytes.set(data.subarray(0, Math.max(0, writing.bytes.length - offset)), offset);
          return [];
        }
        case 0x15: return []; // Link a file.
        case 0x12:
          if (writing) { files[writing.name] = { bytes: writing.bytes, base: writing.base, time: ++clock + 1 }; writing = null; }
          return [];
        case 0x14: {
          const address = view.getUint32(0, true), size = view.getUint16(4, true);
          const part = new Uint8Array(size);
          part.set(current.bytes.subarray(address - current.base, address - current.base + size));
          return [...u32(address), ...part];
        }
        case 0x1b: { // Erase a file. As on a real Brain, erasing a slot's .ini takes its .bin with it, and erasing
          // a file that is not there is refused (CDC2_NACK_FILE on hardware).
          const name = nameAt(view, 2);
          if (!(name in files)) throw new Error(`No file ${name}`);
          delete files[name];
          if (name.endsWith('.ini')) delete files[name.replace(/\.ini$/, '.bin')];
          return [];
        }
        default: throw new Error(`Unexpected packet ${request[5]}`); // Answered with a NACK.
      }
    }
    const port = Object.assign(new EventTarget(), {
      readable: null as ReadableStream | null, writable: null as WritableStream | null,
      getInfo: () => ({ usbVendorId: 10376, usbProductId: 1281 }),
      async open() {
        if (unplugged) throw new DOMException('The device has been lost.', 'NetworkError');
        let send!: ReadableStreamDefaultController<Uint8Array>;
        port.readable = new ReadableStream<Uint8Array>({ start: controller => { send = controller; } });
        port.writable = new WritableStream<Uint8Array>({ write: request => {
          if (!silent) void answer(request).then(data => send.enqueue(frame(request[5], data)), () => send.enqueue(frame(request[5], [], 0xff)));
        } });
      },
      async close() { port.readable = null; port.writable = null; },
    });
    // Count the browser's port pickers, and let tests unplug the Brain.
    let unplugged = false;
    Object.assign(window, { portPrompts: 0, unplugBrain: () => { unplugged = true; port.dispatchEvent(new Event('disconnect')); } });
    const prompted = () => { (window as unknown as { portPrompts: number }).portPrompts += 1; return port; };
    Object.defineProperty(navigator, 'serial', { configurable: true,
      value: Object.assign(new EventTarget(), { requestPort: async () => prompted(), getPorts: async () => [port] }) });
  }, [[...slotFile(program, project)], silent, acceptUploads, ini] as [number[], boolean, boolean, string]);
  return () => page.evaluate(() => (window as unknown as { releaseBrain: () => void }).releaseBrain());
}
