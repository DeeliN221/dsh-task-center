import {readFile, realpath, stat} from 'node:fs/promises';
import {sep} from 'node:path';

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_PATH = 1024;

/** One file the panel may preview. */
export interface PreviewResult {
  ok: true;
  path: string;
  size: number;
  text: string;
}

/**
 * Read one file for the panel's preview.
 *
 * The path must already exist, resolve (through symlinks) inside one of the
 * allowed roots, be a regular file, fit the size cap and look like text. Every
 * rejection names the reason; the caller turns it into a 400 for the client.
 * @param input - the requested path.
 * @param roots - directories the preview may read from.
 * @returns the resolved path, byte size and text.
 */
export async function readPreview(input: unknown, roots: unknown): Promise<PreviewResult> {
  const requested = typeof input === 'string' ? input.trim() : '';
  if (!requested || requested.length > MAX_PATH || requested.includes('\0')) throw new Error('invalid-path');
  if (!requested.startsWith('/')) throw new Error('path-must-be-absolute');
  const resolved = await realpath(requested);
  // Canonicalize the roots too: /var is a symlink to /private/var on macOS.
  const canonical: string[] = [];
  for (const root of Array.isArray(roots) ? roots : []) {
    if (typeof root !== 'string' || !root.startsWith('/')) continue;
    try { canonical.push(await realpath(root)); } catch { /* a missing root simply allows nothing */ }
  }
  const allowed = canonical.some(root => resolved === root || resolved.startsWith(root.endsWith(sep) ? root : root + sep));
  if (!allowed) throw new Error('path-outside-allowed-roots');
  const info = await stat(resolved);
  if (!info.isFile()) throw new Error('not-a-file');
  if (info.size > MAX_BYTES) throw new Error('file-too-large');
  const buffer = await readFile(resolved);
  if (buffer.subarray(0, 4096).includes(0)) throw new Error('binary-file');
  return {ok: true, path: resolved, size: info.size, text: buffer.toString('utf8')};
}
