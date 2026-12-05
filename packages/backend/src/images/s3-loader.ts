import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { formatFromContentType, formatFromKey, ImageLoadError, type ImageLoader, type LoadedImage } from './image-loader.js';

/** Reads reference images from the assets bucket. The client is injectable. */
export function createS3ImageLoader(bucket: string, client: S3Client = new S3Client({})): ImageLoader {
  return {
    async load(key: string): Promise<LoadedImage> {
      let output;
      try {
        output = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      } catch (error) {
        const detail = error instanceof Error ? error.name : 'UnknownError';
        throw new ImageLoadError(`Unable to load reference image (${detail}).`);
      }

      const body = output.Body;
      if (!body || !('transformToByteArray' in body)) {
        throw new ImageLoadError(`Reference image ${key} was empty.`);
      }
      const bytes = await body.transformToByteArray();
      const format = formatFromKey(key) ?? formatFromContentType(output.ContentType);
      if (!format) {
        throw new ImageLoadError(`Reference image ${key} must be png, jpeg, gif, or webp.`);
      }
      return { format, bytes };
    },
  };
}
