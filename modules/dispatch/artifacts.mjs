import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open, realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
export const MAX_ARTIFACTS = 16;
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const MAX_INLINE_BYTES = 256 * 1024;
export function within(root, candidate) {
    const path = relative(root, candidate);
    return path === '' || (!isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`));
}
/** Collect the declared files after execution, through a separate host-side read. */
export async function artifactEvidence(cwd, paths) {
    if (paths.length > MAX_ARTIFACTS)
        throw new Error('Too many declared artifacts');
    let root;
    try {
        root = await realpath(cwd);
    }
    catch (error) {
        if (!paths.length)
            return [];
        return paths.map(path => ({ path, error: 'Execution directory is unavailable for artifact verification' }));
    }
    const results = [];
    let remaining = MAX_INLINE_BYTES;
    for (const path of paths) {
        try {
            const requested = resolve(root, path);
            if (!within(root, requested))
                throw new Error('Artifact is outside the execution directory');
            const actual = await realpath(requested);
            if (!within(root, actual))
                throw new Error('Artifact resolves outside the execution directory');
            const file = await open(actual, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
            try {
                const before = await file.stat({ bigint: true });
                if (!before.isFile() || before.size > BigInt(MAX_FILE_BYTES))
                    throw new Error('Artifact must be a regular file of at most 64 MiB');
                const keepBytes = before.size <= BigInt(remaining);
                const chunks = [];
                const hash = createHash('sha256');
                const buffer = Buffer.allocUnsafe(64 * 1024);
                let bytes = 0;
                for (;;) {
                    const { bytesRead } = await file.read(buffer, 0, buffer.length, bytes);
                    if (bytesRead === 0)
                        break;
                    bytes += bytesRead;
                    if (bytes > MAX_FILE_BYTES || BigInt(bytes) > before.size)
                        throw new Error('Artifact changed while being read');
                    const chunk = buffer.subarray(0, bytesRead);
                    hash.update(chunk);
                    if (keepBytes)
                        chunks.push(Buffer.from(chunk));
                }
                const after = await file.stat({ bigint: true });
                const finalPath = await realpath(requested);
                const atPath = await stat(finalPath, { bigint: true });
                if (actual !== finalPath || before.ino !== atPath.ino || before.dev !== atPath.dev || before.size !== after.size
                    || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs || BigInt(bytes) !== before.size) {
                    throw new Error('Artifact changed while being read');
                }
                const evidence = { path, bytes, sha256: hash.digest('hex') };
                if (keepBytes) {
                    evidence.base64 = Buffer.concat(chunks).toString('base64');
                    remaining -= bytes;
                }
                results.push(evidence);
            }
            finally {
                await file.close();
            }
        }
        catch (error) {
            // Raw filesystem diagnostics can expose unrelated absolute paths.
            const label = error instanceof Error && !('code' in error) ? error.message : 'Artifact could not be read';
            results.push({ path, error: label });
        }
    }
    return results;
}
