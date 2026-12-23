export type ImageType = 'image/jpeg' | 'image/png' | 'image/webp';

/** The page shrinks pictures well below this before sending them. */
export const IMAGE_BYTES = 2 * 1024 * 1024;

/** Goes by the content, not by what the sender says it is. */
export function imageType(data: Uint8Array): ImageType | null {
  const start = Buffer.from(data.subarray(0, 12)).toString('latin1');
  if (start.startsWith('\xff\xd8\xff')) return 'image/jpeg';
  if (start.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png';
  if (start.startsWith('RIFF') && start.slice(8) === 'WEBP') return 'image/webp';
  return null;
}
