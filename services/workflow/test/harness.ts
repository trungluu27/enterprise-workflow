import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import type { Role, UserPayload } from '@ew/contracts';
import { buildTemplate, defaultCalendar, type Definition, type TemplateKind } from '@ew/engine';
import { createApp, signAccess } from '@ew/platform';
import { createTestDb, type TestDb } from '@ew/platform/testing';
import { workflowModule } from '../src/app';
import { handleIdentityEvent } from '../src/handover';
import { createStorage } from '../src/storage';

export interface Person {
  id: string;
  token: string;
  payload: UserPayload;
}
export interface Company {
  id: string;
  boss: Person;
  manager: Person;
  staff: Person;
  accountant: Person;
  other: Person;
}

export class Harness {
  test!: TestDb;
  base = '';
  private app!: Awaited<ReturnType<typeof createApp>>;

  async start() {
    this.test = await createTestDb('workflow', resolve(import.meta.dirname, '../migrations'));
    this.app = await createApp(workflowModule({ db: this.test.db, storage: createStorage() }));
    await this.app.listen(0, '127.0.0.1');
    this.base = await this.app.getUrl();
    return this;
  }
  async stop() {
    await this.app.close();
    await this.test.drop();
  }

  event(tenantId: string, type: string, payload: unknown) {
    return this.test.db.tenant(tenantId, (c) => handleIdentityEvent(c, { id: randomUUID(), type, tenantId, payload }));
  }
  async person(tenantId: string, name: string, role: Role = 'member', p: Partial<UserPayload> = {}): Promise<Person> {
    const payload: UserPayload = {
      id: randomUUID(), name, email: `${randomUUID()}@x.vn`, role, status: 'active', managerId: null, departmentId: null,
      joinedAt: new Date().toISOString(), version: 1, ...p,
    };
    await this.event(tenantId, 'user.upserted', payload);
    return { id: payload.id, payload, token: await signAccess({ userId: payload.id, tenantId, role }) };
  }
  async company(): Promise<Company> {
    const id = randomUUID();
    await this.event(id, 'company.upserted', { id, name: 'Công ty', calendar: defaultCalendar, version: 1 });
    const boss = await this.person(id, 'Giám đốc', 'admin');
    const manager = await this.person(id, 'Quản lý');
    const accountant = await this.person(id, 'Kế toán', 'designer');
    const staff = await this.person(id, 'Nhân viên', 'member', { managerId: manager.id });
    const other = await this.person(id, 'Người ngoài cuộc');
    return { id, boss, manager, staff, accountant, other };
  }

  async call(who: Person | null, method: string, path: string, body?: unknown, key?: string): Promise<{ status: number; body: any }> {
    const raw = Buffer.isBuffer(body);
    const r = await fetch(this.base + path, {
      method,
      headers: {
        'content-type': raw ? 'application/octet-stream' : 'application/json',
        ...(who ? { authorization: `Bearer ${who.token}` } : {}),
        ...(key ? { 'idempotency-key': key } : {}),
      },
      body: body === undefined ? undefined : raw ? new Uint8Array(body) : JSON.stringify(body),
    });
    const text = await r.text();
    const json = r.headers.get('content-type')?.includes('json');
    return { status: r.status, body: text && json ? JSON.parse(text) : text };
  }

  /** Tạo và phát hành một quy trình; change cho phép sửa sơ đồ trước khi phát hành. */
  async process(co: Company, kind: TemplateKind = 'payment', change?: (d: Definition) => void, code = kind.slice(0, 3).toUpperCase()) {
    const def = buildTemplate(kind, { director: co.boss.id, accountant: co.accountant.id, buyer: co.accountant.id, hr: co.accountant.id });
    change?.(def);
    const made = await this.call(co.accountant, 'POST', '/templates', { name: 'Quy trình', code, definition: def });
    if (made.status !== 201) throw new Error(JSON.stringify(made.body));
    const pub = await this.call(co.accountant, 'POST', `/templates/${made.body.id}/publish`, { revision: 1 });
    if (pub.status !== 200) throw new Error(JSON.stringify(pub.body));
    return made.body.id as string;
  }

  async file(who: Person, name = 'hoa-don.pdf', content = Buffer.from('%PDF-1.4 thử')) {
    return this.call(who, 'POST', `/files?name=${encodeURIComponent(name)}`, content);
  }
  async paymentData(who: Person, amount: number) {
    const f = await this.file(who);
    return { noi_dung: 'Tiền điện', nha_cung_cap: 'Điện lực', so_tien: amount, hinh_thuc: 'Chuyển khoản', chung_tu: [f.body.id as string] };
  }
  async submit(co: Company, templateId: string, amount = 1_000_000) {
    const made = await this.call(co.staff, 'POST', '/tickets', { templateId });
    const r = await this.call(co.staff, 'POST', `/tickets/${made.body.id}/submit`, { data: await this.paymentData(co.staff, amount) });
    if (r.status !== 200) throw new Error(JSON.stringify(r.body));
    return made.body.id as string;
  }
  detail(who: Person, id: string) {
    return this.call(who, 'GET', `/tickets/${id}`);
  }
  /** Bấm nút theo tên như trên màn hình. */
  async press(who: Person, id: string, label: string, p: { data?: object; reason?: string } = {}, key?: string) {
    const d = (await this.detail(who, id)).body;
    const button = d.definition.nodes.find((n: any) => n.id === d.nodeId)?.buttons?.find((b: any) => b.label === label);
    return this.call(who, 'POST', `/tickets/${id}/act`, { taskId: d.myTask?.id, buttonId: button?.id, ...p }, key);
  }
  events(type: string, tenantId: string) {
    return this.test.db.tenant(tenantId, async (c) =>
      (await c.query('SELECT payload FROM outbox WHERE type = $1 ORDER BY seq', [type])).rows.map((r) => r.payload),
    );
  }
}
