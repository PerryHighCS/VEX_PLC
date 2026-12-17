import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { extractV5Program } from '../src/packaging/v5';
import type { Program } from '../src/ir/types';
import { runNative, latchScans, latchOutputs } from '../test-support/native';

const sample = (name: string) => fileURLToPath(new URL(`../../samples/${name}`, import.meta.url));
test('loads the production page under the Pages subpath and imports an export', async ({ page }) => {
  const failures: string[] = [];
  page.on('pageerror', error => failures.push(error.message));
  page.on('response', response => {
    if (response.status() >= 400) failures.push(`${response.status()} ${response.url()}`);
  });
  await page.goto('./makersdeck/');
  await expect(page).toHaveTitle('VEX PLC · MakersDeck converter');
  await expect(page.locator('.workflow-cards section.panel')).toHaveCount(1);
  await expect(page.getByLabel('Program file')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('import-only.png'), fullPage: true });
  await page.getByLabel('Program file').setInputFiles(sample('motorLatch.json'));
  await expect(page.getByRole('list', { name: 'Program tags' }).getByRole('listitem')).toHaveText(['I0', 'I1', 'Q0']);
  await expect(page.getByRole('status').filter({ hasText: 'Imported' })).toHaveText('Imported motorLatch.json');
  await expect(page.getByRole('heading', { name: 'Ladder logic on VEX hardware.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download VEX PLC program' })).toHaveCount(0);
  const cards = await page.locator('.workflow-cards section.panel').all();
  const bounds = await Promise.all(cards.map(card => card.boundingBox()));
  expect(bounds).toHaveLength(2);
  expect(bounds[0]!.x + bounds[0]!.width).toBeLessThan(bounds[1]!.x);
  expect(bounds[0]!.y).toBe(bounds[1]!.y);
  await expect(cards[0].getByRole('heading', { name: 'Program overview' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Change program' })).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByLabel('Program file')).toBeHidden();
  await page.getByRole('button', { name: 'Change program' }).click();
  await expect(page.getByLabel('Program file')).toBeVisible();
  await page.getByRole('button', { name: 'Close import' }).click();
  await expect(page.getByRole('button', { name: 'Change program' })).toBeFocused();
  const assignments = await page.locator('.assignment-grid fieldset').all();
  const assignmentBounds = await Promise.all(assignments.map(tile => tile.boundingBox()));
  expect(assignmentBounds.every(box => box && box.width >= 220 && box.x > bounds[1]!.x &&
    box.x + box.width < bounds[1]!.x + bounds[1]!.width)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('converter-desktop.png'), fullPage: true });
  expect(failures).toEqual([]);
});

test('shows errors and recovers with a valid program', async ({ page }) => {
  await page.goto('./makersdeck/');
  const input = page.getByLabel('Program file');
  await input.setInputFiles({ name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{') });
  await expect(page.getByRole('alert')).toContainText('not valid JSON');
  await expect(page.getByRole('list', { name: 'Program tags' })).toHaveCount(0);
  // A byte that is not UTF-8 is refused, not quietly replaced.
  const latch = readFileSync(sample('motorLatch.json'));
  const at = latch.indexOf('"programName": "') + 16;
  await input.setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.concat([latch.subarray(0, at), Buffer.from([0xc3]), latch.subarray(at)]) });
  await expect(page.getByRole('alert')).toContainText('bad.json is not valid UTF-8 text.');
  await expect(page.getByRole('list', { name: 'Program tags' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Download VEX PLC program' })).toHaveCount(0);
  await input.setInputFiles(sample('motorlatch-2.json'));
  await expect(page.getByRole('alert')).toContainText('TON');
  await input.setInputFiles(sample('temperature-threshold.plc.json'));
  await expect(page.getByRole('alert')).toContainText('FBD');
  const invalidGraph = JSON.parse(readFileSync(sample('motorLatch.json'), 'utf8'));
  invalidGraph.program.wires[0].from.nodeId = 36191;
  await input.setInputFiles({ name: 'cycle.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(invalidGraph)) });
  await expect(page.getByRole('alert')).toContainText('structural cycle');
  await expect(page.getByRole('button', { name: 'Download VEX PLC program' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Load motor-latch example' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Program tags' }).getByRole('listitem')).toHaveText(['I0', 'I1', 'Q0']);
});

test('example is keyboard accessible on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('./makersdeck/');
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Program file')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Load motor-latch example' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('list', { name: 'Program tags' }).getByRole('listitem')).toHaveText(['I0', 'I1', 'Q0']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const cards = await page.locator('.workflow-cards section.panel').all();
  const bounds = await Promise.all(cards.map(card => card.boundingBox()));
  expect(bounds[0]!.y + bounds[0]!.height).toBeLessThan(bounds[1]!.y);
  expect(bounds).toHaveLength(2);
  await page.screenshot({ path: test.info().outputPath('converter-mobile.png'), fullPage: true });
});


test('assigns motors and LEDs, catches shared ports, and resets on import', async ({ page }) => {
  await page.goto('./makersdeck/');
  await page.getByRole('button', { name: 'Load motor-latch example' }).click();
  const hardware = page.getByRole('region', { name: 'Assign inputs & outputs' });
  await expect(hardware.getByRole('group')).toHaveCount(3);
  await expect(hardware.getByRole('group', { name: 'Q0 · Motor' })).toBeVisible();
  await page.getByLabel('I0 port', { exact: true }).selectOption('A');
  await page.getByLabel('I1 port', { exact: true }).selectOption('A');
  await expect(page.getByLabel('I0 port', { exact: true })).toHaveAttribute('aria-invalid', 'true');
  await expect(hardware).toContainText('Port is also assigned to I1');
  await page.getByLabel('I1 port', { exact: true }).selectOption('B');
  await page.getByLabel('Q0 device', { exact: true }).selectOption('motor');
  await page.getByLabel('Q0 port', { exact: true }).selectOption('21');
  const velocity = page.getByLabel('Q0 velocity (%)', { exact: true });
  await velocity.fill('101');
  await expect(velocity).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('button', { name: 'Download VEX PLC program' })).toHaveCount(0);
  const hardwareBeforeReady = await hardware.boundingBox();
  await velocity.fill('65');
  await expect(hardware.getByRole('status')).toHaveText('3 of 3 tags assigned');
  const downloadButton = page.getByRole('button', { name: 'Download VEX PLC program' });
  await expect(downloadButton).toBeEnabled();
  const readyCards = await page.locator('.workflow-cards section.panel').all();
  const readyBounds = await Promise.all(readyCards.map(card => card.boundingBox()));
  expect(readyBounds).toHaveLength(2);
  const hardwareAfterReady = await hardware.boundingBox();
  expect(hardwareAfterReady!.width).toBe(hardwareBeforeReady!.width);
  expect(hardwareAfterReady!.x).toBe(hardwareBeforeReady!.x);
  await expect(readyCards[0].getByRole('button', { name: 'Download VEX PLC program' })).toBeEnabled();
  const overview = await page.locator('.summary').boundingBox();
  const downloadBounds = await downloadButton.boundingBox();
  expect(overview!.y + overview!.height).toBeLessThan(downloadBounds!.y);
  const downloadEvent = page.waitForEvent('download');
  await downloadButton.click();
  const downloaded = await downloadEvent;
  expect(downloaded.suggestedFilename()).toBe('motorLatch.vex-plc.json');
  const downloadPath = test.info().outputPath(downloaded.suggestedFilename());
  await downloaded.saveAs(downloadPath);
  const program = JSON.parse(readFileSync(downloadPath, 'utf8')) as Program;
  expect(program).toMatchObject({ format: 'vex-plc', version: 1, name: 'motorLatch', hardware: {
    I0: { device: 'digitalInput', port: 'A' }, I1: { device: 'digitalInput', port: 'B' },
    Q0: { device: 'motor', port: 21, mode: 'run', velocityPct: 65 },
  } });
  expect(runNative(readFileSync(downloadPath, 'utf8'), latchScans).map(scan => scan.Q0)).toEqual(latchOutputs);
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const mobileProgram = await page.getByRole('region', { name: 'motorLatch', exact: true }).boundingBox();
  const mobileHardware = await hardware.boundingBox();
  const mobileDownload = await downloadButton.boundingBox();
  expect(mobileProgram!.y + mobileProgram!.height).toBeLessThan(mobileHardware!.y);
  expect(mobileDownload!.y).toBeGreaterThan(mobileProgram!.y);
  expect(mobileDownload!.y + mobileDownload!.height).toBeLessThan(mobileProgram!.y + mobileProgram!.height);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByLabel('Q0 device', { exact: true }).selectOption('digitalOutput');
  await expect(downloadButton).toHaveCount(0);
  await expect(velocity).toHaveCount(0);
  await expect(page.getByLabel('Q0 port', { exact: true })).toHaveValue('');
  await page.getByLabel('Q0 port', { exact: true }).selectOption('A');
  await expect(page.getByLabel('I0 port', { exact: true })).toHaveAttribute('aria-invalid', 'true');
  await page.getByLabel('Q0 port', { exact: true }).selectOption('H');
  await expect(hardware.getByRole('status')).toHaveText('3 of 3 tags assigned');
  await page.getByLabel('Q0 device', { exact: true }).selectOption('threeWireMotor');
  await page.getByLabel('Q0 port', { exact: true }).selectOption('H');
  await page.getByLabel('Q0 direction', { exact: true }).selectOption('reverse');
  await expect(hardware.getByRole('status')).toHaveText('3 of 3 tags assigned');
  await expect(page.getByLabel('Q0 action', { exact: true })).toHaveCount(0);
  await page.getByLabel('Q0 device', { exact: true }).selectOption('servo');
  await page.getByLabel('Q0 port', { exact: true }).selectOption('H');
  await page.getByLabel('Q0 on position (%)', { exact: true }).fill('100');
  await page.getByLabel('Q0 off position (%)', { exact: true }).fill('0');
  await expect(velocity).toHaveCount(0);
  await expect(hardware.getByRole('status')).toHaveText('3 of 3 tags assigned');
  await page.getByLabel('Q0 device', { exact: true }).selectOption('motor');
  await page.getByLabel('Q0 port', { exact: true }).selectOption('1');
  const sidebarBefore = await page.locator('.program-sidebar').boundingBox();
  await page.getByLabel('Q0 action', { exact: true }).selectOption('position');
  await expect(page.getByLabel('Q0 direction', { exact: true })).toHaveCount(0);
  const target = page.getByLabel('Q0 target position (°)', { exact: true });
  await expect(target).toHaveAttribute('aria-invalid', 'true');
  await expect(downloadButton).toHaveCount(0);
  await target.fill('-360');
  await page.getByLabel('Q0 stop mode', { exact: true }).selectOption('hold');
  await expect(hardware.getByRole('status')).toHaveText('3 of 3 tags assigned');
  await expect(downloadButton).toBeEnabled();
  const positionEvent = page.waitForEvent('download');
  await downloadButton.click();
  const positionFile = await positionEvent;
  const positionPath = test.info().outputPath('position.vex-plc.json');
  await positionFile.saveAs(positionPath);
  expect(JSON.parse(readFileSync(positionPath, 'utf8')).hardware.Q0).toEqual({
    device: 'motor', port: 1, mode: 'position', velocityPct: 65, targetPositionDeg: -360, stopMode: 'hold',
  });
  expect(runNative(readFileSync(positionPath, 'utf8'), latchScans).map(scan => scan.Q0)).toEqual(latchOutputs);
  await expect(page.getByRole('button', { name: 'Download VEX binary' })).toHaveAccessibleDescription('For manual upload to a VEX Brain');
  const binaryEvent = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download VEX binary' }).click();
  const binary = await binaryEvent;
  expect(binary.suggestedFilename()).toBe('motorLatch.bin');
  const binaryPath = test.info().outputPath(binary.suggestedFilename());
  await binary.saveAs(binaryPath);
  const bytes = readFileSync(binaryPath);
  const marker = Buffer.from('VEXPLC_PAYLOAD_V2');
  const slot = bytes.indexOf(marker);
  expect(slot).toBeGreaterThan(0);
  const header = slot + marker.length;
  const payload = bytes.subarray(header + 12, header + 12 + bytes.readUInt32LE(header + 4));
  expect(payload).toEqual(readFileSync(positionPath));
  expect(extractV5Program(bytes)).toBe(readFileSync(positionPath, 'utf8'));
  expect(runNative(payload.toString('utf8'), latchScans).map(scan => scan.Q0)).toEqual(latchOutputs);
  const sidebarAfter = await page.locator('.program-sidebar').boundingBox();
  expect(sidebarAfter!.height).toBe(sidebarBefore!.height);
  expect(sidebarAfter!.width).toBe(sidebarBefore!.width);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('motor-position-settings.png'), fullPage: true });
  await page.getByLabel('Q0 action', { exact: true }).selectOption('run');
  await expect(target).toHaveCount(0);
  await expect(page.getByLabel('Q0 direction', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Change program' }).click();
  await expect(hardware.getByRole('status')).toHaveText('3 of 3 tags assigned');
  await page.getByRole('button', { name: 'Load motor-latch example' }).click();
  await expect(page.getByLabel('I0 port', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Q0 device', { exact: true })).toHaveValue('');
  await expect(hardware.getByRole('status')).toHaveText('0 of 3 tags assigned');
  await expect(downloadButton).toHaveCount(0);
  await page.getByRole('button', { name: 'Change program' }).click();
  await page.getByLabel('Program file').setInputFiles({ name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{') });
  await expect(page.getByRole('alert')).toContainText('not valid JSON');
  await expect(page.locator('.workflow-cards section.panel')).toHaveCount(1);
  await expect(page.getByLabel('Program file')).toBeVisible();
});

test('requires a slot and handles a dismissed VEX port picker', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'serial', {
      configurable: true,
      value: {
        async requestPort(options: { filters: { usbProductId: number }[] }) {
          document.documentElement.dataset.vexPorts = options.filters.map(filter => filter.usbProductId).join(',');
          throw new DOMException('Picker dismissed', 'NotFoundError');
        },
      },
    });
  });
  await page.goto('./makersdeck/');
  await page.getByRole('button', { name: 'Load motor-latch example' }).click();
  await page.getByLabel('I0 port', { exact: true }).selectOption('A');
  await page.getByLabel('I1 port', { exact: true }).selectOption('B');
  await page.getByLabel('Q0 device', { exact: true }).selectOption('motor');
  await page.getByLabel('Q0 port', { exact: true }).selectOption('1');
  const upload = page.getByRole('button', { name: 'Upload to VEX' });
  await expect(upload).toBeDisabled();
  await page.getByLabel('Brain slot (replaces its program)').selectOption({ label: 'Slot 3' });
  await upload.click();
  await expect(page.locator('html')).toHaveAttribute('data-vex-ports', '1281,1283');
  await expect(upload).toBeEnabled();
  await page.getByText('Download from Brain', { exact: true }).click();
  const readback = page.getByRole('button', { name: 'Download PLC JSON' });
  await expect(readback).toBeDisabled();
  await page.getByLabel('Slot to read').selectOption({ label: 'Slot 3' });
  await readback.click();
  await expect(readback).toBeEnabled();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('reopens recovered PLC JSON with its saved hardware settings', async ({ page }) => {
  const fixture = fileURLToPath(new URL('../../vex/tests/fixtures/latch.vex-plc.json', import.meta.url));
  await page.goto('./makersdeck/');
  await page.getByLabel('Program file').setInputFiles(fixture);
  await expect(page.getByRole('heading', { name: 'synthetic-controller-latch' })).toBeVisible();
  await expect(page.getByLabel('I0 port', { exact: true })).toHaveValue('A');
  await expect(page.getByLabel('Q0 port', { exact: true })).toHaveValue('1');
  await expect(page.getByLabel('Q0 stop mode', { exact: true })).toHaveValue('brake');
  await page.getByLabel('Q0 velocity (%)', { exact: true }).fill('25');
  const event = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download VEX PLC program' }).click();
  const file = await event;
  const path = test.info().outputPath(file.suggestedFilename());
  await file.saveAs(path);
  const json = readFileSync(path, 'utf8');
  expect(JSON.parse(json).hardware.Q0.velocityPct).toBe(25);
  expect(runNative(json, latchScans).map(scan => scan.Q0)).toEqual(latchOutputs);
});

test('offers VEX LEDs separately from digital outputs', async ({ page }) => {
  await page.goto('./makersdeck/');
  await page.getByRole('button', { name: 'Load motor-latch example' }).click();
  await page.getByLabel('I0 port', { exact: true }).selectOption('A');
  await page.getByLabel('I1 port', { exact: true }).selectOption('B');
  const download = page.getByRole('button', { name: 'Download VEX PLC program' });
  for (const [label, device] of [['VEX LED', 'led'], ['Digital output', 'digitalOutput']]) {
    await page.getByLabel('Q0 device', { exact: true }).selectOption({ label });
    await expect(download).toHaveCount(0);
    await page.getByLabel('Q0 port', { exact: true }).selectOption('H');
    const event = page.waitForEvent('download');
    await download.click();
    const path = test.info().outputPath(`${device}.json`);
    await (await event).saveAs(path);
    const json = readFileSync(path, 'utf8');
    expect(JSON.parse(json).hardware.Q0).toEqual({ device, port: 'H' });
    expect(runNative(json, latchScans).map(scan => scan.Q0)).toEqual(latchOutputs);
    // The downloaded program opens again with the same device.
    await page.getByRole('button', { name: 'Change program' }).click();
    await page.getByLabel('Program file').setInputFiles(path);
    await expect(page.getByLabel('Q0 device', { exact: true })).toHaveValue(device);
  }
});

test('imports a downloaded VEX binary with its hardware settings', async ({ page }) => {
  await page.goto('./makersdeck/');
  const input = page.getByLabel('Program file');
  // The application template carries the bench latch, with no ladder editor diagram.
  await input.setInputFiles(fileURLToPath(new URL('../public/vex/plc-template.bin', import.meta.url)));
  await expect(page.getByText('Imported plc-template.bin')).toBeVisible();
  await expect(page.getByText('3 of 3 tags assigned')).toBeVisible();
  const event = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download VEX binary' }).click();
  const path = test.info().outputPath('again.bin');
  await (await event).saveAs(path);
  const program = extractV5Program(readFileSync(path));
  expect(runNative(program, [{}]).length).toBe(1);
  await page.getByRole('button', { name: 'Change program' }).click();
  await input.setInputFiles(path);
  await expect(page.getByText('Imported again.bin')).toBeVisible();
  await expect(page.getByText('3 of 3 tags assigned')).toBeVisible();
  await page.getByRole('button', { name: 'Change program' }).click();
  await input.setInputFiles({ name: 'other.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(64) });
  await expect(page.getByRole('alert')).toContainText('no VEX PLC program slot');
});
