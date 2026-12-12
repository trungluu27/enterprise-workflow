export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details?: unknown) {
    super(message);
  }
}

type Service = 'identity' | 'workflow' | 'worker';
interface Options {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Mã chống trùng cho thao tác ghi; gửi lại cùng mã nhận lại kết quả cũ. */
  key?: string;
}

export async function api<T>(service: Service, path: string, { method = 'GET', body, key }: Options = {}): Promise<T> {
  const raw = body instanceof Blob;
  let res: Response;
  try {
    res = await fetch(`/api/${service}${path}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'content-type': raw ? 'application/octet-stream' : 'application/json' }),
        ...(key ? { 'idempotency-key': key } : {}),
      },
      body: body === undefined ? undefined : raw ? (body as Blob) : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'OFFLINE', 'Không kết nối được. Hãy kiểm tra mạng rồi thử lại.');
  }
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) throw new ApiError(res.status, data?.code ?? 'ERROR', data?.message ?? 'Có lỗi xảy ra. Hãy thử lại.', data?.details);
  return data as T;
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Có lỗi xảy ra. Hãy thử lại.');
/** Lỗi theo từng trường của form, nếu máy chủ có trả về. */
export const fieldErrors = (e: unknown): Record<string, string> =>
  e instanceof ApiError && e.code === 'DATA_INVALID' && e.details && typeof e.details === 'object' ? (e.details as Record<string, string>) : {};
