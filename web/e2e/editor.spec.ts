import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { crc32, gunzipSync, gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { extractV5Payload } from '../src/packaging/v5';
import type { Project } from '../src/project/types';
import { fakeBrain } from '../test-support/brain';
import { runNative, latchOutputs, latchScans } from '../test-support/native';

const toolbar = (page: Page) => page.getByRole('group', { name: 'Add to ladder' });
const splits: Record<string, 'Contact' | 'Coil'> = {
  'Normally open': 'Contact', 'Normally closed': 'Contact', 'Rising edge': 'Contact', 'Falling edge': 'Contact', Coil: 'Coil', Set: 'Coil', Reset: 'Coil',
};
/** Click a toolbar button. A contact or coil type the split button does not show is chosen from its list. */
async function add(page: Page, name: string) {
  const kind = splits[name];
  const main = kind && toolbar(page).getByRole('group', { name: kind }).getByRole('button').first();
  if (!main || (await main.textContent()) === name) return (main ?? toolbar(page).getByRole('button', { name, exact: true })).click();
  await toolbar(page).getByRole('button', { name: `Choose ${kind.toLowerCase()} type` }).click();
  await page.getByRole('list', { name: `${kind} types` }).getByRole('button', { name, exact: true }).click();
}
const rungs = (page: Page) => page.getByRole('list', { name: 'Ladder rungs' }).getByRole('listitem');
const elements = (page: Page) => rungs(page).getByRole('button', { name: /^(Normally|Rising|Falling|Coil|Set coil|Reset coil)/ });
async function menu(page: Page, ...items: string[]) {
  await page.getByRole('button', { name: 'Program menu' }).click();
  for (const name of items) await page.getByRole('button', { name, exact: true }).click();
}
/** Choose a menu item that replaces changed work, and discard the changes when asked. */
async function discardFor(page: Page, ...items: string[]) {
  await menu(page, items[0]);
  await page.getByRole('dialog', { name: 'Discard unsaved changes?' }).getByRole('button', { name: 'Discard changes' }).click();
  for (const name of items.slice(1)) await page.getByRole('button', { name, exact: true }).click();
}
const tagField = (page: Page) => page.getByRole('combobox', { name: 'Tag', exact: true });
/** Enter takes the first choice: a matching tag, or else a new one of the element's usual type. */
async function useTag(page: Page, name: string, newType?: string) {
  await tagField(page).fill(name);
  if (newType) await page.getByRole('option', { name: `New ${newType} “${name}”` }).click();
  else await tagField(page).press('Enter');
  await expect(tagField(page)).toHaveValue(name);
  await expect(page.getByRole('listbox')).toBeHidden();
}
async function downloaded(page: Page, button: string) {
  const inMenu = ['Save', 'Export VEX binary'].includes(button);
  const event = page.waitForEvent('download');
  if (inMenu) await menu(page, button);
  else await page.getByRole('button', { name: button, exact: true }).click();
  const file = await event;
  const path = test.info().outputPath(file.suggestedFilename());
  await file.saveAs(path);
  return path;
}
const tagList = (page: Page) => page.getByRole('region', { name: /^Tags/ });
const tagsToggle = (page: Page) => page.getByRole('button', { name: /^Tags(,|$)/ });
/** A tag's row in the tag list, which opens it in place. Its name is the tag's, then what it needs. */
const tagRow = (page: Page, name: string) => tagList(page).getByRole('button', { name: new RegExp(`^${name}(:|,|$)`) });
async function showTags(page: Page) {
  if (await tagsToggle(page).getAttribute('aria-expanded') === 'false') await tagsToggle(page).click();
}
async function openTag(page: Page, name: string) {
  await showTags(page);
  if (await tagRow(page, name).getAttribute('aria-expanded') !== 'true') await tagRow(page, name).click();
  await expect(tagRow(page, name)).toHaveAttribute('aria-expanded', 'true');
}
/** Choose a device (inputs have only one) and port where the tag opens in the tag list. */
async function setUp(page: Page, tag: string, port: string, device?: string) {
  await openTag(page, tag);
  if (device) await page.getByLabel(`${tag} device`, { exact: true }).selectOption(device);
  await page.getByLabel(`${tag} port`, { exact: true }).selectOption(port);
  await expect(tagRow(page, tag)).toContainText('✓');
  await tagRow(page, tag).click();
  await expect(tagRow(page, tag)).toHaveAttribute('aria-expanded', 'false');
}
async function mapLatch(page: Page) {
  await setUp(page, 'Start', 'A');
  await setUp(page, 'Stop', 'B');
  await setUp(page, 'Motor', 'H', 'led');
}
const brain = (page: Page) => page.getByRole('dialog', { name: 'Upload to Brain' });
/** A program stored in slot 3 of the fake Brain. */
/** Settings of a VEX PLC program packaged with Brain application version 1. */
const stampedIni = '[project]\nide         = "VEXPLC 1"\n[program]\nversion     = "1"\nname        = "From the Brain"\nslot        = "2"\ndescription = "Kept as it was"\n';
const stored = JSON.stringify({ format: 'vex-plc-project', version: 1, name: 'From the Brain', tags: [],
  rungs: [{ id: 1, comment: 'Stored rung', elements: [] }], hardware: {} });
const prompts = (page: Page) => page.evaluate(() => (window as unknown as { portPrompts: number }).portPrompts);
/** Connect from the Brain panel, as every transfer needs. */
async function connect(panel: Locator) {
  await panel.getByRole('button', { name: 'Connect' }).click();
  await expect(panel.locator('.brain-connection [role="status"]')).toHaveText('Connected: V5 Brain via USB');
}
async function downloadBinary(page: Page) {
  const path = await downloaded(page, 'Export VEX binary');
  return extractV5Payload(readFileSync(path));
}

test('draws, maps, and packages a latch that runs in the C++ runtime', async ({ page }) => {
  const failures: string[] = [];
  page.on('pageerror', error => failures.push(error.message));
  page.on('response', response => { if (response.status() >= 400) failures.push(`${response.status()} ${response.url()}`); });
  await page.goto('./');
  await expect(page).toHaveTitle('VEX PLC · Ladder editor');
  await page.getByLabel('Program name').fill('My latch');
  await page.getByLabel('Program name').press('Enter');

  await add(page, 'Normally open'); await useTag(page, 'Start');
  await add(page, 'Branch');
  await add(page, 'Normally open'); await useTag(page, 'Motor', 'output');
  await rungs(page).getByRole('button', { name: /^Rung 1/ }).click();
  await add(page, 'Normally closed'); await useTag(page, 'Stop');
  await add(page, 'Coil');
  await expect(page.getByText('2 problems to fix')).toBeVisible();
  await page.getByRole('button', { name: 'Program menu' }).click();
  await expect(page.getByRole('button', { name: 'Upload to Brain', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Upload to Brain', exact: true })).toContainText('Fix the ladder problems first');
  await page.keyboard.press('Escape');
  await useTag(page, 'Motor');
  await expect(page.getByText('No errors. Next, set up')).toBeVisible();
  await expect(elements(page)).toHaveCount(4);
  await page.screenshot({ path: test.info().outputPath('editor-desktop.png'), fullPage: true });

  await page.getByRole('button', { name: 'Program menu' }).click();
  for (const name of ['Upload to Brain', 'Export VEX binary']) {
    await expect(page.getByRole('button', { name, exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name, exact: true })).toContainText('Set up the tags first');
  }
  await expect(page.getByRole('button', { name: 'Download from Brain', exact: true })).toBeEnabled();
  await page.screenshot({ path: test.info().outputPath('menu-blocked.png') });
  await page.keyboard.press('Escape');
  await mapLatch(page);
  await expect(page.getByText('No errors. Ready to upload.')).toBeVisible();
  const payload = await downloadBinary(page);
  const scans = [[0, 0], [1, 0], [0, 0], [0, 1], [0, 0], [1, 0], [1, 1]].map(([Start, Stop]) => ({ Start: !!Start, Stop: !!Stop }));
  expect(runNative(payload.program, scans).map(scan => scan.Motor)).toEqual(latchOutputs);
  expect(JSON.parse(payload.program)).toMatchObject({ version: 2, name: 'My latch', hardware: { Motor: { device: 'led', port: 'H' } } });

  // The slot carries the same project that Save writes, and Open restores it exactly.
  const saved = await downloaded(page, 'Save');
  expect(saved).toMatch(/My_latch\.vex-ladder\.json$/);
  expect(payload.project).toBe(readFileSync(saved, 'utf8'));
  await menu(page, 'New');
  await expect(elements(page)).toHaveCount(0);
  await page.getByLabel('Open a ladder project').setInputFiles(saved);
  await expect(page.getByText('Opened My_latch.vex-ladder.json.')).toBeVisible();
  await showTags(page);
  await expect(tagRow(page, 'Motor')).toHaveAccessibleName(/^Motor: VEX LED, port H,/);
  expect(readFileSync(await downloaded(page, 'Save'), 'utf8')).toBe(payload.project);
  expect(failures).toEqual([]);
});

test('runs rungs in order and drives two coils from one rung', async ({ page }) => {
  await page.goto('./');
  await add(page, 'Normally open'); await useTag(page, 'In');
  await add(page, 'Coil'); await useTag(page, 'Bit', 'internal bit');
  await add(page, 'Coil'); await useTag(page, 'Direct');
  await page.getByRole('button', { name: 'Add rung', exact: true }).click();
  await add(page, 'Normally open');
  await useTag(page, 'Bit');
  await add(page, 'Coil'); await useTag(page, 'Later');
  await expect(page.getByText('No errors. Next, set up')).toBeVisible();
  await setUp(page, 'In', 'A');
  await setUp(page, 'Direct', 'B', 'digitalOutput');
  await setUp(page, 'Later', 'C', 'digitalOutput');
  const { program } = await downloadBinary(page);
  expect(runNative(program, [{ In: true }, { In: false }])).toEqual([
    { In: true, Bit: true, Direct: true, Later: true }, { In: false, Bit: false, Direct: false, Later: false }]);
});

test('adds edge contacts and set and reset coils from the split buttons', async ({ page }) => {
  await page.goto('./');
  // By keyboard: open the contact list, move to Rising edge, and choose it.
  const arrow = toolbar(page).getByRole('button', { name: 'Choose contact type' });
  await arrow.focus();
  await page.keyboard.press('Enter');
  const contacts = page.getByRole('list', { name: 'Contact types' });
  await expect(contacts).toBeVisible();
  await expect(contacts.getByRole('button', { name: 'Normally open' })).toHaveAttribute('aria-current', 'true');
  await page.keyboard.press('Escape');
  await expect(contacts).toBeHidden();
  await expect(arrow).toBeFocused();
  // In a short window the list opens wherever there is more room, scrolls inside, and closes on resize.
  // Let each window resize land first: a late resize event would close the list just opened.
  const resize = async (height: number) => {
    await page.setViewportSize({ width: 1280, height });
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  };
  await resize(330);
  await page.keyboard.press('Enter');
  // Measure the placed box, not the list inside it, which keeps its full height while it scrolls.
  const placed = page.locator('.split-list[data-placed]:popover-open');
  await expect(placed).toBeVisible();
  const box = (await placed.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(330);
  await contacts.getByRole('button', { name: 'Falling edge' }).scrollIntoViewIfNeeded();
  await expect(contacts.getByRole('button', { name: 'Falling edge' })).toBeInViewport({ ratio: 1 });
  await expect(contacts).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(contacts).toBeHidden();
  // Rendered boxes, with the real padding and border: pin the button near the window's edge.
  const pinned = await page.addStyleTag({ content: '.toolbar .split[aria-label="Contact"] { position: fixed; top: 30px; left: 10px; z-index: 9; }' });
  const button = (await arrow.boundingBox())!;
  for (const [height, opens] of [[Math.ceil(button.y + button.height) + 90, true], [Math.ceil(button.y + button.height) + 20, false]] as const) {
    await resize(height);
    await arrow.click();
    if (!opens) { await expect(contacts).toBeHidden(); continue; }
    await expect(placed).toBeVisible();
    const shown = (await placed.boundingBox())!;
    expect(shown.y).toBeGreaterThanOrEqual(0);
    expect(shown.y + shown.height).toBeLessThanOrEqual(height);
    await page.keyboard.press('Escape');
  }
  await pinned.evaluate(style => (style as Element).remove());
  await page.setViewportSize({ width: 1280, height: 720 });
  await arrow.focus();
  await page.keyboard.press('Enter');
  for (let i = 0; i < 3; ++i) await page.keyboard.press('Tab');
  await expect(contacts.getByRole('button', { name: 'Rising edge' })).toBeFocused();
  await page.screenshot({ path: test.info().outputPath('contact-types.png'), clip: { x: 0, y: 0, width: 900, height: 420 } });
  await page.keyboard.press('Enter');
  await expect(contacts).toBeHidden();
  const contactMain = toolbar(page).getByRole('group', { name: 'Contact' }).getByRole('button').first();
  await expect(contactMain).toHaveText('Rising edge');
  await expect(contactMain).toBeFocused();
  await expect(page.getByRole('heading', { name: 'Rising edge contact' })).toBeVisible();
  await useTag(page, 'Press');
  await add(page, 'Set'); await useTag(page, 'Light');
  await expect(page.getByRole('heading', { name: 'Set coil' })).toBeVisible();
  // The main part now adds the type chosen last.
  await page.getByRole('button', { name: 'Add rung', exact: true }).click();
  await contactMain.click(); await useTag(page, 'Press');
  await page.getByLabel('Contact type', { exact: true }).selectOption('falling');
  await expect(page.getByRole('heading', { name: 'Falling edge contact' })).toBeVisible();
  await add(page, 'Set'); await useTag(page, 'Light');
  await page.getByLabel('Coil type', { exact: true }).selectOption('reset');
  await expect(rungs(page).getByRole('button', { name: 'Reset coil, Light' })).toBeVisible();
  await expect(page.getByText('No errors. Next, set up')).toBeVisible();
  // An ordinary coil on the same tag is a problem.
  await add(page, 'Coil');
  await expect(page.getByRole('button', { name: 'Coil', exact: true })).toBeVisible();
  await useTag(page, 'Light');
  await expect(page.getByText('1 problem to fix')).toBeVisible();
  await expect(rungs(page).getByRole('button', { name: /^Coil, Light\. Problem: Light has both a coil and set or reset coils/ })).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('No errors. Next, set up')).toBeVisible();

  await setUp(page, 'Press', 'A');
  await setUp(page, 'Light', 'H', 'led');
  const { program } = await downloadBinary(page);
  expect(JSON.parse(program).networks.map((network: { evaluate: unknown[] }) => network.evaluate)).toEqual([
    [['CONST', true], ['READ', 'Press'], ['RISE'], ['AND'], ['SET', 'Light']],
    [['CONST', true], ['READ', 'Press'], ['FALL'], ['AND'], ['RESET', 'Light']],
  ]);
  // Held at start: no pulse. Light comes on at the press and goes off at the release.
  const presses = [true, false, true, true, false, false];
  expect(runNative(program, presses.map(Press => ({ Press }))).map(scan => scan.Light)).toEqual([false, false, true, true, false, false]);
});

test('builds compares and a Move on integer tags, names wrong types, and saves them', async ({ page }) => {
  await page.goto('./');
  await page.getByLabel('Program name').fill('Counting');
  // An integer tag with a start value, from the tag list.
  await showTags(page);
  await page.getByLabel('New tag name').fill('Count');
  await page.getByLabel('New tag type').selectOption('Integer');
  await page.getByRole('button', { name: 'Add tag' }).click();
  const start = page.getByRole('textbox', { name: 'Start value of Count' });
  await expect(start).toHaveValue('0');
  await start.fill('12.5');
  await start.press('Enter');
  await expect(page.getByRole('alert').filter({ hasText: 'Enter a whole number' })).toBeVisible();
  await start.fill('-4');
  await start.press('Enter');
  await expect(start).toHaveValue('-4');

  // Rung 1: Count > 5 lights Lamp. The compare and its tag come from the toolbar and the Inspector.
  await page.getByRole('button', { name: 'Choose compare type' }).click();
  await page.getByRole('list', { name: 'Compare types' }).getByRole('button', { name: 'Greater than' }).click();
  const compare = rungs(page).getByRole('button', { name: /^Greater than compare contact, \? > 0/ });
  await expect(compare).toBeVisible();
  const tagField = page.getByRole('combobox', { name: 'Tag', exact: true });
  await tagField.fill('Count');
  await tagField.press('Enter');
  const number = page.getByRole('textbox', { name: 'Compared with, number' });
  await number.fill('5');
  await number.press('Enter');
  await expect(rungs(page).getByRole('button', { name: /^Greater than compare contact, Count > 5/ })).toBeVisible();
  await page.getByRole('button', { name: 'Coil', exact: true }).click();
  await tagField.fill('Lamp');
  await page.getByRole('option', { name: 'New output “Lamp”' }).click();

  // A bit is refused where an integer belongs, and the reverse is named on the drawing.
  await rungs(page).getByRole('button', { name: /^Greater than compare contact/ }).click();
  await tagField.fill('Lamp');
  await expect(page.getByRole('alert').filter({ hasText: 'Lamp is a bit. This needs an integer, timer, or counter tag.' })).toBeVisible();
  await tagField.press('Escape');

  // Rung 2: Lamp moves the tag Limit, a new integer, into Count.
  await page.getByRole('button', { name: 'Add rung' }).click();
  // Compares have their own button, so the contact button still adds a normally open contact.
  await expect(toolbar(page).getByRole('button', { name: 'Greater than' })).toBeVisible();
  await add(page, 'Normally open');
  await tagField.fill('Lamp');
  await tagField.press('Enter');
  await page.getByRole('button', { name: 'Choose coil type' }).click();
  await page.getByRole('list', { name: 'Coil types' }).getByRole('button', { name: 'Move' }).click();
  await tagField.fill('Count');
  await tagField.press('Enter');
  await page.getByRole('group', { name: 'Value to move', exact: true }).getByRole('radio', { name: 'A tag' }).check();
  const valueTag = page.getByRole('combobox', { name: 'Value to move tag' });
  await valueTag.fill('Limit');
  await page.getByRole('option', { name: 'New integer “Limit”' }).click();
  await expect(rungs(page).getByRole('button', { name: /^Move coil, Limit → Count/ })).toBeVisible();
  // Rung 1 compares Count before rung 2 moves into it, so it sees the scan before: a warning, not an error.
  await expect(page.getByText('No errors, 1 warning.')).toBeVisible();
  await expect(rungs(page).getByRole('button', { name: /^Greater than compare contact, Count > 5\. Warning: Count is read here before rung 2 sets it/ })).toBeVisible();

  // The tag picker refuses the integer for a bit contact.
  await rungs(page).getByRole('button', { name: /^Normally open contact, Lamp/ }).click();
  await page.getByLabel('Contact type', { exact: true }).selectOption('Normally closed');
  await tagField.fill('Count');
  await expect(page.getByRole('alert').filter({ hasText: 'Count is an integer tag.' })).toBeVisible();
  await tagField.press('Escape');

  // Saved as the project format describes, and Open restores it exactly.
  const saved = await downloaded(page, 'Save');
  const text = readFileSync(saved, 'utf8');
  const project = JSON.parse(text) as Project;
  expect(project.tags).toEqual([
    { name: 'Count', role: 'internal', comment: '', type: 'int', initial: -4 },
    { name: 'Lamp', role: 'output', comment: '' },
    { name: 'Limit', role: 'internal', comment: '', type: 'int', initial: 0 },
  ]);
  expect(project.rungs.map(rung => rung.elements.map(element => element.type === 'branch' ? element : { ...element, id: 0 }))).toEqual([
    [{ type: 'gt', id: 0, tag: 'Count', value: 5 }, { type: 'coil', id: 0, tag: 'Lamp' }],
    [{ type: 'nc', id: 0, tag: 'Lamp' }, { type: 'move', id: 0, tag: 'Count', value: 'Limit' }],
  ]);
  await menu(page, 'New');
  await page.getByLabel('Open a ladder project').setInputFiles(saved);
  await expect(rungs(page).getByRole('button', { name: /^Move coil, Limit → Count/ })).toBeVisible();
  expect(readFileSync(await downloaded(page, 'Save'), 'utf8')).toBe(text);
});

test('builds a timer, a counter, and a Reset coil, names wrong types, and runs them in the C++ runtime', async ({ page }) => {
  await page.goto('./');
  await page.getByLabel('Program name').fill('Timing');
  // A timer from the tag list: internal, with neither a port nor a start value.
  await showTags(page);
  await page.getByLabel('New tag name').fill('Delay');
  await page.getByLabel('New tag type').selectOption('Timer');
  await page.getByRole('button', { name: 'Add tag' }).click();
  // The new tag opens, and typing goes on in its name.
  await expect(page.getByLabel('Name of Delay', { exact: true })).toBeFocused();
  await expect(page.getByLabel('Type of Delay')).toHaveValue('timer');
  await expect(tagList(page).locator('.tag-body')).toContainText('No port needed.');

  // Rung 1: Go runs Delay, an on-delay timer with a 1500 ms preset. A bit is refused for the timer.
  await add(page, 'Normally open'); await useTag(page, 'Go', 'input');
  await toolbar(page).getByRole('button', { name: 'Choose timer and counter type' }).click();
  await expect(page.getByRole('list', { name: 'Timer and counter types' }).getByRole('button')).toHaveText(
    [/On-delay timer$/, /Off-delay timer$/, /Pulse timer$/, /Count up$/, /Count down$/, /Reset timer or counter$/]);
  await page.getByRole('list', { name: 'Timer and counter types' }).getByRole('button', { name: 'On-delay timer' }).click();
  await expect(toolbar(page).getByRole('button', { name: 'On-delay timer' })).toHaveAttribute('title', 'Add an on-delay timer coil');
  await tagField(page).fill('Go');
  await expect(page.getByRole('alert').filter({ hasText: 'Go is a bit. This needs a timer tag.' })).toBeVisible();
  await useTag(page, 'Delay');
  const preset = page.getByRole('textbox', { name: 'Preset (milliseconds), number' });
  await preset.fill('1500');
  await preset.press('Enter');
  await expect(rungs(page).getByRole('button', { name: /^On-delay timer coil, Delay, 1500 ms/ })).toBeVisible();

  // Rung 2: each time Delay finishes, Hits, a new counter, counts up toward 2.
  await page.getByRole('button', { name: 'Add rung' }).click();
  await add(page, 'Normally open'); await useTag(page, 'Delay');
  await toolbar(page).getByRole('button', { name: 'Choose timer and counter type' }).click();
  await page.getByRole('list', { name: 'Timer and counter types' }).getByRole('button', { name: 'Count up' }).click();
  await useTag(page, 'Hits', 'counter');
  const count = page.getByRole('textbox', { name: 'Preset, number' });
  await count.fill('2');
  await count.press('Enter');
  await expect(rungs(page).getByRole('button', { name: /^Count up coil, Hits, preset 2/ })).toBeVisible();

  // Rung 3: Clear resets Hits. A timer coil cannot use the counter, and a second runner is named.
  await page.getByRole('button', { name: 'Add rung' }).click();
  await add(page, 'Normally open'); await useTag(page, 'Clear', 'input');
  await toolbar(page).getByRole('button', { name: 'Choose timer and counter type' }).click();
  await page.getByRole('list', { name: 'Timer and counter types' }).getByRole('button', { name: 'Reset timer or counter' }).click();
  await useTag(page, 'Hits');
  await page.getByLabel('Timer and counter type', { exact: true }).selectOption('ctu');
  await expect(rungs(page).getByRole('button', { name: /^Count up coil, Hits, preset 0\. Problem: Another counter coil already counts Hits/ })).toBeVisible();
  await page.getByLabel('Timer and counter type', { exact: true }).selectOption('ton');
  await expect(rungs(page).getByRole('button', { name: /^On-delay timer coil, Hits, 0 ms\. Problem: Hits is a counter\./ })).toBeVisible();
  await page.getByLabel('Timer and counter type', { exact: true }).selectOption('res');
  await expect(rungs(page).getByRole('button', { name: /^Reset timer or counter coil, Hits$/ })).toBeVisible();

  // Rung 4: Light shows the counter's done bit.
  await page.getByRole('button', { name: 'Add rung' }).click();
  await add(page, 'Normally open'); await useTag(page, 'Hits');
  await add(page, 'Coil'); await useTag(page, 'Light', 'output');
  await expect(page.getByText('No errors. Next, set up')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('timer-counter.png') });

  const saved = JSON.parse(readFileSync(await downloaded(page, 'Save'), 'utf8')) as Project;
  expect(saved.tags.filter(tag => tag.type)).toEqual([
    { name: 'Delay', role: 'internal', comment: '', type: 'timer' }, { name: 'Hits', role: 'internal', comment: '', type: 'counter' }]);

  await setUp(page, 'Go', 'A');
  await setUp(page, 'Clear', 'B');
  await setUp(page, 'Light', 'H', 'led');
  const { program } = await downloadBinary(page);
  expect(JSON.parse(program).networks.map((network: { evaluate: unknown[] }) => network.evaluate)).toEqual([
    [['CONST', true], ['READ', 'Go'], ['AND'], ['TON', 'Delay', 1500]],
    [['CONST', true], ['READ', 'Delay'], ['AND'], ['CTU', 'Hits', 2]],
    [['CONST', true], ['READ', 'Clear'], ['AND'], ['RES', 'Hits']],
    [['CONST', true], ['READ', 'Hits'], ['AND'], ['WRITE', 'Light']],
  ]);
  // Go is held for 1500 ms twice; the second finish counts Hits to 2, which lights Light until Clear.
  const steps: [Record<string, boolean>, number][] = [
    [{ Go: true }, 0], [{ Go: true }, 1500], [{}, 1520], [{ Go: true }, 1540], [{ Go: true }, 3040], [{ Clear: true }, 3060]];
  const scans = runNative(program, steps.map(([inputs]) => inputs), steps.map(([, time]) => time));
  expect(scans.map(scan => (scan.Hits as { value: number }).value)).toEqual([0, 1, 1, 1, 2, 0]);
  expect(scans.map(scan => scan.Light)).toEqual([false, false, false, false, true, false]);
});

test('builds a math coil from the toolbar and Inspector, and runs it in the C++ runtime', async ({ page }) => {
  await page.goto('./');
  await page.getByLabel('Program name').fill('Adding');
  // Go adds 5 to Total, a new integer, on every scan it is held.
  await add(page, 'Normally open'); await useTag(page, 'Go', 'input');
  // Math coils have their own button; the Coil list keeps coils and Move.
  await toolbar(page).getByRole('button', { name: 'Choose coil type' }).click();
  await expect(page.getByRole('list', { name: 'Coil types' }).getByRole('button')).toHaveText([/Coil$/, /Set$/, /Reset$/, /Move$/]);
  await page.keyboard.press('Escape');
  await toolbar(page).getByRole('button', { name: 'Choose math type' }).click();
  await expect(page.getByRole('list', { name: 'Math types' }).getByRole('button')).toHaveText(
    [/Add$/, /Subtract$/, /Multiply$/, /Divide$/, /Modulo$/, /Absolute value$/, /Limit$/, /Scale$/]);
  // Pointing at a choice shows what it does beside the list; screen readers hear it as the choice's description.
  const divide = page.getByRole('list', { name: 'Math types' }).getByRole('button', { name: 'Divide', exact: true });
  await divide.hover();
  await expect(page.locator('.split-hint')).toHaveText(/^Stores a ÷ b, rounded toward zero, while the rung is on\. Dividing by 0 stops/);
  await expect(divide).toHaveAccessibleDescription(/^Stores a ÷ b, rounded toward zero/);
  const [hint, list] = [(await page.locator('.split-hint').boundingBox())!, (await page.locator('.split-list:popover-open').boundingBox())!];
  expect(hint.x).toBeGreaterThanOrEqual(list.x + list.width);
  // The pointer can cross onto the hint to read it.
  await page.mouse.move(hint.x + hint.width / 2, hint.y + hint.height / 2, { steps: 4 });
  await page.waitForTimeout(400);
  await expect(page.locator('.split-hint')).toHaveText(/^Stores a ÷ b/);
  // Leaving it, the hint falls back to the focused choice.
  const multiply = page.getByRole('list', { name: 'Math types' }).getByRole('button', { name: 'Multiply', exact: true });
  await multiply.focus();
  await page.mouse.move(5, 5);
  await expect(page.locator('.split-hint')).toHaveText(/^Stores a × b/);
  // On a phone neither side has room, so it goes below or above the list, still on screen.
  const size = page.viewportSize()!;
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 375, height: 700 });
  await toolbar(page).getByRole('button', { name: 'Choose math type' }).click();
  await divide.hover();
  const [small, narrowList] = [(await page.locator('.split-hint').boundingBox())!, (await page.locator('.split-list:popover-open').boundingBox())!];
  expect(small.y >= narrowList.y + narrowList.height || small.y + small.height <= narrowList.y).toBe(true);
  expect(small.x >= 0 && small.x + small.width <= 375 && small.y >= 0 && small.y + small.height <= 700).toBe(true);
  await page.keyboard.press('Escape');
  // On a short phone it fits nowhere beside the list, so it takes the bottom and the choices scroll above it.
  await page.setViewportSize({ width: 375, height: 330 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await toolbar(page).getByRole('button', { name: 'Choose math type' }).click();
  await page.getByRole('list', { name: 'Math types' }).getByRole('button', { name: 'Add', exact: true }).hover();
  const [low, shortList] = [(await page.locator('.split-hint').boundingBox())!, (await page.locator('.split-list:popover-open').boundingBox())!];
  expect(low.y >= shortList.y + shortList.height || low.y + low.height <= shortList.y).toBe(true);
  expect(low.y >= 0 && low.y + low.height <= 330).toBe(true);
  await page.keyboard.press('Escape');
  await page.setViewportSize(size);
  await toolbar(page).getByRole('button', { name: 'Choose math type' }).click();
  await page.getByRole('list', { name: 'Math types' }).getByRole('button', { name: 'Add', exact: true }).click();
  await expect(toolbar(page).getByRole('button', { name: 'Add', exact: true })).toHaveAttribute('title', 'Add an add coil');
  await useTag(page, 'Total', 'integer');
  await page.getByRole('group', { name: 'Add', exact: true }).getByRole('radio', { name: 'A tag' }).check();
  const first = page.getByRole('combobox', { name: 'Add tag' });
  await first.fill('Total');
  await first.press('Enter');
  const second = page.getByRole('textbox', { name: 'and, number' });
  await second.fill('5');
  await second.press('Enter');
  await expect(rungs(page).getByRole('button', { name: /^Add coil, Total \+ 5 → Total/ })).toBeVisible();
  // What the type does, with the limits, sits behind the information button.
  await page.getByRole('button', { name: 'About Add (ADD)' }).click();
  await expect(page.getByRole('dialog', { name: 'About Add (ADD)' }))
    .toHaveText('Stores a + b while the rung is on. Results stop at the limits, -2,147,483,648 and 2,147,483,647.');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'About Add (ADD)' })).toBeHidden();

  // Other math types keep both values; ABS has one, so its second field goes away.
  // The type list keeps to the math group, and a note says what the chosen type does.
  const type = page.getByLabel('Math type', { exact: true });
  await expect(type.getByRole('option')).toHaveText(['Add (ADD)', 'Subtract (SUB)', 'Multiply (MUL)', 'Divide (DIV)', 'Modulo (MOD)', 'Absolute value (ABS)',
    'Limit (LIMIT)', 'Scale (SCALE)']);
  await expect(type).toHaveAccessibleDescription(/^Stores a \+ b while the rung is on\. Results stop/);
  await type.selectOption('div');
  await expect(rungs(page).getByRole('button', { name: /^Divide coil, Total ÷ 5 → Total/ })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'by, number' })).toHaveValue('5');
  await type.selectOption('abs');
  await expect(rungs(page).getByRole('button', { name: /^Absolute value coil, \|Total\| → Total/ })).toBeVisible();
  await expect(page.getByRole('textbox', { name: /number$/ })).toHaveCount(0);
  await type.selectOption('add');
  await second.fill('5');
  await second.press('Enter');
  await expect(rungs(page).getByRole('button', { name: /^Add coil, Total \+ 5 → Total/ })).toBeVisible();

  // A bit is refused as a value.
  await page.getByRole('group', { name: 'and', exact: true }).getByRole('radio', { name: 'A tag' }).check();
  await page.getByRole('combobox', { name: 'and tag' }).fill('Go');
  await expect(page.getByRole('alert').filter({ hasText: 'Go is a bit. This needs an integer, timer, or counter tag.' })).toBeVisible();
  await page.getByRole('combobox', { name: 'and tag' }).press('Escape');
  // The switch works from the keyboard: an arrow key moves from the tag to #.
  await page.getByRole('group', { name: 'and', exact: true }).getByRole('radio', { name: 'A tag' }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('group', { name: 'and', exact: true }).getByRole('radio', { name: 'A number' })).toBeChecked();
  // Undo and redo still work while the switch has focus, since it has no text of its own to undo.
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByRole('group', { name: 'and', exact: true }).getByRole('radio', { name: 'A tag' })).toBeChecked();
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(page.getByRole('group', { name: 'and', exact: true }).getByRole('radio', { name: 'A number' })).toBeChecked();
  await page.getByRole('textbox', { name: 'and, number' }).fill('5');
  await page.getByRole('textbox', { name: 'and, number' }).press('Enter');

  // Light shows Total > 10.
  await page.getByRole('button', { name: 'Add rung' }).click();
  await toolbar(page).getByRole('button', { name: 'Choose compare type' }).click();
  await page.getByRole('list', { name: 'Compare types' }).getByRole('button', { name: 'Greater than' }).click();
  await useTag(page, 'Total');
  await page.getByRole('textbox', { name: 'Compared with, number' }).fill('10');
  await page.getByRole('textbox', { name: 'Compared with, number' }).press('Enter');
  await add(page, 'Coil'); await useTag(page, 'Light', 'output');
  await expect(page.getByText('No errors. Next, set up')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('math.png') });

  const saved = JSON.parse(readFileSync(await downloaded(page, 'Save'), 'utf8')) as Project;
  expect(saved.rungs[0].elements[1]).toEqual({ type: 'add', id: expect.any(Number), tag: 'Total', value: 'Total', value2: 5 });
  await setUp(page, 'Go', 'A');
  await setUp(page, 'Light', 'H', 'led');
  const { program } = await downloadBinary(page);
  expect(JSON.parse(program).networks[0].evaluate.at(-1)).toEqual(['ADD', 'Total', 5, 'Total']);
  const scans = runNative(program, [{ Go: true }, { Go: true }, { Go: true }, {}]);
  expect(scans.map(scan => [scan.Total, scan.Light])).toEqual([[5, false], [10, false], [15, true], [15, true]]);
});

