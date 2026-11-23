import type { TaskBoardSnapshot } from '../protocol.ts'
import type { TaskRecord } from './tasks.ts'

/** LOCAL PATCH (MERGE-SPEC §本地补丁): conditional reads never masquerade as snapshots. */
export const HOST_NOT_MODIFIED: unique symbol = Symbol('task-board-not-modified')
export type TaskBoardStateRead = TaskBoardSnapshot | typeof HOST_NOT_MODIFIED

/** Wire input stays unknown until the controller has checked the delta. */
export interface TaskBoardDelta {
  revision: number
  etag: string
  mirror: Omit<TaskBoardSnapshot, 'revision' | 'tasks'>
  changed: TaskRecord[]
  removed: string[]
  order: string[]
}

export interface TaskBoardAnnouncement {
  revision: number
  etag?: string
  scheduler?: TaskBoardSnapshot['scheduler']
  power?: TaskBoardSnapshot['power']
}

/** Reject partial, ambiguous or contradictory row sets before projecting them. */
export function mergeTaskDelta(tasks: readonly TaskRecord[], value: unknown): TaskRecord[] | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  const delta = value as { changed?: unknown; removed?: unknown; order?: unknown }
  if (!Array.isArray(delta.changed) || !Array.isArray(delta.removed) || !Array.isArray(delta.order)) return undefined
  const rows = new Map<string, TaskRecord>()
  const rowId = (row: unknown): string | undefined => {
    if (row === null || typeof row !== 'object' || Array.isArray(row)) return undefined
    const id = (row as { id?: unknown }).id
    return typeof id === 'string' && id !== '' ? id : undefined
  }
  for (const row of tasks) {
    const id = rowId(row)
    if (id === undefined || rows.has(id)) return undefined
    rows.set(id, row)
  }
  const changed = new Set<string>()
  for (const row of delta.changed) {
    const id = rowId(row)
    if (id === undefined || changed.has(id)) return undefined
    changed.add(id)
    rows.set(id, row as TaskRecord)
  }
  const removed = new Set<string>()
  for (const id of delta.removed) {
    if (typeof id !== 'string' || id === '' || removed.has(id) || changed.has(id)) return undefined
    removed.add(id)
    rows.delete(id)
  }
  const merged: TaskRecord[] = []
  for (const id of delta.order) {
    if (typeof id !== 'string') return undefined
    const row = rows.get(id)
    // Missing rows and duplicate order entries both invalidate the document.
    if (row === undefined) return undefined
    rows.delete(id)
    merged.push(row)
  }
  return rows.size === 0 ? merged : undefined
}
