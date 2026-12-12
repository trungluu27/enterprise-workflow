// Tạo một công ty mẫu để xem thử trên máy phát triển: pnpm demo
// Chỉ chạy với địa chỉ trên máy này. Mật khẩu dưới đây chỉ dùng cho dữ liệu mẫu.
const BASE = 'http://localhost:4000';
const PASSWORD = 'xem-thu-2026';
const stamp = Date.now().toString(36);
const mail = (n) => `${n}.${stamp}@mau.test`;

class Session {
  cookies = new Map();
  async call(path, body, method = body === undefined ? 'GET' : 'POST') {
    for (let n = 0; ; n++) {
      const raw = body instanceof Uint8Array;
      const r = await fetch(`${BASE}/api${path}`, {
        method,
        headers: { origin: BASE, cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '), 'content-type': raw ? 'application/octet-stream' : 'application/json' },
        body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
      });
      for (const c of r.headers.getSetCookie()) this.cookies.set(...c.split(';')[0].split(/=(.*)/s).slice(0, 2));
      const data = await r.json();
      // Danh bạ sang service Quy trình chậm khoảng một giây.
      if (r.status === 503 && data.code === 'SYNCING' && n < 20) { await new Promise((ok) => setTimeout(ok, 500)); continue; }
      if (!r.ok) throw new Error(`${path}: ${data.message}`);
      return data;
    }
  }
}

const boss = new Session();
await boss.call('/identity/auth/register', { company: 'Công ty Mẫu Hải Phòng', name: 'Trần Minh Giám', email: mail('giamdoc'), password: PASSWORD });
const bossId = (await boss.call('/identity/me')).id;
const dept = async (name) => (await boss.call('/identity/departments', { name })).id;
const [sales, finance] = [await dept('Kinh doanh'), await dept('Kế toán')];
const join = async (key, name, p) => {
  const { user, token } = await boss.call('/identity/users', { name, email: mail(key), role: 'member', ...p });
  const s = new Session();
  await s.call('/identity/auth/accept-invite', { token, password: PASSWORD });
  return Object.assign(s, { id: user.id });
};
const manager = await join('quanly', 'Lê Thu Quản', { departmentId: sales, managerId: bossId });
const accountant = await join('ketoan', 'Phạm Hà Toán', { departmentId: finance, role: 'designer', managerId: bossId });
const staff = await join('nhanvien', 'Nguyễn An Viên', { departmentId: sales, managerId: manager.id });
await boss.call(`/identity/departments/${sales}`, { headId: manager.id }, 'PATCH');
await boss.call(`/identity/departments/${finance}`, { headId: accountant.id }, 'PATCH');
// Mọi ngày đều là ngày làm việc, để xem thử cuối tuần vẫn có báo cáo.
await boss.call('/identity/company/calendar', { days: [1, 2, 3, 4, 5, 6, 7], start: '08:00', end: '17:00', breakStart: '12:00', breakEnd: '13:00', holidays: [] }, 'PUT');
await new Promise((ok) => setTimeout(ok, 2000));
await boss.call(`/workflow/work-reports/settings/${sales}`, { enabled: true, frequency: 'day', dueTime: '23:30', dueWeekday: 5 }, 'PUT');

const { buildTemplate, templateCatalog } = await import('../packages/engine/src/index.ts');
const people = { director: bossId, accountant: accountant.id, buyer: accountant.id, hr: accountant.id };
const made = {};
for (const kind of ['payment', 'purchase', 'leave']) {
  const { name, code, description } = templateCatalog[kind];
  const t = await boss.call('/workflow/templates', { name, code, description, definition: buildTemplate(kind, people) });
  await boss.call(`/workflow/templates/${t.id}/publish`, { revision: 1 });
  made[kind] = t.id;
}
const send = async (who, kind, data) => {
  const { id } = await who.call('/workflow/tickets', { templateId: made[kind] });
  await who.call(`/workflow/tickets/${id}/submit`, { data });
  return id;
};
const pay = async (supplier, amount, what) => {
  const f = await staff.call('/workflow/files?name=hoa-don.pdf', new TextEncoder().encode('%PDF-1.4 hóa đơn mẫu'));
  return send(staff, 'payment', { noi_dung: what, nha_cung_cap: supplier, so_tien: amount, hinh_thuc: 'Chuyển khoản', chung_tu: [f.id] });
};
const press = async (who, id, button, reason) => {
  const t = await who.call(`/workflow/tickets/${id}`);
  const b = t.definition.nodes.find((n) => n.id === t.nodeId).buttons.find((x) => x.label === button);
  await who.call(`/workflow/tickets/${id}/act`, { taskId: t.myTask.id, buttonId: b.id, reason });
};
const electricity = await pay('Điện lực Hải Phòng', 24_500_000, 'Tiền điện tháng 11');
await press(manager, electricity, 'Đồng ý');
await press(accountant, electricity, 'Đồng ý');
const paper = await pay('Văn phòng phẩm Hồng Hà', 3_200_000, 'Giấy in quý 4');
await press(manager, paper, 'Đồng ý');
await press(accountant, paper, 'Trả lại', 'Hóa đơn thiếu mã số thuế, bổ sung giúp chị');
await pay('Vận tải Đình Vũ', 8_750_000, 'Cước xe tháng 11');
await send(staff, 'purchase', { ly_do: 'Máy in cho phòng kế toán', hang_can_mua: [{ ten: 'Máy in laser', so_luong: 1 }, { ten: 'Hộp mực', so_luong: 4 }] });
await send(staff, 'leave', { loai_nghi: 'Nghỉ phép năm', tu_ngay: '2026-12-24', den_ngay: '2026-12-25', so_ngay: 2 });

console.log(`Đã tạo công ty mẫu. Đăng nhập tại ${BASE}/dang-nhap bằng các email:`);
for (const [k, v] of [['giamdoc', 'Giám đốc, Quản trị'], ['quanly', 'Quản lý'], ['ketoan', 'Kế toán'], ['nhanvien', 'Nhân viên']]) console.log(`  ${mail(k)}  (${v})`);
console.log('Mật khẩu chung nằm ở dòng PASSWORD trong scripts/demo.mjs');