test('builds range contacts and Limit and Scale coils by keyboard, and runs them in the C++ runtime', async ({ page }) => {
  await page.goto('./');
  await page.getByLabel('Program name').fill('Ranges');
  /** Type a number into a value field and keep it with Enter. */
  const number = async (label: string, value: string) => {
    const field = page.getByRole('textbox', { name: `${label}, number`, exact: true });
    await field.fill(value);
    await field.press('Enter');
  };
  // Rung 1: Middle lights while Knob is in range, chosen from the compare list by keyboard.
  await toolbar(page).getByRole('button', { name: 'Choose compare type' }).press('Enter');
  const compares = page.getByRole('list', { name: 'Compare types' });
  await expect(compares.getByRole('button')).toHaveText([/Equal$/, /Not equal$/, /Greater than$/, /Greater or equal$/, /Less than$/, /Less or equal$/,
    /In range$/, /Out of range$/]);
  await compares.getByRole('button', { name: 'In range', exact: true }).press('Enter');
  await useTag(page, 'Knob', 'analog input');
  await number('Low limit', '40');
  await number('High limit', '60');
  await expect(rungs(page).getByRole('button', { name: /^In range compare contact, Knob in range 40 to 60/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'About In range (IN_RANGE)' })).toBeVisible();
  // Reversed limits are named on the contact, and putting them right clears it.
  await number('Low limit', '70');
  await expect(page.getByText('The low limit, 70, is above the high limit, 60.').filter({ visible: true })).toBeVisible();
  await number('Low limit', '40');
  await expect(page.getByText('The low limit, 70, is above the high limit, 60.')).toHaveCount(0);
  await add(page, 'Coil'); await useTag(page, 'Middle', 'output');

  // Rung 2: Scale maps Knob from 0–100 onto -100–100 in Speed.
  await page.getByRole('button', { name: 'Add rung' }).click();
  await toolbar(page).getByRole('button', { name: 'Choose math type' }).press('Enter');
  await page.getByRole('list', { name: 'Math types' }).getByRole('button', { name: 'Scale', exact: true }).press('Enter');
  await useTag(page, 'Speed', 'integer');
  // The value switches from a number to a tag with an arrow key.
  await page.getByRole('group', { name: 'Value', exact: true }).getByRole('radio', { name: 'A number' }).focus();
  await page.keyboard.press('ArrowRight');
  const value = page.getByRole('combobox', { name: 'Value tag' });
  await value.fill('Knob');
  await value.press('Enter');
  await number('Input low', '0');
  await number('Input high', '0');
  await expect(page.getByText('The input range is empty: it runs from 0 to 0. Give it two different ends.').filter({ visible: true })).toBeVisible();
  await number('Input high', '100');
  await number('Output low', '-100');
  await number('Output high', '100');
  const scale = /^Scale coil, Knob scaled from 0 to 100 onto -100 to 100 → Speed/;
  await expect(rungs(page).getByRole('button', { name: scale })).toBeVisible();
  // Limit keeps the value and its first two limits; undo brings the Scale back whole.
  const type = page.getByLabel('Math type', { exact: true });
  await type.selectOption('limit');
  await expect(rungs(page).getByRole('button', { name: /^Limit coil, Knob limited to 0 to 100 → Speed/ })).toBeVisible();
  await expect(page.getByRole('textbox', { name: /^Output/ })).toHaveCount(0);
  await type.press('ControlOrMeta+z');
  await expect(rungs(page).getByRole('button', { name: scale })).toBeVisible();
  await expect(page.getByText('No errors. Next, set up')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('ranges.png') });

  const saved = JSON.parse(readFileSync(await downloaded(page, 'Save'), 'utf8')) as Project;
  expect(saved.rungs[1].elements[0]).toEqual({ type: 'scale', id: expect.any(Number), tag: 'Speed', value: 'Knob', value2: 0, value3: 100, value4: -100, value5: 100 });
  await setUp(page, 'Knob', 'A', 'potentiometer');
  await setUp(page, 'Middle', 'H', 'led');
  const { program } = await downloadBinary(page);
  const networks = JSON.parse(program).networks;
  expect(networks[0].evaluate).toContainEqual(['GE', 'Knob', 40]);
  expect(networks[1].evaluate).toContainEqual(['SCALE', 'Knob', 0, 100, -100, 100, 'Speed']);
  const scans = runNative(program, [39, 40, 60, 61].map(Knob => ({ Knob })));
  expect(scans.map(scan => [scan.Middle, scan.Speed])).toEqual([[false, -22], [true, -20], [true, 20], [false, 22]]);
});

test('shows the ladder as structured text from the menu, by keyboard and on a narrow screen', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('./');
  const item = page.getByRole('button', { name: 'View structured text' });
  // A rung with a problem has no one meaning, so there is no text for it yet.
  await page.getByRole('button', { name: 'Program menu' }).click();
  await expect(item).toBeDisabled();
  await expect(item).toContainText('Fix the ladder problems first');
  await page.keyboard.press('Escape');
  await menu(page, 'Load example', 'Timed runs');
  const saved = readFileSync(await downloaded(page, 'Save'), 'utf8');
  await setUp(page, 'Start', 'A');

  await page.getByRole('button', { name: 'Program menu' }).press('Enter');
  await item.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Structured text' });
  const text = dialog.getByRole('region', { name: 'Program as structured text' });
  await expect(text).toBeFocused();
  await expect(text).toContainText('Motor := (Start OR Motor) AND NOT Stop AND NOT RunTime.Q AND NOT Runs.Q;');
  await expect(text).toContainText('Start : BOOL; (* Digital input, port A. Start button *)');
  await expect(text).toContainText('Stop : BOOL; (* Stop button.');
  await expect(dialog.getByRole('listitem').filter({ hasText: 'RES stands for the Reset coil' })).toBeVisible();
  await expect(dialog.getByRole('textbox')).toHaveCount(0);
  // What Structured Text is sits behind the information button. Escape closes that first, and leaves the text open.
  await dialog.getByRole('button', { name: 'About structured text' }).press('Enter');
  const about = page.getByRole('dialog', { name: 'About structured text' });
  await expect(about).toContainText('standard language for programming PLCs');
  await page.screenshot({ path: test.info().outputPath('structured-text-about.png') });
  await page.keyboard.press('Escape');
  await expect(about).toBeHidden();
  await expect(dialog).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('structured-text.png') });
  await dialog.getByRole('button', { name: 'Copy text' }).press('Enter');
  await expect(dialog.getByRole('status')).toHaveText('Copied.');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await text.locator('code').textContent());

  // On a phone, lines wrap and the text scrolls inside the dialog, with Close still on screen.
  await page.setViewportSize({ width: 375, height: 600 });
  expect(await text.evaluate(box => box.scrollWidth <= box.clientWidth && box.scrollHeight > box.clientHeight)).toBe(true);
  await text.focus();
  await page.keyboard.press('End');
  await expect(dialog.getByRole('listitem').last()).toBeInViewport();
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: test.info().outputPath('structured-text-narrow.png') });
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: 'Program menu' })).toBeFocused();
  // Looking changed nothing on the ladder.
  await page.setViewportSize({ width: 1280, height: 720 });
  expect(JSON.parse(readFileSync(await downloaded(page, 'Save'), 'utf8')).rungs).toEqual(JSON.parse(saved).rungs);

  // A link to an unfinished ladder, opened over the text, leaves nothing to show, so the dialog closes.
  await menu(page, 'View structured text');
  await expect(dialog).toBeVisible();
  const unfinished = JSON.parse(saved);
  unfinished.rungs[0].elements = [];
  await page.evaluate(code => { location.hash = `p1=${code}`; }, gzipSync(JSON.stringify(unfinished)).toString('base64url'));
  await expect(page.getByText(/problems? to fix/)).toBeVisible();
  await expect(dialog).toBeHidden();
});

test('chooses an example from the Examples dialog, by keyboard too', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'Program menu' }).click();
  const file = page.getByRole('list', { name: 'File' });
  await expect(file.getByRole('button')).toHaveText([/^New/, /^Open/, /^Load example/, /^Save/, /^Copy link/]);
  await file.getByRole('button', { name: 'Load example' }).click();
  const dialog = page.getByRole('dialog', { name: 'Examples' });
  await expect(dialog.getByRole('heading', { level: 3 })).toHaveText(['Getting started', 'Set, reset, and edges', 'Motors', 'Timers and counters', 'Math', 'Sensors', 'Hardware checks']);
  await expect(dialog.getByRole('button', { name: /./ }).filter({ hasNot: page.getByText('Close', { exact: true }) })).toHaveCount(24);
  await expect(dialog.getByRole('button', { name: 'Integer display test' })).toHaveAccessibleDescription(/Needs 3 buttons and an LED\.$/);
  await expect(dialog.getByRole('button', { name: 'Push on, push off' })).toHaveAccessibleDescription(
    'A rising edge lets one button switch a light on and off. Needs a button and an LED.');
  await expect(dialog.getByRole('button', { name: 'Rung order test' })).toHaveAccessibleDescription(/Needs a button and 2 LEDs\.$/);
  await expect(dialog.getByRole('button', { name: 'Motor latch' })).toHaveAccessibleDescription(/Needs 2 buttons and a motor\.$/);
  await expect(dialog.getByRole('button', { name: 'Timer and counter test' })).toHaveAccessibleDescription(/Needs 2 buttons and 2 LEDs\.$/);
  await page.screenshot({ path: test.info().outputPath('examples-dialog.png') });
  const section = dialog.getByLabel('Section');
  await expect(section).toHaveValue('');
  await section.selectOption('Hardware checks');
  await expect(dialog.getByRole('heading', { level: 3 })).toHaveText(['Hardware checks']);
  await expect(dialog.getByRole('button', { name: 'Motor latch' })).toBeHidden();
  await expect(dialog.getByRole('button', { name: 'Edge test' })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('examples-section.png') });
  await page.keyboard.press('Escape');
  await menu(page, 'Load example');
  await expect(section).toHaveValue('Hardware checks');
  await section.selectOption('');
  await expect(dialog.getByRole('heading', { level: 3 })).toHaveCount(7);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: 'Program menu' })).toBeFocused();
  await expect(page.getByLabel('Program name')).toHaveValue('');
  await menu(page, 'Load example');
  await dialog.getByRole('button', { name: 'Push on, push off' }).focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(page.getByLabel('Program name')).toHaveValue('Push on, push off');
  await expect(page.locator('.toast')).toHaveText('Loaded the example Push on, push off.');
  await expect(rungs(page).getByRole('button', { name: 'Rising edge contact, Button' })).toBeVisible();
  await expect(page.getByText('No errors. Next, set up')).toBeVisible();
  await menu(page, 'Load example', 'Edge test');
  await expect(rungs(page).getByRole('button', { name: 'Falling edge contact, Button' })).toBeVisible();
  await page.setViewportSize({ width: 375, height: 640 });
  await menu(page, 'Load example');
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeInViewport();
  // Only the list scrolls: after scrolling to the last example, Close and Section are still in view.
  await dialog.getByRole('button', { name: 'Edge test' }).scrollIntoViewIfNeeded();
  await expect(dialog.getByRole('button', { name: 'Edge test' })).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByLabel('Section')).toBeInViewport({ ratio: 1 });
  expect((await dialog.boundingBox())!.height).toBeLessThanOrEqual(640 - 32);
  await page.screenshot({ path: test.info().outputPath('examples-dialog-narrow.png') });
});

