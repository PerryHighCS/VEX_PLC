import { expect, it, vi } from 'vitest';

// Stand-ins for the Brain: only the calls that reading a slot makes.
vi.mock('@v5x/serial', () => {
  const ok = (value: unknown) => ({ isErr: () => false, value });
  return {
    V5SerialConnection: class {
      isConnected = true;
      async open() { return ok('opened'); }
      async getSystemStatus() {
        await (globalThis as { statusGate?: Promise<void> }).statusGate;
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
    // A read that fails, after which the Brain may or may not answer.
    const fail = (globalThis as { readFails?: 'silent' | 'answering' }).readFails;
    if (fail) {
      (globalThis as { brainSilent?: boolean }).brainSilent = fail === 'silent';
      throw new Error('AckType.TIMEOUT (256)');
    }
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
  expect(brainConnection()).toEqual({ connected: 'V5 Brain via USB', notice: '', slots: null, runtimes: null, busy: false });
  const before = brainConnection();
  await read();
  expect(brainConnection()).toEqual(before); // A transfer is busy only while it runs.
  expect(brainConnection()).toBe(brainConnection()); // The same snapshot while nothing changes.

  disconnectBrain();
  expect(brainConnection()).toEqual({ connected: null, notice: '', slots: null, runtimes: null, busy: false });
  await read();
  expect(ports).toHaveLength(2);
  ports[1].dispatchEvent(new Event('disconnect'));
  expect(brainConnection()).toEqual({ connected: null, notice: 'The V5 Brain was unplugged. Plug it in and connect again.', slots: null, runtimes: null, busy: false });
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
    expect(brainConnection()).toEqual({ connected: null, notice: 'The VEX device stopped answering. Check that it is on, then connect again.', slots: null, runtimes: null, busy: false });
  } finally {
    (globalThis as { brainSilent?: boolean }).brainSilent = false;
  }
});

it('stays disconnected when Disconnect comes during a transfer, and deletes or uploads only on the connected Brain', async () => {
  const { brainConnection, disconnectBrain, eraseSlotV5, readV5, uploadV5 } = await import('../src/transfer/v5');
  disconnectBrain();
  let prompts = 0;
  const serial = { requestPort: async () => {
    prompts += 1;
    return Object.assign(new EventTarget(), { getInfo: () => ({ usbProductId: 1281 }) });
  } } as unknown as Serial;
  await expect(eraseSlotV5(serial, 2, () => {})).rejects.toThrow('no longer connected');
  await expect(uploadV5(serial, 2, 'Latch', '{}', () => {})).rejects.toThrow('no longer connected');
  expect(prompts).toBe(0);

  await readV5(serial, 0, () => {});
  let release = () => {};
  (globalThis as { statusGate?: Promise<void> }).statusGate = new Promise(resolve => { release = resolve; });
  try {
    const reading = readV5(serial, 0, () => {});
    expect(brainConnection().busy).toBe(true);
    disconnectBrain();
    release();
    await reading;
  } finally {
    delete (globalThis as { statusGate?: Promise<void> }).statusGate;
  }
  expect(brainConnection()).toEqual({ connected: null, notice: '', slots: null, runtimes: null, busy: false });
  await readV5(serial, 0, () => {});
  expect(prompts).toBe(2);
});

it('lets the Brain go when it stops answering during a transfer, and keeps it after an ordinary refusal', async () => {
  const { brainConnection, disconnectBrain, readV5 } = await import('../src/transfer/v5');
  disconnectBrain();
  const serial = { requestPort: async () => Object.assign(new EventTarget(), { getInfo: () => ({ usbProductId: 1281 }) }) } as unknown as Serial;
  const flags = globalThis as { readFails?: 'silent' | 'answering'; brainSilent?: boolean };
  await readV5(serial, 0, () => {});
  expect(brainConnection().connected).toBe('V5 Brain via USB');
  try {
    flags.readFails = 'answering';
    await expect(readV5(serial, 0, () => {})).rejects.toThrow('TIMEOUT');
    expect(brainConnection().connected).toBe('V5 Brain via USB');
    flags.readFails = 'silent';
    await expect(readV5(serial, 0, () => {})).rejects.toThrow('TIMEOUT');
    expect(brainConnection()).toMatchObject({ connected: null, notice: expect.stringContaining('stopped answering during the transfer') });
  } finally {
    delete flags.readFails;
    flags.brainSilent = false;
  }
});
