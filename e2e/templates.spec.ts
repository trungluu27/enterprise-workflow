import { expect, test } from '@playwright/test';
import { fromTemplate, handle, join, newTicket, pdf, register, snap } from './helpers';

test('thanh toán: trả lại bổ sung, quản lý không phải duyệt lại, qua giám đốc rồi chi tiền', async ({ page, browser }) => {
  await register(page);
  const manager = await join(browser, page, 'Lê Quản Lý');
  const accountant = await join(browser, page, 'Phạm Kế Toán', { role: 'designer' });
  const staff = await join(browser, page, 'Nguyễn Nhân Viên', { managerId: manager.id });
  await page.reload();
  await fromTemplate(page, 'Đề nghị thanh toán', { 'Ai là kế toán?': 'Phạm Kế Toán', 'Ai là giám đốc?': 'Trần Giám Đốc' });
  await snap(page, 'phat-hanh');

  const p = staff.page;
  await newTicket(p, 'Đề nghị thanh toán');
  await p.getByRole('button', { name: 'Gửi phiếu' }).click();
  await expect(p.getByText('Còn thông tin cần sửa')).toBeVisible();
  await expect(p.locator('[data-field=noi_dung]').getByText('Bắt buộc điền.')).toBeVisible();
  await p.getByLabel('Nội dung').fill('Tiền điện tháng 11');
  await expect(p.locator('[data-field=noi_dung]').getByText('Bắt buộc điền.')).toBeHidden();
  await p.getByLabel('Nhà cung cấp').fill('Điện lực Hải Phòng');
  await p.getByLabel('Số tiền').pressSequentially('24500000');
  await expect(p.getByLabel('Số tiền')).toHaveValue('24.500.000');
  await p.getByLabel('Hình thức').selectOption('Chuyển khoản');
  await p.getByLabel('Chứng từ').setInputFiles(pdf);
  await expect(p.getByText('hoa-don.pdf')).toBeVisible();
  await snap(p, 'phieu-nhap');
  await p.getByRole('button', { name: 'Gửi phiếu' }).click();
  await expect(p.getByRole('heading', { name: 'Thanh toán – Điện lực Hải Phòng – 24.500.000' })).toBeVisible();

  // Quản lý duyệt ngay trên thẻ ở trang chủ.
  await manager.page.goto('/');
  await expect(manager.page.getByRole('button', { name: 'Đồng ý' })).toBeVisible();
  await snap(manager.page, 'trang-chu');
  await manager.page.getByRole('button', { name: 'Đồng ý' }).click();
  await expect(manager.page.getByRole('dialog').getByText('24.500.000 đ')).toBeVisible();
  await manager.page.getByRole('dialog').getByRole('button', { name: 'Đồng ý' }).click();
  await expect(manager.page.getByText('Không có việc nào chờ bạn')).toBeVisible();

  await handle(accountant, 'Trả lại', { reason: 'Thiếu hợp đồng' });
  await p.goto('/');
  await p.getByRole('link', { name: 'Bổ sung', exact: true }).click();
  await expect(p.getByText('Thiếu hợp đồng').first()).toBeVisible();
  await p.getByLabel('Chứng từ').setInputFiles({ ...pdf, name: 'hop-dong.pdf' });
  await expect(p.getByText('hop-dong.pdf').first()).toBeVisible();
  await p.getByRole('button', { name: 'Gửi lại' }).click();
  await expect(p.getByText('Giữ kết quả bước Quản lý duyệt')).toBeVisible();

  await handle(accountant, 'Đồng ý');
  await page.goto('/');
  await page.getByRole('button', { name: 'Đồng ý' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Đồng ý' }).click();
  await handle(accountant, 'Hoàn thành', {
    fill: async () => {
      await accountant.page.getByLabel('Ngày chi').fill('2026-12-14');
      await accountant.page.getByLabel('Chứng từ chi').setInputFiles({ ...pdf, name: 'uy-nhiem-chi.pdf' });
      await expect(accountant.page.getByText('uy-nhiem-chi.pdf').first()).toBeVisible();
    },
  });
  await p.reload();
  await expect(p.getByText('Phiếu hoàn thành', { exact: true })).toBeVisible();
  await snap(p, 'phieu-xong');

  await p.getByRole('button', { name: /^Thông báo/ }).click();
  await expect(p.getByText('Phiếu đã hoàn thành').first()).toBeVisible();

  await p.goto(`${p.url()}/in`);
  await expect(p.getByText('Công ty Thử Nghiệm')).toBeVisible();
  await snap(p, 'ban-in');
  await page.goto('/phieu');
  await page.getByLabel('Tìm phiếu').fill('hải phòng');
  await page.getByLabel('Tìm phiếu').press('Enter');
  await expect(page.getByText('1 phiếu', { exact: true })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Xuất Excel' }).click();
  expect((await download).suggestedFilename()).toMatch(/^phieu-.*\.xlsx$/);
  await snap(page, 'danh-sach');
});

test('mua hàng: giám đốc yêu cầu báo giá lại, người tạo xác nhận nhận hàng', async ({ page, browser }) => {
  await register(page);
  const manager = await join(browser, page, 'Lê Quản Lý');
  const buyer = await join(browser, page, 'Vũ Mua Hàng');
  const staff = await join(browser, page, 'Nguyễn Nhân Viên', { managerId: manager.id });
  await page.reload();
  await fromTemplate(page, 'Mua hàng', { 'Ai là người mua hàng?': 'Vũ Mua Hàng', 'Ai là giám đốc?': 'Trần Giám Đốc' });

  const p = staff.page;
  await newTicket(p, 'Mua hàng');
  await p.getByLabel('Lý do').fill('Máy in cho phòng kế toán');
  await p.getByLabel('Tên hàng, dòng 1').fill('Máy in');
  await p.getByLabel('Số lượng, dòng 1').fill('2');
  await p.getByRole('button', { name: 'Gửi phiếu' }).click();
  await expect(p.getByText('Tới lượt')).toBeVisible();
  await handle(manager, 'Đồng ý');

  const quote = async (supplier: string, total: string) => {
    const b = buyer.page;
    await b.getByLabel('Nhà cung cấp').fill(supplier);
    await b.getByLabel('Tên hàng, dòng 1').fill('Máy in');
    await b.getByLabel('Thành tiền, dòng 1').fill('');
    await b.getByLabel('Thành tiền, dòng 1').pressSequentially(total);
  };
  await handle(buyer, 'Hoàn thành', { fill: () => quote('Nhà A', '26000000') });
  const boss = { id: '', page, name: '' };
  await handle(boss, 'Báo giá lại', { reason: 'Đắt quá' });
  await handle(buyer, 'Hoàn thành', { fill: () => quote('Nhà B', '21000000') });
  await handle(boss, 'Đồng ý');
  await handle(staff, 'Hoàn thành', { fill: () => p.getByLabel('Ngày nhận').fill('2026-12-20') });
  await expect(p.getByText('Phiếu hoàn thành', { exact: true })).toBeVisible();
});

test('phiếu nháp: để sau rồi mở lại vẫn còn đủ nội dung', async ({ page }) => {
  await register(page);
  await fromTemplate(page, 'Nghỉ phép', { 'Ai là hành chính?': 'Trần Giám Đốc' });
  await newTicket(page, 'Nghỉ phép');
  await page.getByLabel('Lý do').fill('Việc gia đình');
  await page.getByRole('button', { name: 'Để sau' }).click();
  const open = async () => {
    await expect(page.getByText('Không có việc nào chờ bạn')).toBeVisible();
    const tab = page.getByRole('tab', { name: 'Phiếu tôi tạo' });
    if (await tab.isVisible()) await tab.click();
    await page.getByRole('link', { name: /Nháp/ }).click();
  };
  await open();
  await expect(page.getByLabel('Lý do')).toHaveValue('Việc gia đình');
  await page.getByLabel('Số ngày').fill('2');
  await page.getByRole('link', { name: 'Lượt' }).click();
  await open();
  await expect(page.getByLabel('Lý do')).toHaveValue('Việc gia đình');
  await expect(page.getByLabel('Số ngày')).toHaveValue('2');
});

test('lịch làm việc: thêm ngày nghỉ hai lần không mất ngày trước', async ({ page }) => {
  await register(page);
  await page.goto('/cong-ty');
  const add = async (day: string) => {
    await page.getByRole('tab', { name: 'Lịch làm việc' }).click();
    await page.getByLabel('Ngày nghỉ lễ').fill(day);
    await page.getByRole('button', { name: 'Thêm ngày' }).click();
    await page.getByRole('button', { name: 'Lưu lịch làm việc' }).click();
    await expect(page.getByText('Đã lưu lịch làm việc').first()).toBeVisible();
    await page.getByRole('tab', { name: 'Người dùng' }).click();
  };
  await add('2027-01-01');
  await add('2027-04-30');
  await page.reload();
  await page.getByRole('tab', { name: 'Lịch làm việc' }).click();
  await expect(page.getByText('01/01/2027')).toBeVisible();
  await expect(page.getByText('30/04/2027')).toBeVisible();
});

test('nghỉ phép: hai bước, từ chối thì dừng', async ({ page, browser }) => {
  await register(page);
  const hr = await join(browser, page, 'Đỗ Hành Chính');
  const staff = await join(browser, page, 'Nguyễn Nhân Viên', { managerId: hr.id });
  await page.reload();
  await fromTemplate(page, 'Nghỉ phép', { 'Ai là hành chính?': 'Đỗ Hành Chính' });
  const p = staff.page;
  const send = async () => {
    await newTicket(p, 'Nghỉ phép');
    await p.getByLabel('Loại nghỉ').selectOption('Nghỉ phép năm');
    await p.getByLabel('Từ ngày').fill('2026-12-21');
    await p.getByLabel('Đến ngày').fill('2026-12-22');
    await p.getByLabel('Số ngày').fill('1,5');
    await p.getByRole('button', { name: 'Gửi phiếu' }).click();
    await expect(p.getByText('Tới lượt')).toBeVisible();
  };
  await send();
  await handle(hr, 'Đồng ý');
  await handle(hr, 'Hoàn thành');
  await p.reload();
  await expect(p.getByText('Phiếu hoàn thành', { exact: true })).toBeVisible();
  await send();
  await handle(hr, 'Từ chối', { reason: 'Đang cao điểm' });
  await p.reload();
  await expect(p.getByText('Đang cao điểm').first()).toBeVisible();
  await expect(p.getByText('Kết thúc')).toBeVisible();
});
