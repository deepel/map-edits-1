import { test, expect } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

test('editor smoke and visual baseline', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'File', exact: true })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const mode = process.env.CAD_VISUAL_MODE || 'baseline';
  const dir = join(process.cwd(), 'browser-tests', 'screenshots', mode);
  await mkdir(dir, { recursive: true });
  const image = await page.screenshot({ path: join(dir, info.project.name + '.png'), animations: 'disabled' });
  if (mode !== 'baseline') {
    const baseline = await readFile(join(process.cwd(), 'browser-tests', 'screenshots', 'baseline', info.project.name + '.png'));
    expect(image.equals(baseline), 'Screenshot must match the pre-refactor baseline').toBe(true);
  }
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Import GeoJSON...' })).toBeVisible();
  await page.getByRole('button', { name: 'Draw', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Polygon', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Draw', exact: true }).click();
  const viewport = page.getByLabel('نمای نقشه');
  const box = (await viewport.boundingBox())!;
  await page.getByRole('button', { name: 'نقطه', exact: true }).click();
  await page.mouse.click(box.x + box.width * .4, box.y + box.height * .4);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'انتخاب', exact: true }).click();
  await page.mouse.click(box.x + box.width * .4, box.y + box.height * .4);
  await expect(page.getByText('ویژگی‌ها', { exact: true })).toBeVisible();
  await page.keyboard.press('Control+z');
  const command = page.getByLabel('خط فرمان');
  await command.fill('LI');
  await expect(page.getByRole('option', { name: 'LINE', exact: true })).toBeVisible();
  await command.press('ArrowDown');
  await command.press('Tab');
  await expect(command).toHaveValue('LINE');
  await command.press('Enter');
  await expect(viewport).toContainText('خط:');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'افزودن لایه' }).count().then(n => expect(n).toBe(1));
  await page.getByRole('button', { name: 'View', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Zoom Extents' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Zoom Extents' }).click();
  expect(errors).toEqual([]);
});
