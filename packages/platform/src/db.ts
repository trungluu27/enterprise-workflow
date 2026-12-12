import pg from 'pg';

// DATE giữ nguyên chuỗi YYYY-MM-DD, không đổi sang Date theo múi giờ máy chủ.
pg.types.setTypeParser(1082, (v) => v);
pg.types.setTypeParser(20, (v) => Number(v));

export type Tx = pg.PoolClient;

/** Mọi truy vấn đi qua tenant() hoặc system(); ngoài hai hàm này RLS không trả về dòng nào. */
export class Db {
  readonly pool: pg.Pool;

  constructor(url: string, max = 10) {
    this.pool = new pg.Pool({ connectionString: url, max });
    this.pool.on('error', (e) => console.error('[db] kết nối rảnh bị lỗi', e.message));
  }

  tenant<T>(tenantId: string, fn: (c: Tx) => Promise<T>): Promise<T> {
    return this.tx('app.tenant_id', tenantId, fn);
  }

  /** Chỉ dùng cho việc chưa biết công ty (đăng nhập) hoặc tác vụ nền quét mọi công ty. */
  system<T>(fn: (c: Tx) => Promise<T>): Promise<T> {
    return this.tx('app.system', 'on', fn);
  }

  close() {
    return this.pool.end();
  }

  private async tx<T>(key: string, value: string, fn: (c: Tx) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    let broken: Error | undefined;
    try {
      await c.query('BEGIN');
      await c.query('SELECT set_config($1, $2, true)', [key, value]);
      const out = await fn(c);
      await c.query('COMMIT');
      return out;
    } catch (e) {
      await c.query('ROLLBACK').catch((r: Error) => (broken = r));
      throw e;
    } finally {
      c.release(broken);
    }
  }
}
