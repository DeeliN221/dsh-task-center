/**
 * `links.json`: the Host-side authority for "which card belongs to which note".
 *
 * The note's own `dshCard` key is a convenience for the user; this file is what
 * the bridge trusts, so a TaskNotes edit that drops unknown frontmatter keys
 * cannot break the mapping. Writes are atomic (temporary file + rename) and
 * serialized, and a corrupt file is moved aside instead of crashing the plugin.
 *
 * @module tasknotes/links
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function asText(value) {
    return typeof value === 'string' ? value : '';
}
function readEntry(value) {
    if (!isRecord(value))
        return undefined;
    const cardId = asText(value.cardId);
    const path = asText(value.path);
    if (cardId.length === 0 || path.length === 0)
        return undefined;
    const entry = { cardId, path, sha256: asText(value.sha256), importedAt: asText(value.importedAt) };
    const lastState = asText(value.lastState);
    const lastWriteAt = asText(value.lastWriteAt);
    if (lastState.length > 0)
        entry.lastState = lastState;
    if (lastWriteAt.length > 0)
        entry.lastWriteAt = lastWriteAt;
    return entry;
}
/**
 * Open (or create) the mapping file.
 *
 * A missing file is an empty mapping. A corrupt one is renamed next to itself
 * and reported through {@link Links.warning} rather than failing the plugin:
 * the board keeps running and the next import rebuilds the mapping.
 * @param file - absolute path of `links.json`.
 * @param log - optional warning sink.
 */
export async function openLinks(file, log) {
    let entries = new Map();
    let warning;
    try {
        const text = await readFile(file, 'utf8');
        const parsed = JSON.parse(text);
        if (isRecord(parsed) && isRecord(parsed.notes)) {
            for (const [key, value] of Object.entries(parsed.notes)) {
                const entry = readEntry(value);
                if (entry !== undefined)
                    entries.set(key, entry);
            }
        }
    }
    catch (error) {
        const code = error.code;
        if (code !== 'ENOENT') {
            const backup = `${file}.corrupt-${Date.now()}`;
            warning = `links file unreadable (${String(code ?? error.message)}); moved to ${backup}`;
            try {
                await rename(file, backup);
            }
            catch { /* keep the warning; the mapping restarts empty */ }
            log?.(warning);
        }
        entries = new Map();
    }
    let queue = Promise.resolve();
    const flush = () => {
        queue = queue.then(async () => {
            const document = { version: 1, notes: Object.fromEntries([...entries].sort(([a], [b]) => a.localeCompare(b, 'en'))) };
            await mkdir(dirname(file), { recursive: true });
            const temporary = join(dirname(file), `.links-${process.pid}-${Date.now()}.tmp`);
            await writeFile(temporary, `${JSON.stringify(document, null, 2)}\n`, 'utf8');
            await rename(temporary, file);
        });
        return queue;
    };
    return {
        file,
        get: key => entries.get(key),
        all: () => [...entries],
        set: async (key, entry) => { entries.set(key, entry); await flush(); },
        remove: async (key) => { entries.delete(key); await flush(); },
        warning: () => warning,
    };
}