test('undoes, restores the draft after a reload, and explains problems', async ({ page }) => {
  await page.goto('./');
  await menu(page, 'Load example', 'Motor latch');
  await expect(elements(page)).toHaveCount(4);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(elements(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Redo' }).click();
  await openTag(page, 'Stop');
  await page.getByRole('button', { name: 'Delete tag Stop' }).click();
  await page.getByRole('dialog', { name: 'Delete tag Stop?' }).getByRole('button', { name: 'Delete tag' }).click();
  await expect(page.getByText('1 problem to fix')).toBeVisible();
  await expect(rungs(page).getByRole('button', { name: /no tag\. Problem: Choose a tag/ })).toBeVisible();
  await page.reload();
  await expect(page.getByText('Restored the draft')).toBeVisible();
  await page.getByRole('button', { name: '1 problem to fix' }).click();
  await page.getByRole('button', { name: 'Rung 1: Choose a tag for this contact.' }).click();
  await expect(page.getByRole('heading', { name: 'Normally closed contact' })).toBeVisible();
  // Renaming reaches the ladder; a duplicate name is refused beside the field.
  await openTag(page, 'Start');
  const name = page.getByLabel('Name of Start', { exact: true });
  await name.fill('Motor'); await name.press('Enter');
  await expect(page.getByRole('alert')).toHaveText('Motor already exists.');
  await name.fill('Go'); await name.press('Enter');
  // The renamed tag stays open, with the keyboard still in its name.
  await expect(tagRow(page, 'Go')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByLabel('Name of Go', { exact: true })).toBeFocused();
  await expect(rungs(page).getByRole('button', { name: 'Normally open contact, Go' })).toBeVisible();
});

test('copies a link that opens the whole program, setup included, and asks before replacing changes', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('./');
  await menu(page, 'Load example', 'Motor latch');
  await mapLatch(page);
  await menu(page, 'Copy link');
  await expect(page.locator('.toast')).toHaveText('Copied a link to this program. Anyone with the link can open a copy of it.');
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(/#p1=[A-Za-z0-9_-]+$/);
  expect(link.length).toBeLessThan(2_000);
  expect(new URL(link).pathname).toBe(new URL(page.url()).pathname);
  const saved = readFileSync(await downloaded(page, 'Save'), 'utf8');

  // Another tab opens the same project, setup included, and takes the link off the address.
  const other = await context.newPage();
  await other.goto(link);
  await expect(other.locator('.toast')).toHaveText('Opened Motor latch from a link.');
  await expect(other.getByText('No errors. Ready to upload.')).toBeVisible();
  expect(new URL(other.url()).hash).toBe('');
  expect(readFileSync(await downloaded(other, 'Save'), 'utf8')).toBe(saved);
  await other.close();

  // A link arriving over changes that are in no file asks first. Cancelling keeps the work.
  const name = page.getByLabel('Program name');
  await name.fill('Changed');
  await name.press('Enter');
  const discard = page.getByRole('dialog', { name: 'Discard unsaved changes?' });
  await page.evaluate(url => { location.hash = new URL(url).hash; }, link);
  await expect(discard).toContainText('Opening a link replaces Changed');
  expect(new URL(page.url()).hash).toBe('');
  await discard.getByRole('button', { name: 'Cancel' }).click();
  await expect(name).toHaveValue('Changed');
  await page.evaluate(url => { location.hash = new URL(url).hash; }, link);
  await discard.getByRole('button', { name: 'Discard changes' }).click();
  await expect(name).toHaveValue('Motor latch');

  // A name still being typed counts as a change too.
  await name.fill('Typed');
  await page.evaluate(url => { location.hash = new URL(url).hash; }, link);
  await expect(discard).toContainText('Opening a link replaces Typed');
  await discard.getByRole('button', { name: 'Cancel' }).click();
  await expect(name).toHaveValue('Typed');
  await page.evaluate(url => { location.hash = new URL(url).hash; }, link);
  await discard.getByRole('button', { name: 'Discard changes' }).click();
  await expect(name).toHaveValue('Motor latch');

  // A damaged or cut link says so and changes nothing.
  await page.evaluate(url => { location.hash = new URL(url).hash.slice(0, 40); }, link);
  await expect(page.getByRole('alert')).toHaveText('Could not open the link. The link is damaged or incomplete. Ask for it again, or for the project file.');
  await expect(name).toHaveValue('Motor latch');
  await expect(page.getByText('No errors. Ready to upload.')).toBeVisible();

  // So is one changed in passing that still unpacks to a valid project: its checksum no longer matches.
  const shared = gunzipSync(Buffer.from(new URL(link).hash.slice('#p1='.length), 'base64url'));
  const changed = Buffer.from(shared.toString().replace('Motor latch', 'Motor latcH'));
  const block = Buffer.from([1, changed.length & 0xff, changed.length >> 8, ~changed.length & 0xff, (~changed.length >> 8) & 0xff]);
  const tail = Buffer.alloc(8);
  tail.writeUInt32LE(crc32(shared), 0);
  tail.writeUInt32LE(shared.length, 4);
  const tampered = Buffer.concat([Buffer.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0xff]), block, changed, tail]).toString('base64url');
  await page.evaluate(code => { location.hash = `p1=${code}`; }, tampered);
  await expect(page.getByRole('alert')).toHaveText(/The link is damaged or incomplete/);
  await expect(name).toHaveValue('Motor latch');
});

test('keeps the program when a file cannot be opened, and sets aside a broken draft', async ({ page }) => {
  await page.goto('./');
  await menu(page, 'Load example', 'Motor latch');
  const open = (value: unknown) => page.getByLabel('Open a ladder project')
    .setInputFiles({ name: 'file.json', mimeType: 'application/json', buffer: Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)) });
  await open('{');
  await expect(page.getByRole('alert')).toContainText('not valid JSON');
  // A byte that is not UTF-8 in a tag name is refused, not quietly replaced.
  const latch = Buffer.from(JSON.stringify({ format: 'vex-plc-project', version: 1,
    name: 'Bad', tags: [{ name: 'Start', role: 'input', comment: '' }], rungs: [], hardware: {} }));
  await page.getByLabel('Open a ladder project').setInputFiles({ name: 'bad.json', mimeType: 'application/json',
    buffer: Buffer.concat([latch.subarray(0, latch.indexOf('Start')), Buffer.from([0xff]), latch.subarray(latch.indexOf('Start'))]) });
  await expect(page.getByRole('alert')).toContainText('bad.json is not valid UTF-8 text.');
  await expect(page.getByLabel('Program name')).toHaveValue('Motor latch');
  await open({ format: 'vex-plc-project', version: 2 });
  await expect(page.getByRole('alert')).toContainText('newer version');
  await expect(elements(page)).toHaveCount(4);
  await page.evaluate(() => { for (const key of Object.keys(localStorage)) localStorage.setItem(key, 'broken'); });
  await page.reload();
  // It is set aside, in a list that says why and offers it, with no second notice above.
  const keptList = page.getByRole('region', { name: 'Drafts set aside' }).getByRole('listitem');
  await expect(keptList).toHaveCount(1);
  await expect(page.getByText('could not be opened')).toBeHidden();
  await expect(page.getByRole('region', { name: 'Drafts set aside' })).toContainText('An editor could not open this draft');
  const first = page.waitForEvent('download');
  await keptList.getByRole('button', { name: /^Download Draft, kept / }).click();
  expect(readFileSync((await (await first).path())!, 'utf8')).toBe('broken');
  // A draft this editor cannot read, such as one from a newer editor, survives another reload untouched.
  const stored = () => page.evaluate(() => Object.entries(localStorage).find(([key]) => /^vex-plc:ladder-draft:[^:]*:tab:[^:]+$/.test(key))?.[1]);
  expect(await stored()).toBe('broken');
  await page.reload();
  await expect(keptList).toHaveCount(1);
  expect(await stored()).toBe('broken');
  // Only a real change replaces it.
  await add(page, 'Normally open');
  await expect.poll(stored).toContain('"vex-plc-project"');
  await page.reload();
  // The unreadable draft stays set aside, with nothing to open, until it is discarded.
  await expect(keptList).toHaveCount(1);
  await expect(keptList.getByRole('button', { name: /^Open / })).toHaveCount(0);
  const download = page.waitForEvent('download');
  await keptList.getByRole('button', { name: /^Download Draft, kept / }).click();
  expect(readFileSync((await (await download).path())!, 'utf8')).toBe('broken');
  await keptList.getByRole('button', { name: /^Discard / }).click();
  await page.getByRole('dialog', { name: 'Discard the set-aside draft?' }).getByRole('button', { name: 'Discard draft' }).click();
  await expect(page.getByRole('region', { name: 'Drafts set aside' })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('region', { name: 'Drafts set aside' })).toHaveCount(0);
});

test('discards a draft it could not open, and waits when there is no room to set it aside', async ({ page }) => {
  await page.goto('./');
  const draftName = /^vex-plc:ladder-draft:[^:]*:tab:[^:]+$/;
  await expect.poll(() => page.evaluate(source => Object.keys(localStorage).some(name => new RegExp(source).test(name)), draftName.source)).toBe(true);
  const stored = () => page.evaluate(source => Object.entries(localStorage).find(([name]) => new RegExp(source).test(name))?.[1] ?? null, draftName.source);
  const breakDraft = () => page.evaluate(source => localStorage.setItem(Object.keys(localStorage).find(name => new RegExp(source).test(name))!, 'broken'), draftName.source);
  await breakDraft();
  await page.reload();
  // Discarding its set-aside copy discards the draft too, so it does not come back.
  const keptList = page.getByRole('region', { name: 'Drafts set aside' }).getByRole('listitem');
  await keptList.getByRole('button', { name: /^Discard / }).click();
  await page.getByRole('dialog', { name: 'Discard the set-aside draft?' }).getByRole('button', { name: 'Discard draft' }).click();
  await expect(page.getByText('could not be opened')).toBeHidden();
  await page.reload();
  await expect(page.getByText('could not be opened')).toBeHidden();
  await expect(page.getByRole('region', { name: 'Drafts set aside' })).toHaveCount(0);

  // With the store full, the draft cannot be set aside, so autosave leaves it in place.
  await add(page, 'Normally open');
  await expect.poll(stored).toContain('"vex-plc-project"');
  await breakDraft();
  await page.evaluate(() => {
    let filler = 'x'.repeat(1 << 20);
    for (let n = 0; filler.length > 0; ++n) {
      try { localStorage.setItem(`filler:${n}`, filler); } catch { filler = filler.slice(filler.length / 2); --n; if (filler.length < 16) break; }
    }
  });
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('no room to set it aside');
  await expect(page.getByRole('status').filter({ hasText: 'not keeping a draft' })).toBeVisible();
  await add(page, 'Normally open');
  expect(await stored()).toBe('broken');
  await page.evaluate(() => { for (const name of Object.keys(localStorage)) if (name.startsWith('filler:')) localStorage.removeItem(name); });
  await page.getByRole('button', { name: 'Discard it' }).click();
  await page.getByRole('dialog', { name: 'Discard the draft that could not be opened?' }).getByRole('button', { name: 'Discard draft' }).click();
  await expect(page.getByText('could not be opened')).toBeHidden();
  // Autosave resumes with the changes made while it waited.
  await expect.poll(stored).toContain('"vex-plc-project"');
});

test('decides a discard by what the browser holds, not by what this tab did', async ({ page }) => {
  await page.goto('./');
  const draftName = /^vex-plc:ladder-draft:[^:]*:tab:[^:]+$/;
  await expect.poll(() => page.evaluate(source => Object.keys(localStorage).some(name => new RegExp(source).test(name)), draftName.source)).toBe(true);
  const stored = () => page.evaluate(source => Object.entries(localStorage).find(([name]) => new RegExp(source).test(name))?.[1] ?? null, draftName.source);
  const setDraft = (text: string) => page.evaluate(([source, value]) =>
    localStorage.setItem(Object.keys(localStorage).find(name => new RegExp(source).test(name))!, value), [draftName.source, text]);
  const fill = () => page.evaluate(() => {
    let filler = 'x'.repeat(1 << 20);
    for (let n = 0; filler.length > 0; ++n) {
      try { localStorage.setItem(`filler:${n}`, filler); } catch { filler = filler.slice(filler.length / 2); --n; if (filler.length < 16) break; }
    }
  });
  const empty = () => page.evaluate(() => { for (const name of Object.keys(localStorage)) if (name.startsWith('filler:')) localStorage.removeItem(name); });

  // An edit could not autosave over the unreadable draft, for want of room: discarding its copy still discards it,
  // and autosave tries again.
  await setDraft('broken');
  await page.reload();
  await expect(page.getByRole('region', { name: 'Drafts set aside' }).getByRole('listitem')).toHaveCount(1);
  await fill();
  await add(page, 'Normally open');
  await expect(page.getByRole('status').filter({ hasText: 'could not keep a draft' })).toBeVisible();
  expect(await stored()).toBe('broken');
  await empty();
  await page.getByRole('region', { name: 'Drafts set aside' }).getByRole('button', { name: /^Discard / }).click();
  await page.getByRole('dialog', { name: 'Discard the set-aside draft?' }).getByRole('button', { name: 'Discard draft' }).click();
  await expect(page.getByText('could not be opened')).toBeHidden();
  await expect.poll(stored).toContain('"vex-plc-project"');
  await page.reload();
  await expect(page.getByText('could not be opened')).toBeHidden();
  await expect(page.getByRole('region', { name: 'Drafts set aside' })).toHaveCount(0);

  // An edit autosaved over the unreadable draft: discarding its copy leaves no notice behind.
  await setDraft('broken');
  await page.reload();
  await expect(page.getByRole('region', { name: 'Drafts set aside' }).getByRole('listitem')).toHaveCount(1);
  await add(page, 'Normally open');
  await expect.poll(stored).toContain('"vex-plc-project"');
  await page.getByRole('region', { name: 'Drafts set aside' }).getByRole('button', { name: /^Discard / }).click();
  await page.getByRole('dialog', { name: 'Discard the set-aside draft?' }).getByRole('button', { name: 'Discard draft' }).click();
  await expect(page.getByRole('region', { name: 'Drafts set aside' })).toHaveCount(0);
  await expect(page.getByText('could not be opened')).toBeHidden();

  // Waiting for room, this tab finds another tab's draft in place of the unreadable one: it keeps waiting.
  await setDraft('broken');
  await fill();
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('no room to set it aside');
  await empty();
  await setDraft('{"from": "another tab"}');
  await page.getByRole('button', { name: 'Discard it' }).click();
  await page.getByRole('dialog', { name: 'Discard the draft that could not be opened?' }).getByRole('button', { name: 'Discard draft' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Another tab has put a different draft' })).toBeVisible();
  await add(page, 'Normally open');
  await expect(page.getByRole('status').filter({ hasText: 'not keeping a draft' })).toBeVisible();
  expect(await stored()).toBe('{"from": "another tab"}');
});

// Set a draft aside as an editor does when it cannot open one, beside the draft of the tab at `page`.
async function keepAside(page: Page, text: string) {
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).some(name => /^vex-plc:ladder-draft:[^:]*:tab:[^:]+$/.test(name)))).toBe(true);
  await page.evaluate(value => {
    const base = Object.keys(localStorage).find(name => /^vex-plc:ladder-draft:[^:]*:tab:[^:]+$/.test(name))!.replace(/:tab:[^:]+$/, '');
    localStorage.setItem(`${base}:set-aside:1-test`, JSON.stringify({ text: value, keptAt: new Date().toISOString() }));
  }, text);
}

test('opens a set-aside draft, which then goes', async ({ page }) => {
  await page.goto('./');
  await keepAside(page, JSON.stringify({ ...JSON.parse(stored), name: 'Newer work' }, null, 2) + '\n');
  await page.reload();
  const kept = page.getByRole('region', { name: 'Drafts set aside' }).getByRole('listitem');
  await expect(kept).toHaveCount(1);
  await expect(kept).toContainText('Newer work, kept ');
  await kept.getByRole('button', { name: /^Open Newer work/ }).click();
  await expect(page.getByLabel('Program name')).toHaveValue('Newer work');
  // Once the open ladder is kept as the draft, the set-aside copy adds nothing, so it goes.
  await expect(page.getByRole('region', { name: 'Drafts set aside' })).toHaveCount(0);
  await page.reload();
  await expect(page.getByLabel('Program name')).toHaveValue('Newer work');
  await expect(page.getByRole('region', { name: 'Drafts set aside' })).toHaveCount(0);
  expect(await page.evaluate(() => Object.keys(localStorage).filter(key => key.includes(':set-aside:')))).toEqual([]);
});

test('lists no set-aside copy of the draft that is open', async ({ page }) => {
  await page.goto('./');
  await menu(page, 'Load example', 'Motor latch');
  await page.getByLabel('Program name').fill('Mine');
  await page.getByLabel('Program name').press('Enter');
  const stored = () => page.evaluate(() => Object.entries(localStorage).find(([name]) => /^vex-plc:ladder-draft:[^:]*:tab:[^:]+$/.test(name))?.[1] ?? '');
  await expect.poll(stored).toContain('"Mine"');
  await keepAside(page, JSON.stringify(JSON.parse(await stored())));
  await page.reload();
  await expect(page.getByLabel('Program name')).toHaveValue('Mine');
  await expect(page.getByRole('region', { name: 'Drafts set aside' })).toHaveCount(0);
  expect(await page.evaluate(() => Object.keys(localStorage).filter(key => key.includes(':set-aside:')))).toEqual([]);
});

test('keeps each tab\'s ladder in its own draft', async ({ context, page }) => {
  const nameOf = (tab: Page) => tab.getByLabel('Program name');
  const rename = async (tab: Page, name: string) => { await nameOf(tab).fill(name); await nameOf(tab).press('Enter'); };
  const drafts = (tab: Page) => tab.evaluate(() => Object.entries(localStorage).filter(([name]) => /^vex-plc:ladder-draft:[^:]*:tab:[^:]+$/.test(name))
    .map(([, text]) => JSON.parse(text).name as string).sort());
  await page.goto('./');
  await menu(page, 'Load example', 'Motor latch');
  await rename(page, 'First');
  const second = await context.newPage();
  await second.goto('./');
  // The first tab's draft is in use, so the second starts its own.
  await expect(nameOf(second)).toHaveValue('');
  await menu(second, 'Load example', 'Motor latch');
  await rename(second, 'Second');
  await expect.poll(() => drafts(page)).toEqual(['First', 'Second']);
  // Editing either keeps the other.
  await rename(page, 'First again');
  await expect.poll(() => drafts(page)).toEqual(['First again', 'Second']);
  // A reload keeps each tab's own ladder.
  await second.reload();
  await expect(nameOf(second)).toHaveValue('Second');
  // A closed tab's draft is taken up by the next new tab.
  await second.close();
  const third = await context.newPage();
  await third.goto('./');
  await expect(nameOf(third)).toHaveValue('Second');
  await expect(third.getByRole('region', { name: 'Other drafts in this browser' })).toHaveCount(0);
  await third.close();
  await page.reload();
  await expect(nameOf(page)).toHaveValue('First again');
});

test('keeps a listed draft another tab took up and changed, showing it as it is', async ({ context, page }) => {
  const nameOf = (tab: Page) => tab.getByLabel('Program name');
  const rename = async (tab: Page, name: string) => { await nameOf(tab).fill(name); await nameOf(tab).press('Enter'); };
  const second = await context.newPage();
  for (const [tab, name] of [[page, 'One'], [second, 'Two']] as const) {
    await tab.goto('./');
    await menu(tab, 'Load example', 'Motor latch');
    await rename(tab, name);
  }
  await expect.poll(() => page.evaluate(() => Object.values(localStorage).filter(text => text.includes('"Two"')).length)).toBe(1);
  await page.close(); await second.close();
  const lister = await context.newPage();
  await lister.goto('./');
  await expect(nameOf(lister)).toHaveValue('Two');
  const row = lister.getByRole('region', { name: 'Other drafts in this browser' }).getByRole('listitem');
  await expect(row).toContainText('One, changed ');
  // Another tab takes it up, changes it, and closes.
  const taker = await context.newPage();
  await taker.goto('./');
  await expect(nameOf(taker)).toHaveValue('One');
  await rename(taker, 'One changed');
  await expect.poll(() => taker.evaluate(() => Object.values(localStorage).some(text => text.includes('"One changed"')))).toBe(true);
  await taker.close();
  await row.getByRole('button', { name: /^Discard One/ }).click();
  await lister.getByRole('dialog', { name: 'Discard the draft?' }).getByRole('button', { name: 'Discard draft' }).click();
  await expect(lister.getByRole('alert').filter({ hasText: 'Its row now shows it as it is.' })).toBeVisible();
  await expect(row).toContainText('One changed, changed ');
  await row.getByRole('button', { name: /^Discard One changed/ }).click();
  await lister.getByRole('dialog', { name: 'Discard the draft?' }).getByRole('button', { name: 'Discard draft' }).click();
  await expect(lister.getByRole('region', { name: 'Other drafts in this browser' })).toHaveCount(0);
});

test('keeps each tab apart when the browser refuses session storage', async ({ context, page }) => {
  await context.addInitScript(() => Object.defineProperty(window, 'sessionStorage', { get: () => { throw new DOMException('denied', 'SecurityError'); } }));
  const nameOf = (tab: Page) => tab.getByLabel('Program name');
  const second = await context.newPage();
  for (const [tab, name] of [[page, 'One'], [second, 'Two']] as const) {
    await tab.goto('./');
    await menu(tab, 'Load example', 'Motor latch');
    await nameOf(tab).fill(name);
    await nameOf(tab).press('Enter');
  }
  await expect.poll(() => page.evaluate(() => Object.entries(localStorage).filter(([name]) => /:tab:[^:]+$/.test(name))
    .map(([, text]) => JSON.parse(text).name as string).sort())).toEqual(['One', 'Two']);
  await expect(page.getByText('could not keep a draft')).toHaveCount(0);
});

test('lists a tab\'s draft once that tab closes, when this one is back in focus', async ({ context, page }) => {
  const nameOf = (tab: Page) => tab.getByLabel('Program name');
  await page.goto('./');
  await menu(page, 'Load example', 'Motor latch');
  const other = await context.newPage();
  await other.goto('./');
  await menu(other, 'Load example', 'Motor latch');
  await nameOf(other).fill('Closed later');
  await nameOf(other).press('Enter');
  await expect.poll(() => other.evaluate(() => Object.values(localStorage).some(text => text.includes('"Closed later"')))).toBe(true);
  const list = page.getByRole('region', { name: 'Other drafts in this browser' });
  await expect(list).toHaveCount(0);
  await other.close();
  // The closed tab lets go of its lock soon after; each return to this tab reads the list again.
  await expect.poll(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    return list.getByRole('listitem').filter({ hasText: 'Closed later, changed ' }).count();
  }).toBe(1);
  // A tab that closes holding the same ladder as this one adds nothing, so it is not listed.
  // The new tab takes up the closed draft, Motor latch renamed; both tabs name it the same.
  const twin = await context.newPage();
  await twin.goto('./');
  await expect(nameOf(twin)).toHaveValue('Closed later');
  await nameOf(twin).fill('Same');
  await nameOf(twin).press('Enter');
  await nameOf(page).fill('Same');
  await nameOf(page).press('Enter');
  await expect.poll(() => page.evaluate(() => Object.values(localStorage).filter(text => text.includes('"Same"')).length)).toBe(2);
  await twin.close();
  await expect.poll(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    return page.evaluate(() => Object.values(localStorage).filter(text => text.includes('"Same"')).length);
  }).toBe(1);
  await expect(list.getByRole('listitem').filter({ hasText: 'Same' })).toHaveCount(0);
});

test('lists a closed tab\'s draft within seconds, without a return to focus', async ({ context, page }) => {
  await page.goto('./');
  await menu(page, 'Load example', 'Motor latch');
  const other = await context.newPage();
  await other.goto('./');
  await menu(other, 'Load example', 'Motor latch');
  await other.getByLabel('Program name').fill('Side by side');
  await other.getByLabel('Program name').press('Enter');
  await expect.poll(() => other.evaluate(() => Object.values(localStorage).some(text => text.includes('"Side by side"')))).toBe(true);
  await other.close();
  await expect(page.getByRole('region', { name: 'Other drafts in this browser' }).getByRole('listitem')).toContainText('Side by side', { timeout: 12000 });
});

