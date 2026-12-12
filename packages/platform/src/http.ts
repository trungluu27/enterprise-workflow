import {
  Catch, createParamDecorator, HttpException, Inject, Injectable, SetMetadata,
  type ArgumentsHost, type CanActivate, type ExceptionFilter, type ExecutionContext, type Type,
} from '@nestjs/common';
import { APP_FILTER, APP_GUARD, NestFactory, Reflector } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { importPKCS8, importSPKI, jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';

export type Role = 'admin' | 'designer' | 'member';
export interface AuthUser {
  userId: string;
  tenantId: string;
  role: Role;
}

export class AppError extends HttpException {
  constructor(status: number, code: string, message: string, details?: unknown) {
    super({ code, message, details }, status);
  }
}
export const notFound = (what = 'dữ liệu') => new AppError(404, 'NOT_FOUND', `Không tìm thấy ${what}.`);
export const forbidden = (message = 'Bạn không có quyền làm việc này.') => new AppError(403, 'FORBIDDEN', message);
export const conflict = (code: string, message: string, details?: unknown) => new AppError(409, code, message, details);
export const invalid = (message: string, details?: unknown) => new AppError(400, 'INVALID', message, details);

export function parse<S extends z.ZodType>(schema: S, body: unknown): z.infer<S> {
  const r = schema.safeParse(body);
  if (r.success) return r.data;
  const issues = r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
  throw invalid(issues[0]?.message ?? 'Dữ liệu không hợp lệ.', issues);
}
const uuid = z.uuid();
/** Mã trên đường dẫn không đúng dạng thì coi như không tồn tại. */
export const idOf = (v: string, what?: string) => {
  if (!uuid.safeParse(v).success) throw notFound(what);
  return v;
};

const pem = (name: string) => {
  const v = process.env[name];
  if (!v) throw new Error(`Thiếu biến môi trường ${name}`);
  return Buffer.from(v, 'base64').toString();
};
let privateKey: ReturnType<typeof importPKCS8> | undefined;
let publicKey: ReturnType<typeof importSPKI> | undefined;

export async function signAccess(u: AuthUser, expires = '15m') {
  privateKey ??= importPKCS8(pem('JWT_PRIVATE_KEY'), 'EdDSA');
  return new SignJWT({ tid: u.tenantId, role: u.role })
    .setProtectedHeader({ alg: 'EdDSA' })
    .setSubject(u.userId)
    .setIssuedAt()
    .setExpirationTime(expires)
    .sign(await privateKey);
}
export async function verifyAccess(token: string): Promise<AuthUser> {
  publicKey ??= importSPKI(pem('JWT_PUBLIC_KEY'), 'EdDSA');
  const { payload } = await jwtVerify(token, await publicKey, { algorithms: ['EdDSA'] });
  return { userId: payload.sub!, tenantId: payload.tid as string, role: payload.role as Role };
}

const PUBLIC = 'ew:public';
export const Public = () => SetMetadata(PUBLIC, true);
export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<{ user: AuthUser }>().user);

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(@Inject(Reflector) private reflector: Reflector) {}
  async canActivate(ctx: ExecutionContext) {
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
    try {
      req.user = await verifyAccess(token ?? '');
      return true;
    } catch {
      throw new AppError(401, 'UNAUTHENTICATED', 'Phiên đăng nhập đã hết hạn.');
    }
  }
}

@Catch()
export class ErrorFilter implements ExceptionFilter {
  catch(e: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (res.headersSent) return void res.end();
    if (e instanceof AppError) return void res.status(e.getStatus()).json(e.getResponse());
    const status = e instanceof HttpException ? e.getStatus() : ((e as { status?: number })?.status ?? 500);
    if (status === 413) return void res.status(413).json({ code: 'TOO_LARGE', message: 'Dữ liệu gửi lên quá lớn.' });
    if (status >= 400 && status < 500) {
      const message = status === 404 ? 'Không tìm thấy đường dẫn.' : 'Yêu cầu không hợp lệ.';
      return void res.status(status).json({ code: status === 404 ? 'NOT_FOUND' : 'INVALID', message });
    }
    console.error(e);
    res.status(500).json({ code: 'INTERNAL', message: 'Hệ thống gặp lỗi. Vui lòng thử lại.' });
  }
}

export const httpProviders = [
  { provide: APP_GUARD, useClass: AuthGuard },
  { provide: APP_FILTER, useClass: ErrorFilter },
];

export async function createApp(module: Type | object) {
  const app = await NestFactory.create<NestExpressApplication>(module as Type, { logger: ['error', 'warn'] });
  app.useBodyParser('json', { limit: '2mb' });
  app.useBodyParser('raw', { type: 'application/octet-stream', limit: '20mb' });
  app.enableShutdownHooks();
  (app.getHttpAdapter().getInstance() as { get: Function }).get('/health', (_: Request, res: Response) => res.json({ ok: true }));
  return app;
}
