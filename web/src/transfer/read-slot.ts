import {
  AckType, ExitFileTransferH2DPacket, GetDirectoryEntryH2DPacket, GetDirectoryEntryReplyD2HPacket,
  GetDirectoryFileCountH2DPacket, GetDirectoryFileCountReplyD2HPacket, ExitFileTransferReplyD2HPacket, FileDownloadTarget,
  FileExitAction, FileInitAction, FileInitOption, FileVendor,
  InitFileTransferH2DPacket, InitFileTransferReplyD2HPacket,
  GetFileMetadataH2DPacket, GetFileMetadataReplyD2HPacket,
  PacketEncoder, ReadFileH2DPacket, ReadFileReplyD2HPacket,
  type V5SerialConnection,
} from '@v5x/serial';

// V5 file reads can return address + data without the usual ACK byte.
// Word-aligned data makes these replies distinguishable from ACK-bearing
// replies and from short NACKs. The library still checks the frame CRC.
export class SlotReadReply extends ReadFileReplyD2HPacket {
  private static hasAddressWithoutAck(data: Uint8Array, header: number): boolean {
    const size = data.length - header;
    return size >= 11 && (size - 7) % 4 === 0;
  }

  static override isValidPacket(data: Uint8Array, header: number): boolean {
    return this.hasAddressWithoutAck(data, header) || super.isValidPacket(data, header);
  }

  constructor(raw: Uint8Array | ArrayBuffer) {
    super(raw);
    const data = this.data;
    const header = this.ackIndex - 1;
    if (SlotReadReply.hasAddressWithoutAck(data, header)) {
      const start = header + 1;
      this.addr = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(start, true);
      this.buf = data.subarray(start + 4, data.length - 2);
      this.length = this.buf.length;
    }
  }
}

type FileConnection = Pick<V5SerialConnection, 'request' | 'withFileTransfer' | 'maxFileDownloadBytes'>;

export function readSlotBinary(
  connection: FileConnection,
  slot: number,
  progress: (current: number, total: number) => void,
): Promise<Uint8Array> {
  return readUserFile(connection, `slot_${slot}.bin`, connection.maxFileDownloadBytes, `Slot ${slot}`, progress);
}

/** Read one file from the Brain's user files. label names it in errors, such as "Slot 3". */
export async function readUserFile(
  connection: FileConnection,
  filename: string,
  maxBytes: number,
  label: string,
  progress: (current: number, total: number) => void = () => {},
): Promise<Uint8Array> {
  PacketEncoder.getInstance().registerPacketTypes([SlotReadReply]);
  return connection.withFileTransfer(async () => {
    const metadata = await connection.request(
      new GetFileMetadataH2DPacket(FileVendor.USER, filename, 0),
      GetFileMetadataReplyD2HPacket,
    );
    if (metadata.isErr()) throw new Error(`Could not get ${label.toLowerCase()} file metadata: ${metadata.error.message}`);
    const file = metadata.value.file;
    if (!file || file.size === 0 || file.size > maxBytes ||
        file.loadAddress % 4 !== 0 || file.loadAddress + Math.ceil(file.size / 4) * 4 > 0x100000000) {
      throw new Error(`${label} has invalid file metadata.`);
    }
    const base = file.loadAddress;
    const initialized = await connection.request(
      new InitFileTransferH2DPacket(FileInitAction.READ, FileDownloadTarget.FILE_TARGET_QSPI,
        FileVendor.USER, FileInitOption.NONE, new Uint8Array(), base, filename, ''),
      InitFileTransferReplyD2HPacket,
    );
    if (initialized.isErr()) throw initialized.error;
    let completed = false;
    try {
      const { fileSize, windowSize } = initialized.value;
      if (fileSize !== file.size) {
        throw new Error(`${label} reported a different binary size (${fileSize} bytes).`);
      }
      const bytes = new Uint8Array(fileSize);
      // The negotiated window can be much larger than a reliable read reply
      // on a Controller relay. Keep requests small and word-aligned.
      let chunkSize = Math.max(4, Math.floor(Math.min(windowSize || 128, 128) / 4) * 4);
      let offset = 0;
      while (offset < bytes.length) {
        const address = base + offset;
        const requested = Math.ceil(Math.min(chunkSize, bytes.length - offset) / 4) * 4;
        const reply = await connection.request(new ReadFileH2DPacket(address, requested), SlotReadReply, 3000);
        if (reply.isErr()) {
          // Retry the same address once with a smaller reply when the receiver
          // cannot decode the larger reply. Never accept an unknown ACK as data.
          if (chunkSize > 32 && 'ackType' in reply.error && Number(reply.error.ackType) === 0) {
            chunkSize = 32;
            continue;
          }
          if ('ackType' in reply.error && reply.error.ackType === AckType.CDC2_NACK_ADDR) {
            throw new Error(`Stop the running program on the Brain, then retry reading ${label.toLowerCase()}. The Brain rejected the read address at byte ${offset}.`);
          }
          throw new Error(`${label} read failed at byte ${offset} (requested ${requested} bytes): ${reply.error.message}`);
        }
        const { addr, length, buf } = reply.value;
        const count = Math.min(length, bytes.length - offset);
        if (addr !== address || count <= 0 || length > requested || buf.length !== length ||
            (offset + count < bytes.length && count % 4 !== 0)) {
          throw new Error(`Invalid ${label.toLowerCase()} read reply at byte ${offset}.`);
        }
        bytes.set(buf.subarray(0, count), offset);
        offset += count;
        progress(offset, bytes.length);
      }
      completed = true;
      return bytes;
    } finally {
      const exited = await connection.request(
        new ExitFileTransferH2DPacket(FileExitAction.EXIT_NONE), ExitFileTransferReplyD2HPacket, 3000,
      );
      if (completed && exited.isErr()) throw exited.error;
    }
  });
}