test('says when the browser cannot keep tabs\' drafts apart', async ({ page }) => {
  await page.goto('./');
  const notice = page.getByText("This browser cannot keep each tab's draft apart.");
  await expect(page.getByLabel('Program name')).toBeVisible();
  await expect(notice).toHaveCount(0);
  // Without Web Locks, tabs may share a draft.
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'locks', { get: () => undefined }));
  await page.reload();
  await expect(notice).toBeVisible();
  // Nor can it tell an open tab's draft from a closed one, so it offers no Discard for them.
  await menu(page, 'Load example', 'Motor latch');
  await expect.poll(() => page.evaluate(() => Object.values(localStorage).some(text => text.includes('"Motor latch"')))).toBe(true);
  await page.evaluate(() => {
    const base = Object.keys(localStorage).find(name => /:tab:[^:]+$/.test(name))!.replace(/:tab:[^:]+$/, '');
    localStorage.setItem(`${base}:tab:other`, localStorage.getItem(Object.keys(localStorage).find(name => /:tab:[^:]+$/.test(name))!)!.replace('"Motor latch"', '"Elsewhere"'));
    localStorage.setItem(`${base}:tab:other:changed`, '2000-01-01T00:00:00.000Z');
  });
  await page.reload();
  const others = page.getByRole('region', { name: 'Other drafts in this browser' }).getByRole('listitem');
  await expect(others.filter({ hasText: 'Elsewhere' })).toHaveCount(1);
  await expect(others.getByRole('button', { name: /^Discard / })).toHaveCount(0);
  await expect(others.getByRole('button', { name: /^Download / }).first()).toBeVisible();
  await add(page, 'Normally open');
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).some(name => /:tab:[^:]+$/.test(name)))).toBe(true);
});

test('starts a copied tab from a copy of its draft, leaving the original to its tab', async ({ context, page }) => {
  const nameOf = (tab: Page) => tab.getByLabel('Program name');
  const rename = async (tab: Page, name: string) => { await nameOf(tab).fill(name); await nameOf(tab).press('Enter'); };
  await page.goto('./');
  await menu(page, 'Load example', 'Motor latch');
  await rename(page, 'Parent');
  // A page this one opens starts with a copy of its session, as a duplicated tab does.
  const [copy] = await Promise.all([context.waitForEvent('page'), page.evaluate(() => { window.open(location.href); })]);
  await expect(nameOf(copy)).toHaveValue('Parent');
  await rename(copy, 'Child');
  await expect.poll(() => page.evaluate(() => Object.entries(localStorage).filter(([name]) => /:tab:[^:]+$/.test(name))
    .map(([, text]) => JSON.parse(text).name as string).sort())).toEqual(['Child', 'Parent']);
  await page.reload();
  await expect(nameOf(page)).toHaveValue('Parent');
});

test('lists the drafts of closed tabs, to open or discard', async ({ context, page }) => {
  const nameOf = (tab: Page) => tab.getByLabel('Program name');
  const rename = async (tab: Page, name: string) => { await nameOf(tab).fill(name); await nameOf(tab).press('Enter'); };
  await page.goto('./');
  const tabs = [page, await context.newPage(), await context.newPage()];
  for (const [n, tab] of tabs.entries()) {
    if (n) await tab.goto('./');
    await menu(tab, 'Load example', 'Motor latch');
    await rename(tab, `Tab ${n + 1}`);
  }
  // An unchanged example in a tab keeps nothing, so its draft is not listed.
  const example = await context.newPage();
  await example.goto('./');
  await menu(example, 'Load example', 'Motor latch');
  await expect.poll(() => example.evaluate(() => Object.keys(localStorage).filter(name => /:tab:[^:]+$/.test(name)).length)).toBe(4);
  for (const tab of [...tabs, example]) await tab.close();
  const next = await context.newPage();
  await next.goto('./');
  // The most recent is taken up; the others are listed.
  await expect(nameOf(next)).toHaveValue('Tab 3');
  const others = next.getByRole('region', { name: 'Other drafts in this browser' }).getByRole('listitem');
  await expect(others).toHaveCount(2);
  await expect(others.nth(0)).toContainText('Tab 2, changed ');
  await expect(others.nth(1)).toContainText('Tab 1, changed ');
  // Opening one brings it into this tab, and it leaves the list.
  // Tab 3's ladder is in no file, so opening another asks first.
  await others.nth(0).getByRole('button', { name: /^Open Tab 2/ }).click();
  await next.getByRole('dialog', { name: 'Discard unsaved changes?' }).getByRole('button', { name: 'Discard changes' }).click();
  await expect(nameOf(next)).toHaveValue('Tab 2');
  await expect(others).toHaveCount(1);
  await others.getByRole('button', { name: /^Discard Tab 1/ }).click();
  await next.getByRole('dialog', { name: 'Discard the draft?' }).getByRole('button', { name: 'Discard draft' }).click();
  await expect(next.getByRole('region', { name: 'Other drafts in this browser' })).toHaveCount(0);
  await next.reload();
  await expect(nameOf(next)).toHaveValue('Tab 2');
  await expect(next.getByRole('region', { name: 'Other drafts in this browser' })).toHaveCount(0);
});

test('edits from the keyboard', async ({ page }) => {
  await page.goto('./');
  await menu(page, 'Load example', 'Motor latch');
  await rungs(page).getByRole('button', { name: /^Rung 1/ }).focus();
  const focused = page.locator(':focus');
  for (const name of [/open contact, Start/, /open contact, Motor/, /closed contact, Stop/, /^Coil, Motor/]) {
    await page.keyboard.press('ArrowRight');
    await expect(focused).toHaveAccessibleName(name);
    await expect(focused).toHaveAttribute('aria-pressed', 'true');
  }
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await expect(tagField(page)).toBeFocused();
  await rungs(page).getByRole('button', { name: /contact, Stop/ }).focus();
  await page.keyboard.press('Delete');
  await expect(elements(page)).toHaveCount(3);
  await expect(focused).toHaveAccessibleName(/^Rung 1/);
  await page.keyboard.press('Control+z');
  await expect(elements(page)).toHaveCount(4);
  await page.keyboard.press('Control+Shift+Z');
  await expect(elements(page)).toHaveCount(3);
});

test('drags an element and a branch end', async ({ page }) => {
  await page.goto('./');
  await menu(page, 'Load example', 'Motor latch');
  const middle = async (name: RegExp) => {
    const box = (await rungs(page).getByRole('button', { name }).boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  async function drag(from: { x: number; y: number }, to: { x: number; y: number }) {
    await page.mouse.move(from.x, from.y); await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 5 }); await page.mouse.up();
  }
  const project = async () => JSON.parse(readFileSync(await downloaded(page, 'Save'), 'utf8')) as Project;
  // Widen the branch around Stop.
  await rungs(page).getByRole('button', { name: /contact, Start/ }).click();
  const handle = (await page.locator('.branch-handle.right').boundingBox())!;
  const stop = await middle(/contact, Stop/);
  await drag({ x: handle.x + 7, y: handle.y + 7 }, { x: stop.x + 20, y: handle.y + 7 });
  let [first] = (await project()).rungs[0].elements;
  expect(first.type === 'branch' && first.paths.map(path => path.map(e => 'tag' in e && e.tag))).toEqual([['Start', 'Stop'], ['Motor']]);
  // Move Stop in front of the branch.
  const start = await middle(/contact, Start/);
  const series = (await page.locator('.rung-line > .series').boundingBox())!;
  await drag(await middle(/contact, Stop/), { x: series.x + 10, y: start.y });
  [first] = (await project()).rungs[0].elements;
  expect(first).toMatchObject({ type: 'nc', tag: 'Stop' });
});

test('a dragged branch end jumps to the places it can go, and lands where it showed', async ({ page }) => {
  await page.goto('./');
  await menu(page, 'Load example', 'Motor latch');
  await rungs(page).getByRole('button', { name: /contact, Start/ }).click();
  const handle = page.locator('.branch-handle.right');
  const branch = page.locator('.rung-line > .series > .branch');
  const stopIn = branch.getByRole('button', { name: /contact, Stop/ });
  const stopCell = () => page.locator('.leaf-cell').filter({ has: page.getByRole('button', { name: /contact, Stop/ }) }).boundingBox();
  const coil = (await rungs(page).getByRole('button', { name: /^Coil, Motor/ }).boundingBox())!;
  const at = async () => (await handle.boundingBox())!.x;
  const start = (await handle.boundingBox())!;
  const y = start.y + 7;
  let stop = (await stopCell())!;
  await page.mouse.move(start.x + 7, y); await page.mouse.down();
  // Short of Stop's middle, the end stays; past it, the end jumps past Stop.
  await page.mouse.move(start.x + 15, y, { steps: 3 });
  await expect.poll(at).toBeCloseTo(start.x, 0);
  await page.mouse.move(stop.x + stop.width * 0.6, y, { steps: 3 });
  await expect.poll(at).toBeGreaterThan(stop.x + stop.width - 10);
  // The rung shows the result while dragging: Stop is already inside the branch, before the release.
  await expect(stopIn).toBeVisible();
  const wide = await at();
  // It never goes over the coil.
  await page.mouse.move(coil.x + coil.width + 40, y, { steps: 3 });
  await expect.poll(at).toBeCloseTo(wide, 0);
  // Dropped, the dot stays where it showed: the preview counts the branch's wires.
  await page.mouse.up();
  await expect(stopIn).toBeVisible();
  await expect.poll(at).toBeCloseTo(wide, 0);
  // Narrowing again lands where it showed too.
  const now = (await handle.boundingBox())!;
  stop = (await stopCell())!;
  await page.mouse.move(now.x + 7, y); await page.mouse.down();
  await page.mouse.move(stop.x + stop.width * 0.2, y, { steps: 4 });
  // Giving Stop back returns the branch to its first width, and the dot to where it began. Stop moves out of the
  // branch while dragging, so the dot never sits on it.
  await expect.poll(at).toBeCloseTo(start.x, 0);
  await expect(stopIn).toHaveCount(0);
  await page.mouse.up();
  await expect(stopIn).toHaveCount(0);
  await expect.poll(at).toBeCloseTo(start.x, 0);
});

test('a branch end lands where its dot showed, whatever the drop does to the layout', async ({ page }) => {
  let id = 0;
  const no = (tag: string) => ({ id: ++id, type: 'no', tag });
  const coil = (tag: string) => ({ id: ++id, type: 'coil', tag });
  const branch = (...paths: unknown[][]) => ({ type: 'branch', paths });
  const late = 'LateLongBitName';
  const lines = [
    // Coils at the rail: taking A in on the left need not move the branch.
    [no('A'), branch([coil('Q0')], [no('B'), coil('Q1')])],
    // Giving E back leaves a lone nested branch, which merges into the outer one.
    [branch([branch([no('C')], [no('D')]), no('E')], [no('F')]), coil('Q2')],
    // An empty first path: taking G in replaces the "Empty branch" placeholder.
    [no('G'), branch([], [no('H')]), coil('Q3')],
    // The merge frees J and K, so one drag can go on to leave only I.
    [branch([branch([no('I'), no('J'), no('K')], [no('L')]), no('M')], [no('N')]), coil('Q4')],
    // A contact read before a later rung sets it has a warning, drawn in bold.
    [branch([no('R')], [no('S')]), no(late), coil('Q5')],
    [coil(late)],
    // The selected placeholder has a thicker border.
    [branch([], [no('T')]), no('U'), coil('Q7')],
    // Scrolled fully right, a rung that narrows after the merge scrolls back with it; it also scrolls mid-drag.
    [...Array.from({ length: 16 }, (_, n) => no(`K${n}`)), branch([branch([no('V')], [no('W')]), no('X')], [no('Y')]), coil('Q8')],
    // The same, where the merge leaves more that could be given back: the narrower preview pulls the scroll back,
    // and a release without moving still gives back only what the rung showed.
    [...Array.from({ length: 16 }, (_, n) => no(`P${n}`)), branch([branch([no('A2'), no('B2'), no('C2')], [no('D2')]), no('E2')], [no('F2')]), coil('Q9')],
  ];
  const names = new Set<string>();
  const collect = (element: unknown): void => { if (Array.isArray(element)) element.forEach(collect);
    else if (element && typeof element === 'object') 'paths' in element ? collect((element as { paths: unknown }).paths) : names.add((element as { tag: string }).tag); };
  collect(lines);
  const project = { format: 'vex-plc-project', version: 1, name: 'Branch ends', hardware: {},
    tags: [...names].map(name => ({ name, role: name === late ? 'internal' : name.startsWith('Q') ? 'output' : 'input', comment: '' })),
    rungs: lines.map(elements => ({ id: ++id, comment: '', elements })) };
  await page.goto('./');
  await page.getByLabel('Open a ladder project').setInputFiles({ name: 'ends.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)) });
  // The message about opening the file would sit over the handles while it lasts.
  await page.getByRole('button', { name: 'Dismiss message' }).click();
  const contact = (line: Locator, tag: string) => line.getByRole('button', { name: new RegExp(`contact, ${tag}(\\.|$)`) });
  type Case = { rung: number; select: (line: Locator) => Locator; side: 'left' | 'right'; over: string; to: (box: { x: number; width: number }) => number;
    /** Scrolled fully right first; true scrolls back a little mid-drag too. */
    scroll?: boolean | 'right' };
  const cases: Case[] = [
    { rung: 0, select: line => contact(line, 'B'), side: 'left', over: 'A', to: box => box.x + box.width * 0.3 },
    { rung: 1, select: line => contact(line, 'F'), side: 'right', over: 'E', to: box => box.x + box.width * 0.2 },
    { rung: 2, select: line => contact(line, 'H'), side: 'left', over: 'G', to: box => box.x + box.width * 0.3 },
    { rung: 3, select: line => contact(line, 'N'), side: 'right', over: 'I', to: box => box.x + box.width + 10 },
    { rung: 4, select: line => contact(line, 'S'), side: 'right', over: late, to: box => box.x + box.width * 0.7 },
    { rung: 6, select: line => line.getByRole('button', { name: 'Empty branch', exact: true }), side: 'right', over: 'U', to: box => box.x + box.width * 0.7 },
    { rung: 7, select: line => contact(line, 'Y'), side: 'right', over: 'X', to: box => box.x + box.width * 0.2, scroll: true },
    { rung: 8, select: line => contact(line, 'F2'), side: 'right', over: 'E2', to: box => box.x + box.width * 0.2, scroll: 'right' },
  ];
  await expect(contact(rungs(page).nth(4), late)).toHaveClass(/has-warning/);
  for (const { rung, select, side, over, to, scroll } of cases) {
    const line = rungs(page).nth(rung);
    if (scroll) await line.locator('.rung-line').evaluate(element => { element.scrollLeft = element.scrollWidth; });
    await select(line).click();
    const handle = line.locator(`.branch-handle.${side}`).first();
    const start = (await handle.boundingBox())!;
    await page.mouse.move(start.x + 7, start.y + 7); await page.mouse.down();
    if (scroll === true) {
      // Scrolled while dragging, too: the drag has begun, then the rung scrolls back a little.
      await page.mouse.move(start.x + 17, start.y + 7, { steps: 2 });
      await line.locator('.rung-line').evaluate(element => { element.scrollLeft -= 100; });
    }
    const target = to((await contact(line, over).boundingBox())!);
    await page.mouse.move(target, start.y + 7, { steps: 6 });
    await expect(handle).toHaveClass(/is-pulled/);
    await page.waitForTimeout(150);
    const shown = (await handle.boundingBox())!.x;
    await page.mouse.up();
    await expect(line.locator('.branch-handle.is-pulled')).toHaveCount(0);
    await expect.poll(async () => (await line.locator(`.branch-handle.${side}`).first().boundingBox())!.x, { message: `rung ${rung + 1}` })
      .toBeCloseTo(shown, 0);
  }
  // Each drag changed the rung as the dot showed, and the drawing off screen is gone.
  await expect(page.locator('.ladder-measure')).toHaveCount(0);
  const saved = JSON.parse(readFileSync(await downloaded(page, 'Save'), 'utf8')) as Project;
  const tags = (elements: unknown): unknown => Array.isArray(elements) ? elements.map(tags)
    : elements && typeof elements === 'object' && 'paths' in elements ? tags((elements as { paths: unknown }).paths) : (elements as { tag: string }).tag;
  expect(saved.rungs.map(rung => tags(rung.elements))).toEqual([
    [[['A', 'Q0'], ['B', 'Q1']]],
    [[['C'], ['D'], ['F']], 'E', 'Q2'],
    [[['G'], ['H']], 'Q3'],
    [[['I'], ['L'], ['N']], 'J', 'K', 'M', 'Q4'],
    [[['R', late], ['S']], 'Q5'],
    [late],
    [[['U'], ['T']], 'Q7'],
    [...Array.from({ length: 16 }, (_, n) => `K${n}`), [['V'], ['W'], ['Y']], 'X', 'Q8'],
    [...Array.from({ length: 16 }, (_, n) => `P${n}`), [['A2', 'B2', 'C2'], ['D2'], ['F2']], 'E2', 'Q9'],
  ]);
});

test('a branch-end drag acts only on what it showed: undo cancels it, the preview edits nothing, a lost pointer drops it', async ({ page }) => {
  await page.goto('./');
  await menu(page, 'Load example', 'Motor latch');
  await page.evaluate(() => window.addEventListener('pointerdown', event => { (window as unknown as { pointer: number }).pointer = event.pointerId; }));
  const handle = page.locator('.branch-handle.right');
  const stopIn = page.locator('.rung-line > .series > .branch').getByRole('button', { name: /contact, Stop/ });
  const stop = () => page.locator('.leaf-cell').filter({ has: page.getByRole('button', { name: /contact, Stop/ }) }).boundingBox();
  const leaves = rungs(page).first().locator('.leaf');
  async function press(to: (box: { x: number; width: number }) => number) {
    const start = (await handle.boundingBox())!;
    const target = to((await stop())!);
    await page.mouse.move(start.x + 7, start.y + 7); await page.mouse.down();
    await page.mouse.move(target, start.y + 7, { steps: 4 });
    await expect(handle).toHaveClass(/is-pulled/);
  }
  await rungs(page).getByRole('button', { name: /contact, Start/ }).click();
  // Widen over Stop, as an edit to undo.
  await press(box => box.x + box.width * 0.7);
  await page.mouse.up();
  await expect(stopIn).toBeVisible();
  // Undo while a narrowing drag shows Stop out: the drag is cancelled, the release does nothing, and redo still works.
  await press(box => box.x + box.width * 0.2);
  await expect(stopIn).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(page.locator('.branch-handle.is-pulled')).toHaveCount(0);
  await page.mouse.up();
  await expect(stopIn).toHaveCount(0);
  await page.keyboard.press('Control+Shift+Z');
  await expect(stopIn).toBeVisible();
  // Delete on a previewed element does nothing; the drop then does what the preview showed.
  await rungs(page).getByRole('button', { name: /contact, Start/ }).click();
  await press(box => box.x + box.width * 0.2);
  const count = await leaves.count();
  await rungs(page).getByRole('button', { name: /contact, Stop/ }).focus();
  await page.keyboard.press('Delete');
  await expect(leaves).toHaveCount(count);
  await page.mouse.up();
  await expect(stopIn).toHaveCount(0);
  await expect(leaves).toHaveCount(count);
  // Losing the pointer's capture drops the branch where its dot showed.
  await rungs(page).getByRole('button', { name: /contact, Start/ }).click();
  await press(box => box.x + box.width * 0.7);
  await page.evaluate(() => document.querySelector('.ladder')!.dispatchEvent(new PointerEvent('lostpointercapture',
    { bubbles: true, pointerId: (window as unknown as { pointer: number }).pointer })));
  await expect(page.locator('.branch-handle.is-pulled')).toHaveCount(0);
  await expect(stopIn).toBeVisible();
  await page.mouse.up();
  await expect(stopIn).toBeVisible();
});

test('a branch end stops where the editor would refuse the result, such as nesting past the limit', async ({ page }) => {
  let id = 0;
  const no = (tag: string) => ({ id: ++id, type: 'no', tag });
  // Branches 16 deep, the most a project may nest: each level holds the next beside a contact, so none merges.
  const deep = (level: number): unknown => level === 0 ? no('In') : { type: 'branch', paths: [[deep(level - 1), no('In')], [no('In')]] };
  const project = { format: 'vex-plc-project', version: 1, name: 'Deep', hardware: {},
    tags: [{ name: 'In', role: 'input', comment: '' }, { name: 'A', role: 'input', comment: '' }, { name: 'B', role: 'input', comment: '' },
      { name: 'Q', role: 'output', comment: '' }],
    rungs: [{ id: 1000, comment: '', elements: [deep(16), { type: 'branch', paths: [[no('A')], [no('B')]] }, { id: ++id, type: 'coil', tag: 'Q' }] }] };
  await page.goto('./');
  await page.getByLabel('Open a ladder project').setInputFiles({ name: 'deep.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)) });
  await expect(rungs(page).getByRole('button', { name: /contact, A$/ })).toBeVisible();
  const before = readFileSync(await downloaded(page, 'Save'), 'utf8');
  // Taking the deep branch into [A] would nest it one level too far: the end does not go there.
  await rungs(page).getByRole('button', { name: /contact, B$/ }).click();
  const handle = page.locator('.branch-handle.left');
  const start = (await handle.boundingBox())!;
  await page.mouse.move(start.x + 7, start.y + 7); await page.mouse.down();
  const outer = (await page.locator('.rung-line > .series > .branch').first().boundingBox())!;
  await page.mouse.move(outer.x + 10, start.y + 7, { steps: 6 });
  await expect(handle).toHaveClass(/is-pulled/);
  await page.waitForTimeout(150);
  expect((await handle.boundingBox())!.x).toBeCloseTo(start.x, 0);
  await page.mouse.up();
  await expect(page.getByRole('alert').filter({ hasText: /nested|could not|refused/i })).toHaveCount(0);
  expect(readFileSync(await downloaded(page, 'Save'), 'utf8')).toBe(before);
});

test('a branch end dragged and released where the drawing cannot see still lands where its dot showed', async ({ page }) => {
  await page.goto('./');
  await menu(page, 'Load example', 'Motor latch');
  await rungs(page).getByRole('button', { name: /contact, Start/ }).click();
  const handle = page.locator('.branch-handle.right');
  const stopIn = page.locator('.rung-line > .series > .branch').getByRole('button', { name: /contact, Stop/ });
  const start = (await handle.boundingBox())!;
  const stop = (await page.locator('.leaf-cell').filter({ has: page.getByRole('button', { name: /contact, Stop/ }) }).boundingBox())!;
  // The mouse's pointer, so the test can send events as it.
  await page.evaluate(() => window.addEventListener('pointerdown', event => { (window as unknown as { pointer: number }).pointer = event.pointerId; }, { once: true }));
  await page.mouse.move(start.x + 7, start.y + 7); await page.mouse.down();
  await page.mouse.move(stop.x + stop.width * 0.7, start.y + 7, { steps: 4 });
  await expect(handle).toHaveClass(/is-pulled/);
  // Another pointer's release, outside the drawing, leaves this drag alone.
  await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 99, buttons: 0, clientX: 5, clientY: 5 })));
  await expect(handle).toHaveClass(/is-pulled/);
  // The button comes up unseen. The next move, with no button down, reaches the handle where the drag began,
  // and still drops the branch where the dot showed.
  await page.evaluate(([x, y]) => document.querySelector('.branch-handle.right')!.dispatchEvent(new PointerEvent('pointermove',
    { bubbles: true, pointerId: (window as unknown as { pointer: number }).pointer, buttons: 0, clientX: x, clientY: y })), [start.x + 7, start.y + 7]);
  await expect(stopIn).toBeVisible();
  await expect(page.locator('.branch-handle.is-pulled')).toHaveCount(0);
  await page.mouse.up();
  // The next drag works as usual: giving Stop back.
  const now = (await handle.boundingBox())!;
  const inside = (await page.locator('.leaf-cell').filter({ has: page.getByRole('button', { name: /contact, Stop/ }) }).boundingBox())!;
  await page.mouse.move(now.x + 7, now.y + 7); await page.mouse.down();
  await page.mouse.move(inside.x + inside.width * 0.2, now.y + 7, { steps: 4 });
  await page.mouse.up();
  await expect(stopIn).toHaveCount(0);
});

