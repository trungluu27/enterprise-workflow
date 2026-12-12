import type { Readable } from 'node:stream';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

export const STORAGE = Symbol('STORAGE');
export interface Storage {
  put(key: string, body: Buffer, mime: string): Promise<void>;
  get(key: string): Promise<Readable>;
  remove(key: string): Promise<void>;
}

/** Kho tệp theo chuẩn S3; đổi nhà cung cấp chỉ cần đổi biến môi trường. */
export function createStorage(): Storage {
  const Bucket = process.env.S3_BUCKET!;
  const s3 = new S3Client({
    endpoint: process.env.S3_ENDPOINT,
    region: process.env.S3_REGION ?? 'us-east-1',
    forcePathStyle: true,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    credentials: { accessKeyId: process.env.S3_ACCESS_KEY!, secretAccessKey: process.env.S3_SECRET_KEY! },
  });
  return {
    put: async (Key, Body, ContentType) => void (await s3.send(new PutObjectCommand({ Bucket, Key, Body, ContentType }))),
    get: async (Key) => (await s3.send(new GetObjectCommand({ Bucket, Key }))).Body as Readable,
    remove: async (Key) => void (await s3.send(new DeleteObjectCommand({ Bucket, Key }))),
  };
}
