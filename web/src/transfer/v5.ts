import { readSlotBinary } from './read-slot';
import { compressV5Binary } from '../packaging/compression';
import { ProgramIniConfig, RadioChannelType, V5SerialConnection, FileControlH2DPacket, FileControlReplyD2HPacket, type ZerobaseSlotNumber } from '@v5x/serial';
import { checkTemplateSupports, extractV5Payload, packageV5, type SlotPayload } from '../packaging/v5';

const brainFilter = { usbVendorId: 10376, usbProductId: 1281 };
const controllerFilter = { usbVendorId: 10376, usbProductId: 1283 };

export async function buildV5Binary(json: string, project?: string): Promise<ArrayBuffer> {
  // Ask the server each time, so a page reload after a deploy never pairs the new editor with an old cached file.
  const response = await fetch(`${import.meta.env.BASE_URL}vex/plc-template.bin`, { cache: 'no-cache' });
  if (!response.ok) throw new Error('The VEX application template could not be loaded.');
  const template = await response.arrayBuffer();
  checkTemplateSupports(template, json);
  return packageV5(template, json, project);
}

let transferActive = false;

async function withV5<T>(
  serial: Serial,
  progress: (message: string) => void,
  operation: (connection: V5SerialConnection, route: string) => Promise<T>,
): Promise<T | null> {
  if (transferActive) throw new Error('Another VEX transfer is in progress.');
  transferActive = true;
  try {
    return await withSelectedPort(serial, progress, operation);
  } finally {
    transferActive = false;
  }
}

async function withSelectedPort<T>(
  serial: Serial,
  progress: (message: string) => void,
  operation: (connection: V5SerialConnection, route: string) => Promise<T>,
): Promise<T | null> {
  let port: SerialPort;
  try {
    port = await serial.requestPort({ filters: [brainFilter, controllerFilter] });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotFoundError') return null;
    throw error;
  }
  // Restrict the library to the exact port selected in the browser picker.
  const selectedSerial = new Proxy(serial, {
    get(target, key) {
      if (key === 'getPorts') return async () => [port];
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const connection = new V5SerialConnection(selectedSerial, { transferWindowSize: 1, maxFileDownloadBytes: 2 * 1024 * 1024 });
  const changeChannel = (channel: RadioChannelType) =>
    connection.request(new FileControlH2DPacket(1, channel), FileControlReplyD2HPacket);
  let restoreRadio = false;
  try {
    progress('Connecting to VEX…');
    const opened = await connection.open(0, false);
    if (opened.isErr() || opened.value !== 'opened') {
      throw new Error('Could not open the selected port. Close VEXcode or VS Code and try again.');
    }
    // The USB product identifies the route without Query1, which some
    // Controllers reject before entering the download channel.
    const viaController = port.getInfo().usbProductId === controllerFilter.usbProductId;
    const route = viaController ? 'via Controller' : 'via Brain USB';
    if (viaController) {
      progress('Switching Controller to the download channel…');
      restoreRadio = true;
      const switched = await changeChannel(RadioChannelType.DOWNLOAD);
      if (switched.isErr()) throw new Error(`Controller channel switch failed: ${switched.error.message}`);
    }
    // The dashboard snapshot needs four different replies. A VEXnet relay
    // can answer the Brain status request even when that snapshot is incomplete.
    let status = await connection.getSystemStatus();
    const deadline = performance.now() + (viaController ? 10_000 : 0);
    while (status.isErr() && performance.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 250));
      status = await connection.getSystemStatus();
    }
    if (status.isErr() && !viaController && /TIMEOUT/.test(status.error.message)) {
      // A Brain shows two USB serial ports. Only the first (system) port answers; the second carries program output.
      throw new Error('The Brain did not answer on this port. A Brain has two USB ports: choose the other one, ' +
        'usually the first in the list (on Windows, the one named Communications Port).');
    }
    if (status.isErr()) throw new Error(`Brain status failed ${route}: ${status.error.message}`);
    if (status.value.romBootloaderActive || status.value.ramBootloaderActive) {
      throw new Error('The Brain is in bootloader mode. Restart it normally before uploading.');
    }
    const result = await operation(connection, route);
    if (restoreRadio) {
      const restored = await changeChannel(RadioChannelType.PIT);
      if (restored.isErr()) throw new Error(`Transfer finished, but restoring the Controller radio channel failed: ${restored.error.message}`);
      restoreRadio = false;
    }
    return result;
  } finally {
    try {
      if (restoreRadio && connection.isConnected) await changeChannel(RadioChannelType.PIT);
    } finally {
      await connection.close();
    }
  }
}


export async function uploadV5(
  serial: Serial,
  slot: ZerobaseSlotNumber,
  name: string,
  json: string,
  progress: (message: string, percent?: number) => void,
  project?: string,
): Promise<boolean> {
  const transferred = await withV5(serial, progress, async (connection, route) => {
    progress(`Preparing program ${route}…`);
    const binary = await compressV5Binary(await buildV5Binary(json, project));
    const config = new ProgramIniConfig();
    config.baseName = `slot_${slot + 1}`;
    config.program.slot = slot;
    config.program.name = name;
    config.program.icon = 'USER999x.bmp';
    config.setProgramDate(new Date());
    const result = await connection.uploadProgramToDevice(config, binary, undefined, (phase, current, total) => {
      if (phase === 'BIN' && total > 0) {
        const percent = Math.min(100, Math.floor(100 * current / total));
        progress(percent === 100 ? 'Finishing upload…' : `Uploading ${route}: ${percent}%`, percent);
      }
      else progress(`Sending program metadata ${route}…`);
    });
    if (result.isErr()) throw result.error;
    if (!result.value) throw new Error('The Brain rejected the upload.');
    return true;
  });
  return transferred === true;
}

export async function readV5(
  serial: Serial,
  slot: ZerobaseSlotNumber,
  progress: (message: string, percent?: number) => void,
): Promise<SlotPayload | null> {
  return withV5(serial, progress, async (connection, route) => {
    progress(`Reading slot ${slot + 1} ${route}…`);
    let binary = await readSlotBinary(connection, slot + 1, (current, total) => {
      const percent = Math.min(100, Math.floor(100 * current / total));
      progress(`Reading slot ${slot + 1} ${route}: ${percent}%`, percent);
    });
    // vexcom can store a gzip-compressed application in the same slot.
    if (binary[0] === 0x1f && binary[1] === 0x8b) {
      const stream = new Blob([Uint8Array.from(binary)]).stream().pipeThrough(new DecompressionStream('gzip'));
      const reader = stream.getReader();
      const expanded = new Uint8Array(2 * 1024 * 1024);
      let size = 0;
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          if (chunk.value.length > expanded.length - size) throw new Error('Decompressed binary exceeds 2 MiB.');
          expanded.set(chunk.value, size);
          size += chunk.value.length;
        }
      } finally {
        await reader.cancel();
        reader.releaseLock();
      }
      binary = expanded.subarray(0, size);
    }
    return extractV5Payload(binary);
  });
}