test('fits a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('./');
  await menu(page, 'Load example', 'Motor latch');
  await mapLatch(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('tags-mobile.png'), fullPage: true });
  await tagsToggle(page).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('editor-mobile.png'), fullPage: true });
});

test('shows setup conflicts on the tags and needs no port for unused ones', async ({ page }) => {
  await page.goto('./');
  await menu(page, 'Load example', 'Motor latch');
  await mapLatch(page);
  const start = tagRow(page, 'Start');
  const stop = tagRow(page, 'Stop');
  await stop.click();
  await page.getByLabel('Stop port', { exact: true }).selectOption('A');
  // A conflict still names the port, so the two can be compared without opening them.
  await expect(start).toHaveAccessibleName(/^Start: Needs attention, Digital input, port A,/);
  await expect(stop).toHaveAccessibleName(/^Stop: Needs attention, Digital input, port A,/);
  await expect(page.getByText('Port is also assigned to Start.')).toBeVisible();
  await page.getByLabel('Stop port', { exact: true }).selectOption('C');
  await expect(start).toContainText('✓');
  // Renaming keeps the setup with its tag.
  const name = page.getByLabel('Name of Stop', { exact: true });
  await name.fill('Halt'); await name.press('Enter');
  await expect(tagRow(page, 'Halt')).toHaveAccessibleName(/^Halt: Digital input, port C,/);
  await tagList(page).getByLabel('New tag name').fill('Spare');
  await tagList(page).getByRole('button', { name: 'Add tag' }).click();
  await expect(tagRow(page, 'Spare')).toHaveAccessibleName(/^Spare: Set up,/);
  const { program } = await downloadBinary(page);
  expect(JSON.parse(program).tags.map((tag: { name: string }) => tag.name)).toEqual(['Start', 'Halt', 'Motor']);
  await page.screenshot({ path: test.info().outputPath('tags.png'), fullPage: true });
});

test('clears an upload result when the panel opens again', async ({ page }) => {
  const release = await fakeBrain(page, stored);
  await page.goto('./');
  await release();
  await menu(page, 'Load example', 'Motor latch');
  await mapLatch(page);
  await menu(page, 'Upload to Brain');
  // Everything waits for a connection.
  await expect(brain(page).getByRole('radio', { name: /^Slot 3/ })).toBeDisabled();
  await expect(brain(page).getByRole('button', { name: 'Upload to VEX' })).toBeDisabled();
  await page.screenshot({ path: test.info().outputPath('upload-unconnected.png') });
  await connect(brain(page));
  await brain(page).getByRole('radio', { name: /^Slot 3/ }).check();
  // The editor exports files from its menu, not from this panel.
  await expect(brain(page).locator('.download-files')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('upload-panel.png') });
  // The fake Brain refuses the upload. Pressed from the keyboard, focus stays with the button as the bar comes and goes.
  await page.getByRole('button', { name: 'Upload to VEX' }).focus();
  await page.keyboard.press('Enter');
  const result = brain(page).getByRole('alert');
  await expect(result).toContainText('Upload failed.');
  await expect(page.getByRole('button', { name: 'Upload to VEX' })).toBeFocused();
  await page.screenshot({ path: test.info().outputPath('upload-failed.png') });
  // Opening the panel again starts without the finished result, and keeps the chosen slot.
  await page.keyboard.press('Escape');
  await menu(page, 'Upload to Brain');
  await expect(result).toHaveCount(0);
  await expect(page.getByRole('radio', { name: /^Slot 3/ })).toBeChecked();
  // Another Brain action, such as a delete, clears the result too.
  await page.getByRole('button', { name: 'Upload to VEX' }).click();
  await expect(result).toContainText('Upload failed.');
  await brain(page).getByRole('button', { name: 'Delete From the Brain from slot 3' }).click();
  await page.getByRole('dialog', { name: 'Delete the program in slot 3?' }).getByRole('button', { name: 'Delete program' }).click();
  await expect(brain(page).getByRole('radio', { name: /^Slot 3/ })).toHaveAccessibleName('Slot 3 Empty');
  await expect(result).toHaveCount(0);
});

test('uploads the description and marks the program type on the Brain', async ({ page }) => {
  const release = await fakeBrain(page, stored, false, { acceptUploads: true });
  await page.goto('./');
  await release();
  await menu(page, 'Load example', 'Motor latch');
  await mapLatch(page);
  // The description sits under the program name, and the example comes with its own.
  const description = page.getByLabel('Program Description', { exact: true });
  await expect(description).toHaveValue('Start runs the motor until Stop.');
  // Only the project file's limit applies, and the field says so instead of keeping text it could not save.
  await description.fill('x'.repeat(2049));
  await description.press('Enter');
  await expect(page.getByRole('alert')).toHaveText('Use a description of at most 2048 bytes.');
  // Double quotes cannot go in the settings file, so they are written as single ones.
  await description.fill('Starts the "conveyor"');
  await description.press('Enter');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('description.png') });
  await menu(page, 'Upload to Brain');
  await connect(brain(page));
  // Slot 3's settings do not mark it as a VEX PLC program, so it offers no upgrade.
  await expect(brain(page).getByRole('radio', { name: /^Slot 3/ })).toHaveAccessibleName('Slot 3 From the Brain');
  await expect(brain(page).getByRole('button', { name: /^Upgrade / })).toHaveCount(0);
  await brain(page).getByRole('radio', { name: /^Slot 3/ }).check();
  await brain(page).getByRole('button', { name: 'Upload to VEX' }).click();
  await expect(brain(page).getByRole('status').filter({ hasText: 'Uploaded to slot 3' })).toBeVisible();
  const ini = await page.evaluate(() => (window as unknown as { brainFile: (name: string) => string }).brainFile('slot_3.ini'));
  expect(ini).toMatch(/ide\s*=\s*"VEXPLC \d+"/);
  expect(ini).toMatch(/description\s*=\s*"Starts the 'conveyor'"/);
  // The new program is current, so it offers no upgrade either.
  await expect(brain(page).getByRole('radio', { name: /^Slot 3/ })).toHaveAccessibleName('Slot 3 Motor_latch');
  await expect(brain(page).getByRole('button', { name: /^Upgrade / })).toHaveCount(0);
  // The description is part of the project: Undo takes it back.
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(description).toHaveValue('Start runs the motor until Stop.');
});

test('shows an upload\'s progress in place of the button until another slot, connection, or opening', async ({ page }) => {
  await fakeBrain(page, stored, false, { acceptUploads: true });
  await page.goto('./');
  await menu(page, 'Load example', 'Motor latch');
  await mapLatch(page);
  await menu(page, 'Upload to Brain');
  const panel = brain(page);
  const button = panel.getByRole('button', { name: 'Upload to VEX' });
  const bar = panel.getByRole('progressbar', { name: 'VEX upload' });
  const uploaded = async (slot: number) => {
    await button.click();
    await expect(panel.getByRole('status').filter({ hasText: `Uploaded to slot ${slot}` })).toBeVisible();
    await expect(bar).toBeVisible();
    await expect(button).toHaveCount(0);
  };
  await connect(panel);
  await panel.getByRole('radio', { name: /^Slot 3/ }).check();
  await expect(bar).toHaveCount(0);
  // From the keyboard, focus moves to the bar that takes the button's place.
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(panel.locator('.transfer-progress')).toBeFocused();
  await expect(panel.getByRole('status').filter({ hasText: 'Uploaded to slot 3' })).toBeVisible();
  await panel.getByRole('radio', { name: /^Slot 4/ }).check();
  await panel.getByRole('radio', { name: /^Slot 3/ }).check();
  await uploaded(3);
  await page.screenshot({ path: test.info().outputPath('upload-in-place.png') });
  // Another slot brings the button back.
  await panel.getByRole('radio', { name: /^Slot 4/ }).check();
  await expect(button).toBeEnabled();
  await expect(bar).toHaveCount(0);
  await uploaded(4);
  // So does opening the panel again.
  await page.keyboard.press('Escape');
  await menu(page, 'Upload to Brain');
  await expect(button).toBeEnabled();
  await uploaded(4);
  // And a new connection; until then the bar stays, clear of the grayed controls.
  await panel.getByRole('button', { name: 'Disconnect' }).click();
  await expect(bar).toBeVisible();
  await expect(panel.locator('.needs-connection .transfer-progress')).toHaveCount(0);
  await connect(panel);
  await expect(button).toBeVisible();
  await expect(bar).toHaveCount(0);
});

test('shows a download\'s progress in place of the button until another slot or connection', async ({ page }) => {
  // The fake Brain holds program reads at the file details until released; uploads need no hold.
  const release = await fakeBrain(page, stored, false, { acceptUploads: true });
  const hold = () => page.evaluate(() => (window as unknown as { holdBrain: () => void }).holdBrain());
  await page.goto('./');
  await release();
  // A second slot with a program to choose.
  await menu(page, 'Load example', 'Motor latch');
  await mapLatch(page);
  await menu(page, 'Upload to Brain');
  await connect(brain(page));
  await brain(page).getByRole('radio', { name: /^Slot 4/ }).check();
  await brain(page).getByRole('button', { name: 'Upload to VEX' }).click();
  await expect(brain(page).getByRole('status').filter({ hasText: 'Uploaded to slot 4' })).toBeVisible();
  await page.keyboard.press('Escape');

  await hold();
  // The ladder has changes that are not in a file, so opening the panel asks first.
  const openDownload = async () => {
    await menu(page, 'Download from Brain');
    await page.getByRole('dialog', { name: 'Discard unsaved changes?' }).getByRole('button', { name: 'Discard changes' }).click();
  };
  await openDownload();
  const panel = page.getByRole('dialog', { name: 'Download from Brain' });
  const button = panel.getByRole('button', { name: 'Download program' });
  const bar = panel.getByRole('progressbar', { name: 'VEX download' });
  /** Read a slot, but change the ladder while it runs, so the panel keeps the result in the bar. */
  const readKept = async (slot: number, name: string) => {
    await panel.getByRole('radio', { name: new RegExp(`^Slot ${slot}`) }).check();
    await button.focus();
    await page.keyboard.press('Enter');
    await expect(bar).toBeVisible();
    await expect(button).toHaveCount(0);
    await expect(panel.locator('.transfer-progress')).toBeFocused();
    await expect(panel.getByRole('radio', { name: new RegExp(`^Slot ${slot}`) })).toBeDisabled();
    await panel.getByRole('button', { name: 'Close' }).click();
    const field = page.getByLabel('Program name');
    await field.fill(name); await field.press('Enter');
    await openDownload();
    await release();
    await expect(panel.locator('.transfer-progress')).toContainText(`The program from slot ${slot} was not opened, because the ladder changed`);
    await expect(button).toHaveCount(0);
  };
  await readKept(3, 'Conveyor');
  // Another slot brings the button back.
  await panel.getByRole('radio', { name: /^Slot 4/ }).check();
  await expect(button).toBeEnabled();
  await expect(bar).toHaveCount(0);
  // So does a new connection; until then the bar stays.
  await hold();
  await readKept(4, 'Sorter');
  await panel.getByRole('button', { name: 'Disconnect' }).click();
  await expect(bar).toBeVisible();
  await connect(panel);
  await expect(button).toBeVisible();
  await expect(bar).toHaveCount(0);
});

test('moves, adds, and deletes rungs from the buttons and the drag handle', async ({ page }) => {
  await page.goto('./');
  const comment = page.getByLabel('Comment', { exact: true });
  await comment.fill('one');
  for (const text of ['two', 'three']) {
    await page.getByRole('button', { name: 'Add rung', exact: true }).click();
    await comment.fill(text);
  }
  const order = () => rungs(page).locator('.rung-comment');
  await expect(order()).toHaveText(['one', 'two', 'three']);
  await expect(page.getByRole('button', { name: 'Move rung 1 up' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Move rung 3 down' })).toBeDisabled();
  await page.getByRole('button', { name: 'Move rung 3 up' }).click();
  await expect(order()).toHaveText(['one', 'three', 'two']);

  async function dragRung(from: number, to: number, place: number, end: 'first' | 'last') {
    const handle = (await page.locator('.rung').nth(from).locator('.rung-handle')[end]().boundingBox())!;
    const target = (await page.locator('.rung').nth(to).boundingBox())!;
    await page.mouse.move(handle.x + 5, handle.y + handle.height / 2); await page.mouse.down();
    await page.mouse.move(handle.x + 5, target.y + target.height * place, { steps: 5 }); await page.mouse.up();
  }
  // One bar: a grip at each end, with the number and trash can in the middle.
  const parts = await page.locator('.rung-bar').first().evaluate(bar => {
    const { top, bottom } = bar.getBoundingClientRect();
    const boxes = [...bar.children].map(part => part.getBoundingClientRect());
    return { names: [...bar.children].map(part => part.className), ends: [boxes[0].top - top, bottom - boxes[5].bottom],
    };
  });
  expect(parts.names).toEqual(['rung-handle', 'rung-tool', 'rung-number', 'rung-tool', 'rung-tool', 'rung-handle']);
  expect(parts.ends).toEqual([0, 0]);
  await dragRung(0, 2, 0.9, 'first');
  await expect(order()).toHaveText(['three', 'two', 'one']);
  await dragRung(2, 0, 0.1, 'last');
  await expect(order()).toHaveText(['one', 'three', 'two']);

  // From the keyboard: focus stays with the work after a button removes itself.
  await page.getByRole('button', { name: 'Delete rung 2' }).focus();
  await page.keyboard.press('Enter');
  const confirm = page.getByRole('dialog', { name: 'Delete rung 2?' });
  await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.screenshot({ path: test.info().outputPath('confirm.png') });
  await page.keyboard.press('Escape');
  await expect(order()).toHaveText(['one', 'three', 'two']);
  await rungs(page).getByRole('button', { name: /^Rung 2/ }).focus();
  await page.keyboard.press('Delete');
  await confirm.getByRole('button', { name: 'Delete rung' }).click();
  await expect(order()).toHaveText(['one', 'two']);
  await expect(page.locator(':focus')).toHaveAccessibleName(/^Rung 2/);
  // An empty rung has nothing to lose, so it goes without asking.
  await page.getByRole('button', { name: 'Add rung', exact: true }).click();
  await page.getByRole('button', { name: 'Delete rung 3' }).click();
  await expect(rungs(page)).toHaveCount(2);
  await page.screenshot({ path: test.info().outputPath('rungs.png'), fullPage: true });
});

test('opens and closes the program menu from the keyboard', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByLabel('Open a ladder project')).toBeHidden();
  const button = page.getByRole('button', { name: 'Program menu' });
  await button.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'New', exact: true })).toBeFocused();
  await page.screenshot({ path: test.info().outputPath('menu.png') });
  await page.keyboard.press('Escape');
  await expect(button).toBeFocused();
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await menu(page, 'Download from Brain');
  const panel = page.getByRole('dialog', { name: 'Download from Brain' });
  await expect(panel.getByRole('radiogroup', { name: 'Slot to read' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Download program' })).toBeDisabled();
  await expect(panel.getByRole('button', { name: 'Upload to VEX' })).toBeHidden();
  await page.screenshot({ path: test.info().outputPath('download-panel.png') });
  await page.keyboard.press('Escape');
  await expect(button).toBeFocused();
  const chooser = page.waitForEvent('filechooser');
  await menu(page, 'Open');
  await chooser;
});

test('deletes the selected element or branch path with its trash can', async ({ page }) => {
  await page.goto('./');
  await menu(page, 'Load example', 'Motor latch');
  await expect(page.locator('.delete-here')).toHaveCount(0);
  await rungs(page).getByRole('button', { name: /contact, Motor/ }).click();
  await page.screenshot({ path: test.info().outputPath('trash.png'), fullPage: true });
  await page.getByRole('button', { name: 'Delete selected element' }).click();
  await expect(elements(page)).toHaveCount(3);
  await expect(rungs(page).getByRole('button', { name: 'Empty branch', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.screenshot({ path: test.info().outputPath('trash-path.png') });
  await page.getByRole('button', { name: 'Delete branch path 2' }).click();
  await expect(page.locator('.branch')).toHaveCount(0);
  await expect(elements(page)).toHaveCount(3);
});

test('draws the side rails unbroken from rung to rung', async ({ page }) => {
  await page.goto('./');
  await menu(page, 'Load example', 'Motor latch');
  for (let i = 0; i < 2; ++i) await page.getByRole('button', { name: 'Add rung', exact: true }).click();
  const boxes = await page.locator('.rung-body').evaluateAll(bodies => bodies.map(body => {
    const { left, right, top, bottom } = body.getBoundingClientRect();
    return { left, right, top, bottom };
  }));
  expect(boxes).toHaveLength(3);
  for (const [index, box] of boxes.slice(1).entries()) {
    expect(box.top).toBeCloseTo(boxes[index].bottom, 1);
    expect([box.left, box.right]).toEqual([boxes[index].left, boxes[index].right]);
  }
  // A tall rung spreads its tools out evenly.
  const gaps = await page.locator('.rung-bar').first().evaluate(bar => {
    const parts = [...bar.querySelectorAll('button')].map(part => part.getBoundingClientRect());
    return parts.slice(1).map((part, index) => part.top - parts[index].bottom);
  });
  expect(gaps).toHaveLength(3);
  expect(gaps[0]).toBeGreaterThan(10);
  for (const gap of gaps) expect(gap).toBeCloseTo(gaps[0], 1);
  await page.screenshot({ path: test.info().outputPath('rails.png'), fullPage: true });
});

test('asks before leaving with changes that are not in a file', async ({ page }) => {
  let asked = 0;
  let leave = false;
  page.on('dialog', async dialog => {
    expect(dialog.type()).toBe('beforeunload');
    ++asked;
    await (leave ? dialog.accept() : dialog.dismiss());
  });
  const link = page.getByRole('link', { name: 'Third-party notices' });
  const back = async () => { await expect(page).toHaveURL(/third-party-notices\.txt$/); await page.goto('./'); };
  await page.goto('./');
  // The untouched example is nobody's work.
  await menu(page, 'Load example', 'Motor latch');
  await link.click(); await back();
  expect(asked).toBe(0);

  await openTag(page, 'Motor');
  await page.getByLabel('Comment for Motor').fill('Conveyor');
  await link.click();
  await expect.poll(() => asked).toBe(1);
  await expect(page).toHaveTitle('VEX PLC · Ladder editor');
  // Leaving anyway keeps the draft, which still counts as unsaved.
  leave = true;
  await link.click(); await back();
  expect(asked).toBe(2);
  await openTag(page, 'Motor');
  await expect(page.getByLabel('Comment for Motor')).toHaveValue('Conveyor');
  await page.getByLabel('Comment for Motor').click();
  await link.click(); await back();
  expect(asked).toBe(3);

  await downloaded(page, 'Save');
  await link.click(); await back();
  expect(asked).toBe(3);
});

test('finds or creates a tag in one field', async ({ page }) => {
  await page.goto('./');
  await menu(page, 'Load example', 'Motor latch');
  const tagNames = tagList(page).locator('.tag-head');
  const options = page.getByRole('listbox', { name: 'Tags' }).getByRole('option');
  await rungs(page).getByRole('button', { name: /^Coil, Motor/ }).click();

  // A coil is only offered tags it can write.
  await tagField(page).click();
  await expect(options).toHaveText([/^Motor/]);
  await tagField(page).fill('Start');
  await expect(page.getByText('Start is an input, so a coil cannot use it.')).toBeVisible();
  await expect(options).toHaveCount(0);

  // Escape and leaving the field both drop a half-typed name.
  await tagField(page).fill('Mot');
  await expect(options).toHaveText([/^Motor/, 'New output “Mot”', 'New internal bit “Mot”']);
  await page.screenshot({ path: test.info().outputPath('tag-picker.png') });
  await tagField(page).press('Escape');
  await expect(tagField(page)).toHaveValue('Motor');
  await tagField(page).fill('Half');
  await page.getByLabel('Program name').click();
  await expect(tagField(page)).toHaveValue('Motor');
  await expect(tagNames).toHaveCount(3);

  // Arrow keys reach the other types, and one undo takes back the tag and its use.
  await tagField(page).fill('Run');
  await tagField(page).press('ArrowDown');
  await tagField(page).press('Enter');
  await expect(tagList(page).getByRole('list', { name: 'Internal bits' })).toContainText('Run');
  await expect(rungs(page).getByRole('button', { name: /^Coil, Run/ })).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(tagNames).toHaveCount(3);
  await expect(tagField(page)).toHaveValue('Motor');
});

test('folds the tag list away and counts the tags to set up', async ({ page }) => {
  await page.goto('./');
  await menu(page, 'Load example', 'Motor latch');
  const toggle = tagsToggle(page);
  const ladder = page.locator('.canvas-column');
  await expect(toggle).toHaveAccessibleName('Tags, 3 to set up');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(tagRow(page, 'Start')).toBeVisible();
  const narrow = (await ladder.boundingBox())!.width;

  // The keyboard folds it, giving the ladder the room, and opens it again.
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(tagRow(page, 'Start')).toBeHidden();
  expect((await ladder.boundingBox())!.width).toBeGreaterThan(narrow + 150);
  await page.screenshot({ path: test.info().outputPath('tags-folded.png') });
  await page.keyboard.press('Space');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');

  // Each row shows what it needs and how often the ladder uses it.
  await expect(tagRow(page, 'Motor')).toHaveAccessibleName(/^Motor: Set up, used 2 times on the ladder$/);
  await mapLatch(page);
  await expect(toggle).toHaveAccessibleName('Tags');
  await expect(tagRow(page, 'Motor')).toHaveAccessibleName(/^Motor: VEX LED, port H, used 2 times on the ladder$/);

  // A change in the tag list can break the ladder, and Undo is there to fix it.
  await openTag(page, 'Stop');
  await page.getByRole('button', { name: 'Delete tag Stop' }).click();
  await page.getByRole('dialog', { name: 'Delete tag Stop?' }).getByRole('button', { name: 'Delete tag' }).click();
  await expect(page.getByText('1 problem to fix')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('tags.png'), fullPage: true });
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('No errors. Ready to upload.')).toBeVisible();
});

test('sets up a tag in place in the tag list, one at a time', async ({ page }) => {
  await page.goto('./');
  await menu(page, 'Load example', 'Motor latch');
  const start = tagRow(page, 'Start');
  const motor = tagRow(page, 'Motor');
  await start.click();
  await expect(start).toHaveAttribute('aria-expanded', 'true');
  // The form opens right under its row. Both are measured at once, since the list may still be scrolling to show them.
  const [row, field] = await page.evaluate(() => [document.querySelector('li.is-open .tag-head')!.getBoundingClientRect(),
    document.querySelector('[aria-label="Name of Start"]')!.getBoundingClientRect()].map(({ y, height }) => ({ y, height })));
  expect(field.y).toBeGreaterThan(row.y + row.height - 1);
  expect(field.y - row.y - row.height).toBeLessThan(48);
  await page.screenshot({ path: test.info().outputPath('tag-open.png') });

  // The keyboard goes straight from the row into its form.
  await start.focus();
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Name of Start', { exact: true })).toBeFocused();
  // A new type moves the tag to another group, and the keyboard stays on its type.
  await page.getByLabel('Type of Start', { exact: true }).selectOption('internal');
  await expect(tagList(page).getByRole('list', { name: 'Internal bits' })).toContainText('Start');
  await expect(page.getByLabel('Type of Start', { exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(tagList(page).getByRole('list', { name: 'Inputs' })).toContainText('Start');

  // Opening another closes the first. The longest form fits a short, narrow window.
  await motor.click();
  await expect(start).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByLabel('Start device', { exact: true })).toHaveCount(0);
  await page.setViewportSize({ width: 375, height: 480 });
  await page.getByLabel('Motor device', { exact: true }).selectOption('motor');
  await expect(page.getByLabel('Motor stop mode')).toBeVisible();
  await page.getByLabel('Motor port', { exact: true }).selectOption('1');
  await expect(motor).toContainText('✓');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.screenshot({ path: test.info().outputPath('tag-open-mobile.png'), fullPage: true });
  // The comment box grows with its text.
  const comment = page.getByLabel('Comment for Motor', { exact: true });
  const empty = (await comment.boundingBox())!.height;
  await comment.fill('Drives the conveyor belt that carries parts from the loading bay to the sorter.');
  expect((await comment.boundingBox())!.height).toBeGreaterThan(empty + 20);
  await motor.click();
  await expect(motor).toHaveAttribute('aria-expanded', 'false');
});

test('scrolls an opened tag entirely into view in the tag list', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1280, height: 640 });
  await page.goto('./');
  await menu(page, 'Load example', 'Math test');
  await page.getByRole('button', { name: 'Dismiss message' }).click();
  const sidebar = page.locator('.tag-sidebar');
  // Every part of the open tag lies inside the sidebar's visible box.
  const shown = async (name: string) => {
    await expect(tagRow(page, name)).toHaveAttribute('aria-expanded', 'true');
    const box = (await sidebar.boundingBox())!;
    const item = (await sidebar.locator('li.is-open').boundingBox())!;
    return item.y >= box.y - 1 && item.y + item.height <= box.y + box.height + 1;
  };
  const last = (await tagList(page).locator('.tag-head').last().getAttribute('aria-label'))!.split(':')[0];
  await tagRow(page, last).scrollIntoViewIfNeeded();
  await tagRow(page, last).click();
  await expect.poll(() => shown(last)).toBe(true);
  // Press, an input still to set up, is taller than the list's room here: its top shows, from its name.
  await tagRow(page, 'Press').click();
  await expect(tagRow(page, 'Press')).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(async () => {
    const box = (await sidebar.boundingBox())!;
    const item = (await sidebar.locator('li.is-open').boundingBox())!;
    return item.height > box.height && Math.abs(item.y - 6 - box.y) <= 2;
  }).toBe(true);
  await expect(tagRow(page, 'Press')).toBeInViewport({ ratio: 1 });
});

test('scrolls an opened tag below the header on a narrow screen, with the side panel along the bottom', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // The page scrolls here, between the sticky header and the room kept for the side panel.
  await page.setViewportSize({ width: 800, height: 900 });
  await page.goto('./');
  await menu(page, 'Load example', 'Math test');
  await page.getByRole('button', { name: 'Dismiss message' }).click();
  const padding = () => page.evaluate(() => { const style = getComputedStyle(document.documentElement);
    return { top: parseFloat(style.scrollPaddingTop), bottom: parseFloat(style.scrollPaddingBottom) }; });
  const { top, bottom } = await padding();
  expect(bottom).toBeGreaterThan(0);
  if (await tagsToggle(page).getAttribute('aria-expanded') === 'false') await tagsToggle(page).click();
  // Press, the first tag, is open, and the row of the next tag sits just below the header: opening that tag closes
  // Press, which pulls it up behind the header.
  const names = await tagList(page).locator('.tag-head').evaluateAll(heads => heads.map(head => head.getAttribute('aria-label')!.split(/[:,]/)[0]));
  const [above, next] = names;
  await tagRow(page, above).click();
  await expect(tagRow(page, above)).toHaveAttribute('aria-expanded', 'true');
  await page.evaluate(([y]) => window.scrollBy(0, y), [(await tagRow(page, next).boundingBox())!.y - top - 10]);
  await tagRow(page, next).click({ position: { x: 20, y: 10 } });
  await expect(tagRow(page, next)).toHaveAttribute('aria-expanded', 'true');
  // It is taller than the room left between the header and the side panel, though not than the window below the header.
  const item = page.locator('.tag-sidebar li.is-open');
  const height = (await item.boundingBox())!.height;
  expect(height).toBeGreaterThan(900 - top - bottom);
  expect(height).toBeLessThan(900 - top);
  // Its top shows, from its name, just below the header.
  await expect.poll(async () => Math.abs((await item.boundingBox())!.y - 6 - top) <= 2).toBe(true);
});

