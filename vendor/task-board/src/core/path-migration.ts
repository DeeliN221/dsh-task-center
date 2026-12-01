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

/** The three legacy absolute prefixes and their canonical replacements. */
export const LEGACY_PATH_MIGRATIONS = [
  { from: '/home/xbugs/dsh/zzl/workspace/state/', to: '/home/xbugs/dsh/zzl/workspace/var/state/' },
  { from: '/home/xbugs/dsh/zzl/workspace/scheduled/', to: '/home/xbugs/dsh/zzl/workspace/var/scheduled/' },
  { from: '/home/xbugs/dsh/zzl/workspace/advisors/', to: '/home/xbugs/dsh/zzl/workspace/config/advisors/' },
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

/** The audit receipt appended after a successful (or no-op) migration. */
export interface PathMigrationAudit {
  auditId: string
  appliedAt: number
  requestId: string
  initiator?: string
  expectedRevision: number
  revisionBefore: number
  revisionAfter: number
  applied: boolean
  reason?: 'no-legacy-paths'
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
 * Replace one legacy prefix at a path boundary.
 *
 * The prefix itself starts with `/home/…`; the lookbehind only refuses a match
 * whose preceding character is still part of a path segment name, so
 * `not/home/x/workspace/state/` is not rewritten while a quoted, line-leading,
 * markdown-link or `file:///` occurrence is. The trailing slash in every
 * prefix is what makes `stateful/` and `my-state/` non-matches; no separate
 * word-boundary check can weaken that.
 */
function replacePrefix(text: string, from: string, to: string): { text: string; count: number } {
  const pattern = new RegExp(`(?<![A-Za-z0-9_.-])${escapeRegExp(from)}`, 'g')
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
  if (field === 'tags') return migrateLegacyPathTags(task.tags ?? [])
  const raw = field === 'prompt' ? task.prompt : task.description
  return migrateLegacyPathText(raw)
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
    applied: boolean
    reason?: PathMigrationAudit['reason']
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
    applied: meta.applied,
    ...(meta.reason === undefined ? {} : { reason: meta.reason }),
    summary: plan.summary,
    tasks: plan.entries,
    skipped: plan.skipped,
  }
}
