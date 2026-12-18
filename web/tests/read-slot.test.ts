import { expect, test, vi } from 'vitest';
import { ReadFileH2DPacket, ExitFileTransferH2DPacket, FileExitAction,
  InitFileTransferH2DPacket, FileDownloadTarget, FileInitAction, FileInitOption, FileVendor } from '@v5x/serial';
import { readSlotBinary, SlotReadReply } from '../src/transfer/read-slot';

test('retries an unknown reply at the same address and trims the final word padding', async () => {
  const expected = Uint8Array.from({ length: 37 }, (_, i) => i);
  const base = 0x04000000;
  const replies = [
    { value: { file: { size: expected.length, loadAddress: base } } },
    { value: { fileSize: expected.length, windowSize: 4096 } },
    { error: { ackType: 0 } },
    { value: { addr: base, length: 32, buf: expected.slice(0, 32) } },
    { value: { addr: base + 32, length: 8, buf: Uint8Array.of(32, 33, 34, 35, 36, 0, 0, 0) } },
    {},
  ];
  const request = vi.fn(async (_packet: unknown, _replyType: unknown, _timeout?: number) => {
    const reply = replies.shift()!;
    return { ...reply, isErr: () => 'error' in reply };
  });
  const connection = {
    request,
    maxFileDownloadBytes: 1024,
    withFileTransfer: (operation: () => Promise<Uint8Array>) => operation(),
  } as unknown as Parameters<typeof readSlotBinary>[0];
  expect(await readSlotBinary(connection, 3, () => {})).toEqual(expected);
  expect(request).toHaveBeenNthCalledWith(2, new InitFileTransferH2DPacket(
    FileInitAction.READ, FileDownloadTarget.FILE_TARGET_QSPI, FileVendor.USER,
    FileInitOption.NONE, new Uint8Array(), base, 'slot_3.bin', '',
  ), expect.anything());
  expect(request).toHaveBeenNthCalledWith(3, new ReadFileH2DPacket(base, 40), expect.anything(), 3000);
  expect(request).toHaveBeenNthCalledWith(4, new ReadFileH2DPacket(base, 32), expect.anything(), 3000);
  expect(request).toHaveBeenNthCalledWith(6, new ExitFileTransferH2DPacket(FileExitAction.EXIT_NONE), expect.anything(), 3000);
});

test('decodes a word-aligned V5 file reply without an ACK byte and rejects short NACKs', () => {
  const frame = Uint8Array.of(0xaa, 0x55, 0x56, 11, 0x14, 0, 0, 0x80, 3, 1, 2, 3, 4, 0, 0);
  expect(SlotReadReply.isValidPacket(frame, 4)).toBe(true);
  const reply = new SlotReadReply(frame);
  expect(reply.addr).toBe(0x03800000);
  expect(reply.buf).toEqual(Uint8Array.of(1, 2, 3, 4));
  expect(SlotReadReply.isValidPacket(Uint8Array.of(0xaa, 0x55, 0x56, 4, 0x14, 215, 0, 0), 4)).toBe(false);
});

test('reads the program name from a VEX program .ini file', async () => {
  const { iniProgramName } = await import('../src/transfer/read-slot');
  const ini = '; VEX program ini file\n[project]\nversion     = "1"\nname        = "not this"\n\n[program]\nversion     = "1"\nname        = "Motor latch"\nslot        = "2"\n';
  expect(iniProgramName(ini)).toBe('Motor latch');
  expect(iniProgramName(ini.replace(/\n/g, '\r\n'))).toBe('Motor latch');
  expect(iniProgramName('[program]\nname = ""\n')).toBeNull();
  expect(iniProgramName('[project]\nname = "x"\n')).toBeNull();
  // The name an upload writes, which the slot list shows: cut to 32 characters, as on the Brain.
  const { ProgramIniConfig } = await import('@v5x/serial');
  const config = new ProgramIniConfig();
  config.program.name = 'A program name that is much longer than thirty-two';
  expect(iniProgramName(config.createIni())).toBe('A program name that is much long');
});

test('marks VEX PLC programs and their Brain application version in the .ini file, matching the committed template', async () => {
  const { iniDescription, iniRuntime, iniText, programType } = await import('../src/transfer/read-slot');
  const { runtimeOf, runtimeVersion } = await import('../src/packaging/v5');
  const { ProgramIniConfig } = await import('@v5x/serial');
  const { readFileSync } = await import('node:fs');
  // The editor's version is the one the Brain application it ships marks in its binary.
  expect(runtimeOf(readFileSync(new URL('../public/vex/plc-template.bin', import.meta.url)))).toBe(runtimeVersion);
  expect(runtimeOf(new TextEncoder().encode('no mark here'))).toBeNull();
  // An upload's program type carries the mark and version; its description is the student's own.
  const config = new ProgramIniConfig();
  config.program.name = 'Latch';
  config.project.ide = programType(runtimeVersion);
  config.program.description = iniText('Starts the "conveyor"\nwith a button');
  const ini = config.createIni();
  expect(iniRuntime(ini)).toBe(runtimeVersion);
  expect(iniDescription(ini)).toBe("Starts the 'conveyor' with a button");
  // The program type fits the .ini file's 16 characters, through version 999999999.
  expect(programType(999_999_999).length).toBeLessThanOrEqual(16);
  expect(config.createIni()).toContain(`"VEXPLC ${runtimeVersion}"`);
  expect(iniRuntime('[project]\nide = "VEXPLC 3.0"\n')).toBe('other');
  config.project.ide = programType(null);
  expect(iniRuntime(config.createIni())).toBe('unknown');
  expect(iniText('x'.repeat(300))).toHaveLength(256);
  // Uploads before the program type stamped the version in the description, which is not the student's.
  // Only the program type marks a VEX PLC program: a description never does.
  expect(iniRuntime('[project]\nide = "Unknown"\n[program]\ndescription = "VEX PLC runtime 2"\n')).toBe('other');
  // A program without the mark, such as one from VEXcode, is not a VEX PLC program.
  expect(iniRuntime(new ProgramIniConfig().createIni())).toBe('other');
  expect(iniRuntime('[project]\nide = "VEX PLC fake"\n[program]\ndescription = "My robot"\n')).toBe('other');
  expect(iniRuntime('[program]\nide = "VEX PLC 3"\n')).toBe('other');
});