test('moves either end of a branch from the side panel', async ({ page }) => {
  await page.goto('./');
  await menu(page, 'Load example', 'Motor latch');
  await rungs(page).getByRole('button', { name: /open contact, Motor/ }).click();
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const branch = page.locator('.branch');
  const contact = (tag: string) => branch.getByRole('button', { name: new RegExp(`contact, ${tag}`) });
  await expect(button('Extend left')).toBeDisabled();
  await expect(button('Shrink from left')).toBeDisabled();
  await expect(contact('Stop')).toHaveCount(0);
  await page.getByRole('group', { name: 'Right end' }).getByRole('button', { name: 'Extend right' }).click();
  await expect(contact('Stop')).toHaveCount(1);
  await page.screenshot({ path: test.info().outputPath('branch-tools.png') });
  // The trash can is on the branch's own line, and leaves what the branch goes around.
  const trash = page.getByRole('button', { name: 'Delete branch path 2', exact: true });
  const middle = async (item: Locator) => { const at = (await item.boundingBox())!; return at.y + at.height / 2; };
  expect(Math.abs(await middle(trash) - await middle(contact('Motor').locator('svg')))).toBeLessThan(3);
  await trash.click();
  await expect(branch).toHaveCount(0);
  await expect(elements(page)).toHaveCount(3);
  await button('Undo').click();
  await expect(contact('Stop')).toHaveCount(1);
  await page.locator('.branch-path').first().click({ position: { x: 4, y: 4 } });
  await expect(page.locator('.delete-here')).toHaveCount(0);
  await button('Shrink from left').click();
  await expect(contact('Start')).toHaveCount(0);
  await button('Extend left').click();
  await expect(contact('Start')).toHaveCount(1);
  await button('Shrink from right').click();
  await expect(contact('Stop')).toHaveCount(0);
  await button('Add path').click();
  await expect(page.getByRole('button', { name: 'Empty branch', exact: true })).toBeVisible();
});

test('shows the name prompt inside the box until the program is named', async ({ page }) => {
  await page.goto('./');
  const name = page.getByRole('textbox', { name: 'Program name' });
  await expect(name).toHaveValue('');
  await expect(name).toHaveAttribute('placeholder', 'Program name');
  await page.screenshot({ path: test.info().outputPath('unnamed.png') });
  expect(await downloaded(page, 'Save')).toMatch(/Untitled_program\.vex-ladder\.json$/);
  await name.fill('Sorter'); await name.press('Enter');
  expect(await downloaded(page, 'Save')).toMatch(/Sorter\.vex-ladder\.json$/);
  await name.fill(''); await name.press('Enter');
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(await downloaded(page, 'Save')).toMatch(/Untitled_program\.vex-ladder\.json$/);
});

test('saves the name still being typed when Save is pressed on the keyboard', async ({ page }) => {
  await page.goto('./');
  await menu(page, 'Load example', 'Motor latch');
  async function saved() {
    const event = page.waitForEvent('download');
    await page.keyboard.press('Control+s');
    const file = await event;
    const path = test.info().outputPath(file.suggestedFilename());
    await file.saveAs(path);
    return { file: file.suggestedFilename(), project: JSON.parse(readFileSync(path, 'utf8')) as Project };
  }
  const name = page.getByRole('textbox', { name: 'Program name' });
  await name.fill('Sorter');
  const first = await saved();
  expect(first.file).toBe('Sorter.vex-ladder.json');
  expect(first.project.name).toBe('Sorter');
  // Typing can carry on where it was.
  await expect(name).toBeFocused();
  await page.keyboard.type(' 2');
  expect((await saved()).project.name).toBe('Sorter 2');

  await openTag(page, 'Motor');
  await page.getByRole('textbox', { name: 'Name of Motor' }).fill('Belt');
  const tags = (project: Project) => project.tags.map(tag => tag.name);
  expect(tags((await saved()).project)).toContain('Belt');
  const belt = page.getByRole('textbox', { name: 'Name of Belt' });
  await expect(belt).toBeFocused();

  // A name that cannot be used stays on screen with the reason, and the file keeps the last good one.
  await belt.fill('Start');
  expect(tags((await saved()).project)).toContain('Belt');
  await expect(belt).toHaveValue('Start');
  await expect(belt).toHaveAttribute('aria-invalid', 'true');
});

test('deletes only the branch line whose trash can is pressed', async ({ page }) => {
  await page.goto('./');
  await menu(page, 'Load example', 'Motor latch');
  await rungs(page).getByRole('button', { name: /open contact, Motor/ }).click();
  await page.getByRole('button', { name: 'Add path', exact: true }).click();
  const empty = page.getByRole('button', { name: 'Empty branch', exact: true });
  const motor = page.locator('.branch').getByRole('button', { name: /contact, Motor/ });
  // Resizing selects the whole branch, so every line below the first can be deleted.
  const wholeBranch = () => page.getByRole('button', { name: 'Extend right', exact: true }).click();
  await wholeBranch();
  await expect(page.locator('.branch')).toHaveClass(/is-selected/);
  await expect(page.locator('.delete-here')).toHaveCount(2);
  await page.screenshot({ path: test.info().outputPath('trash-lines.png') });
  await page.getByRole('button', { name: 'Delete branch path 3', exact: true }).click();
  await expect(empty).toHaveCount(0);
  await expect(motor).toHaveCount(1);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(empty).toHaveCount(1);
  await page.getByRole('button', { name: 'Delete branch path 2', exact: true }).click();
  await expect(motor).toHaveCount(0);
  await expect(empty).toHaveCount(1);
});

test('shows reading a slot in the same progress bar as uploading', async ({ page }) => {
  // The fake Brain holds the read at the file details.
  await fakeBrain(page, stored);
  await page.goto('./');
  await menu(page, 'Download from Brain');
  const panel = page.getByRole('dialog', { name: 'Download from Brain' });
  await connect(panel);
  await panel.getByRole('radio', { name: /^Slot 3/ }).check();
  await panel.getByRole('button', { name: 'Download program' }).click();
  const bar = page.getByRole('progressbar', { name: 'VEX download' });
  await expect(bar).toBeVisible();
  await expect(bar).toHaveAttribute('aria-valuetext', 'Reading slot 3 via Brain USB…');
  await expect(page.locator('.transfer-progress')).toHaveText('Reading slot 3 via Brain USB…');
  // Show it part way, as it looks while reading.
  await bar.evaluate(element => { (element as HTMLProgressElement).value = 40; });
  await page.screenshot({ path: test.info().outputPath('read-progress.png') });
});

test('imports the diagram from a downloaded VEX binary', async ({ page }) => {
  await page.goto('./');
  await menu(page, 'Load example', 'Motor latch');
  await mapLatch(page);
  const saved = readFileSync(await downloaded(page, 'Save'), 'utf8');
  const binary = await downloaded(page, 'Export VEX binary');
  await expect(page.locator('.toast')).toContainText('Exported Motor_latch.bin.');
  await menu(page, 'New');
  await expect(elements(page)).toHaveCount(0);

  const choosing = page.waitForEvent('filechooser');
  await menu(page, 'Import VEX binary');
  await (await choosing).setFiles(binary);
  await expect(page.getByText(/^Opened .*\.bin\.$/)).toBeVisible();
  await expect(elements(page)).toHaveCount(4);
  expect(readFileSync(await downloaded(page, 'Save'), 'utf8')).toBe(saved);

  // Files without a diagram leave the program alone.
  const input = page.getByLabel('Import a VEX binary');
  await input.setInputFiles(fileURLToPath(new URL('../public/vex/plc-template.bin', import.meta.url)));
  await expect(page.getByRole('alert')).toContainText('has no ladder diagram');
  await input.setInputFiles({ name: 'other.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(64) });
  await expect(page.getByRole('alert')).toContainText('no VEX PLC program slot');
  await expect(elements(page)).toHaveCount(4);
});

test('reports file events in a toast that leaves by itself', async ({ page }) => {
  await page.clock.install();
  await page.goto('./');
  const toast = page.locator('.toast');
  await expect(toast).toHaveCount(0);
  await menu(page, 'Load example', 'Motor latch');
  await expect(toast).toHaveText('Loaded the example Motor latch.');
  await page.screenshot({ path: test.info().outputPath('toast.png') });
  // It waits while the pointer is on it.
  await toast.hover();
  await page.clock.runFor(20_000);
  await expect(toast).toBeVisible();
  await page.mouse.move(5, 5);
  await page.clock.runFor(6_000);
  await expect(toast).toHaveCount(0);
  // The same event shows it again, and it can be closed.
  await menu(page, 'Load example', 'Motor latch');
  await expect(toast).toBeVisible();
  await page.getByRole('button', { name: 'Dismiss message' }).click();
  await expect(toast).toHaveCount(0);
  await page.reload();
  await expect(toast).toHaveText('Restored the draft saved in this browser.');
});

test('keeps the program name and status on screen, with the problems in a pop-up', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('./');
  await menu(page, 'Load example', 'Motor latch');
  for (let i = 0; i < 12; ++i) await page.getByRole('button', { name: 'Add rung', exact: true }).click();
  const status = page.getByRole('button', { name: '12 problems to fix' });
  const list = page.getByRole('list', { name: 'Problems' });
  const bars = async () => {
    for (const bar of [page.getByLabel('Program name'), page.getByRole('button', { name: 'Program menu' }), status,
      page.getByRole('button', { name: 'Undo', exact: true })]) {
      await expect(bar).toBeInViewport({ ratio: 1 });
    }
  };
  for (const y of [0, 600, 5000]) {
    await page.evaluate(top => window.scrollTo(0, top), y);
    await bars();
    await expect(page.getByRole('button', { name: 'Add rung', exact: true })).toBeInViewport({ ratio: 1 });
    await expect(page.getByLabel('Comment', { exact: true })).toBeInViewport({ ratio: 1 });
  }
  await page.evaluate(() => window.scrollTo(0, 600));
  // The bars stack without covering each other.
  const block = (await page.locator('.panel-head').boundingBox())!;
  const side = page.getByRole('complementary', { name: 'Selected item' });
  expect((await side.boundingBox())!.y).toBeGreaterThanOrEqual(block.y + block.height);

  // Pointing at the status shows the list, and moving into the list keeps it.
  await expect(list).toBeHidden();
  await status.hover();
  await expect(list).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('problems.png') });
  await list.getByRole('button').last().hover();
  await expect(list).toBeVisible();
  await page.mouse.move(640, 300);
  await expect(list).toBeHidden();
  // Pressing it keeps it open until Escape.
  await status.click();
  await page.mouse.move(640, 300);
  await expect(list).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(list).toBeHidden();

  // Choosing a problem goes to it, clear of the bars.
  await bars();
  await status.press('Enter');
  await list.getByRole('button', { name: /^Rung 9:/ }).press('Enter');
  await expect(list).toBeHidden();
  const rung = rungs(page).getByRole('button', { name: /^Rung 9/ });
  await expect(rung).toBeFocused();
  const at = (await rung.boundingBox())!;
  const top = (await page.locator('.panel-head').boundingBox())!;
  expect(at.y).toBeGreaterThan(top.y + top.height);
  expect(at.y + at.height).toBeLessThan(720);

  // On a phone the status sits under the name, and the list fits the screen.
  await page.setViewportSize({ width: 375, height: 740 });
  await page.evaluate(() => window.scrollTo(0, 900));
  await bars();
  await status.click();
  await expect(list).toBeInViewport({ ratio: 1 });
  await expect(page.getByLabel('Comment', { exact: true })).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.screenshot({ path: test.info().outputPath('problems-mobile.png') });
});

test('lists the tags to set up with the problems, and opens them', async ({ page }) => {
  await page.goto('./');
  await menu(page, 'Load example', 'Motor latch');
  const status = page.getByRole('button', { name: /^No errors\. Next, set up/ });
  const list = page.getByRole('list', { name: 'Problems' });
  // The tag list may be folded away; going to a tag opens it there, at the field to fix.
  await tagsToggle(page).click();
  await status.click();
  await page.screenshot({ path: test.info().outputPath('tag-problems.png') });
  await list.getByRole('button', { name: 'Set up Stop' }).click();
  await expect(list).toBeHidden();
  await expect(tagsToggle(page)).toHaveAttribute('aria-expanded', 'true');
  await expect(tagRow(page, 'Stop')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByLabel('Stop port', { exact: true })).toBeFocused();
});

test('adds a rung below the selected one, and shows it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('./');
  await menu(page, 'Load example', 'Motor latch');
  const addRung = page.getByRole('button', { name: 'Add rung', exact: true });
  for (let i = 0; i < 8; ++i) {
    await addRung.click();
    await expect(page.getByRole('heading', { name: `Rung ${i + 2}`, exact: true })).toBeInViewport();
  }
  await expect(rungs(page).getByRole('button', { name: /^Rung 9/ })).toBeInViewport();
  await rungs(page).getByRole('button', { name: /contact, Stop/ }).click();
  await page.getByRole('button', { name: 'Add rung', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Rung 2', exact: true })).toBeVisible();
  await expect(rungs(page)).toHaveCount(10);
});

test('asks before deleting a tag only when the ladder uses it', async ({ page }) => {
  await page.goto('./');
  await menu(page, 'Load example', 'Motor latch');
  await openTag(page, 'Motor');
  const remove = page.getByRole('button', { name: 'Delete tag Motor', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Delete tag Motor?' });
  await tagRow(page, 'Stop').hover();
  await page.screenshot({ path: test.info().outputPath('tag-hover.png') });
  await remove.click();
  await expect(dialog).toContainText('The 2 places that use it will need a new tag.');
  await page.screenshot({ path: test.info().outputPath('delete-tag.png') });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(remove).toBeVisible();
  await remove.click();
  await dialog.getByRole('button', { name: 'Delete tag' }).click();
  await expect(remove).toHaveCount(0);
  // Undo brings the tag back; with its rung gone, nothing uses it.
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await page.getByRole('button', { name: 'Delete rung 1', exact: true }).click();
  await page.getByRole('button', { name: 'Delete rung', exact: true }).click();
  await openTag(page, 'Motor');
  await remove.click();
  await expect(remove).toHaveCount(0);
  await expect(dialog).toBeHidden();
});

test('loads the rung order test and Find the fault', async ({ page }) => {
  await page.goto('./');
  await menu(page, 'Load example', 'Rung order test');
  await expect(rungs(page)).toHaveCount(5);
  // Rung 1 reads Pressed before rung 2 sets it, on purpose: a warning that blocks nothing.
  await expect(page.getByText('No errors, 1 warning. Next, set up 3 tags.')).toBeVisible();
  const before = rungs(page).first().getByRole('button', { name: /contact, Pressed/ });
  await expect(before).toHaveAccessibleName(/Warning: Pressed is read here before rung 2 sets it/);
  await page.getByRole('button', { name: /^No errors, 1 warning/ }).click();
  await page.getByRole('button', { name: /^Warning: Rung 1: Pressed is read here/ }).click();
  await expect(before).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('complementary', { name: 'Selected item' })).toContainText('Warning: Pressed is read here before rung 2 sets it');
  await page.screenshot({ path: test.info().outputPath('rung-order.png'), fullPage: true });
  await menu(page, 'Load example', 'Find the fault');
  await expect(page.getByLabel('Program name')).toHaveValue('Find the fault');
  await expect(rungs(page).getByRole('button', { name: /contact, Start/ })).toHaveCount(2);
  await expect(page.getByText('No errors. Next, set up 3 tags.')).toBeVisible();
});

test('opens the Examples dialog from the menu by keyboard, and returns focus to the menu', async ({ page }) => {
  await page.goto('./');
  const button = page.getByRole('button', { name: 'Program menu' });
  await button.press('Enter');
  await page.getByRole('button', { name: 'Load example', exact: true }).press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Examples' });
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByLabel('Section')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Motor latch', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(elements(page)).toHaveCount(4);
  await expect(button).toBeFocused();
});

test('keeps the newest program when an earlier file finishes reading late', async ({ page }) => {
  await page.addInitScript(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function () {
      if (this.name === 'slow.json') await new Promise<void>(done => { (window as unknown as { finish: () => void }).finish = done; });
      return read.call(this);
    };
  });
  await page.goto('./');
  const file = (fileName: string, name: string) => ({ name: fileName, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(
    { format: 'vex-plc-project', version: 1, name, tags: [], rungs: [{ id: 1, comment: '', elements: [] }], hardware: {} })) });
  const input = page.getByLabel('Open a ladder project');
  const finish = () => page.evaluate(async () => {
    (window as unknown as { finish: () => void }).finish();
    await new Promise(done => setTimeout(done, 50));
  });
  await input.setInputFiles(file('slow.json', 'Slow'));
  await input.setInputFiles(file('quick.json', 'Quick'));
  await expect(page.getByLabel('Program name')).toHaveValue('Quick');
  await finish();
  await expect(page.getByLabel('Program name')).toHaveValue('Quick');
  await input.setInputFiles(file('slow.json', 'Slow'));
  await menu(page, 'Load example', 'Motor latch');
  await finish();
  await expect(page.getByLabel('Program name')).toHaveValue('Motor latch');
});

test('blocks uploads when the program and diagram do not fit together', async ({ page }) => {
  const build = (comment: string) => {
    const names = Array.from({ length: 250 }, (_, i) => `M${i}`);
    return JSON.stringify({ format: 'vex-plc-project', version: 1, name: 'Large',
      tags: [{ name: 'In', role: 'input', comment: '' }, ...names.map(name => ({ name, role: 'internal', comment }))],
      rungs: names.map((tag, i) => ({ id: 3 * i + 1, comment, elements: [{ type: 'no', id: 3 * i + 2, tag: 'In' }, { type: 'coil', id: 3 * i + 3, tag }] })),
      hardware: { In: { device: 'digitalInput', port: 'A', velocityPct: '', mode: 'run', direction: 'forward', stopMode: 'coast',
        targetPositionDeg: '', onPositionPct: '', offPositionPct: '' } } }, null, 2);
  };
  // Just under the limit for a project file, so only the compiled program beside it goes over.
  const full = build('x'.repeat(Math.floor((1_040_000 - build('').length) / 500)));
  await page.goto('./');
  const input = page.getByLabel('Open a ladder project');
  const upload = page.getByRole('button', { name: 'Upload to Brain', exact: true });
  await input.setInputFiles({ name: 'large.json', mimeType: 'application/json', buffer: Buffer.from(full) });
  await expect(page.getByText('too large to upload')).toBeVisible();
  await page.getByRole('button', { name: 'Program menu' }).click();
  await expect(upload).toBeDisabled();
  await expect(upload).toContainText('The program is too large');
  await page.keyboard.press('Escape');
  await input.setInputFiles({ name: 'small.json', mimeType: 'application/json', buffer: Buffer.from(build('')) });
  await expect(page.getByText('No errors. Ready to upload.')).toBeVisible();
});