/** What each of the Brain's eight slots holds: its program's name, or null when empty. */
export type SlotContents = (string | null)[];

/** A value in a section of a VEX program .ini file, such as `name = "..."` in [program], or null. */
function iniValue(text: string, wanted: string, key: string): string | null {
  let section = '';
  for (const line of text.split(/\r?\n/)) {
    const header = /^\s*\[([^\]]+)\]/.exec(line);
    if (header) { section = header[1].trim(); continue; }
    const entry = section === wanted && new RegExp(`^\\s*${key}\\s*=\\s*"?(.*?)"?\\s*$`).exec(line);
    if (entry) return entry[1] || null;
  }
  return null;
}
/** The name in a VEX program .ini file. */
export const iniProgramName = (text: string) => iniValue(text, 'program', 'name');

/**
 * The program type an upload writes into the .ini file's [project] ide, which the Brain shows: it marks the
 * program as a VEX PLC program and records the Brain application's version. 16 characters at most.
 */
export const programType = (version: number | null) => version === null ? 'VEXPLC' : `VEXPLC ${version}.0`;
/** How uploads before the program type marked the version: in the description, which is now the student's. */
const oldStamp = /^VEX PLC runtime (\d+)$/;
/**
 * The Brain application version a VEX PLC upload marked in the .ini file; 'unknown' for a VEX PLC program
 * without a version; 'other' for any program without the mark, such as one from VEXcode.
 */
export function iniRuntime(text: string): number | 'unknown' | 'other' {
  const type = /^VEXPLC(?: (\d+)\.0)?$/.exec(iniValue(text, 'project', 'ide') ?? '');
  if (type) return type[1] === undefined ? 'unknown' : Number(type[1]);
  const stamp = oldStamp.exec(iniValue(text, 'program', 'description') ?? '');
  return stamp ? Number(stamp[1]) : 'other';
}
/** The description in a VEX program .ini file, without an older upload's version stamp. */
export function iniDescription(text: string): string {
  const description = iniValue(text, 'program', 'description') ?? '';
  return oldStamp.test(description) ? '' : description;
}
/** The most characters of a description the .ini file keeps. */
export const descriptionLength = 256;
/**
 * A description the .ini file can hold, which allows no double quotes or control characters: line breaks
 * become spaces, double quotes become single ones, and it is cut to the file's 256 characters.
 */
export function iniText(text: string): string {
  return Array.from(text.replace(/"/g, "'").replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()).slice(0, descriptionLength).join('');
}

/** A user file's size, and an identity that changes whenever the file is written again. */
export interface UserFile { size: number; identity: string }

/** The Brain's user files, by name. */
export async function listUserFiles(connection: FileConnection): Promise<Map<string, UserFile>> {
  return connection.withFileTransfer(async () => {
    const count = await connection.request(new GetDirectoryFileCountH2DPacket(FileVendor.USER), GetDirectoryFileCountReplyD2HPacket);
    if (count.isErr()) throw new Error(`Could not list the Brain's programs: ${count.error.message}`);
    const found = new Map<string, UserFile>();
    for (let index = 0; index < Math.min(count.value.count, 256); ++index) {
      const entry = await connection.request(new GetDirectoryEntryH2DPacket(index), GetDirectoryEntryReplyD2HPacket);
      if (entry.isErr()) throw new Error(`Could not list the Brain's programs: ${entry.error.message}`);
      const file = entry.value.file;
      if (file) found.set(file.filename, { size: file.size, identity: `${file.size}:${file.crc32}:${file.timestamp}` });
    }
    return found;
  });
}

/**
 * The slots; the identity of each slot's program file as listed, to check before changing it; and the
 * Brain application version each program was uploaded with: null for an empty slot, 'unknown' for a VEX PLC
 * program without a version, and 'other' for a program without the VEX PLC mark, or found not to hold one.
 */
export interface SlotListing { slots: SlotContents; identities: (string | null)[]; runtimes: SlotRuntimes }
export type SlotRuntime = number | 'unknown' | 'other' | null;
export type SlotRuntimes = SlotRuntime[];

/**
 * List the slots: a slot holds a program when its slot_N.bin exists, and slot_N.ini gives the name. A name that
 * cannot be read does not hide the others: that slot is still listed as holding a program.
 */
export async function listSlots(connection: FileConnection): Promise<SlotListing> {
  const files = await listUserFiles(connection);
  const slots: SlotContents = [];
  const identities: (string | null)[] = [];
  const runtimes: SlotRuntimes = [];
  for (let slot = 1; slot <= 8; ++slot) {
    const program = files.get(`slot_${slot}.bin`);
    if (!program?.size) { slots.push(null); identities.push(null); runtimes.push(null); continue; }
    // A program is only treated as a VEX PLC program when its .ini file says so.
    let name: string | null = null, runtime: SlotRuntime = 'other';
    const iniSize = files.get(`slot_${slot}.ini`)?.size ?? 0;
    if (iniSize > 0 && iniSize <= 4096) {
      try {
        const text = new TextDecoder().decode(await readUserFile(connection, `slot_${slot}.ini`, 4096, `Slot ${slot} settings`));
        name = iniProgramName(text);
        runtime = iniRuntime(text);
      } catch {
        // Only the name and mark are lost: the slot still shows that it holds a program.
      }
    }
    slots.push(name ?? `Program in slot ${slot}`);
    identities.push(program.identity);
    runtimes.push(runtime);
  }
  return { slots, identities, runtimes };
}
