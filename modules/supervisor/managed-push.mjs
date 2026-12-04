import { readFile } from 'node:fs/promises';
/** The card notifier owns these routes, including its SILENT and ops policies. */
export async function managedPushReceipt(record, routesFile) {
    if (!routesFile)
        return null;
    const config = JSON.parse(await readFile(routesFile, 'utf8'));
    if (!config.routes || typeof config.routes !== 'object' || Array.isArray(config.routes)) {
        throw new Error('Invalid managed notification routes; holding supervisor push');
    }
    return Object.hasOwn(config.routes, record.taskId)
        ? { accepted: true, skipped: true, reason: 'managed-card-notifier' }
        : null;
}
