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
import {mkdir, readFile, rename, writeFile} from 'node:fs/promises';
import {dirname, join} from 'node:path';

/** One note → card binding. */
export interface LinkEntry {
  /** The board card id. */
  cardId: string;
  /** Vault-relative note path. */
  path: string;
  /** Note bytes when the link was last written. */
  sha256: string;
  /** ISO timestamp of the import. */
  importedAt: string;
  /** Last board state written back. */
  lastState?: string;
  /** ISO timestamp of the last write-back. */
  lastWriteAt?: string;
}

/** The on-disk document. */
export interface LinksDocument {
  version: 1;
  notes: Record<string, LinkEntry>;
}

/** The mapping store used by the bridge and the tools. */
export interface Links {
  /** The mapping file. */
  file: string;
  /** One entry by note key. */
  get(key: string): LinkEntry | undefined;
  /** All entries. */
  all(): Array<[string, LinkEntry]>;
  /** Persist one entry. */
  set(key: string, entry: LinkEntry): Promise<void>;
  /** Drop one entry. */
  remove(key: string): Promise<void>;
  /** A non-fatal problem found while loading (corrupt file, unwritable path). */
  warning(): string | undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function readEntry(value: unknown): LinkEntry | undefined {
  if (!isRecord(value)) return undefined;
  const cardId = asText(value.cardId);
  const path = asText(value.path);
  if (cardId.length === 0 || path.length === 0) return undefined;
  const entry: LinkEntry = {cardId, path, sha256: asText(value.sha256), importedAt: asText(value.importedAt)};
  const lastState = asText(value.lastState);
  const lastWriteAt = asText(value.lastWriteAt);
  if (lastState.length > 0) entry.lastState = lastState;
  if (lastWriteAt.length > 0) entry.lastWriteAt = lastWriteAt;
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
export async function openLinks(file: string, log?: (message: string) => void): Promise<Links> {
  let entries = new Map<string, LinkEntry>();
  let warning: string | undefined;
  try {
    const text = await readFile(file, 'utf8');
    const parsed: unknown = JSON.parse(text);
    if (isRecord(parsed) && isRecord(parsed.notes)) {
      for (const [key, value] of Object.entries(parsed.notes)) {
        const entry = readEntry(value);
        if (entry !== undefined) entries.set(key, entry);
      }
    }
  } catch (error) {
    const code = (error as {code?: unknown}).code;
    if (code !== 'ENOENT') {
      const backup = `${file}.corrupt-${Date.now()}`;
      warning = `links file unreadable (${String(code ?? (error as {message?: unknown}).message)}); moved to ${backup}`;
      try { await rename(file, backup); } catch { /* keep the warning; the mapping restarts empty */ }
      log?.(warning);
    }
    entries = new Map();
  }
  let queue: Promise<void> = Promise.resolve();
  const flush = (): Promise<void> => {
    queue = queue.then(async () => {
      const document: LinksDocument = {version: 1, notes: Object.fromEntries([...entries].sort(([a], [b]) => a.localeCompare(b, 'en')))};
      await mkdir(dirname(file), {recursive: true});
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
    remove: async key => { entries.delete(key); await flush(); },
    warning: () => warning,
  };
}
