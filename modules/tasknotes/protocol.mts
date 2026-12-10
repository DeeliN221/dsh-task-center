/**
 * Frontmatter access for TaskNotes task notes.
 *
 * The bridge owns exactly five frontmatter keys (`dshCard`, `dshState`,
 * `dshSession`, `dshDevice`, `dshUpdated`) and may only read the user's `dsh`
 * checkbox. Every
 * other byte of the file — body, TaskNotes keys, comments, key order and the
 * CRLF line endings the Windows client writes — must survive a write, so this
 * module parses the leading block line by line instead of re-serializing YAML.
 *
 * @module tasknotes/protocol
 */
import {realpathSync} from 'node:fs';
import {sep} from 'node:path';

/** A scalar this module can read from or write to frontmatter. */
export type FrontmatterScalar = string | boolean;

/** One parsed frontmatter value: a scalar or the `tags` list. */
export type FrontmatterValue = FrontmatterScalar | string[];

/** The leading `---` block of one note. */
export interface NoteFrontmatter {
  /** True when the file opens with a `---` block. */
  hasFrontmatter: boolean;
  /** Top-level scalars and the `tags` list. */
  data: Record<string, FrontmatterValue>;
  /** Everything after the closing delimiter. */
  body: string;
  /** The file's own line ending. */
  eol: '\n' | '\r\n';
}

/** A parsed note, ready to be patched. */
export interface ParsedNote extends NoteFrontmatter {
  /** The full original text. */
  text: string;
}

const DELIMITER = /^---[ \t]*$/;
const KEY_LINE = /^([A-Za-z0-9_-]+)[ \t]*:[ \t]*(.*)$/;
// TaskNotes writes top-level lists unindented (`tags:` then `- task`), so a
// list item may start at column 0; nested maps below stay untouched.
const LIST_ITEM = /^[ \t]*-[ \t]+(.*)$/;
const BOM = '\uFEFF';

/** The line ending a document uses; CRLF wins when both appear. */
export function detectEol(text: string): '\n' | '\r\n' {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

/** One frontmatter line's value, with YAML's plain-literal rules for quotes. */
export function parseScalar(raw: string): FrontmatterScalar {
  const trimmed = raw.trim();
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) return trimmed.slice(1, -1);
  }
  return trimmed;
}

/** An inline YAML list such as `[task, dsh]`. */
export function parseInlineList(raw: string): string[] {
  const inner = raw.trim().replace(/^\[/, '').replace(/\]$/, '');
  return inner.split(',').map(item => String(parseScalar(item)).trim()).filter(item => item.length > 0);
}

/** The serialized form of one scalar: plain when safe, double-quoted otherwise. */
export function serializeValue(value: FrontmatterScalar): string {
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (/^[A-Za-z0-9_./+-]+$/.test(value)) return value;
  return JSON.stringify(value);
}

/** The string a value was read as, or an empty string. */
export function readText(data: Record<string, FrontmatterValue>, key: string): string {
  const value = data[key];
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return Array.isArray(value) ? value.join(',') : '';
}

/** The boolean a value was read as; only a real `true` counts. */
export function readBoolean(data: Record<string, FrontmatterValue>, key: string): boolean {
  const value = data[key];
  return value === true || value === 'true';
}

