import { cookies } from 'next/headers';

/**
 * Cửa duy nhất từ trình duyệt tới các service. Mã đăng nhập nằm trong cookie HttpOnly nên mã JavaScript của trang không đọc được;
 * lớp này gắn mã vào yêu cầu, tự gia hạn khi hết hạn và không bao giờ trả mã về trình duyệt.
 */
const services: Record<string, string | undefined> = {
  identity: process.env.IDENTITY_URL,
  workflow: process.env.WORKFLOW_URL,
  worker: process.env.WORKER_URL,
};
const ACCESS = 'ew_access';
const REFRESH = 'ew_refresh';

interface Tokens {
  accessToken: string;
  refreshToken: string;
}
const fail = (status: number, code: string, message: string) => Response.json({ code, message }, { status });

async function store(t: Tokens | null) {
  const jar = await cookies();
  const options = { httpOnly: true, sameSite: 'lax', path: '/', secure: (process.env.PUBLIC_URL ?? '').startsWith('https') } as const;
  jar.set(ACCESS, t?.accessToken ?? '', { ...options, maxAge: t ? 15 * 60 : 0 });
  jar.set(REFRESH, t?.refreshToken ?? '', { ...options, maxAge: t ? 30 * 24 * 3600 : 0 });
}

async function refresh(): Promise<string | null> {
  const refreshToken = (await cookies()).get(REFRESH)?.value;
  if (!refreshToken) return null;
  const r = await fetch(`${services.identity}/auth/refresh`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refreshToken }),
  });
  if (r.status === 401) await store(null);
  if (!r.ok) return null;
  const t = (await r.json()) as Tokens;
  await store(t);
  return t.accessToken;
}

/** Yêu cầu ghi phải xuất phát từ chính trang này. */
function sameOrigin(req: Request) {
  const origin = req.headers.get('origin');
  if (!origin) return req.headers.get('sec-fetch-site') !== 'cross-site';
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host');
  return new URL(origin).host === host;
}

async function handle(req: Request, { params }: { params: Promise<{ service: string; path: string[] }> }) {
  const { service, path } = await params;
  const base = services[service];
  if (!base) return fail(404, 'NOT_FOUND', 'Không tìm thấy đường dẫn.');
  const write = req.method !== 'GET' && req.method !== 'HEAD';
  if (write && !sameOrigin(req)) return fail(403, 'FORBIDDEN', 'Yêu cầu bị từ chối vì đến từ trang khác.');
  if (path.some((p) => p === '..' || p === '.')) return fail(404, 'NOT_FOUND', 'Không tìm thấy đường dẫn.');

  const route = path.join('/');
  if (service === 'identity' && route === 'auth/refresh') return fail(404, 'NOT_FOUND', 'Không tìm thấy đường dẫn.');
  const jar = await cookies();
  let body: BodyInit | undefined = write ? await req.arrayBuffer() : undefined;
  const logout = service === 'identity' && route === 'auth/logout';
  if (logout) body = JSON.stringify({ refreshToken: jar.get(REFRESH)?.value ?? '-' });

  const send = (token: string | undefined) => {
    const headers = new Headers();
    for (const h of ['content-type', 'idempotency-key']) if (req.headers.has(h)) headers.set(h, req.headers.get(h)!);
    if (logout) headers.set('content-type', 'application/json');
    if (token) headers.set('authorization', `Bearer ${token}`);
    const ip = req.headers.get('x-forwarded-for')?.split(',').at(-1)?.trim();
    if (ip) headers.set('x-client-ip', ip);
    return fetch(`${base}/${path.map(encodeURIComponent).join('/')}${new URL(req.url).search}`, { method: req.method, headers, body, redirect: 'manual' });
  };

  try {
    const open = service === 'identity' && path[0] === 'auth';
    let token = jar.get(ACCESS)?.value;
    if (!token && !open) token = (await refresh()) ?? undefined;
    let res = await send(token);
    if (res.status === 401 && !open && token) {
      const fresh = await refresh();
      if (fresh) res = await send(fresh);
    }
    if (logout) await store(null);

    if (service === 'identity' && res.ok && res.headers.get('content-type')?.includes('json')) {
      const data = await res.json();
      if (data?.accessToken && data?.refreshToken) {
        const { accessToken, refreshToken, ...rest } = data;
        await store({ accessToken, refreshToken });
        return Response.json({ ok: true, ...rest }, { status: res.status });
      }
      return Response.json(data, { status: res.status });
    }
    const headers = new Headers();
    for (const h of ['content-type', 'content-disposition', 'content-length', 'content-security-policy', 'x-content-type-options', 'cache-control']) {
      if (res.headers.has(h)) headers.set(h, res.headers.get(h)!);
    }
    if (!headers.has('cache-control')) headers.set('cache-control', 'no-store');
    return new Response(res.body, { status: res.status, headers });
  } catch (e) {
    console.error('[api]', service, (e as Error).message);
    return fail(503, 'UNAVAILABLE', 'Hệ thống đang khởi động hoặc tạm gián đoạn. Hãy thử lại sau ít phút.');
  }
}

export { handle as DELETE, handle as GET, handle as PATCH, handle as POST, handle as PUT };
