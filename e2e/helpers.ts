import { expect, type Browser, type Page } from '@playwright/test';

export const PASS = 'mat-khau-thu-123';
let n = 0;
export const unique = () => `${Date.now().toString(36)}${(++n).toString(36)}`;
export const shots = process.env.E2E_SHOTS;
export const snap = async (page: Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}-${page.viewportSize()!.width}.png`, fullPage: true });
};

export async function call(page: Page, path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') {
  const origin = new URL(page.url()).origin;
  const r = await page.request.fetch(`${origin}/api${path}`, { method, headers: { origin, 'content-type': 'application/json' }, data: body === undefined ? undefined : JSON.stringify(body) });
  const json = await r.json();
  expect(r.ok(), `${path}: ${JSON.stringify(json)}`).toBe(true);
  return json;
}

export async function register(page: Page, name = 'Trần Giám Đốc') {
  await page.goto('/dang-ky');
  await page.getByLabel('Tên công ty').fill('Công ty Thử Nghiệm');
  await page.getByLabel('Họ tên của bạn').fill(name);
  await page.getByLabel('Email').fill(`gd-${unique()}@thu.vn`);
  await page.locator('input[name=password]').fill(PASS);
  await page.getByRole('button', { name: 'Đăng ký' }).click();
  await expect(page.getByText('Không có việc nào chờ bạn')).toBeVisible();
}

export interface Person {
  id: string;
  page: Page;
  name: string;
}
/** Mời một người qua API rồi nhận lời mời bằng giao diện trong phiên trình duyệt riêng. */
export async function join(browser: Browser, admin: Page, name: string, p: object = {}): Promise<Person> {
  const { user, token } = await (async () => {
    const r = await call(admin, '/identity/users', { name, email: `${unique()}@thu.vn`, role: 'member', ...p });
    return r as { user: { id: string }; token: string };
  })();
  const context = await browser.newContext({ viewport: admin.viewportSize(), ignoreHTTPSErrors: true });
  const page = await context.newPage();
  await page.goto(`${new URL(admin.url()).origin}/moi/${token}`);
  await page.locator('input[name=password]').fill(PASS);
  await page.getByRole('button', { name: 'Tham gia' }).click();
  await expect(page.getByText('Không có việc nào chờ bạn')).toBeVisible();
  return { id: user.id, page, name };
}

export const pdf = { name: 'hoa-don.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 thử nghiệm') };

/** Tạo quy trình từ mẫu bằng giao diện rồi phát hành. */
export async function fromTemplate(page: Page, name: string, people: Record<string, string>) {
  await page.goto('/quy-trinh/moi');
  await page.getByRole('radio', { name: new RegExp(`^${name}`) }).click();
  for (const [label, person] of Object.entries(people)) await page.getByLabel(label).selectOption({ label: person });
  await page.getByRole('button', { name: 'Tạo và mở để sửa' }).click();
  await page.getByRole('tab', { name: /Chạy thử và phát hành/ }).click();
  await page.getByRole('button', { name: 'Phát hành', exact: true }).click();
  await expect(page.getByText('Đã phát hành phiên bản 1')).toBeVisible();
}

export async function newTicket(page: Page, template: string) {
  await page.goto('/phieu/moi');
  await page.getByRole('button', { name: new RegExp(`^${template}`) }).click();
  await expect(page.getByRole('button', { name: 'Gửi phiếu' })).toBeVisible();
}

/** Mở việc đầu tiên đang chờ ở trang chủ và bấm một nút trong chi tiết phiếu. */
export async function handle(p: Person, button: string, o: { reason?: string; fill?: () => Promise<void> } = {}) {
  await p.page.goto('/');
  await p.page.locator('ul li').getByRole('button', { name: 'Xem', exact: true }).first().click();
  await p.page.waitForURL(/\/phieu\/[0-9a-f-]{36}$/);
  await o.fill?.();
  await p.page.getByRole('button', { name: button, exact: true }).click();
  const dialog = p.page.getByRole('dialog');
  if (o.reason) await dialog.getByLabel(/Lý do/).fill(o.reason);
  await dialog.getByRole('button', { name: button, exact: true }).click();
  await expect(dialog).toBeHidden();
}
