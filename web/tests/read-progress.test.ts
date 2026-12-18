import { expect, it, vi } from 'vitest';

// Stand-ins for the Brain: only the calls that reading a slot makes.
vi.mock('@v5x/serial', () => {
  const ok = (value: unknown) => ({ isErr: () => false, value });
  return {
    V5SerialConnection: class {
      isConnected = true;
      async open() { return ok('opened'); }
      async getSystemStatus() {
        return (globalThis as { brainSilent?: boolean }).brainSilent ? { isErr: () => true, error: { message: 'AckType.TIMEOUT (256)' } } :
          ok({ romBootloaderActive: false, ramBootloaderActive: false });
      }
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
  const serial = { requestPort: async () => Object.assign(new EventTarget(), { getInfo: () => ({ usbProductId: 1281 }) }) } as unknown as Serial;
  await readV5(serial, 2, (message, percent) => steps.push([message, percent]));
  expect(steps).toEqual([
    ['Connecting to VEX…', undefined],
    ['Reading slot 3 via Brain USB…', undefined],
    ['Reading slot 3 via Brain USB: 0%', 0],
    ['Reading slot 3 via Brain USB: 33%', 33],
    ['Reading slot 3 via Brain USB: 100%', 100],
  ]);
});

it('keeps a port that answered until Disconnect or an unplug, and never one that did not', async () => {
  const { brainConnection, disconnectBrain, readV5 } = await import('../src/transfer/v5');
  disconnectBrain();
  const ports: EventTarget[] = [];
  const serial = { requestPort: async () => {
    const port = Object.assign(new EventTarget(), { getInfo: () => ({ usbProductId: 1281 }) });
    ports.push(port);
    return port;
  } } as unknown as Serial;
  const read = () => readV5(serial, 0, () => {});
  await read(); await read();
  expect(ports).toHaveLength(1);
  expect(brainConnection()).toEqual({ connected: 'V5 Brain via USB', notice: '', slots: null });
  const before = brainConnection();
  await read();
  expect(brainConnection()).toBe(before); // The same snapshot while nothing changes.

  disconnectBrain();
  expect(brainConnection()).toEqual({ connected: null, notice: '', slots: null });
  await read();
  expect(ports).toHaveLength(2);
  ports[1].dispatchEvent(new Event('disconnect'));
  expect(brainConnection()).toEqual({ connected: null, notice: 'The V5 Brain was unplugged. Plug it in and connect again.', slots: null });
  ports[0].dispatchEvent(new Event('disconnect')); // A port no longer kept changes nothing.
  expect(brainConnection().notice).toContain('unplugged');

  (globalThis as { brainSilent?: boolean }).brainSilent = true;
  try {
    await expect(read()).rejects.toThrow('choose the other one');
    expect(brainConnection().connected).toBeNull();
    // A kept port that stops answering is let go.
    (globalThis as { brainSilent?: boolean }).brainSilent = false;
    await read();
    (globalThis as { brainSilent?: boolean }).brainSilent = true;
    await expect(read()).rejects.toThrow();
    expect(brainConnection()).toEqual({ connected: null, notice: 'The VEX device stopped answering. Check that it is on, then connect again.', slots: null });
  } finally {
    (globalThis as { brainSilent?: boolean }).brainSilent = false;
  }
});
