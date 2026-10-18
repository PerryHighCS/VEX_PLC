import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const sample = (name: string) => fileURLToPath(new URL(`../../samples/${name}`, import.meta.url));
test('loads the production page under the Pages subpath and imports an export', async ({ page }) => {
  const failures: string[] = [];
  page.on('pageerror', error => failures.push(error.message));
  page.on('response', response => {
    if (response.status() >= 400) failures.push(`${response.status()} ${response.url()}`);
  });
  await page.goto('./');
  await expect(page).toHaveTitle('VEX PLC · MakersDeck converter');
  await page.getByLabel('MakersDeck JSON file').setInputFiles(sample('motorLatch.json'));
  await expect(page.getByRole('list', { name: 'Program tags' }).getByRole('listitem')).toHaveText(['I0', 'I1', 'Q0']);
  await expect(page.getByRole('status')).toHaveText('Imported motorLatch.json');
  await expect(page.getByRole('heading', { name: 'Ladder logic on VEX hardware.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download VEX PLC program' })).toBeDisabled();
  const cards = await page.locator('.workflow-cards > section').all();
  const bounds = await Promise.all(cards.map(card => card.boundingBox()));
  expect(bounds).toHaveLength(3);
  expect(bounds.every(box => box && Math.abs(box.y - bounds[0]!.y) < 1)).toBe(true);
  expect(bounds[0]!.x + bounds[0]!.width).toBeLessThan(bounds[1]!.x);
  expect(bounds[1]!.x + bounds[1]!.width).toBeLessThan(bounds[2]!.x);
  await page.screenshot({ path: test.info().outputPath('converter-desktop.png'), fullPage: true });
  expect(failures).toEqual([]);
});

test('shows errors and recovers with a valid program', async ({ page }) => {
  await page.goto('./');
  const input = page.getByLabel('MakersDeck JSON file');
  await input.setInputFiles({ name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{') });
  await expect(page.getByRole('alert')).toContainText('not valid JSON');
  await expect(page.getByRole('list', { name: 'Program tags' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Download VEX PLC program' })).toBeDisabled();
  await input.setInputFiles(sample('motorlatch-2.json'));
  await expect(page.getByRole('alert')).toContainText('TON');
  await input.setInputFiles(sample('temperature-threshold.plc.json'));
  await expect(page.getByRole('alert')).toContainText('FBD');
  await page.getByRole('button', { name: 'Load motor-latch example' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Program tags' }).getByRole('listitem')).toHaveText(['I0', 'I1', 'Q0']);
});

test('example is keyboard accessible on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('./');
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('MakersDeck JSON file')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Load motor-latch example' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('list', { name: 'Program tags' }).getByRole('listitem')).toHaveText(['I0', 'I1', 'Q0']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const cards = await page.locator('.workflow-cards > section').all();
  const bounds = await Promise.all(cards.map(card => card.boundingBox()));
  expect(bounds[0]!.y + bounds[0]!.height).toBeLessThan(bounds[1]!.y);
  expect(bounds[1]!.y + bounds[1]!.height).toBeLessThan(bounds[2]!.y);
  await page.screenshot({ path: test.info().outputPath('converter-mobile.png'), fullPage: true });
});
