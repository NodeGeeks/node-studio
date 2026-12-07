import { GetObjectCommand, NoSuchKey, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

export interface StoredAsset {
  body: Uint8Array;
  contentType?: string;
}

/** Object storage for one user's project and mesh. Tests pass a memory store. */
export interface AssetStore {
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<StoredAsset | null>;
}

export function createMemoryAssetStore(): AssetStore {
  const objects = new Map<string, StoredAsset>();
  return {
    async put(key, body, contentType) {
      objects.set(key, { body: Uint8Array.from(body), contentType });
    },
    async get(key) {
      const found = objects.get(key);
      return found ? { body: Uint8Array.from(found.body), contentType: found.contentType } : null;
    },
  };
}

function missing(error: unknown): boolean {
  if (error instanceof NoSuchKey) return true;
  if (typeof error !== 'object' || error === null) return false;
  const name = 'name' in error ? error.name : undefined;
  const status = '$metadata' in error && typeof error.$metadata === 'object' && error.$metadata && 'httpStatusCode' in error.$metadata
    ? error.$metadata.httpStatusCode
    : undefined;
  return name === 'NoSuchKey' || name === 'NotFound' || status === 404;
}

/** Reads and writes the assets bucket. The client is injectable. */
export function createS3AssetStore(bucket: string, client: S3Client = new S3Client({})): AssetStore {
  return {
    async put(key, body, contentType) {
      await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }));
    },
    async get(key) {
      try {
        const output = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        const body = output.Body;
        if (!body || !('transformToByteArray' in body)) return null;
        return { body: await body.transformToByteArray(), contentType: output.ContentType };
      } catch (error) {
        if (missing(error)) return null;
        throw error;
      }
    },
  };
}
