import { spawn } from 'node:child_process';

/** Grab one JPEG from an RTSP or HTTP-FLV camera. Returns null when ffmpeg cannot read it. */
export async function grabCameraFrame(url: string, timeoutMs = 6_000): Promise<Uint8Array | null> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'rtsp:' && parsed.protocol !== 'rtsps:' && parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }
  return new Promise((resolve) => {
    const child = spawn(
      'ffmpeg',
      ['-hide_banner', '-loglevel', 'error', '-i', parsed.toString(), '-frames:v', '1', '-f', 'image2', '-vcodec', 'mjpeg', 'pipe:1'],
      { stdio: ['ignore', 'pipe', 'ignore'] },
    );
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve(null);
    }, timeoutMs);
    child.stdout.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
    });
    child.on('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
    child.on('close', () => {
      clearTimeout(timer);
      const bytes = Buffer.concat(chunks);
      resolve(bytes.byteLength > 0 ? new Uint8Array(bytes) : null);
    });
  });
}

export function snapshotDataUrl(mime: string, bytes: Uint8Array): string {
  return `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
}
