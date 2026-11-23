import type { TaskBoardSnapshot } from '../protocol.ts';
import type { TaskRecord } from './tasks.ts';
/** LOCAL PATCH (MERGE-SPEC §本地补丁): conditional reads never masquerade as snapshots. */
export declare const HOST_NOT_MODIFIED: unique symbol;
export type TaskBoardStateRead = TaskBoardSnapshot | typeof HOST_NOT_MODIFIED;
/** Wire input stays unknown until the controller has checked the delta. */
export interface TaskBoardDelta {
    revision: number;
    etag: string;
    mirror: Omit<TaskBoardSnapshot, 'revision' | 'tasks'>;
    changed: TaskRecord[];
    removed: string[];
    order: string[];
}
export interface TaskBoardAnnouncement {
    revision: number;
    etag?: string;
    scheduler?: TaskBoardSnapshot['scheduler'];
    power?: TaskBoardSnapshot['power'];
}
/** Reject partial, ambiguous or contradictory row sets before projecting them. */
export declare function mergeTaskDelta(tasks: readonly TaskRecord[], value: unknown): TaskRecord[] | undefined;
//# sourceMappingURL=remote-transport.d.ts.map