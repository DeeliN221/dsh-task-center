/**
 * Strong validators for the board state document, and the conditional-GET
 * rules they imply.
 *
 * The board state body is one ~1 MB document that three surfaces serialize
 * (`/api/task-board/state`, the supervisor panel and this plugin's delta
 * routes). A poll therefore has to be able to answer "your copy is current"
 * without writing the body at all, which needs a validator that
 *
 *   - changes whenever the body changes,
 *   - is cheap to derive (no second serialization of the tasks), and
 *   - is derivable in more than one place, so the state route, the event
 *     stream and the delta answer all name the same revision of the document.
 *
 * The derivation is the content of everything the wire document carries
 * *except* the task array: the ledger revision already changes on every task
 * mutation, so the two together cover the whole document. `schemaVersion` is
 * a build constant and is included only to keep validators from colliding
 * across a schema bump.
 *
 * @module dsh-task-center/board-validator
 */
import {createHash} from 'node:crypto';

/**
 * The top-level fields, other than `tasks`, that the state document carries.
 *
 * Listed explicitly (and in a fixed order) so the validator input is stable
 * across Node versions and object literals: a JSON dump of the whole snapshot
 * would put `tasks` in it and cost the 1 MB serialization this module exists
 * to avoid.
 */
const MIRROR_FIELDS = Object.freeze(['schemaVersion', 'revision', 'scheduler', 'power',
  'sessionDefaultPermission', 'maxSubtaskDepth', 'goalRunEnabled', 'cardDefaults',
  'attachmentLimits', 'extensions']);

/**
 * The bytes a validator is derived from, as one stable JSON string.
 *
 * Only the mirror fields are read; a task-list change reaches the validator
 * through `revision`, which the ledger bumps on every mutation that re-writes
 * a card. A snapshot is accepted as-is, so an absent field and a present
 * `undefined` produce the same string.
 * @param snapshot - the board snapshot (or any object carrying the same fields).
 * @returns the canonical validator input.
 */
export function validatorInput(snapshot: unknown): string {
  if (snapshot === null || typeof snapshot !== 'object') throw new TypeError('board snapshot must be an object');
  const document = snapshot as Record<string, unknown>;
  return JSON.stringify(MIRROR_FIELDS.map(key => document[key] === undefined ? null : document[key]));
}

/**
 * A strong ETag for one board state document.
 *
 * Strong (unquoted ETag comparison is by exact bytes, never weak) and opaque:
 * callers treat the whole quoted string as the value to echo back.
 * @param snapshot - the board snapshot the state response would serialize.
 * @returns the quoted ETag, for example `"a1b2…"`.
 */
export function boardEtag(snapshot: unknown): string {
  const digest = createHash('sha256').update(validatorInput(snapshot)).digest('base64url');
  return `"${digest.slice(0, 27)}"`;
}

/**
 * Split an `If-None-Match` header into its tags.
 *
 * The header is a comma-separated list whose members may be `*`, a quoted
 * strong tag, or a quoted weak tag (`W/"…"`). Empty members are dropped so a
 * trailing comma cannot match an empty validator.
 * @param header - the raw header value.
 * @returns the trimmed members.
 */
export function ifNoneMatchList(header: unknown): string[] {
  if (typeof header !== 'string') return [];
  return header.split(',').map(value => value.trim()).filter(value => value !== '');
}

/** Whether an ETag is the weak form the header may carry. */
const weak = (tag: string): string => tag.startsWith('W/') ? tag.slice(2) : tag;

/**
 * Whether an `If-None-Match` header matches the current validator.
 *
 * `If-None-Match` uses the weak comparison function (RFC 9110 §13.1.2): two
 * tags match when their opaque parts are equal, regardless of the `W/`
 * prefix. A `*` matches any existing representation, which is what a client
 * caches-lost revalidation sends.
 * @param header - the raw `If-None-Match` value, or undefined.
 * @param etag - the current strong validator.
 * @returns true when the request must be answered `304 Not Modified`.
 */
export function ifNoneMatchMatches(header: unknown, etag: string | undefined): boolean {
  if (typeof etag !== 'string' || etag === '') return false;
  const target = weak(etag);
  return ifNoneMatchList(header).some(tag => tag === '*' || weak(tag) === target);
}

/**
 * What a conditional-GET rule reads off a request: the node request in
 * production, a hand-built twin in a test.
 */
export interface ConditionalRequest {
  method?: string;
  headers?: Record<string, string | string[] | undefined>;
}

/**
 * Whether a request is a conditional GET for the given validator.
 *
 * GET and HEAD are the only methods whose conditional form the board state
 * route answers with `304`; anything else is a write-shaped request and keeps
 * its ordinary response.
 * @param req - the node request (only `method` and `headers` are read).
 * @param etag - the current strong validator.
 * @returns true when the route may answer `304` with no body.
 */
export function isConditionalMiss(req: ConditionalRequest | null | undefined, etag: string | undefined): boolean {
  const method = typeof req?.method === 'string' ? req.method.toUpperCase() : 'GET';
  if (method !== 'GET' && method !== 'HEAD') return false;
  return ifNoneMatchMatches(req?.headers?.['if-none-match'], etag);
}
