import { iniDescription, iniProgramName, iniRuntime, iniText, listSlots, listUserFiles, programType, readSlotBinary, readUserFile, type SlotContents, type SlotListing, type SlotRuntime, type SlotRuntimes } from './read-slot';
import { compressV5Binary } from '../packaging/compression';
import { ProgramIniConfig, RadioChannelType, V5SerialConnection, FileControlH2DPacket, FileControlReplyD2HPacket, type ZerobaseSlotNumber } from '@v5x/serial';
import { checkTemplateSupports, extractV5Payload, packageV5, runtimeOf, runtimeVersion, type SlotPayload } from '../packaging/v5';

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

/**
 * The port that last answered, reused for later transfers without the browser's picker. Only a port that
 * answered is kept: a Brain shows two, and its second (user) port never does. It lasts until Disconnect,
 * an unplug, or a page reload: the two ports look the same to the page, so after a reload it cannot tell
 * which one answered, and asks again.
 */
export interface BrainConnection {
  /** For example "V5 Brain via USB", or null when no port is kept. Transfers need one: Connect chooses it. */
  connected: string | null;
  /** Why the last kept port was let go, until the next transfer or Disconnect. */
  notice: string;
  /** What each slot holds, once listed while connected; null until then. */
  slots: SlotContents | null;
  /** The Brain application version each listed slot's program was uploaded with; see SlotListing. */
  runtimes: SlotRuntimes | null;
  /** True while a transfer, listing or delete runs: only one can use the Brain at a time. */
  busy: boolean;
}
let kept: { port: SerialPort; name: string } | null = null;
/** Each listed slot's program file identity, so a delete never removes a program the person was not shown. */
let identities: (string | null)[] = [];
/**
 * Program files whose package turned out not to be a VEX PLC program, though their settings said so. Listing
 * again keeps them from offering an upgrade, which only a different file at that slot brings back.
 */
