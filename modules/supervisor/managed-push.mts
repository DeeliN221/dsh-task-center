import { readFile } from 'node:fs/promises';

/** The shape of a managed notification route file as far as this adapter reads it. */
interface ManagedRoutesFile {
  routes?: unknown;
}

/** A managed card notifier already owns this task, so the supervisor push is skipped. */
export interface ManagedPushReceipt {
  accepted: true;
  skipped: true;
  reason: 'managed-card-notifier';
}

/** The card notifier owns these routes, including its SILENT and ops policies. */
export async function managedPushReceipt(record: { taskId: string }, routesFile?: string | null): Promise<ManagedPushReceipt | null> {
  if (!routesFile) return null;
  const config = JSON.parse(await readFile(routesFile, 'utf8')) as ManagedRoutesFile;
  if (!config.routes || typeof config.routes !== 'object' || Array.isArray(config.routes)) {
    throw new Error('Invalid managed notification routes; holding supervisor push');
  }
  return Object.hasOwn(config.routes, record.taskId)
    ? { accepted: true, skipped: true, reason: 'managed-card-notifier' }
    : null;
}
