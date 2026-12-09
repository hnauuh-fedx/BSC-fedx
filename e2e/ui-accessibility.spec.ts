import { expect, test, type Browser } from '@playwright/test';
import { readState, type FixtureState } from './support/fixture';

let fixture: FixtureState;
test.beforeAll(async () => { fixture = await readState(); });

async function login(browser: Browser, viewport = { width: 1366, height: 768 }, role: 'manager' | 'employee' = 'manager') {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  await page.goto('/login');
  await page.getByLabel('Tên đăng nhập').fill(fixture[role].username);
  await page.getByLabel('Mật khẩu').fill(fixture.password);
  await page.getByRole('button', { name: 'Đăng nhập' }).click();
  await expect(page).not.toHaveURL(/\/login$/);
  await expect(page.getByRole('button', { name: 'Mở menu tài khoản' })).toBeVisible();
  return { context, page };
}

test('BSC detail và bảng KPI không làm tràn trang ở desktop 1366x768', async ({ browser }) => {
  const session = await login(browser);
  await session.page.goto(`/employee-bsc/${fixture.bscIds.reopenEvaluation}`);
  await expect(session.page.getByRole('heading', { name: new RegExp(fixture.marker) }).first()).toBeVisible();
  const dimensions = await session.page.evaluate(() => ({ page: document.documentElement.scrollWidth, viewport: document.documentElement.clientWidth }));
  expect(dimensions.page).toBeLessThanOrEqual(dimensions.viewport);
  await expect(session.page.getByRole('region', { name: 'Danh sách KPI và điểm' })).toBeVisible();
  await session.context.close();
});

test('menu trên tablet che header, thanh thao tác và bảng KPI', async ({ browser }) => {
  const { context, page } = await login(browser, { width: 940, height: 860 });
  try {
    await page.goto(`/employee-bsc/${fixture.bscIds.reopenEvaluation}`);
    await expect(page.getByRole('heading', { name: new RegExp(fixture.marker) }).first()).toBeVisible();
    const menu = page.getByRole('button', { name: 'Mở điều hướng' });
    await menu.click();
    const drawer = page.getByRole('dialog', { name: 'BSC Management' });
    await expect(drawer).toBeVisible();

    // Radix disables hit testing behind the drawer. Re-enable it to check paint order.
    const hitTesting = await page.addStyleTag({ content: 'body * { pointer-events: auto !important }' });
    try {
      await expect.poll(() => drawer.evaluate(element => {
        const { left, width, top, height } = element.getBoundingClientRect();
        const x = left + width / 2;
        return [top + 24, ...[0.25, 0.4, 0.6, 0.8].map(fraction => top + height * fraction)]
          .every(y => element.contains(document.elementFromPoint(x, y)));
      })).toBe(true);
    } finally {
      await hitTesting.evaluate(element => element.parentNode?.removeChild(element));
    }
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(menu).toBeFocused();

    await menu.click();
    await expect(drawer).toBeVisible();
    await page.setViewportSize({ width: 1366, height: 768 });
    await expect(drawer).toBeHidden();
    await expect(page.getByRole('navigation', { name: 'Điều hướng chính' })).toBeVisible();
  } finally {
    await context.close();
  }
});

test('hộp thoại mở lại vừa màn hình nhỏ và phục hồi focus khi nhấn Escape', async ({ browser }) => {
  const viewport = { width: 390, height: 350 };
  const session = await login(browser, viewport, 'employee');
  await session.page.goto(`/employee-bsc/${fixture.bscIds.reopenEvaluation}`);
  const reopenButton = session.page.getByRole('button', { name: 'Yêu cầu sửa đánh giá' });
  await expect(reopenButton).toBeVisible();
  await reopenButton.focus();
  await session.page.keyboard.press('Enter');
  const dialog = session.page.getByRole('dialog', { name: 'Yêu cầu sửa đánh giá' });
  await expect(dialog).toBeVisible();
  await expect.poll(() => dialog.evaluate(element => element.contains(document.activeElement))).toBe(true);
  await expect.poll(() => dialog.evaluate(element => {
    const { left, right, top, bottom } = element.getBoundingClientRect();
    return left >= 0 && top >= 0 && right <= window.innerWidth && bottom <= window.innerHeight;
  })).toBe(true);
  await session.page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(reopenButton).toBeFocused();
  await session.context.close();
});