let rejected = new Set<string>();
let state: BrainConnection = { connected: null, notice: '', slots: null, runtimes: null, busy: false };
const listeners = new Set<() => void>();
/** The browser fires disconnect at the port when it is unplugged, and it bubbles to navigator.serial. */
function unplugged() {
  if (kept) update(null, `The ${kept.name.replace(/ via .*/, '')} was unplugged. Plug it in and connect again.`);
}
function update(next: { port: SerialPort; name: string } | null, notice = '') {
  if (kept?.port !== next?.port) {
    kept?.port.removeEventListener('disconnect', unplugged);
    next?.port.addEventListener('disconnect', unplugged);
  }
  const same = next !== null && kept?.port === next.port;
  if (!same) { identities = []; rejected = new Set(); }
  kept = next;
  state = { connected: next?.name ?? null, notice, slots: same ? state.slots : null, runtimes: same ? state.runtimes : null, busy: state.busy };
  for (const listener of listeners) listener();
}
function setBusy(busy: boolean) {
  state = { ...state, busy };
  for (const listener of listeners) listener();
}
function setSlots(slots: SlotContents | null, runtimes: SlotRuntimes | null) {
  if (!kept) return;
  if (!slots) identities = [];
  state = { ...state, slots, runtimes: slots ? runtimes : null };
  for (const listener of listeners) listener();
}
function setListing(listing: SlotListing) {
  if (!kept) return;
  // A slot whose package was found not to be a VEX PLC program stays marked while it holds the same file.
  // Any other listing is taken as read, so a settings file that could not be read once is not remembered.
  const runtimes = listing.runtimes.map((runtime, index) => {
    const identity = listing.identities[index];
    return identity && rejected.has(identity) ? 'other' : runtime;
  });
  identities = listing.identities;
  setSlots(listing.slots, runtimes);
}
/** Record what one slot now holds, after this page changed it. */
function setSlot(slot: number, name: string | null, identity: string | null, runtime: SlotRuntime) {
  if (!state.slots) return;
  identities = state.slots.map((_, index) => index === slot ? identity : identities[index] ?? null);
  const runtimes = state.runtimes ?? state.slots.map(() => null);
  setSlots(state.slots.map((held, index) => index === slot ? name : held), runtimes.map((held, index) => index === slot ? runtime : held));
}
/** For useSyncExternalStore: the same object until the connection changes. */
export const brainConnection = () => state;
export function watchBrainConnection(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
/** Stop reusing the kept port. The next transfer asks for a port again. */
export function disconnectBrain() {
  update(null);
}

async function withV5<T>(
  serial: Serial,
  progress: (message: string) => void,
  operation: (connection: V5SerialConnection, route: string) => Promise<T>,
  /** Only on the connected Brain, never one chosen now: for changes the person confirmed against its slot list. */
  connectedOnly = false,
): Promise<T | null> {
  if (transferActive) throw new Error('Another VEX transfer is in progress.');
  if (connectedOnly && !kept) throw new Error('The Brain is no longer connected. Connect again and check its programs first.');
  transferActive = true;
  setBusy(true);
  try {
    return await withSelectedPort(serial, progress, operation);
  } finally {
    transferActive = false;
    setBusy(false);
  }
}

/** Whether the device still answers a status request. */
async function answers(connection: V5SerialConnection): Promise<boolean> {
  try {
    return connection.isConnected && !(await connection.getSystemStatus()).isErr();
  } catch {
    return false;
  }
}

async function withSelectedPort<T>(
  serial: Serial,
  progress: (message: string) => void,
  operation: (connection: V5SerialConnection, route: string) => Promise<T>,
): Promise<T | null> {
  const reused = kept?.port ?? null;
  let port: SerialPort;
  if (reused) port = reused;
  else {
    try {
      port = await serial.requestPort({ filters: [brainFilter, controllerFilter] });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotFoundError') return null;
      throw error;
    }
  }
  /** Let a kept port go, and say why, when it no longer works. */
  const lost = (message: string) => {
    if (reused && kept?.port === reused) update(null, message);
  };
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
  // Disconnect does not stop a transfer that is running; it applies from the next one.
  try {
    progress('Connecting to VEX…');
    const opened = await connection.open(0, false);
    if (opened.isErr() || opened.value !== 'opened') {
      if (reused) {
        lost('The connection to the VEX device was lost. Check the cable, then connect again.');
        throw new Error('Could not reach the VEX device. Check that it is plugged in and on, then connect again. ' +
          'If VEXcode or VS Code is open, close it first.');
      }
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
    if (status.isErr()) lost('The VEX device stopped answering. Check that it is on, then connect again.');
    if (status.isErr() && !viaController && /TIMEOUT/.test(status.error.message)) {
      // A Brain shows two USB serial ports. Only the first (system) port answers; the second carries program output.
      throw new Error('The Brain did not answer on this port. A Brain has two USB ports: choose the other one, ' +
        'usually the first in the list (on Windows, the one named Communications Port).');
    }
    if (status.isErr()) throw new Error(`Brain status failed ${route}: ${status.error.message}`);
    // It answered, so keep it for the next transfer. A reused port that is no longer kept was let go by
    // Disconnect while this transfer started: it stays let go.
    if (!reused && kept?.port !== port) update({ port, name: viaController ? 'V5 Brain via Controller' : 'V5 Brain via USB' });
    if (status.value.romBootloaderActive || status.value.ramBootloaderActive) {
      throw new Error('The Brain is in bootloader mode. Restart it normally before uploading.');
    }
    let result: T;
    try {
      result = await operation(connection, route);
    } catch (error) {
      // A Brain that turns off mid-transfer, as through a Controller whose USB port stays, sends no unplug.
      // Ask once more: if it does not answer, let it go; if it does, this was an ordinary refusal and it stays.
      if (kept?.port === port && !(await answers(connection))) {
        update(null, 'The VEX device stopped answering during the transfer. Check that the Brain is on, then connect again.');
      }
      throw error;
    }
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


/** Connect without a transfer, and list what each slot holds. False if no port was chosen. */
export async function connectV5(serial: Serial, progress: (message: string) => void): Promise<boolean> {
  const listed = await withV5(serial, progress, async (connection, route) => {
    progress(`Listing the Brain's programs ${route}…`);
    try {
      setListing(await listSlots(connection));
    } catch (error) {
      // An old list would be out of date, and offer to delete programs that may have changed: show none.
      setSlots(null, null);
      throw error;
    }
    return true;
  });
  return listed === true;
}

/** Delete a slot's program and its settings file from the Brain. False if no port was chosen. */
export async function eraseSlotV5(serial: Serial, slot: ZerobaseSlotNumber, progress: (message: string) => void): Promise<boolean> {
  const erased = await withV5(serial, progress, async (connection, route) => {
    progress(`Deleting slot ${slot + 1} ${route}…`);
    // Delete only the program the person was shown.
    await checkUnchanged(connection, slot, 'deleted', 'delete');
    // The settings first: if a delete fails, the program is still listed and deleting again finishes the job.
    // A Brain erases a slot's .bin along with its .ini, and refuses to erase a file that is gone, so each file
    // is checked before its erase, and a refused erase counts only if the file is still there.
    for (const [file, what] of [[`slot_${slot + 1}.ini`, 'settings file'], [`slot_${slot + 1}.bin`, 'program']]) {
      if (!(await listUserFiles(connection)).has(file)) continue;
      const removed = await connection.removeFile(file);
      if (removed.isErr() && (await listUserFiles(connection)).has(file)) {
        throw new Error(`Could not delete slot ${slot + 1}'s ${what}: ${removed.error.message}. Try deleting it again.`);
      }
    }
    setSlot(slot, null, null, null);
    return true;
  }, true);
  return erased === true;
}

/**
 * Change a slot only while it holds the program the person was shown. If another tool wrote it since the list
 * was read, list the slots again so they can see what it holds now, and change nothing.
 */
async function checkUnchanged(connection: V5SerialConnection, slot: number, done: string, again: string) {
  const listed = identities[slot] ?? null;
  if (!listed || (await listUserFiles(connection)).get(`slot_${slot + 1}.bin`)?.identity !== listed) {
    setListing(await listSlots(connection));
    throw new Error(`Slot ${slot + 1} changed since the list was read, so nothing was ${done}. ` +
      `The list now shows what each slot holds: check it, then ${again} again if you still mean to.`);
  }
}

/**
 * Package a program with the Brain application and write it to a slot. Its program type marks it as a VEX PLC
 * program with the application's version; the description is the student's own.
 */
async function writeSlot(
  connection: V5SerialConnection, route: string, slot: ZerobaseSlotNumber, name: string, json: string,
  progress: (message: string, percent?: number) => void, project?: string, description = '', upgrading = false,
) {
  progress(`Preparing program ${route}…`);
  const packaged = await buildV5Binary(json, project);
  const runtime = runtimeOf(packaged);
  // An upgrade promises this editor's Brain application. A cached or older file would write the slot back at its
  // old version and still offer the upgrade, so it changes nothing.
  if (upgrading && (runtime === null || runtime < runtimeVersion)) {
    throw new Error(`The VEX application file this page loaded is older than the editor, so slot ${slot + 1} was not changed. ` +
      'Reload the page and try again.');
  }
  const binary = await compressV5Binary(packaged);
  const config = new ProgramIniConfig();
  config.baseName = `slot_${slot + 1}`;
  config.program.slot = slot;
  config.program.name = name;
  config.program.icon = 'USER999x.bmp';
  config.project.ide = programType(runtime);
  config.program.description = iniText(description);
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
  // The name as the .ini file stores it, which cuts it to 32 characters, so the list matches a refresh.
  const stored = iniProgramName(config.createIni()) ?? name;
  // Its identity lets it be changed again without listing first. Without one, a change lists the slots first.
  let identity: string | null = null;
  try {
    identity = (await listUserFiles(connection)).get(`slot_${slot + 1}.bin`)?.identity ?? null;
  } catch {
    // The upload still succeeded.
  }
  setSlot(slot, stored, identity, runtime ?? 'unknown');
}

export async function uploadV5(
  serial: Serial,
  slot: ZerobaseSlotNumber,
  name: string,
  json: string,
  progress: (message: string, percent?: number) => void,
  project?: string,
  description?: string,
): Promise<boolean> {
  const transferred = await withV5(serial, progress, async (connection, route) => {
    await writeSlot(connection, route, slot, name, json, progress, project, description);
    return true;
  }, true);
  return transferred === true;
}

/** Read a slot's program and, when it came from the ladder editor, its project. */
async function readSlotPayload(
  connection: V5SerialConnection, route: string, slot: ZerobaseSlotNumber, progress: (message: string, percent?: number) => void,
): Promise<SlotPayload> {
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
}

export async function readV5(
  serial: Serial,
  slot: ZerobaseSlotNumber,
  progress: (message: string, percent?: number) => void,
): Promise<SlotPayload | null> {
  return withV5(serial, progress, (connection, route) => readSlotPayload(connection, route, slot, progress));
}

/**
 * Package a slot's program again with this page's Brain application, and write it back under the same name:
 * the program, its diagram and its description are unchanged. Only a VEX PLC program can be upgraded. False if no port was chosen.
 */
export async function upgradeSlotV5(
  serial: Serial,
  slot: ZerobaseSlotNumber,
  progress: (message: string, percent?: number) => void,
): Promise<boolean> {
  const upgraded = await withV5(serial, progress, async (connection, route) => {
    await checkUnchanged(connection, slot, 'upgraded', 'upgrade');
    // The name from the slot's .ini file itself, never the list's placeholder for one it could not read.
    const listedName = state.slots?.[slot] ?? null;
    const settings = (await listUserFiles(connection)).get(`slot_${slot + 1}.ini`);
    let text: string | null = null;
    if (settings && settings.size > 0 && settings.size <= 4096) {
      try {
        text = new TextDecoder().decode(await readUserFile(connection, `slot_${slot + 1}.ini`, 4096, `Slot ${slot + 1} settings`));
      } catch {
        // Handled below: without its settings, the program is left as it is.
      }
    }
    const name = text && iniProgramName(text);
    if (text === null || !name) throw new Error(`Could not read the program's name in slot ${slot + 1}, so it was not changed.`);
    // Only a program whose settings mark it as a VEX PLC program is read, and its package must agree.
    const notOurs = (remember: boolean) => {
      // A package that is not one is remembered, so listing again does not offer the upgrade.
      const identity = identities[slot] ?? null;
      if (remember && identity) rejected.add(identity);
      setSlot(slot, listedName ?? name, identity, 'other');
      return new Error(`Slot ${slot + 1} does not hold a VEX PLC program, so it was not changed.`);
    };
    if (iniRuntime(text) === 'other') throw notOurs(false);
    let payload: SlotPayload;
    try {
      payload = await readSlotPayload(connection, route, slot, progress);
    } catch (error) {
      if (error instanceof Error && /no VEX PLC program slot|does not contain a supported VEX PLC program/.test(error.message)) throw notOurs(true);
      throw error;
    }
    await writeSlot(connection, route, slot, name, payload.program, progress, payload.project ?? undefined, iniDescription(text), true);
    return true;
  }, true);
  return upgraded === true;
}
