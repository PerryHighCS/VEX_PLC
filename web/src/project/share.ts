// Share links: a whole project in the URL fragment. See docs/project-format.md.
import { projectLimits } from './types';

/**
 * The fragment's prefix, with the encoding's version: gzip, then base64url. Gzip's CRC-32, checked as it unpacks,
 * turns a link changed in passing into a damaged one instead of a different program.
 */
const prefix = 'p1=';
/** Links longer than this may be cut short where they are pasted, such as some chat and course tools. */
export const longLink = 8_000;

export type SharedProject = { ok: true; text: string } | { ok: false; message: string };

/** The fragment, without its #, that carries this project text. */
export async function encodeShare(text: string): Promise<string> {
  const packed = await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
  return prefix + toBase64Url(new Uint8Array(packed));
}

/**
 * The project text a fragment carries, or null when the fragment is not a share link at all.
 * Unpacking stops at the project file limit, so a short link cannot expand without bound.
 */
export async function decodeShare(fragment: string): Promise<SharedProject | null> {
  const code = fragment.replace(/^#/, '');
  if (!code.startsWith(prefix)) {
    return /^p\d+=/.test(code) ? { ok: false, message: 'The link was made by a newer version of the editor.' } : null;
  }
  const damaged = { ok: false, message: 'The link is damaged or incomplete. Ask for it again, or for the project file.' } as const;
  const bytes = fromBase64Url(code.slice(prefix.length));
  if (!bytes) return damaged;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
    for (let read = await reader.read(); !read.done; read = await reader.read()) {
      size += read.value.length;
      if (size > projectLimits.bytes) {
        await reader.cancel();
        return { ok: false, message: 'The program in the link exceeds the 1 MiB file limit.' };
      }
      chunks.push(read.value);
    }
  } catch { return damaged; }
  const whole = new Uint8Array(size);
  chunks.reduce((at, chunk) => { whole.set(chunk, at); return at + chunk.length; }, 0);
  try { return { ok: true, text: new TextDecoder('utf-8', { fatal: true }).decode(whole) }; } catch { return damaged; }
}

function toBase64Url(bytes: Uint8Array) {
  let binary = '';
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** The bytes, or null for anything but base64url without padding. */
function fromBase64Url(text: string) {
  if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) return null;
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}
