import { expect, test, type Page } from '@playwright/test';
import { call, join, register, snap } from './helpers';

const wide = (page: Page) => page.viewportSize()!.width >= 1024;
const node = (page: Page, text: string) => page.locator('.react-flow__node', { hasText: text });

async function blank(page: Page) {
  await page.goto('/quy-trinh/moi');
  await page.getByRole('radio', { name: /^Trang trắng/ }).click();
  await page.getByLabel('Tên quy trình').fill('Duyệt công tác');
  await page.getByLabel('Mã', { exact: false }).last().fill('CT');
  await page.getByRole('button', { name: 'Tạo và mở để sửa' }).click();
  await page.getByRole('tab', { name: 'Sơ đồ' }).click();
  await expect(node(page, 'Bắt đầu')).toBeVisible();
}
const wire = async (page: Page, from: string, handle: string, to: string) => {
  await node(page, from).locator(`.source[data-handleid="${handle}"], .source[data-handleid$="${handle}"]`).first().dragTo(node(page, to).locator('.target'));
};

test('vẽ quy trình từ trang trắng bằng kéo thả, chạy thử rồi phát hành', async ({ page }) => {
  test.skip(!wide(page), 'Sơ đồ chỉ sửa trên máy tính');
  await register(page);
  await blank(page);
  const canvas = page.locator('.react-flow');
  await page.getByRole('button', { name: 'Duyệt', exact: true }).dragTo(canvas, { targetPosition: { x: 330, y: 160 } });
  await expect(node(page, 'Bước duyệt 1')).toBeVisible();
  await page.getByRole('checkbox', { name: 'Trần Giám Đốc' }).check();
  await page.getByLabel('Tên bước').fill('Sếp duyệt');
  await wire(page, 'Bắt đầu', 'next', 'Sếp duyệt');
  await wire(page, 'Sếp duyệt', '_tiep', 'Hoàn thành');
  await snap(page, 'so-do');
  await expect(page.getByRole('tab', { name: 'Chạy thử và phát hành', exact: true })).toBeVisible();

  // Hoàn tác và làm lại giữ đúng trạng thái.
  await page.getByRole('button', { name: 'Hoàn tác' }).click();
  await expect(page.getByRole('tab', { name: /lỗi/ })).toBeVisible();
  await page.getByRole('button', { name: 'Làm lại', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Chạy thử và phát hành', exact: true })).toBeVisible();

  await page.getByRole('tab', { name: 'Chạy thử và phát hành' }).click();
  await page.getByLabel('Nội dung').fill('Đi Đà Nẵng');
  await page.getByRole('button', { name: 'Gửi thử' }).click();
  // Người tạo duy nhất cũng là người duyệt: hệ thống chặn thay vì tự duyệt.
  await expect(page.getByText(/không tìm được người xử lý/)).toBeVisible();
  await page.getByRole('button', { name: 'Phát hành', exact: true }).click();
  await expect(page.getByText('Đã phát hành phiên bản 1')).toBeVisible();
});

test('thả khối lên đường nối thì chèn vào giữa', async ({ page }) => {
  test.skip(!wide(page), 'Sơ đồ chỉ sửa trên máy tính');
  await register(page);
  await page.goto('/quy-trinh/moi');
  await page.getByRole('radio', { name: /^Nghỉ phép/ }).click();
  await page.getByRole('button', { name: 'Tạo và mở để sửa' }).click();
  await page.getByRole('tab', { name: 'Sơ đồ' }).click();
  const edge = page.locator('.react-flow__edge[data-id="start-next"]');
  await expect(edge).toBeVisible();
  await page.waitForTimeout(400);
  const box = (await edge.locator('path').first().boundingBox())!;
  const canvas = (await page.locator('.react-flow').boundingBox())!;
  await page.getByRole('button', { name: 'Làm việc', exact: true }).dragTo(page.locator('.react-flow'), { targetPosition: { x: box.x + box.width / 2 - canvas.x, y: box.y + box.height / 2 - canvas.y } });
  await expect(page.locator('.react-flow__edge')).toHaveCount(8);
  await page.getByRole('button', { name: 'Tự sắp xếp' }).click();
  await snap(page, 'chen-giua');
  await expect(page.getByText('Đã lưu nháp')).toBeVisible();
  await page.reload();
  await page.getByRole('tab', { name: 'Sơ đồ' }).click();
  await expect(node(page, 'Bước làm việc 2')).toBeVisible();
});

test('xóa trắng rồi gõ lại tên trường: tiêu đề phiếu đổi theo', async ({ page }) => {
  await register(page);
  await page.goto('/quy-trinh/moi');
  await page.getByRole('radio', { name: /^Trang trắng/ }).click();
  await page.getByLabel('Tên quy trình').fill('A');
  await page.getByLabel('Mã', { exact: false }).last().fill('A');
  await page.getByRole('button', { name: 'Tạo và mở để sửa' }).click();
  await page.getByRole('button', { name: /^Nội dung \*/ }).click();
  await page.getByLabel('Tên trường').fill('');
  await page.getByLabel('Tên trường').pressSequentially('Lý do');
  await page.getByLabel('Tên trường').blur();
  await expect(page.getByLabel('Tiêu đề của mỗi phiếu')).toHaveValue('Phiếu {Lý do}');
});

test('hai tab cùng sửa: tab sau được báo, không ghi đè', async ({ page, context }) => {
  await register(page);
  await page.goto('/quy-trinh/moi');
  await page.getByRole('radio', { name: /^Nghỉ phép/ }).click();
  await page.getByRole('button', { name: 'Tạo và mở để sửa' }).click();
  await expect(page.getByLabel('Tiêu đề của mỗi phiếu')).toBeVisible();
  const other = await context.newPage();
  await other.goto(page.url());
  await page.getByLabel('Tiêu đề của mỗi phiếu').fill('Bản một');
  await expect(page.getByText('Đã lưu nháp')).toBeVisible();
  await page.waitForTimeout(1500);
  await other.getByLabel('Tiêu đề của mỗi phiếu').fill('Bản hai');
  await expect(other.getByText('vừa được sửa ở nơi khác')).toBeVisible();
  await other.getByRole('button', { name: 'Tải bản mới nhất' }).click();
  await expect(other.getByLabel('Tiêu đề của mỗi phiếu')).toHaveValue('Bản một');
});

test('khóa người, bàn giao và xem chỗ tắc', async ({ page, browser }) => {
  await register(page);
  const a = await join(browser, page, 'Lê Cũ');
  const b = await join(browser, page, 'Vũ Mới');
  await page.goto('/cong-ty');
  const row = page.locator('li', { hasText: 'Lê Cũ' });
  await snap(page, 'cong-ty');
  await row.getByRole('button', { name: 'Khóa' }).click();
  await page.getByLabel(/Người nhận bàn giao/).selectOption({ label: 'Vũ Mới' });
  await page.getByRole('button', { name: 'Khóa và bàn giao' }).click();
  await expect(row.getByText('Đã khóa')).toBeVisible();
  await expect(async () => {
    await a.page.goto('/');
    await expect(a.page.getByRole('heading', { name: 'Đăng nhập' })).toBeVisible({ timeout: 2000 });
  }).toPass();
  expect((await call(b.page, '/identity/me')).name).toBe('Vũ Mới');
  await page.goto('/dang-tac');
  await expect(page.getByText('Không có phiếu nào đang chờ')).toBeVisible();
});