/** The list a value was read as. */
export function readList(data: Record<string, FrontmatterValue>, key: string): string[] {
  const value = data[key];
  if (Array.isArray(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) return [value];
  return [];
}

/**
 * Split one note into frontmatter and body without rewriting either.
 *
 * Only top-level scalars and the `tags` list are interpreted: nested structures
 * (reminders, recurrence) stay untouched in the raw text. A note without a
 * leading block reports `hasFrontmatter: false` and its whole text as the body,
 * so callers can refuse to write instead of inventing a block.
 * @param text - the note file, as UTF-8 text.
 * @returns the parsed block, the body and the file's line ending.
 */
export function parseNote(text: string): ParsedNote {
  const eol = detectEol(text);
  const lines = text.split(eol);
  const firstLine = (lines[0] ?? '').replace(BOM, '');
  if (!DELIMITER.test(firstLine.trimEnd())) return {hasFrontmatter: false, data: {}, body: text, eol, text};
  let close = -1;
  for (let index = 1; index < lines.length; index += 1) {
    if (DELIMITER.test((lines[index] ?? '').trimEnd())) { close = index; break; }
  }
  if (close < 0) return {hasFrontmatter: false, data: {}, body: text, eol, text};
  const data: Record<string, FrontmatterValue> = {};
  let pendingKey: string | undefined;
  for (let index = 1; index < close; index += 1) {
    const line = lines[index] ?? '';
    if (line.trim().length === 0) continue;
    const item = LIST_ITEM.exec(line);
    if (item !== null) {
      // A list item belongs to the key above it; nested maps (`- id: ...`,
      // `    type: ...`) are ignored because only scalars and lists matter.
      if (pendingKey === undefined) continue;
      const current = data[pendingKey];
      const list = Array.isArray(current) ? current : [];
      list.push(String(parseScalar(item[1] ?? '')).trim());
      data[pendingKey] = list;
      continue;
    }
    if (/^[ \t]/.test(line)) continue;
    const keyMatch = KEY_LINE.exec(line);
    if (keyMatch === null) continue;
    const key = keyMatch[1] ?? '';
    const rest = (keyMatch[2] ?? '').trim();
    pendingKey = undefined;
    if (rest.length === 0) {
      data[key] = '';
      pendingKey = key;
    } else if (rest.startsWith('[')) {
      data[key] = parseInlineList(rest);
    } else {
      data[key] = parseScalar(rest);
    }
  }
  return {hasFrontmatter: true, data, body: lines.slice(close + 1).join(eol), eol, text};
}

/** The frontmatter keys this bridge owns; nothing else is ever written. */
export const BRIDGE_KEYS = ['dshCard', 'dshState', 'dshSession', 'dshDevice', 'dshUpdated'] as const;

/** The user's hand-off checkbox. */
export const USER_KEY = 'dsh';

/**
 * Replace or append the given top-level keys, leaving every other byte alone.
 *
 * A missing line is inserted at the end of the block; an existing line is
 * replaced in place, so key order and comments stay as the user wrote them.
 * @param text - the note file.
 * @param patch - the keys to set.
 * @returns the new text and whether anything changed.
 * @throws when the file has no frontmatter block to patch.
 */
export function setKeys(text: string, patch: Record<string, FrontmatterScalar>): {text: string; changed: boolean} {
  const eol = detectEol(text);
  const lines = text.split(eol);
  const firstLine = (lines[0] ?? '').replace(BOM, '');
  if (!DELIMITER.test(firstLine.trimEnd())) throw new Error('note has no frontmatter');
  let close = -1;
  for (let index = 1; index < lines.length; index += 1) {
    if (DELIMITER.test((lines[index] ?? '').trimEnd())) { close = index; break; }
  }
  if (close < 0) throw new Error('note has no closing frontmatter delimiter');
  let changed = false;
  let insertAt = close;
  for (const [key, value] of Object.entries(patch)) {
    const rendered = `${key}: ${serializeValue(value)}`;
    const pattern = new RegExp(`^[ \\t]*${key}[ \\t]*:`);
    let found = -1;
    for (let index = 1; index < close; index += 1) {
      if (pattern.test(lines[index] ?? '')) { found = index; break; }
    }
    if (found >= 0) {
      if (lines[found] !== rendered) { lines[found] = rendered; changed = true; }
      continue;
    }
    lines.splice(insertAt, 0, rendered);
    insertAt += 1;
    close += 1;
    changed = true;
  }
  return {text: changed ? lines.join(eol) : text, changed};
}

/** Whether one resolved path is the root itself or below it. */
export function isPathInside(root: string, target: string): boolean {
  const canonicalRoot = realpathSync(root);
  const canonicalTarget = realpathSync(target);
  if (canonicalTarget === canonicalRoot) return true;
  return canonicalTarget.startsWith(canonicalRoot.endsWith(sep) ? canonicalRoot : canonicalRoot + sep);
}
