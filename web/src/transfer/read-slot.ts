import {
  AckType, ExitFileTransferH2DPacket, ExitFileTransferReplyD2HPacket, FileDownloadTarget,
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

export async function readSlotBinary(
  connection: FileConnection,
  slot: number,
  progress: (current: number, total: number) => void,
): Promise<Uint8Array> {
  PacketEncoder.getInstance().registerPacketTypes([SlotReadReply]);
  return connection.withFileTransfer(async () => {
    const filename = `slot_${slot}.bin`;
    const metadata = await connection.request(
      new GetFileMetadataH2DPacket(FileVendor.USER, filename, 0),
      GetFileMetadataReplyD2HPacket,
    );
    if (metadata.isErr()) throw new Error(`Could not get slot ${slot} file metadata: ${metadata.error.message}`);
    const file = metadata.value.file;
    if (!file || file.size === 0 || file.size > connection.maxFileDownloadBytes ||
        file.loadAddress % 4 !== 0 || file.loadAddress + Math.ceil(file.size / 4) * 4 > 0x100000000) {
      throw new Error(`Slot ${slot} has invalid file metadata.`);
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
        throw new Error(`Slot ${slot} reported a different binary size (${fileSize} bytes).`);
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
            throw new Error(`Stop the running program on the Brain, then retry reading slot ${slot}. The Brain rejected the read address at byte ${offset}.`);
          }
          throw new Error(`Slot ${slot} read failed at byte ${offset} (requested ${requested} bytes): ${reply.error.message}`);
        }
        const { addr, length, buf } = reply.value;
        const count = Math.min(length, bytes.length - offset);
        if (addr !== address || count <= 0 || length > requested || buf.length !== length ||
            (offset + count < bytes.length && count % 4 !== 0)) {
          throw new Error(`Invalid slot ${slot} read reply at byte ${offset}.`);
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
