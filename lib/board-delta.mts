/**
 * Board deltas: the changed rows since a revision the client already has.
 *
 * A board change currently costs every open tab one full ~1 MB snapshot,
 * because the event stream can only say "revision moved" and the only read the
 * client has answers with the whole document. This module keeps a short,
 * revision-ordered log of what actually changed, so the same announcement can
 * be answered with the handful of rows that differ — and, when the log cannot
 * prove the answer, with an explicit `fallback` instead of a guess.
 *
 * The log is built by diffing consecutive snapshots the Host service already
 * produces for its own readers: no ledger internals are touched, and the
 * board stays the only authority over its document. A diff is only taken when
 * a snapshot is observed, so a client's delta is exactly "what changed between
 * the revision you have and the revision the Host currently serves".
 *
 * @module dsh-task-center/board-delta
 */
import {boardEtag} from './board-validator.mjs';

/**
 * The mirror fields a delta has to carry besides the rows.
 *
 * They are small, they are part of the same document, and a client that only
 * applies changed rows would otherwise keep a stale settings/indicator mirror:
 * the state response carries them on every read, so the delta path must too.
 */
export const DELTA_MIRROR_FIELDS = Object.freeze(['schemaVersion', 'sessionDefaultPermission', 'maxSubtaskDepth',
  'goalRunEnabled', 'cardDefaults', 'attachmentLimits', 'extensions', 'scheduler', 'power']);

/** One task row out of a board snapshot: plain JSON carrying at least its id. */
export type DeltaTask = {id: string} & Record<string, unknown>;

/** The mirror subset of a snapshot, carried beside the rows. */
export type DeltaMirror = Record<string, unknown>;

/** One recorded observation: the rows that differ from the revision before it. */
export interface DeltaEntry {
  /** The revision this entry moves a client away from. */
  from: number;
  /** The revision the document was observed at. */
  revision: number;
  /** The document's validator at that revision. */
  etag: string;
  /** Settings/indicator mirror at that revision. */
  mirror: DeltaMirror;
  /** Rows that appeared or changed since `from`. */
  changed: DeltaTask[];
  /** Ids that disappeared since `from`. */
  removed: string[];
}

/** The answer a client's revision earns when the retained history covers it. */
export interface DeltaAnswer {
  revision: number;
  etag: string | undefined;
  mirror: DeltaMirror;
  changed: DeltaTask[];
  removed: string[];
  /** The document's own row order, so an applied delta draws the same board. */
  order: string[];
  upToDate: boolean;
}

/** A bounded, revision-ordered change log for one board document. */
export interface BoardDeltaLog {
  observe(snapshot: unknown): DeltaEntry | undefined;
  since(revision: unknown): DeltaAnswer | undefined;
  readonly revision: number | undefined;
  readonly size: number;
}

/** The document fields the log reads out of an opaque snapshot. */
interface SnapshotFields {
  tasks?: unknown;
  revision?: unknown;
  scheduler?: {ledgerId?: unknown} | null;
}

/**
 * One task's wire bytes, used as the change detector.
 *
 * A task row is plain JSON, so its serialized form is exactly what a client
 * would receive; comparing it catches field-level edits that an id/updatedAt
 * check would miss without depending on any board-internal revision counter.
 * @param task - one task row from a snapshot.
 * @returns the row's canonical text.
 */
export function taskFingerprint(task: unknown): string {
  return JSON.stringify(task ?? null);
}

/** The mirror subset of a snapshot, or empty when the snapshot has none. */
export function deltaMirror(snapshot: unknown): DeltaMirror {
  if (snapshot === null || typeof snapshot !== 'object') return {};
  const document = snapshot as Record<string, unknown>;
  const mirror: DeltaMirror = {};
  for (const key of DELTA_MIRROR_FIELDS) if (document[key] !== undefined) mirror[key] = document[key];
  return mirror;
}

/**
 * A bounded, revision-ordered change log for one board document.
 *
 * Entries are contiguous by construction: every observed snapshot records the
 * revision it moved *from*, so {@link since} can tell "the history covers your
 * revision" apart from "your revision predates my history" and answer the
 * second case with a fallback instead of an incomplete delta.
 * @param options - `limit` caps retained entries (oldest dropped first).
 * @returns the log for one mount.
 */
