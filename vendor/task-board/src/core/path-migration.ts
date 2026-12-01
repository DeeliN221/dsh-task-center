/**
 * Audited in-place migration of the three legacy absolute path prefixes.
 *
 * The board freezes a card's title/description/prompt once its first execution
 * starts, and that freeze is the record of what actually ran. A path migration
 * is the one exception an operator must be able to perform after the freeze:
 * the three workspace roots moved, so already-executed cards would keep
 * pointing at directories that no longer exist. This module is the narrow,
 * audited door for exactly that repair:
 *
 * - only `prompt`, `description` and `tags` are touched;
 * - only the three literal legacy prefixes below are rewritten, matched at a
 *   path boundary (`my-state/` and `stateful` are never rewritten);
 * - executions, owner/initiator, permission, schedule, workspace, model and
 *   every other field are copied byte-for-byte;
 * - the caller supplies the revision it previewed and, optionally, per-field
 *   content digests, so a concurrent edit cannot be silently overwritten;
 * - the pure functions here never persist anything; the ledger commits the
 *   whole document atomically and appends a field-level audit receipt.
 *
 * @module dsh-task-board/core/path-migration
 */
import { createHash } from 'node:crypto'
import { hasOpenExecution, type TaskRecord, type TaskTag } from './tasks.ts'

/**
 * The three legacy absolute directory roots and their canonical replacements.
 *
 * The roots are stored WITHOUT a trailing slash: the matcher accepts both the
 * bare directory reference (`"…/workspace/state"`, a line end, a markdown
 * link target, a quoting parenthesis) and any child path (`…/state/a.json`).
 * A following path-segment character (letter, digit, `_`, `.`, `-`) refuses
 * the match, so `stateful/`, `state.json` and `state-backup` are untouched.
 */
export const LEGACY_PATH_MIGRATIONS = [
  { from: '/home/xbugs/dsh/zzl/workspace/state', to: '/home/xbugs/dsh/zzl/workspace/var/state' },
  { from: '/home/xbugs/dsh/zzl/workspace/scheduled', to: '/home/xbugs/dsh/zzl/workspace/var/scheduled' },
  { from: '/home/xbugs/dsh/zzl/workspace/advisors', to: '/home/xbugs/dsh/zzl/workspace/config/advisors' },
] as const

/** The only card fields this migration may rewrite. */
export const LEGACY_MIGRATION_FIELDS = ['prompt', 'description', 'tags'] as const
export type LegacyMigrationField = (typeof LEGACY_MIGRATION_FIELDS)[number]

/** Hard bound on one request, so a single action cannot rewrite the whole board by accident. */
export const LEGACY_MIGRATION_TASK_LIMIT = 500

/** One literal prefix replacement and how many times it occurred. */
export interface PrefixReplacement {
  from: string
  to: string
  count: number
}

/** Field-level before/after evidence; never carries the field body itself. */
export interface FieldMigration {
  field: LegacyMigrationField
  replacements: PrefixReplacement[]
  beforeSha256: string
  afterSha256: string
  beforeBytes: number
  afterBytes: number
}

/** One card's proposed (or applied) field changes. */
export interface TaskMigrationEntry {
  taskId: string
  fields: FieldMigration[]
}

/** Why a requested card was left alone. */
export interface SkippedTask {
  taskId: string
  reason: 'missing' | 'archived' | 'open-execution' | 'running' | 'no-legacy-paths'
}

/** The complete proposal: what would change, what is skipped, and the totals. */
export interface PathMigrationPlan {
  entries: TaskMigrationEntry[]
  skipped: SkippedTask[]
  summary: {
    selected: number
    changed: number
    skipped: number
    fields: Record<LegacyMigrationField, number>
    replacements: number
  }
}

/** Per-field content digest map a caller may pin against its preview. */
export type LegacyPathExpected = Record<string, Partial<Record<LegacyMigrationField, string>>>

/**
 * Receipt lifecycle.
 *
 * The receipt file and the ledger are two files, so no whole-operation
 * atomicity is claimed. Instead every receipt carries a durable status:
 * `pending` is written BEFORE the ledger mutates, then finalized to
 * `committed` or `failed`; a `no-op` never touches the ledger. A crash or a
 * failed finalize leaves `pending`, which the boot/reconcile pass resolves
 * against the ledger revision — `revisionAfter <= revision` means the ledger
 * won, otherwise the migration never landed.
 */
export type PathMigrationAuditStatus = 'pending' | 'committed' | 'failed' | 'no-op' | 'unverifiable'