for (const replaced of [false, true]) {
  test(`${replaced ? 'keeps a program chosen during' : 'opens the diagram from'} a Brain download`, async ({ page }) => {
    const release = await fakeBrain(page, stored);
    await page.goto('./');
    await menu(page, 'Download from Brain');
    const panel = page.getByRole('dialog', { name: 'Download from Brain' });
    await connect(panel);
    await panel.getByRole('radio', { name: /^Slot 3/ }).check();
    await panel.getByRole('button', { name: 'Download program' }).click();
    await expect(panel.locator('.transfer-progress')).toHaveText('Reading slot 3 via Brain USB…');
    const name = page.getByLabel('Program name');
    if (!replaced) {
      await release();
      await expect(name).toHaveValue('From the Brain');
      await expect(panel).toBeHidden();
      await expect(page.getByText('Downloaded the program from slot 3.')).toBeVisible();
      return;
    }
    await panel.getByRole('button', { name: 'Close' }).click();
    await menu(page, 'Load example', 'Motor latch');
    await release();
    await expect(page.locator('.toast')).toContainText('The program from slot 3 was not opened');
    await expect(name).toHaveValue('Motor latch');
    await expect(elements(page)).toHaveCount(4);
  });
}

test('keeps edits made while a Brain download runs', async ({ page }) => {
  const release = await fakeBrain(page, stored);
  await page.goto('./');
  await menu(page, 'Load example', 'Motor latch');
  await menu(page, 'Download from Brain');
  const panel = page.getByRole('dialog', { name: 'Download from Brain' });
  await connect(panel);
  await panel.getByRole('radio', { name: /^Slot 3/ }).check();
  await panel.getByRole('button', { name: 'Download program' }).click();
  await expect(panel.locator('.transfer-progress')).toHaveText('Reading slot 3 via Brain USB…');
  // The download had nothing to replace when it started; these edits came later.
  await panel.getByRole('button', { name: 'Close' }).click();
  const name = page.getByLabel('Program name');
  await name.fill('Conveyor'); await name.press('Enter');
  await release();
  await expect(page.locator('.toast')).toContainText('The program from slot 3 was not opened, because the ladder changed while it was downloading.');
  await expect(name).toHaveValue('Conveyor');
  await expect(elements(page)).toHaveCount(4);
});

test('points to the other port when the Brain does not answer', async ({ page }) => {
  await fakeBrain(page, '{}', true);
  await page.goto('./');
  await menu(page, 'Download from Brain');
  const panel = page.getByRole('dialog', { name: 'Download from Brain' });
  await panel.getByRole('button', { name: 'Connect' }).click();
  await expect(panel.getByRole('alert')).toContainText('A Brain has two USB ports: choose the other one', { timeout: 15_000 });
  // A port that never answered is not kept, so everything still waits for a connection.
  await expect(panel.locator('.brain-connection [role="status"]')).toContainText('Not connected.');
  await expect(panel.getByRole('radio', { name: /^Slot 1/ })).toBeDisabled();
});

test('keeps the Brain port for every transfer until Disconnect or an unplug', async ({ page }) => {
  const release = await fakeBrain(page, stored);
  await page.goto('./');
  await release();
  const panel = page.getByRole('dialog', { name: 'Download from Brain' });
  const status = panel.locator('.brain-connection [role="status"]');
  async function download() {
    await menu(page, 'Download from Brain');
    await panel.getByRole('radio', { name: /^Slot 3/ }).check();
    await panel.getByRole('button', { name: 'Download program' }).click();
    await expect(panel).toBeHidden();
  }
  await menu(page, 'Download from Brain');
  await expect(status).toHaveText('Not connected.');
  await connect(panel);
  await panel.getByRole('button', { name: 'Close' }).click();

  // Two transfers, one picker.
  await download();
  await download();
  expect(await prompts(page)).toBe(1);
  await page.getByRole('button', { name: 'Program menu' }).click();
  const disconnect = page.getByRole('button', { name: 'Disconnect', exact: true });
  await expect(disconnect).toContainText('Connected: V5 Brain via USB');

  // Disconnect from the menu: everything waits for Connect, which asks again.
  await disconnect.click();
  await expect(page.locator('.toast')).toContainText('Disconnected from the V5 Brain via USB.');
  await menu(page, 'Download from Brain');
  await expect(status).toContainText('Not connected.');
  await expect(panel.getByRole('button', { name: 'Download program' })).toBeDisabled();
  await connect(panel);
  expect(await prompts(page)).toBe(2);

  // And from the panel.
  await panel.getByRole('button', { name: 'Disconnect' }).click();
  await expect(status).toContainText('Not connected.');
  await expect(panel.getByRole('button', { name: 'Disconnect' })).toHaveCount(0);
  await connect(panel);
  expect(await prompts(page)).toBe(3);
  await panel.getByRole('button', { name: 'Close' }).click();

  // Unplugged between transfers: the panel says so, and the menu offers no Disconnect.
  await page.evaluate(() => (window as unknown as { unplugBrain: () => void }).unplugBrain());
  await menu(page, 'Download from Brain');
  await expect(status).toHaveText('The V5 Brain was unplugged. Plug it in and connect again.');
  await expect(panel.getByRole('radio', { name: /^Slot 3/ })).toBeDisabled();
  await page.screenshot({ path: test.info().outputPath('brain-unplugged.png') });
  await panel.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Program menu' }).click();
  await expect(disconnect).toHaveCount(0);
  await page.keyboard.press('Escape');
});

test('connects to list what each slot holds', async ({ page }) => {
  const release = await fakeBrain(page, stored);
  await page.goto('./');
  await release();
  await menu(page, 'Download from Brain');
  const panel = page.getByRole('dialog', { name: 'Download from Brain' });
  const slot = (n: number) => panel.getByRole('radio', { name: new RegExp(`^Slot ${n}\\b`) });
  // Before connecting, the slots are only numbers, and cannot be chosen.
  await expect(slot(3)).toHaveAccessibleName('Slot 3');
  await expect(slot(3)).toBeDisabled();
  await connect(panel);
  expect(await prompts(page)).toBe(1);
  await expect(slot(3)).toHaveAccessibleName('Slot 3 From the Brain');
  await expect(slot(1)).toHaveAccessibleName('Slot 1 Empty');
  // Only a slot with a program can be read.
  await expect(slot(1)).toBeDisabled();
  await expect(slot(3)).toBeEnabled();
  await page.screenshot({ path: test.info().outputPath('brain-slots.png') });
  // The arrow at the top of the list lists them again, without a prompt.
  await panel.getByRole('button', { name: 'Refresh the slot list' }).click();
  await expect(slot(3)).toHaveAccessibleName('Slot 3 From the Brain');
  expect(await prompts(page)).toBe(1);
  // Reading it needs no second prompt.
  await slot(3).check();
  await panel.getByRole('button', { name: 'Download program' }).click();
  await expect(page.getByLabel('Program name')).toHaveValue('From the Brain');
  expect(await prompts(page)).toBe(1);
  // The upload list shows the same names, and Disconnect forgets them.
  await menu(page, 'Load example', 'Motor latch');
  await mapLatch(page);
  await menu(page, 'Upload to Brain');
  const upload = page.getByRole('dialog', { name: 'Upload to Brain' });
  await expect(upload.getByRole('radio', { name: /^Slot 3/ })).toHaveAccessibleName('Slot 3 From the Brain');
  await upload.getByRole('button', { name: 'Disconnect' }).click();
  await expect(upload.getByRole('radio', { name: /^Slot 3/ })).toHaveAccessibleName('Slot 3');
});

test('upgrades a program packaged with an older Brain application, keeping its diagram', async ({ page }) => {
  // A compiled program the Brain runs: the latch, with its hardware settings.
  const latch = readFileSync(fileURLToPath(new URL('../../vex/tests/fixtures/latch.vex-plc.json', import.meta.url)), 'utf8');
  const release = await fakeBrain(page, stored, false, { acceptUploads: true, program: latch, ini: stampedIni });
  await page.goto('./');
  await release();
  await menu(page, 'Download from Brain');
  const panel = page.getByRole('dialog', { name: 'Download from Brain' });
  await connect(panel);
  // Slot 3 was packaged with Brain application version 1.
  const upgrade = panel.getByRole('button', { name: 'Upgrade From the Brain in slot 3' });
  await expect(panel.getByRole('button', { name: /^Upgrade / })).toHaveCount(1);
  await page.screenshot({ path: test.info().outputPath('slot-upgrade.png') });
  await upgrade.click();
  await expect(upgrade).toHaveCount(0);
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(panel.getByRole('radio', { name: /^Slot 3/ })).toHaveAccessibleName('Slot 3 From the Brain');
  const brainFile = (name: string) => page.evaluate(file => (window as unknown as { brainFile: (name: string) => string }).brainFile(file), name);
  // The program type now marks the current version, and the description is unchanged.
  expect(await brainFile('slot_3.ini')).toMatch(/ide\s*=\s*"VEXPLC \d+"/);
  expect(await brainFile('slot_3.ini')).not.toMatch(/ide\s*=\s*"VEXPLC 1"/);
  expect(await brainFile('slot_3.ini')).toMatch(/description\s*=\s*"Kept as it was"/);
  expect(await brainFile('slot_3.ini')).toMatch(/name\s*=\s*"From the Brain"/);
  // The upgraded binary carries the same program bytes and diagram, and the production C++ core still runs the latch.
  let binary = Buffer.from(await page.evaluate(() => (window as unknown as { brainBytes: (name: string) => number[] }).brainBytes('slot_3.bin')));
  if (binary[0] === 0x1f && binary[1] === 0x8b) binary = gunzipSync(binary);
  const upgraded = extractV5Payload(binary);
  expect(upgraded.program).toBe(latch);
  expect(upgraded.project).toBe(stored);
  expect(runNative(upgraded.program, latchScans).map(scan => scan.Q0)).toEqual(latchOutputs);
  // Listing again agrees, and the upgraded slot opens the same diagram.
  await panel.getByRole('button', { name: 'Refresh the slot list' }).click();
  await expect(panel.getByRole('radio', { name: /^Slot 3/ })).toHaveAccessibleName('Slot 3 From the Brain');
  await expect(panel.getByRole('button', { name: /^Upgrade / })).toHaveCount(0);
  await panel.getByRole('radio', { name: /^Slot 3/ }).check();
  await panel.getByRole('button', { name: 'Download program' }).click();
  await expect(page.getByLabel('Program name')).toHaveValue('From the Brain');
  await expect(page.getByRole('list', { name: 'Ladder rungs' }).getByText('Stored rung')).toBeVisible();
});

test('refuses an upgrade when the page has an older Brain application file', async ({ page }) => {
  const latch = readFileSync(fileURLToPath(new URL('../../vex/tests/fixtures/latch.vex-plc.json', import.meta.url)), 'utf8');
  // A cached template from before this editor: the same file, marked as the version before.
  const template = readFileSync(fileURLToPath(new URL('../public/vex/plc-template.bin', import.meta.url)));
  const marker = template.indexOf('VEXPLC_RUNTIME ');
  const older = Buffer.from(template);
  const version = Number(template.subarray(marker + 15, template.indexOf(';', marker)).toString('latin1'));
  // The number ends at its semicolon, so a shorter number (9 for 10) leaves no digit behind.
  older.write(`${version - 1};`, marker + 15, 'latin1');
  await page.route('**/vex/plc-template.bin', route => route.fulfill({ body: older, contentType: 'application/octet-stream' }));
  const release = await fakeBrain(page, stored, false, { acceptUploads: true, program: latch, ini: stampedIni });
  await page.goto('./');
  await release();
  await menu(page, 'Download from Brain');
  const panel = page.getByRole('dialog', { name: 'Download from Brain' });
  await connect(panel);
  const brainFile = (name: string) => page.evaluate(file => (window as unknown as { brainFile: (name: string) => string }).brainFile(file), name);
  const before = await brainFile('slot_3.ini');
  await panel.getByRole('button', { name: 'Upgrade From the Brain in slot 3' }).click();
  await expect(panel.getByRole('alert')).toContainText('older than the editor, so slot 3 was not changed. Reload the page');
  expect(await brainFile('slot_3.ini')).toBe(before);
});