export function createBoardDeltaLog({limit = 64}: {limit?: number} = {}): BoardDeltaLog {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new TypeError('limit must be a positive integer');
  const entries: DeltaEntry[] = [];
  let fingerprints = new Map<string, string>();
  let revision: number | undefined;
  let etag: string | undefined;
  let ledgerId: unknown;
  let primed = false;
  /** The document's own row order at the observation it describes. */
  let order: string[] = [];

  /**
   * Observe the document the Host currently serves.
   *
   * Returns the recorded entry when anything moved, and `undefined` when the
   * observed snapshot is byte-identical to the previous one — the event stream
   * uses that to stay silent instead of pushing another "something happened".
   * @param snapshot - a board snapshot (the Host service's own document).
   * @returns the new entry, if any.
   */
  function observe(snapshot: unknown): DeltaEntry | undefined {
    if (snapshot === null || typeof snapshot !== 'object') return undefined;
    const document = snapshot as SnapshotFields;
    const tasks = Array.isArray(document.tasks) ? document.tasks : [];
    const next = new Map<string, string>();
    const changed: DeltaTask[] = [];
    for (const raw of tasks) {
      const candidate = raw as {id?: unknown} | null | undefined;
      const id = typeof candidate?.id === 'string' ? candidate.id : '';
      if (id === '') continue;
      // The id was just verified, so the row is a task row by that field.
      const task = raw as DeltaTask;
      const print = taskFingerprint(task);
      next.set(id, print);
      if (fingerprints.get(id) !== print) changed.push(task);
    }
    // A delta has to reproduce the document's row order, not just its rows:
    // a client that appends new cards would otherwise draw a different board
    // than a full snapshot of the same revision would.
    const nextOrder = [...next.keys()];
    const orderChanged = JSON.stringify(nextOrder) !== JSON.stringify(order);
    const removed: string[] = [];
    for (const id of fingerprints.keys()) if (!next.has(id)) removed.push(id);
    const nextRevision = document.revision;
    if (typeof nextRevision !== 'number' || !Number.isSafeInteger(nextRevision) || nextRevision < 0) return undefined;
    const nextEtag = boardEtag(snapshot);
    const nextLedgerId = document.scheduler?.ledgerId;
    const moved = !primed || nextEtag !== etag || orderChanged || changed.length > 0 || removed.length > 0;
    if (!moved) return undefined;
    // A rollback or different ledger starts a new history. Reusing an old
    // revision across ledgers cannot establish what the browser already holds.
    if (primed && revision !== undefined && (nextRevision < revision || nextLedgerId !== ledgerId)) {
      entries.length = 0;
      primed = false;
    }
    fingerprints = next;
    order = nextOrder;
    const entry: DeltaEntry = {from: primed && revision !== undefined ? revision : nextRevision, revision: nextRevision,
      etag: nextEtag, mirror: deltaMirror(snapshot), changed, removed};
    etag = nextEtag;
    ledgerId = nextLedgerId;
    revision = nextRevision;
    primed = true;
    entries.push(entry);
    while (entries.length > limit) entries.shift();
    return entry;
  }

  /**
   * The delta that carries a client from `since` to the current document.
   *
   * `undefined` means "cannot answer honestly": the client's revision predates
   * the retained history, is newer than the Host (a rolled-back ledger), or is
   * not a revision at all. Callers must then fall back to a full snapshot
   * rather than showing a document the Host never confirmed.
   * @param since - the revision the client says it has.
   * @returns `{revision, etag, mirror, changed, removed}`, or undefined.
   */
  function since(since: unknown): DeltaAnswer | undefined {
    const from = typeof since === 'number' ? since : Number(since);
    if (!Number.isSafeInteger(from) || from < 0 || !primed || revision === undefined) return undefined;
    if (from > revision) return undefined;
    const current = entries.at(-1);
    if (current === undefined) return undefined;
    if (from === revision) return {revision, etag: current.etag, mirror: current.mirror, changed: [], removed: [], order, upToDate: true};
    const covered = entries.filter(entry => entry.revision > from);
    const oldest: DeltaEntry | undefined = covered[0];
    if (oldest === undefined || oldest.from !== from) return undefined;
    // Entries are contiguous, so the union of everything after `from` (the
    // first covering entry included) is exactly what the client is missing.
    const rows = new Map<string, DeltaTask>();
    const removed = new Set<string>();
    for (const entry of covered) {
      for (const task of entry.changed) {
        rows.set(task.id, task);
        removed.delete(task.id);
      }
      for (const id of entry.removed) {
        rows.delete(id);
        removed.add(id);
      }
    }
    const latest = current;
    return {revision: latest.revision, etag: latest.etag, mirror: latest.mirror, order,
      changed: [...rows.values()], removed: [...removed], upToDate: false};
  }

  return {
    observe,
    since,
    get revision() {return revision},
    get size() {return entries.length},
  };
}
