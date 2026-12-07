const contentTypes = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
} as const;

export type ReferenceContentType = (typeof contentTypes)[keyof typeof contentTypes];

/** Raw file cap. Base64 of this size stays inside the chat schema limit. */
export const referenceByteLimit = 1_400_000;

export interface PreparedReference {
  name: string;
  contentType: ReferenceContentType;
  dataBase64: string;
}

/** Turn a picked file into the chat attachment. Rejects other types and oversized files. */
export function referenceImageFromBytes(
  name: string,
  mime: string,
  bytes: Uint8Array,
): PreparedReference | { error: string } {
  if (bytes.length === 0) return { error: 'The reference image is empty.' };
  if (bytes.length > referenceByteLimit) return { error: 'The reference image must be under 1.4 MB.' };
  const contentType = contentTypeFor(name, mime);
  if (!contentType) return { error: 'Reference images are png, jpeg, gif, or webp.' };
  return { name: displayName(name), contentType, dataBase64: bytesToBase64(bytes) };
}

function contentTypeFor(name: string, mime: string): ReferenceContentType | null {
  const declared = mime.split(';')[0]?.trim().toLowerCase();
  if (declared === 'image/jpg') return 'image/jpeg';
  if (declared === 'image/png' || declared === 'image/jpeg' || declared === 'image/gif' || declared === 'image/webp') {
    return declared;
  }
  const extension = name.toLowerCase().split('.').pop() ?? '';
  return contentTypes[extension as keyof typeof contentTypes] ?? null;
}

function displayName(name: string): string {
  const base = name.split(/[/\\]/).pop()?.trim() || 'reference';
  return base.slice(0, 80);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let index = 0; index < bytes.length; index += step) {
    binary += String.fromCharCode(...bytes.subarray(index, index + step));
  }
  return btoa(binary);
}
