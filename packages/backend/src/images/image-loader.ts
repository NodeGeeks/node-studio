export type ImageFormatName = 'png' | 'jpeg' | 'gif' | 'webp';

export interface LoadedImage {
  format: ImageFormatName;
  bytes: Uint8Array;
}

/** Loads a reference image. Tests inject a fake; production uses S3. */
export interface ImageLoader {
  load(key: string): Promise<LoadedImage>;
}

export class ImageLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImageLoadError';
  }
}

export function formatFromKey(key: string): ImageFormatName | undefined {
  const lower = key.toLowerCase();
  if (lower.endsWith('.png')) return 'png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'jpeg';
  if (lower.endsWith('.gif')) return 'gif';
  if (lower.endsWith('.webp')) return 'webp';
  return undefined;
}

export function formatFromContentType(contentType: string | undefined): ImageFormatName | undefined {
  const value = contentType?.split(';')[0]?.trim().toLowerCase();
  switch (value) {
    case 'image/png':
      return 'png';
    case 'image/jpeg':
    case 'image/jpg':
      return 'jpeg';
    case 'image/gif':
      return 'gif';
    case 'image/webp':
      return 'webp';
    default:
      return undefined;
  }
}
