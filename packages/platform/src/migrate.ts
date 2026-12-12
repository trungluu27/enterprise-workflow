import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import pg from 'pg';

const ident = (s: string) => {
  if (!/^[a-z_]+$/.test(s)) throw new Error(`Tên không hợp lệ: ${s}`);
  return s;
};

// Hàm dùng chung cho mọi schema. protect_tenant bật RLS, kể cả với chủ bảng.
const COMMON = `
CREATE OR REPLACE FUNCTION public.tenant_visible(t uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT t = nullif(current_setting('app.tenant_id', true), '')::uuid
      OR coalesce(current_setting('app.system', true), '') = 'on'
$$;
CREATE OR REPLACE FUNCTION public.protect_tenant(tbl text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', tbl);
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', tbl);
  EXECUTE format('CREATE POLICY tenant ON %s USING (public.tenant_visible(tenant_id)) WITH CHECK (public.tenant_visible(tenant_id))', tbl);
END $$;
`;

const messaging = (role: string) => `
CREATE TABLE IF NOT EXISTS outbox (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  type text NOT NULL,
  payload jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);
CREATE INDEX IF NOT EXISTS outbox_pending ON outbox (seq) WHERE published_at IS NULL;
CREATE TABLE IF NOT EXISTS processed_events (id uuid PRIMARY KEY, at timestamptz NOT NULL DEFAULT now());
GRANT SELECT, INSERT, UPDATE, DELETE ON outbox, processed_events TO ${role};
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'outbox'::regclass) THEN
    PERFORM public.protect_tenant('outbox');
  END IF;
END $$;
`;

export interface SchemaSpec {
  schema: string;
  role: string;
  password: string;
  dir: string;
}

/** Tạo vai trò, schema và chạy các tệp SQL chưa chạy. Dùng kết nối quản trị; chạy lại an toàn. */
export async function migrate(adminUrl: string, specs: SchemaSpec[]): Promise<void> {
  const c = new pg.Client({ connectionString: adminUrl });
  await c.connect();
  try {
    await c.query('SELECT pg_advisory_lock(727274)');
    await c.query(COMMON);
    for (const { schema, role, password, dir } of specs) {
      ident(schema);
      ident(role);
      const has = await c.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role]);
      if (!has.rowCount) await c.query(`CREATE ROLE ${role} LOGIN`);
      await c.query(`ALTER ROLE ${role} PASSWORD ${c.escapeLiteral(password)}`);
      await c.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
      await c.query(`GRANT USAGE ON SCHEMA ${schema} TO ${role}`);
      await c.query(`ALTER ROLE ${role} SET search_path = ${schema}, public`);
      await c.query(`SET search_path = ${schema}, public`);
      await c.query(messaging(role));
      await c.query('CREATE TABLE IF NOT EXISTS migrations (name text PRIMARY KEY, at timestamptz DEFAULT now())');
      for (const name of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) {
        if ((await c.query('SELECT 1 FROM migrations WHERE name = $1', [name])).rowCount) continue;
        await c.query('BEGIN');
        try {
          await c.query(await readFile(join(dir, name), 'utf8'));
          await c.query('INSERT INTO migrations (name) VALUES ($1)', [name]);
          await c.query('COMMIT');
          console.log(`[migrate] ${schema}/${name}`);
        } catch (e) {
          await c.query('ROLLBACK');
          throw e;
        }
      }
    }
  } finally {
    await c.end();
  }
}
