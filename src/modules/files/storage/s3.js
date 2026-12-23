import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { env } from '../../../config/env.js';

/** Private bucket on any S3-compatible service. Objects are never given a public address: the API streams them after checking the owner. */
let client;
const s3 = () => (client ??= new S3Client({
  region: env.S3_REGION, endpoint: env.S3_ENDPOINT, forcePathStyle: env.S3_FORCE_PATH_STYLE, credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY },
  // Not every compatible service understands the newer optional checksum headers.
  requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
}));
const at = (key) => ({ Bucket: env.S3_BUCKET, Key: key });
export const put = async (key, buffer) => { await s3().send(new PutObjectCommand({ ...at(key), Body: buffer, ContentLength: buffer.length, ContentType: 'application/octet-stream' })); };
export const stream = async (key) => (await s3().send(new GetObjectCommand(at(key)))).Body;
export const read = async (key) => Buffer.from(await (await stream(key)).transformToByteArray());
export const remove = async (key) => { await s3().send(new DeleteObjectCommand(at(key))); };
