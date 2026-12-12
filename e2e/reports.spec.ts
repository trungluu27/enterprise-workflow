import { expect, test } from '@playwright/test';
import { call, fromTemplate, handle, join, newTicket, register, snap } from './helpers';

test('báo cáo ngày: bật cho phòng, nhân viên nộp, trưởng phòng đọc', async ({ page, browser }) => {
  await register(page);
  const head = await join(browser, page, 'Lê Trưởng Phòng');
  const dept = await call(page, '/identity/departments', { name: 'Kinh doanh', headId: head.id });
  const a = await join(browser, page, 'Nguyễn Chăm Chỉ', { departmentId: dept.id });
  await join(browser, page, 'Vũ Hay Quên', { departmentId: dept.id });
  // Cho mọi ngày là ngày làm việc để kiểm thử chạy được cả cuối tuần.
  await call(page, '/identity/company/calendar', { days: [1, 2, 3, 4, 5, 6, 7], start: '08:00', end: '17:00', breakStart: '12:00', breakEnd: '13:00', holidays: [] }, 'PUT');
  await page.waitForTimeout(1500);

  const h = head.page;
  await h.goto('/bao-cao?tab=phong');
  await h.getByRole('button', { name: 'Bật báo cáo ngày hoặc tuần' }).click();
  await h.getByLabel(/Yêu cầu nộp báo cáo/).check();
  await h.getByLabel('Trước').fill('23:59');
  await h.getByRole('button', { name: 'Lưu cài đặt' }).click();
  await expect(h.getByText(/^Đã lưu\./)).toBeVisible();

  const p = a.page;
  await expect(async () => {
    await p.goto('/');
    await expect(p.getByRole('link', { name: 'Viết báo cáo' })).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 60_000 });
  await p.getByRole('link', { name: 'Viết báo cáo' }).click();
  await p.getByLabel('Đã làm').fill('Gọi 12 khách cũ, chốt 2 đơn');
  await p.getByLabel('Đang vướng').fill('Chờ bảng giá mới');
  // Rời trang giữa chừng không mất chữ.
  await p.goBack();
  await p.getByRole('link', { name: 'Viết báo cáo' }).click();
  await expect(p.getByLabel('Đã làm')).toHaveValue('Gọi 12 khách cũ, chốt 2 đơn');
  await p.getByLabel('Kế hoạch tiếp theo').fill('Gửi báo giá');
  await snap(p, 'viet-bao-cao');
  await p.getByRole('button', { name: 'Nộp báo cáo' }).click();
  await expect(p.getByText('Đã nộp', { exact: true })).toBeVisible();

  await h.goto('/bao-cao?tab=phong');
  await expect(h.getByText('1 trên 2 người đã nộp.')).toBeVisible();
  await expect(h.getByText('Chưa nộp: Vũ Hay Quên.')).toBeVisible();
  await expect(h.getByText('Gọi 12 khách cũ, chốt 2 đơn')).toBeVisible();
  await snap(h, 'bao-cao-phong');
});

test('ủy quyền, chữ ký trên bản in và thống kê', async ({ page, browser }) => {
  await register(page);
  const manager = await join(browser, page, 'Lê Quản Lý');
  const deputy = await join(browser, page, 'Đỗ Phó Phòng');
  const staff = await join(browser, page, 'Nguyễn Nhân Viên', { managerId: manager.id });
  await page.reload();
  await fromTemplate(page, 'Nghỉ phép', { 'Ai là hành chính?': 'Trần Giám Đốc' });

  const d = deputy.page;
  await d.goto('/tai-khoan');
  await d.getByRole('button', { name: 'Vẽ chữ ký' }).click();
  const box = (await d.getByLabel('Ô vẽ chữ ký').boundingBox())!;
  await d.mouse.move(box.x + 30, box.y + 100);
  await d.mouse.down();
  for (const [x, y] of [[70, 40], [100, 120], [140, 50], [180, 110], [230, 70]]) await d.mouse.move(box.x + x!, box.y + y!, { steps: 6 });
  await d.mouse.up();
  await d.getByRole('button', { name: 'Lưu chữ ký' }).click();
  await expect(d.getByAltText('Chữ ký hiện tại của bạn')).toBeVisible();

  const m = manager.page;
  await m.goto('/tai-khoan');
  await m.getByLabel(/Người xử lý thay/).selectOption({ label: 'Đỗ Phó Phòng' });
  await m.getByRole('button', { name: 'Ủy quyền', exact: true }).click();
  await expect(m.getByText(/ủy quyền cho Đỗ Phó Phòng/)).toBeVisible();
  await snap(m, 'tai-khoan');

  const p = staff.page;
  await newTicket(p, 'Nghỉ phép');
  await p.getByLabel('Loại nghỉ').selectOption('Nghỉ ốm');
  await p.getByLabel('Từ ngày').fill('2026-12-21');
  await p.getByLabel('Đến ngày').fill('2026-12-21');
  await p.getByLabel('Số ngày').fill('1');
  await p.getByRole('button', { name: 'Gửi phiếu' }).click();
  await expect(p.getByText('Tới lượt')).toBeVisible();

  await d.goto('/');
  await expect(d.getByText('thay Lê Quản Lý')).toBeVisible();
  await handle(deputy, 'Đồng ý');
  await m.goto('/');
  await expect(m.getByText('Bạn đang ủy quyền cho Đỗ Phó Phòng')).toBeVisible();

  await p.goto(`${p.url()}/in`);
  const image = p.getByAltText('Chữ ký của Đỗ Phó Phòng');
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((x) => (x as unknown as { naturalWidth: number }).naturalWidth)).toBeGreaterThan(0);
  await expect(p.getByText('Đỗ Phó Phòng (thay Lê Quản Lý)')).toBeVisible();
  await snap(p, 'ban-in-chu-ky');

  await page.goto('/thong-ke');
  await expect(page.getByRole('row', { name: /Đỗ Phó Phòng 1 100%/ })).toBeVisible();
  await snap(page, 'thong-ke');
});
