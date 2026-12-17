import { expect, it, vi } from 'vitest';

// Stand-ins for the Brain: only the calls that reading a slot makes.
vi.mock('@v5x/serial', () => {
  const ok = (value: unknown) => ({ isErr: () => false, value });
  return {
    V5SerialConnection: class {
      isConnected = true;
      async open() { return ok('opened'); }
      async getSystemStatus() { return ok({ romBootloaderActive: false, ramBootloaderActive: false }); }
      async close() {}
    },
    ProgramIniConfig: class {}, RadioChannelType: {}, FileControlH2DPacket: class {}, FileControlReplyD2HPacket: class {},
  };
});
vi.mock('../src/transfer/read-slot', () => ({
  readSlotBinary: async (_connection: unknown, _slot: number, progress: (current: number, total: number) => void) => {
    for (const current of [0, 333, 1000]) progress(current, 1000);
    return new Uint8Array(4);
  },
}));
vi.mock('../src/packaging/v5', () => ({ extractV5Payload: () => ({ program: '{}', project: null }), packageV5: () => {} }));

it('reports how much of a slot has been read', async () => {
  const { readV5 } = await import('../src/transfer/v5');
  const steps: [string, number | undefined][] = [];
  const serial = { requestPort: async () => ({ getInfo: () => ({ usbProductId: 1281 }) }) } as unknown as Serial;
  await readV5(serial, 2, (message, percent) => steps.push([message, percent]));
  expect(steps).toEqual([
    ['Connecting to VEX…', undefined],
    ['Reading slot 3 via Brain USB…', undefined],
    ['Reading slot 3 via Brain USB: 0%', 0],
    ['Reading slot 3 via Brain USB: 33%', 33],
    ['Reading slot 3 via Brain USB: 100%', 100],
  ]);
});