/** One durable audit receipt. */
export interface PathMigrationAudit {
  auditId: string
  appliedAt: number
  requestId: string
  initiator?: string
  expectedRevision: number
  revisionBefore: number
  revisionAfter: number
  status: PathMigrationAuditStatus
  /** Why a no-op did nothing. */
  reason?: 'no-legacy-paths'
  /** Human-readable failure for a `failed` receipt. */
  failure?: string
  /** When a pending receipt was resolved by the reconcile pass. */
  resolvedAt?: number
  /** Why a retained projection can no longer be matched to a retained marker. */
  note?: string
  summary: PathMigrationPlan['summary']
  tasks: TaskMigrationEntry[]
  skipped: SkippedTask[]
}

/** Whether a digest is a lowercase SHA-256 hex string. */
export function isSha256Digest(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}

/** SHA-256 of one field's serialized value. */
export function digestFieldValue(field: LegacyMigrationField, value: unknown): string {
  const text = field === 'tags' ? JSON.stringify(value ?? []) : String(value ?? '')
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/** Byte length of one field's serialized value. */
export function fieldByteLength(field: LegacyMigrationField, value: unknown): number {
  const text = field === 'tags' ? JSON.stringify(value ?? []) : String(value ?? '')
  return Buffer.byteLength(text, 'utf8')
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Replace one legacy directory root at a path-segment boundary.
 *
 * Two sides are enforced:
 * - the character BEFORE the root must not be a path-segment character, so a
 *   longer path that merely ends with the same text is not rewritten;
 * - the character AFTER the root must be a directory separator, the end of the
 *   string, or a terminator that cannot extend a segment name (quote, space,
 *   `)`, `]`, backtick, CJK punctuation, newline, …). A letter/digit/`_`/`.`/`-`
 *   refuses the match, which is what keeps `stateful/`, `state.json` and
 *   `state-backup` intact while a bare `…/workspace/state` at a line end or in
 *   quotes is still repaired.
 *
 * The separator itself is not consumed, so a child path keeps its slash.
 */
function replacePrefix(text: string, from: string, to: string): { text: string; count: number } {
  const pattern = new RegExp(`(?<![A-Za-z0-9_.-])${escapeRegExp(from)}(?=/|$|[^A-Za-z0-9_.-])`, 'g')
  let count = 0
  const next = text.replace(pattern, () => {
    count += 1
    return to
  })
  return { text: next, count }
}

/** Apply all three legacy prefixes to one text value. */
export function migrateLegacyPathText(text: string): { text: string; replacements: PrefixReplacement[] } {
  let next = text
  const replacements: PrefixReplacement[] = []
  for (const migration of LEGACY_PATH_MIGRATIONS) {
    const replaced = replacePrefix(next, migration.from, migration.to)
    if (replaced.count > 0) replacements.push({ ...migration, count: replaced.count })
    next = replaced.text
  }
  return { text: next, replacements }
}

/** Migrate the display name and prompt line of one tag list. */
export function migrateLegacyPathTags(tags: readonly TaskTag[]): { tags: TaskTag[]; replacements: PrefixReplacement[] } {
  const totals = new Map<string, PrefixReplacement>()
  const next = tags.map(tag => {
    const row: TaskTag = { ...tag }
    const name = migrateLegacyPathText(tag.name)
    row.name = name.text
    for (const replacement of name.replacements) {
      const key = replacement.from
      const prior = totals.get(key)
      totals.set(key, prior === undefined ? replacement : { ...prior, count: prior.count + replacement.count })
    }
    if (tag.promptPrefix !== undefined) {
      const prefix = migrateLegacyPathText(tag.promptPrefix)
      if (prefix.text !== '') row.promptPrefix = prefix.text
      else delete row.promptPrefix
      for (const replacement of prefix.replacements) {
        const key = replacement.from
        const prior = totals.get(key)
        totals.set(key, prior === undefined ? replacement : { ...prior, count: prior.count + replacement.count })
      }
    }
    return row
  })
  return { tags: next, replacements: [...totals.values()] }
}

/** The field value a plan would write for one task and field. */
function migratedValue(task: TaskRecord, field: LegacyMigrationField): { value: unknown; replacements: PrefixReplacement[] } {
  if (field === 'tags') {
    const migrated = migrateLegacyPathTags(task.tags ?? [])
    // The plan digests/bytes must describe the value `apply` actually writes.
    return { value: migrated.tags, replacements: migrated.replacements }
  }
  const raw = field === 'prompt' ? task.prompt : task.description
  const migrated = migrateLegacyPathText(raw)
  return { value: migrated.text, replacements: migrated.replacements }
}

/** Eligibility gate shared by preview and apply: never touch a live or archived card. */
export function migrationSkipReason(task: TaskRecord | undefined): SkippedTask['reason'] | undefined {
  if (task === undefined) return 'missing'
  if (task.archivedAt !== undefined) return 'archived'
  if (hasOpenExecution(task)) return 'open-execution'
  if (task.status === 'running') return 'running'
  return undefined
}

/**
 * Compute the migration plan for a set of cards.
 *
 * @param tasks - current ledger tasks.
 * @param options - selected card ids (default: every card) and pinned digests.
 * @returns entries, skipped cards and totals. Throws a `stale-content:` error
 *   when a pinned digest no longer matches; callers refuse the whole action.
 */
export function planLegacyPathMigration(
  tasks: readonly TaskRecord[],
  options: { taskIds?: readonly string[]; expected?: LegacyPathExpected } = {},
): PathMigrationPlan {
  const selected = [...new Set(options.taskIds === undefined ? tasks.map(task => task.id) : options.taskIds)]
  if (selected.length > LEGACY_MIGRATION_TASK_LIMIT) throw new Error('too-many-tasks')
  const byId = new Map(tasks.map(task => [task.id, task]))
  const entries: TaskMigrationEntry[] = []
  const skipped: SkippedTask[] = []
  const fields: Record<LegacyMigrationField, number> = { prompt: 0, description: 0, tags: 0 }
  let replacements = 0

  for (const taskId of selected) {
    const task = byId.get(taskId)
    if (task === undefined) {
      skipped.push({ taskId, reason: 'missing' })
      continue
    }
    const reason = migrationSkipReason(task)
    if (reason !== undefined) {
      skipped.push({ taskId, reason })
      continue
    }
    const pinned = options.expected?.[taskId]
    const changes: FieldMigration[] = []
    for (const field of LEGACY_MIGRATION_FIELDS) {
      const current = field === 'tags' ? task.tags : field === 'prompt' ? task.prompt : task.description
      const beforeSha256 = digestFieldValue(field, current)
      if (pinned?.[field] !== undefined && pinned[field] !== beforeSha256) {
        throw new Error(`stale-content: task ${taskId} field ${field} changed since preview`)
      }
      const migrated = migratedValue(task, field)
      if (migrated.replacements.length === 0) continue
      changes.push({
        field,
        replacements: migrated.replacements,
        beforeSha256,
        afterSha256: digestFieldValue(field, migrated.value),
        beforeBytes: fieldByteLength(field, current),
        afterBytes: fieldByteLength(field, migrated.value),
      })
      fields[field] += 1
      replacements += migrated.replacements.reduce((total, replacement) => total + replacement.count, 0)
    }
    if (changes.length === 0) skipped.push({ taskId, reason: 'no-legacy-paths' })
    else entries.push({ taskId, fields: changes })
  }

  return {
    entries,
    skipped,
    summary: { selected: selected.length, changed: entries.length, skipped: skipped.length, fields, replacements },
  }
}

/**
 * Apply a plan to the ledger tasks. Pure: returns a new array and leaves every
 * unselected card (and every field outside the plan) byte-identical.
 */
export function applyLegacyPathMigration(tasks: readonly TaskRecord[], plan: PathMigrationPlan): TaskRecord[] {
  const byPlan = new Map(plan.entries.map(entry => [entry.taskId, new Set(entry.fields.map(field => field.field))]))
  return tasks.map(task => {
    const fields = byPlan.get(task.id)
    if (fields === undefined) return task
    const next: TaskRecord = { ...task }
    if (fields.has('prompt')) {
      const migrated = migrateLegacyPathText(task.prompt)
      if (migrated.replacements.length > 0) next.prompt = migrated.text
    }
    if (fields.has('description')) {
      const migrated = migrateLegacyPathText(task.description)
      if (migrated.replacements.length > 0) next.description = migrated.text
    }
    if (fields.has('tags')) {
      const migrated = migrateLegacyPathTags(task.tags ?? [])
      if (migrated.replacements.length > 0) next.tags = migrated.tags
    }
    return next
  })
}

/**
 * Build the audit receipt for a plan. The receipt carries digests, byte
 * lengths and replacement counts only: the card bodies themselves (which may
 * contain personal content) never reach the audit log.
 */
export function legacyPathAudit(
  plan: PathMigrationPlan,
  meta: {
    auditId: string
    appliedAt: number
    requestId: string
    initiator?: string
    expectedRevision: number
    revisionBefore: number
    revisionAfter: number
    status: PathMigrationAuditStatus
    reason?: PathMigrationAudit['reason']
    failure?: string
    resolvedAt?: number
    note?: string
  },
): PathMigrationAudit {
  return {
    auditId: meta.auditId,
    appliedAt: meta.appliedAt,
    requestId: meta.requestId,
    ...(meta.initiator === undefined || meta.initiator === '' ? {} : { initiator: meta.initiator }),
    expectedRevision: meta.expectedRevision,
    revisionBefore: meta.revisionBefore,
    revisionAfter: meta.revisionAfter,
    status: meta.status,
    ...(meta.reason === undefined ? {} : { reason: meta.reason }),
    ...(meta.failure === undefined ? {} : { failure: meta.failure }),
    ...(meta.resolvedAt === undefined ? {} : { resolvedAt: meta.resolvedAt }),
    ...(meta.note === undefined ? {} : { note: meta.note }),
    summary: plan.summary,
    tasks: plan.entries,
    skipped: plan.skipped,
  }
}

/** Bound on the authoritative migration-commit records kept in the ledger. */
export const MIGRATION_COMMIT_LIMIT = 20

const AUDIT_STATUSES: readonly PathMigrationAuditStatus[] = ['pending', 'committed', 'failed', 'no-op', 'unverifiable']

/**
 * Whether a persisted receipt has the shape this build can trust. Used when
 * loading the authoritative ledger-side copy; unknown/malformed records are
 * dropped rather than trusted, and no card body ever appears here.
 */
export function isPathMigrationAudit(value: unknown): value is PathMigrationAudit {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const row = value as Record<string, unknown>
  if (typeof row.auditId !== 'string' || row.auditId === '' || row.auditId.length > 128) return false
  if (typeof row.appliedAt !== 'number' || !Number.isFinite(row.appliedAt)) return false
  if (typeof row.requestId !== 'string' || row.requestId === '') return false
  if (typeof row.expectedRevision !== 'number' || !Number.isInteger(row.expectedRevision)) return false
  if (typeof row.revisionBefore !== 'number' || !Number.isInteger(row.revisionBefore)) return false
  if (typeof row.revisionAfter !== 'number' || !Number.isInteger(row.revisionAfter)) return false
  if (!AUDIT_STATUSES.includes(row.status as PathMigrationAuditStatus)) return false
  const summary = row.summary as Record<string, unknown> | undefined
  if (typeof summary !== 'object' || summary === null) return false
  if (typeof summary.selected !== 'number' || typeof summary.changed !== 'number' || typeof summary.skipped !== 'number' || typeof summary.replacements !== 'number') return false
  const fields = summary.fields as Record<string, unknown> | undefined
  if (typeof fields !== 'object' || fields === null) return false
  if (typeof fields.prompt !== 'number' || typeof fields.description !== 'number' || typeof fields.tags !== 'number') return false
  if (!Array.isArray(row.tasks) || !Array.isArray(row.skipped)) return false
  for (const task of row.tasks) {
    if (typeof task !== 'object' || task === null) return false
    const entry = task as Record<string, unknown>
    if (typeof entry.taskId !== 'string' || !Array.isArray(entry.fields)) return false
    for (const field of entry.fields) {
      if (typeof field !== 'object' || field === null) return false
      const change = field as Record<string, unknown>
      if (change.field !== 'prompt' && change.field !== 'description' && change.field !== 'tags') return false
      if (typeof change.beforeSha256 !== 'string' || typeof change.afterSha256 !== 'string') return false
      if (typeof change.beforeBytes !== 'number' || typeof change.afterBytes !== 'number') return false
      if (!Array.isArray(change.replacements)) return false
    }
  }
  return true
}

/**
 * Whether a durable intent receipt describes exactly the commit the ledger
 * persisted: same audit id and, for every changed field, the same after-hash.
 * This is the recovery predicate — revision numbers are NEVER proof by
 * themselves, because an unrelated later commit can raise the revision.
 */
export function migrationCommitMatches(intent: PathMigrationAudit, committed: PathMigrationAudit): boolean {
  if (intent.auditId !== committed.auditId) return false
  if (intent.tasks.length !== committed.tasks.length) return false
  for (const task of intent.tasks) {
    const other = committed.tasks.find(candidate => candidate.taskId === task.taskId)
    if (other === undefined || other.fields.length !== task.fields.length) return false
    for (const field of task.fields) {
      const match = other.fields.find(candidate => candidate.field === field.field)
      if (match === undefined || match.afterSha256 !== field.afterSha256) return false
    }
  }
  return true
}