test('offers no upgrade for a program its settings do not mark as a VEX PLC program', async ({ page }) => {
  // A VEXcode program's settings have another program type, and no VEX PLC stamp.
  const release = await fakeBrain(page, stored, false, { acceptUploads: true,
    ini: '[project]\nide         = "VEXcode"\n[program]\nname        = "From the Brain"\ndescription = "My robot"\n' });
  await page.goto('./');
  await release();
  await menu(page, 'Download from Brain');
  const panel = page.getByRole('dialog', { name: 'Download from Brain' });
  await connect(panel);
  await expect(panel.getByRole('radio', { name: /^Slot 3/ })).toHaveAccessibleName('Slot 3 From the Brain');
  await expect(panel.getByRole('button', { name: /^Upgrade / })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Delete From the Brain from slot 3' })).toBeVisible();
});

test('leaves a slot unchanged when it holds no VEX PLC program, or its name cannot be read', async ({ page }) => {
  // Settings marked as a VEX PLC program over a package that is not one: the package check still refuses it.
  const release = await fakeBrain(page, stored, false, { acceptUploads: true, ini: stampedIni, program: JSON.stringify({ format: 'something-else' }) });
  await page.goto('./');
  await release();
  await menu(page, 'Download from Brain');
  const panel = page.getByRole('dialog', { name: 'Download from Brain' });
  await connect(panel);
  const brainFile = (name: string) => page.evaluate(file => (window as unknown as { brainFile: (name: string) => string }).brainFile(file), name);
  const before = await brainFile('slot_3.bin');
  await panel.getByRole('button', { name: 'Upgrade From the Brain in slot 3' }).click();
  await expect(panel.getByRole('alert')).toContainText('Slot 3 does not hold a VEX PLC program, so it was not changed.');
  await expect(panel.getByRole('button', { name: /^Upgrade / })).toHaveCount(0);
  expect(await brainFile('slot_3.bin')).toBe(before);
  // Listing again keeps it marked, since the slot holds the same file.
  await panel.getByRole('button', { name: 'Refresh the slot list' }).click();
  await expect(panel.getByRole('radio', { name: /^Slot 3/ })).toHaveAccessibleName('Slot 3 From the Brain');
  await expect(panel.getByRole('button', { name: /^Upgrade / })).toHaveCount(0);
});

test('never saves the list placeholder as a program name when upgrading', async ({ page }) => {
  // A settings file without a name: the list shows a placeholder, which must not become the program's name.
  const release = await fakeBrain(page, stored, false, { acceptUploads: true, ini: '[project]\nide         = "VEXPLC 1"\n[program]\nversion     = "1"\n' });
  await page.goto('./');
  await release();
  await menu(page, 'Download from Brain');
  const panel = page.getByRole('dialog', { name: 'Download from Brain' });
  await connect(panel);
  await panel.getByRole('button', { name: 'Upgrade Program in slot 3 in slot 3' }).click();
  await expect(panel.getByRole('alert')).toContainText("Could not read the program's name in slot 3, so it was not changed.");
  const ini = await page.evaluate(() => (window as unknown as { brainFile: (name: string) => string }).brainFile('slot_3.ini'));
  expect(ini).not.toContain('Program in slot 3');
});

test('deletes a program from a slot after asking', async ({ page }) => {
  const release = await fakeBrain(page, stored);
  await page.goto('./');
  await release();
  await menu(page, 'Download from Brain');
  const panel = page.getByRole('dialog', { name: 'Download from Brain' });
  await connect(panel);
  const trash = panel.getByRole('button', { name: 'Delete From the Brain from slot 3' });
  // Only a slot with a program has a trash can.
  await expect(panel.getByRole('button', { name: /^Delete .* from slot/ })).toHaveCount(1);
  await panel.getByRole('radio', { name: /^Slot 3/ }).check();
  await trash.click();
  const ask = page.getByRole('dialog', { name: 'Delete the program in slot 3?' });
  await expect(ask).toContainText('From the Brain will be removed from the Brain. This cannot be undone.');
  await expect(ask.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.screenshot({ path: test.info().outputPath('slot-delete.png') });
  await page.keyboard.press('Escape');
  await expect(panel.getByRole('radio', { name: /^Slot 3/ })).toHaveAccessibleName('Slot 3 From the Brain');
  // Another tool writes slot 3 again while the question is open: nothing is deleted, and the list is read again.
  await trash.click();
  await page.evaluate(() => (window as unknown as { replaceSlotProgram: () => void }).replaceSlotProgram());
  await ask.getByRole('button', { name: 'Delete program' }).click();
  await expect(panel.getByRole('alert')).toContainText('Slot 3 changed since the list was read, so nothing was deleted.');
  await expect(panel.getByRole('radio', { name: /^Slot 3/ })).toHaveAccessibleName('Slot 3 From the Brain');
  // Now the list is current, so the delete goes ahead.
  await trash.click();
  await ask.getByRole('button', { name: 'Delete program' }).click();
  await expect(panel.getByRole('radio', { name: /^Slot 3/ })).toHaveAccessibleName('Slot 3 Empty');
  await expect(panel.getByRole('button', { name: /^Delete .* from slot/ })).toHaveCount(0);
  // The deleted slot is no longer chosen, so there is nothing to download, and listing again agrees.
  await expect(panel.getByRole('button', { name: 'Download program' })).toBeDisabled();
  await panel.getByRole('button', { name: 'Refresh the slot list' }).click();
  await expect(panel.getByRole('radio', { name: /^Slot 3/ })).toHaveAccessibleName('Slot 3 Empty');
});

test('lets go of the Brain port when it is unplugged during a transfer', async ({ page }) => {
  const release = await fakeBrain(page, stored);
  await page.goto('./');
  const panel = page.getByRole('dialog', { name: 'Download from Brain' });
  const status = panel.locator('.brain-connection [role="status"]');
  await menu(page, 'Download from Brain');
  await connect(panel);
  await panel.getByRole('radio', { name: /^Slot 3/ }).check();
  await panel.getByRole('button', { name: 'Download program' }).click();
  // The read is held at the file details.
  await expect(panel.locator('.transfer-progress')).toHaveText('Reading slot 3 via Brain USB…');
  await page.screenshot({ path: test.info().outputPath('brain-connected.png') });
  await page.evaluate(() => (window as unknown as { unplugBrain: () => void }).unplugBrain());
  await expect(status).toHaveText('The V5 Brain was unplugged. Plug it in and connect again.');
  await release();
  // The transfer under way fails, opens nothing, and its error stays readable.
  await expect(panel.getByRole('alert')).toContainText('Could not read the PLC program.');
  await expect(page.getByLabel('Program name')).toHaveValue('');
  await expect(panel.getByRole('button', { name: 'Download program' })).toBeDisabled();
});

test('prints the name, ladder, and tags, whatever the tag list shows', async ({ page }) => {
  const long = 'A_tag_name_far_too_long_to_show_in_full_on_the_screen';
  const draft = { device: 'digitalInput', port: '', velocityPct: '50', mode: 'run', direction: 'forward', stopMode: 'brake',
    targetPositionDeg: '', onPositionPct: '', offPositionPct: '' };
  const wide = Array.from({ length: 16 }, (_, i) => ({ type: 'no', id: 100 + i, tag: i ? 'Start' : long }));
  const project = { format: 'vex-plc-project', version: 1, name: 'Conveyor',
    tags: [{ name: 'Start', role: 'input', comment: 'Green button' }, { name: long, role: 'input', comment: '' },
      { name: 'Motor', role: 'output', comment: 'Belt' }, { name: 'Bit', role: 'internal', comment: '' }],
    rungs: [
      { id: 1, comment: 'Runs the belt', elements: [{ type: 'branch', paths: [[{ type: 'no', id: 2, tag: 'Start' }], [{ type: 'nc', id: 3, tag: 'Motor' }]] }, { type: 'coil', id: 4, tag: 'Motor' }] },
      { id: 5, comment: 'Wider than the page', elements: [...wide, { type: 'coil', id: 6, tag: 'Bit' }] },
      ...Array.from({ length: 12 }, (_, i) => ({ id: 200 + i, comment: '', elements: [] }))],
    hardware: { Start: { ...draft, port: 'A' }, [long]: draft, Motor: { ...draft, device: 'motor', port: '3' } } };
  await page.goto('./');
  await page.getByLabel('Open a ladder project').setInputFiles({ name: 'p.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)) });
  await rungs(page).getByRole('button', { name: /contact, Motor/ }).click();
  await openTag(page, 'Motor');
  // Chromium sends beforeprint here, as it does for its print dialog. The screen is left as it was.
  await page.pdf({ path: test.info().outputPath('print.pdf'), preferCSSPageSize: true, format: 'A4' });
  await expect(tagRow(page, 'Motor')).toHaveAttribute('aria-expanded', 'true');

  // The same layout at the width of A4 between its margins.
  await page.setViewportSize({ width: 703, height: 1000 });
  await page.emulateMedia({ media: 'print' });
  await page.screenshot({ path: test.info().outputPath('print.png'), fullPage: true });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Conveyor');
  const logo = page.locator('.printed-title img');
  await expect(logo).toBeVisible();
  expect(await logo.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
  for (const control of [tagsToggle(page), page.getByRole('button', { name: 'Program menu' }), page.getByRole('button', { name: /^(Move|Delete)/ }),
    page.getByRole('textbox'), page.getByRole('link'), page.locator('.branch-handle')]) {
    await expect(control.filter({ visible: true })).toHaveCount(0);
  }
  const name = page.locator('.leaf-tag', { hasText: long });
  expect(await name.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  // Every rung reaches the right rail without crossing it, and only the wide one shrinks.
  const gaps = await page.locator('.rung-line').evaluateAll(lines => lines.map(line =>
    line.getBoundingClientRect().right - line.firstElementChild!.getBoundingClientRect().right));
  expect(Math.max(...gaps.map(Math.abs))).toBeLessThan(1.5);
  const scales = await page.locator('.rung-line').evaluateAll(lines => lines.map(line => Number((line as HTMLElement).style.getPropertyValue('--fit'))));
  expect(scales[1]).toBeLessThan(1);
  expect(scales.filter(scale => scale !== 1)).toHaveLength(1);
  // A shrunken rung takes up only its shrunken height.
  const spare = await page.locator('.rung-line').evaluateAll(lines => lines.map(line =>
    line.getBoundingClientRect().height - line.firstElementChild!.getBoundingClientRect().height));
  expect(Math.max(...spare) - Math.min(...spare)).toBeLessThan(1);
  // Wires and symbols are the same whole number of pixels thick, and wires sit level with the middle of the symbols.
  const lines = await page.locator('.rung').first().evaluate(rung => {
    const leaf = rung.querySelector('.leaf')!, symbol = leaf.querySelector('.leaf-symbol')!.getBoundingClientRect();
    const wire = rung.querySelector('.wire')!.getBoundingClientRect(), stub = getComputedStyle(leaf, '::before');
    return { wire: wire.height, stub: stub.height, symbol: getComputedStyle(leaf.querySelector('.leaf-symbol')!).strokeWidth,
      off: wire.y + wire.height / 2 - (symbol.y + symbol.height / 2) };
  });
  expect(lines).toEqual({ wire: 2, stub: '2px', symbol: '2px', off: 0 });
  // Problems are for the screen, and short words stay whole.
  expect(await page.locator('.rung-bar.has-problem').first().evaluate(element => getComputedStyle(element).boxShadow)).toBe('none');
  const heading = await page.locator('.printed-tags thead th').evaluateAll(cells => cells.map(cell => cell.getClientRects()[0].height));
  expect(heading[0]).toBeLessThan(35);
  const rows = page.locator('.printed-tags tbody tr');
  await expect(rows.nth(0)).toHaveText('StartInputDigital input, port AGreen button16');
  await expect(rows.nth(1)).toContainText('Not set up');
  await expect(rows.nth(2)).toContainText('Smart motor, port 3: run forward at 50%, brake when OFF');
  await expect(rows.nth(3)).toContainText('None needed');
});

test('keeps a long invalid port from a file inside the tag list', async ({ page }) => {
  const draft = { device: 'digitalInput', port: 'Z'.repeat(64), velocityPct: '50', mode: 'run', direction: 'forward', stopMode: 'brake',
    targetPositionDeg: '', onPositionPct: '', offPositionPct: '' };
  const project = { format: 'vex-plc-project', version: 1, name: 'Odd port', hardware: { Start: draft },
    tags: [{ name: 'Start', role: 'input', comment: '' }], rungs: [] };
  await page.goto('./');
  await page.getByLabel('Open a ladder project').setInputFiles({ name: 'p.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)) });
  await expect(tagRow(page, 'Start')).toHaveAccessibleName(/^Start: Needs attention, Digital input, port Z{64},/);
  expect(await tagList(page).evaluate(list => list.scrollWidth <= list.clientWidth)).toBe(true);
  await expect(tagRow(page, 'Start').locator('.tag-pill')).toHaveAttribute('title', `Not used, port ${'Z'.repeat(64)}`);
});

test('sets a motor direction from a tag, and pairs two motor tags on one port', async ({ page }) => {
  await page.goto('./');
  await menu(page, 'Load example', 'Motor direction');
  await setUp(page, 'Run', 'A');
  await setUp(page, 'Reverse', 'B');
  await openTag(page, 'Motor');
  await expect(tagList(page).getByLabel('Motor direction', { exact: true })).toHaveValue('tag');
  const source = page.getByLabel('Motor direction tag', { exact: true });
  await expect(source).toHaveValue('Backward');
  await expect(page.getByText('Reverse while this tag is ON.')).toBeVisible();
  await expect(source.locator('option')).toHaveText(['Choose a tag', 'Run', 'Reverse', 'Backward']);
  await source.selectOption('');
  await expect(page.getByText('Choose the tag that sets the direction.')).toBeVisible();
  await expect(source).toHaveAttribute('aria-invalid', 'true');
  await source.selectOption('Backward');
  await page.getByLabel('Motor port', { exact: true }).selectOption('1');
  await expect(tagRow(page, 'Motor')).toContainText('✓');
  const { program } = await downloadBinary(page);
  expect(JSON.parse(program).hardware.Motor).toMatchObject({ device: 'motor', port: 1, direction: { tag: 'Backward' } });
  expect(runNative(program, [{ Run: true }, { Run: true, Reverse: true }]).map(scan => [scan.Motor, scan.Backward]))
    .toEqual([[true, false], [true, true]]);

  await menu(page, 'Load example', 'Forward and reverse pair');
  await setUp(page, 'Forward', 'A');
  await setUp(page, 'Back', 'B');
  for (const name of ['Ahead', 'Astern']) {
    await openTag(page, name);
    await page.getByLabel(`${name} port`, { exact: true }).selectOption('4');
  }
  const astern = tagRow(page, 'Astern');
  await expect(astern).toContainText('✓');
  await page.getByLabel('Astern direction', { exact: true }).selectOption('forward');
  await expect(page.getByText(/Port is also assigned to Ahead\..*Make one forward/)).toBeVisible();
  await expect(tagRow(page, 'Ahead')).toHaveAccessibleName(/^Ahead: Needs attention,/);
  await page.getByLabel('Astern direction', { exact: true }).selectOption('reverse');
  await expect(astern).toContainText('✓');
  await page.keyboard.press('Escape');
  const pair = JSON.parse((await downloadBinary(page)).program).hardware;
  expect([pair.Ahead, pair.Astern]).toMatchObject([{ port: 4, direction: 'forward' }, { port: 4, direction: 'reverse' }]);

  // A Smart Motor's stop mode may come from a tag too, but only in run mode.
  await menu(page, 'Load example', 'Brake or coast');
  await setUp(page, 'Run', 'A');
  await setUp(page, 'Brake', 'B');
  await openTag(page, 'Motor');
  const setup = tagList(page).locator('.tag-body');
  await expect(setup.getByLabel('Motor stop mode', { exact: true })).toHaveValue('tag');
  await expect(setup.getByLabel('Motor stop tag', { exact: true })).toHaveValue('Braking');
  await expect(setup.getByText('Brakes while this tag is ON, and coasts while it is OFF.')).toBeVisible();
  await setup.getByLabel('Motor action', { exact: true }).selectOption('position');
  await expect(setup.getByText('A motor moving to a position needs a fixed stop mode.')).toBeVisible();
  // The stop tag list is gone, so the stop mode select carries the error.
  await expect(setup.getByLabel('Motor stop mode', { exact: true })).toHaveAttribute('aria-invalid', 'true');
  await expect(setup.getByLabel('Motor stop mode', { exact: true }))
    .toHaveAccessibleDescription('A motor moving to a position needs a fixed stop mode.');
  await setup.getByLabel('Motor action', { exact: true }).selectOption('run');
  await setup.getByLabel('Motor port', { exact: true }).selectOption('2');
  await expect(tagRow(page, 'Motor')).toContainText('✓');
  const braking = JSON.parse((await downloadBinary(page)).program).hardware.Motor;
  expect(braking).toMatchObject({ device: 'motor', port: 2, mode: 'run', stopMode: { tag: 'Braking' } });
});

test('sets a motor speed and servo positions from an integer tag', async ({ page }) => {
  await page.goto('./');
  await menu(page, 'Load example', 'Integer display test');
  for (const [name, port] of [['Small', 'A'], ['Wide', 'B'], ['Clear', 'C']]) await setUp(page, name, port);
  await openTag(page, 'NotZero');
  const setup = tagList(page).locator('.tag-body');
  await setup.getByLabel('NotZero device', { exact: true }).selectOption('motor');
  await setup.getByLabel('NotZero port', { exact: true }).selectOption('1');
  const speedFrom = setup.getByRole('radiogroup', { name: 'NotZero velocity from' });
  await expect(speedFrom.getByRole('radio', { name: 'A number' })).toBeChecked();
  await speedFrom.getByRole('radio', { name: 'An integer tag' }).check();
  const speed = setup.getByLabel('NotZero velocity tag', { exact: true });
  // Only integer tags can set a number.
  await expect(speed.locator('option')).toHaveText(['Choose a tag', 'Count']);
  await expect(speed).toHaveAttribute('aria-invalid', 'true');
  await expect(speed).toHaveAccessibleDescription(/Read each scan, from −100 to 100\. Below 0 runs the other way\. Choose the integer tag that sets the speed\./);
  await expect(tagRow(page, 'NotZero')).toHaveAccessibleName(/^NotZero: Needs attention,/);
  await speed.selectOption('Count');
  await expect(tagRow(page, 'NotZero')).toContainText('✓');
  // The arrow keys switch back to the typed number, which was kept, and forward to the tag again.
  await speedFrom.getByRole('radio', { name: 'An integer tag' }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(setup.getByLabel('NotZero velocity (%)', { exact: true })).toHaveValue('50');
  await page.keyboard.press('ArrowRight');
  await expect(speed).toHaveValue('Count');
  const motor = await downloadBinary(page);
  expect(JSON.parse(motor.program).hardware.NotZero).toMatchObject({ device: 'motor', port: 1, mode: 'run', velocityPct: { tag: 'Count' } });
  expect(runNative(motor.program, [{}, { Small: true }]).map(scan => scan.Count)).toEqual([7, 1234]);

  // A servo: ON at a typed position, OFF at the position Count holds.
  await setup.getByLabel('NotZero device', { exact: true }).selectOption('servo');
  await setup.getByLabel('NotZero port', { exact: true }).selectOption('D');
  await setup.getByLabel('NotZero on position (%)', { exact: true }).fill('80');
  await setup.getByRole('radiogroup', { name: 'NotZero off position from' }).getByRole('radio', { name: 'An integer tag' }).check();
  await setup.getByLabel('NotZero off position tag', { exact: true }).selectOption('Count');
  await expect(setup.getByText('Read each scan, from 0 to 100.')).toBeVisible();
  await expect(tagRow(page, 'NotZero')).toContainText('✓');
  const servo = JSON.parse((await downloadBinary(page)).program).hardware.NotZero;
  expect(servo).toEqual({ device: 'servo', port: 'D', onPositionPct: 80, offPositionPct: { tag: 'Count' } });
});

test('sets up analog sensors and runs a fan from a knob', async ({ page }) => {
  await page.goto('./');
  await menu(page, 'Load example', 'Fan above a setting');
  await expect(tagList(page).getByRole('heading', { name: 'Analog inputs' })).toBeVisible();
  await openTag(page, 'Knob');
  const setup = tagList(page).locator('.tag-body');
  const device = setup.getByLabel('Knob device', { exact: true });
  await expect(device).toHaveValue('potentiometer');
  await expect(device.locator('option')).toHaveText(['Choose a sensor', 'Potentiometer', 'Light sensor', 'Line tracker', 'Smart motor position', 'Smart motor speed',
    'Distance sensor (mm)', 'Optical brightness', 'Optical hue', 'Rotation angle', 'Rotation position']);
  await expect(setup.getByText('Reads 0–100% each scan.')).toBeVisible();
  // An analog input has no start value.
  await expect(setup.getByLabel('Start value of Knob')).toHaveCount(0);
  await expect(setup.getByLabel('Type of Knob')).toHaveValue('analog');
  await device.selectOption('');
  await expect(setup.getByText('Choose a sensor.')).toBeVisible();
  await device.selectOption('lightSensor');
  await setup.getByLabel('Knob port', { exact: true }).selectOption('A');
  await expect(tagRow(page, 'Knob')).toHaveAccessibleName(/^Knob: Light sensor, port A, used 2 times on the ladder$/);
  await setUp(page, 'Fan', '1');
  const { program } = await downloadBinary(page);
  const parsed = JSON.parse(program);
  expect(parsed.tags).toContainEqual({ name: 'Knob', type: 'int', role: 'input' });
  expect(parsed.hardware.Knob).toEqual({ device: 'lightSensor', port: 'A' });
  expect(runNative(program, [{ Knob: 70 }, { Knob: 50 }, { Knob: 30 }]).map(scan => scan.Fan)).toEqual([true, true, false]);
  // The printout names the sensor and port, not a start value.
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('row', { name: /^Knob\b/ })).toContainText('Light sensor, port A');
  await expect(page.getByRole('row', { name: /^Knob\b/ })).not.toContainText('Starts at');
  await page.emulateMedia({ media: 'screen' });

  // A new tag can be an analog input too; it lists with the others and needs its sensor chosen.
  await page.getByLabel('New tag name').fill('Level');
  await page.getByLabel('New tag type').selectOption('Analog input');
  await page.getByRole('button', { name: 'Add tag' }).click();
  await expect(tagList(page).getByRole('list', { name: 'Analog inputs' }).getByRole('button', { name: /^(Knob|Level)/ })).toHaveCount(2);
  await expect(setup.getByLabel('Level device', { exact: true })).toHaveValue('');
  // Unfinished and unused, it does not hold up the download, and stays out of the program.
  expect(JSON.parse((await downloadBinary(page)).program).tags.map((tag: { name: string }) => tag.name)).toEqual(['Knob', 'Fan']);
  // Set up but on no rung, it goes to the Brain anyway, to watch on its tag monitor.
  await setUp(page, 'Level', 'B', 'lineTracker');
  const watched = JSON.parse((await downloadBinary(page)).program);
  expect(watched.tags).toContainEqual({ name: 'Level', type: 'int', role: 'input' });
  expect(watched.hardware.Level).toEqual({ device: 'lineTracker', port: 'B' });
  expect(runNative(JSON.stringify(watched), [{ Knob: 70, Level: 33 }])).toEqual([{ Knob: 70, Fan: true, Level: 33 }]);
});

test("reads a Smart Motor's position and speed from its tag, and a motor that nothing drives", async ({ page }) => {
  await page.goto('./');
  await menu(page, 'Load example', 'Motor feedback test');
  await openTag(page, 'Spin');
  const setup = tagList(page).locator('.tag-body');
  await expect(setup.getByLabel('Spin device', { exact: true })).toHaveValue('motorSpeed');
  const source = setup.getByLabel('Spin motor', { exact: true });
  await expect(source).toHaveValue('tag:Motor');
  await expect(setup.getByText('Reads the motor\'s speed in rpm each scan, below 0 in reverse.')).toBeVisible();
  // The motor tag has no port yet, and the reading says so.
  await expect(setup.getByText('Choose a Smart Port for Motor.')).toBeVisible();
  await setUp(page, 'Run', 'A');
  await setUp(page, 'Reset', 'B');
  await setUp(page, 'Motor', '3');
  await expect(tagRow(page, 'Spin')).toHaveAccessibleName(/^Spin: Smart motor speed, port 3, used once on the ladder$/);
  await openTag(page, 'Spin');
  await expect(source.locator('option[value="tag:Motor"]')).toHaveText('Motor (port 3)');
  // The motor turned by hand has a Smart Port of its own, which may be any port, even the driven motor's.
  await openTag(page, 'Dial');
  const dial = setup.getByLabel('Dial motor', { exact: true });
  await expect(setup.getByText('Choose a motor tag or a Smart Port.')).toBeVisible();
  await dial.selectOption('port:3');
  await expect(tagRow(page, 'Dial')).toHaveAccessibleName(/^Dial: Smart motor position, port 3, used once/);
  await dial.selectOption('Port 8');
  await page.screenshot({ path: test.info().outputPath('motor-reading.png') });
  const { program } = await downloadBinary(page);
  const parsed = JSON.parse(program);
  expect([parsed.hardware.Turned, parsed.hardware.Spin, parsed.hardware.Dial]).toEqual([
    { device: 'motorPosition', port: 3 }, { device: 'motorSpeed', port: 3 }, { device: 'motorPosition', port: 8 }]);
  expect(runNative(program, [{ Run: true, Turned: 400, Spin: 50, Dial: 100 }]).map(scan => [scan.Motor, scan.TurnedPast, scan.Fast, scan.DialPast]))
    .toEqual([[true, true, false, true]]);
  // The printout names the motor tag the reading follows.
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('row', { name: /^Spin\b/ })).toContainText('Smart motor speed of Motor, port 3');
  await page.emulateMedia({ media: 'screen' });
});

test('sets up Distance, Optical, and Rotation Sensors, and lights the Optical Sensor from a tag', async ({ page }) => {
  await page.goto('./');
  await menu(page, 'Load example', 'Smart sensor test');
  await openTag(page, 'Hue');
  const setup = tagList(page).locator('.tag-body');
  const device = setup.getByLabel('Hue device', { exact: true });
  await expect(device).toHaveValue('opticalHue');
  await expect(device.locator('option')).toHaveText(['Choose a sensor', 'Potentiometer', 'Light sensor', 'Line tracker', 'Smart motor position',
    'Smart motor speed', 'Distance sensor (mm)', 'Optical brightness', 'Optical hue', 'Rotation angle', 'Rotation position']);
  await expect(setup.getByLabel('Hue port', { exact: true })).toHaveValue('2');
  await expect(setup.getByText('Reads the color each scan, 0–359° around the color wheel: red 0, green 120, blue 240.')).toBeVisible();
  await expect(setup.getByLabel('Hue port', { exact: true }).locator('option')).toHaveCount(22);
  await expect(setup.getByLabel('Hue light', { exact: true })).toHaveValue('tag');
  await expect(setup.getByLabel('Hue light tag', { exact: true })).toHaveValue('Shine');
  await expect(setup.getByText('Lit while this tag is ON.')).toBeVisible();
  await setUp(page, 'Shine', 'A');
  for (const [name, port] of [['Near', 'B'], ['Lit', 'C'], ['Green', 'D'], ['Past', 'E']]) await setUp(page, name, port);
  // Another kind of sensor cannot share the Optical Sensor's port, but its second reading can.
  await openTag(page, 'Hue');
  const port = setup.getByLabel('Hue port', { exact: true });
  await port.selectOption('3');
  await expect(setup.getByText('Smart Port 3 also has Angle, a Rotation Sensor; Turns, a Rotation Sensor. A Smart Port holds one device.')).toBeVisible();
  await expect(port).toHaveAttribute('aria-invalid', 'true');
  await page.getByRole('button', { name: 'Program menu' }).click();
  await expect(page.getByRole('button', { name: 'Export VEX binary', exact: true })).toBeDisabled();
  await page.keyboard.press('Escape');
  await port.selectOption('2');
  // Both readings of one Optical Sensor need the same light.
  const light = setup.getByLabel('Hue light', { exact: true });
  await light.selectOption('on');
  await expect(setup.getByText('Use the same light setting as Bright, which reads this Optical Sensor too.')).toBeVisible();
  await expect(light).toHaveAttribute('aria-invalid', 'true');
  await light.selectOption('tag');
  await expect(setup.getByText('Use the same light setting')).toHaveCount(0);
  await expect(tagRow(page, 'Hue')).toHaveAccessibleName(/^Hue: Optical hue, port 2, used 2 times on the ladder$/);
  await expect(tagRow(page, 'Shine')).toHaveAccessibleName(/used 2 times on the ladder$/);
  await page.screenshot({ path: test.info().outputPath('smart-sensors.png') });
  const { program } = await downloadBinary(page);
  const parsed = JSON.parse(program);
  expect(['Far', 'Bright', 'Hue', 'Angle', 'Turns'].map(name => parsed.hardware[name])).toEqual([{ device: 'distance', port: 1 },
    { device: 'opticalBrightness', port: 2, light: { tag: 'Shine' } }, { device: 'opticalHue', port: 2, light: { tag: 'Shine' } },
    { device: 'rotationAngle', port: 3 }, { device: 'rotationPosition', port: 3 }]);
  expect(runNative(program, [{ Far: 150, Bright: 80, Hue: 100, Angle: 200, Turns: 400 }]).map(scan => [scan.Near, scan.Lit, scan.Green, scan.Past, scan.Half]))
    .toEqual([[true, true, true, true, true]]);
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('row', { name: /^Hue\b/ })).toContainText('Optical hue, port 2: light on while Shine is ON');
  await expect(page.getByRole('row', { name: /^Far\b/ })).toContainText('Distance sensor, port 1');
  await page.emulateMedia({ media: 'screen' });
});

test("zeroes a motor's position from an output tag that names the motor", async ({ page }) => {
  await page.goto('./');
  await menu(page, 'Load example', 'Quarter turns');
  await openTag(page, 'Zero');
  const setup = tagList(page).locator('.tag-body');
  const device = setup.getByLabel('Zero device', { exact: true });
  await expect(device).toHaveValue('motorZero');
  await expect(device.locator('option[value="motorZero"]')).toHaveText('Zero motor position');
  const motor = setup.getByLabel('Zero motor', { exact: true });
  await expect(motor).toHaveValue('tag:Turn');
  await expect(setup.getByText('Each time this tag turns ON, the motor\'s position becomes 0.')).toBeVisible();
  await setUp(page, 'Step', 'A');
  await setUp(page, 'Stop', 'B');
  await setUp(page, 'Turn', '4');
  await expect(tagRow(page, 'Zero')).toHaveAccessibleName(/^Zero: Zero motor position, port 4, used once on the ladder$/);
  // An output can zero a motor no tag drives, by its Smart Port, too.
  await openTag(page, 'Zero');
  await motor.selectOption('port:6');
  await page.screenshot({ path: test.info().outputPath('motor-zero.png') });
  await motor.selectOption('tag:Turn');
  const { program } = await downloadBinary(page);
  const parsed = JSON.parse(program);
  expect(parsed.hardware.Zero).toEqual({ device: 'motorZero', port: 4 });
  expect(runNative(program, [{}, { Step: true }, {}]).map(scan => [scan.Zero, scan.Turn])).toEqual([[false, false], [true, true], [false, true]]);
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('row', { name: /^Zero\b/ })).toContainText('Zero motor position of Turn, port 4');
  await page.emulateMedia({ media: 'screen' });
});

test('asks before replacing changes that are not in a file', async ({ page }) => {
  await page.goto('./');
  const ask = page.getByRole('dialog', { name: 'Discard unsaved changes?' });
  // The untouched example is nobody's work.
  await menu(page, 'Load example', 'Motor latch');
  await menu(page, 'New');
  await expect(ask).toBeHidden();
  await expect(elements(page)).toHaveCount(0);

  await menu(page, 'Load example', 'Motor latch');
  await page.getByLabel('Program name').fill('Conveyor');
  await page.getByLabel('Program name').press('Enter');
  for (const [item, action] of [['New', 'Starting a new program'], ['Open', 'Opening a file'], ['Load example', 'Loading an example'],
    ['Import VEX binary', 'Importing a VEX binary'], ['Download from Brain', 'Downloading from the Brain']]) {
    await menu(page, item);
    await expect(ask).toContainText(`${action} replaces Conveyor, which has changes that are not in a file.`);
    await expect(ask.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(ask).toBeHidden();
  }
  await expect(page.getByLabel('Program name')).toHaveValue('Conveyor');
  await expect(elements(page)).toHaveCount(4);

  // Discarding goes on with the choice: the file chooser here.
  const chooser = page.waitForEvent('filechooser');
  await menu(page, 'Open');
  await ask.getByRole('button', { name: 'Discard changes' }).click();
  await (await chooser).setFiles([]);
  await menu(page, 'Load example');
  await ask.getByRole('button', { name: 'Discard changes' }).click();
  await page.getByRole('dialog', { name: 'Examples' }).getByRole('button', { name: /^Edge test/ }).click();
  await expect(page.getByLabel('Program name')).toHaveValue('Edge test');

  // Nothing to lose once saved.
  await page.getByLabel('Program name').fill('Saved');
  await page.getByLabel('Program name').press('Enter');
  await downloaded(page, 'Save');
  await menu(page, 'New');
  await expect(ask).toBeHidden();
  await expect(elements(page)).toHaveCount(0);
});

test('keeps edits made while a file is being read', async ({ page }) => {
  // Hold every file read until the test releases it.
  await page.addInitScript(() => {
    const read = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = function (this: Blob) {
      return new Promise(resolve => Object.assign(window, { releaseRead: () => resolve(read.call(this)) }));
    };
  });
  await page.goto('./');
  await menu(page, 'Load example', 'Motor latch');
  const saved = await downloaded(page, 'Save');
  await menu(page, 'Load example', 'Edge test');
  await page.getByLabel('Open a ladder project').setInputFiles(saved);
  await expect.poll(() => page.evaluate(() => 'releaseRead' in window)).toBe(true);
  const name = page.getByLabel('Program name');
  await name.fill('Conveyor'); await name.press('Enter');
  await page.evaluate(() => (window as unknown as { releaseRead: () => void }).releaseRead());
  await expect(page.getByRole('alert')).toContainText('was not opened, because the ladder changed while it was being read.');
  await expect(name).toHaveValue('Conveyor');
});
