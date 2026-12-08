// dsh-cron — the two host routes the panel and the operator use.
//
//   GET  /plugins/dsh-cron/state    {jobs:[...], runs:[...], generatedAt}
//   POST /plugins/dsh-cron/action   {action:'enable'|'disable'|'run', jobId}
//
// Both sit behind `authorizeRequest` from ./auth.mjs: the host `connection`
// session when that service exists, the shared loopback fence otherwise.
// Responses are plain node ServerResponse writes (writeHead/end) — no framework,
// no dependency.

import { authorizeRequest } from './auth.mjs';
import type { FencedRequest } from './auth.mjs';
import type { CronService } from './scheduler.mjs';

export const ROOT = '/plugins/dsh-cron';
const BODY_LIMIT_BYTES = 64 * 1024;
const ACTIONS = new Set(['enable', 'disable', 'run', 'validate', 'create', 'update', 'delete']);

/** The node request surface these routes read (a node IncomingMessage satisfies it). */
export interface RouteRequest extends FencedRequest, AsyncIterable<Buffer | string> {
  method?: string;
  url?: string;
  destroy(): unknown;
}

/** The node response surface these routes write (a node ServerResponse satisfies it). */
export interface RouteResponse {
  writeHead(status: number, headers?: Record<string, string>): unknown;
  end(chunk?: string): unknown;
  destroy(): unknown;
}

/** One WebRoute descriptor for the host `webServer.register` API. */
export interface CronRouteDescriptor {
  kind: 'exact';
  path: string;
  handler: (req: RouteRequest, res: RouteResponse, peer?: unknown) => void | Promise<void>;
}

/** Options for the two route descriptors. */
export interface CronRoutesOptions {
  service: CronService;
  getConnection?: unknown;
}

/** Outcome of reading one JSON request body. */
export type ReadJsonBodyResult =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; error: string };

function safeError(error: unknown): string {
  const detail = error as { message?: unknown } | null | undefined;
  return String(detail && detail.message ? detail.message : error)
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .slice(0, 300);
}

export function writeJson(res: RouteResponse, status: number, body: unknown, extraHeaders: Record<string, string> = {}): void {
  try {
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'referrer-policy': 'no-referrer',
      'cache-control': 'no-store',
      ...extraHeaders,
    });
    res.end(JSON.stringify(body));
  } catch {
    try {
      res.destroy();
    } catch { /* the socket is already gone */ }
  }
}

export async function readJsonBody(req: RouteRequest, limit: number): Promise<ReadJsonBodyResult> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > limit) {
      req.destroy();
      return { ok: false, error: 'body-too-large' };
    }
    chunks.push(buffer);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (raw.trim() === '') return { ok: false, error: 'empty-body' };
  try {
    const value: unknown = JSON.parse(raw);
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return { ok: false, error: 'body-must-be-json-object' };
    }
    return { ok: true, value: value as Record<string, unknown> };
  } catch {
    return { ok: false, error: 'bad-json' };
  }
}

export function guard(req: RouteRequest, res: RouteResponse, getConnection: unknown, peer?: unknown): boolean {
  const verdict = authorizeRequest(req, getConnection, peer);
  if (verdict.allowed) return true;
  writeJson(res, verdict.status, { ok: false, error: verdict.status === 401 ? 'unauthorized' : 'forbidden' });
  return false;
}

/**
 * Build the WebRoute descriptors for the host `webServer.register` API.
 * @param options - the scheduler service plus the host `connection` getter.
 * @returns the state and action route descriptors, in that order.
 */
export function makeCronRoutes(options: CronRoutesOptions): CronRouteDescriptor[] {
  const { service, getConnection } = options || {};
  if (!service) throw new Error('dsh-cron routes need a scheduler service');

  const state: CronRouteDescriptor = {
    kind: 'exact',
    path: `${ROOT}/state`,
    handler: (req, res, peer) => {
      if (req.method !== 'GET') {
        writeJson(res, 405, { ok: false, error: 'method-not-allowed' }, { allow: 'GET' });
        return;
      }
      if (!guard(req, res, getConnection, peer)) return;
      try {
        writeJson(res, 200, service.snapshot());
      } catch (error) {
        writeJson(res, 500, { ok: false, error: safeError(error) });
      }
    },
  };

  const action: CronRouteDescriptor = {
    kind: 'exact',
    path: `${ROOT}/action`,
    handler: async (req, res, peer) => {
      if (req.method !== 'POST') {
        writeJson(res, 405, { ok: false, error: 'method-not-allowed' }, { allow: 'POST' });
        return;
      }
      if (!guard(req, res, getConnection, peer)) return;
      const contentType = String(req.headers['content-type'] || '').toLowerCase();
      if (!contentType.startsWith('application/json')) {
        writeJson(res, 415, { ok: false, error: 'content-type-must-be-application-json' });
        return;
      }
      const parsed = await readJsonBody(req, BODY_LIMIT_BYTES);
      if (!parsed.ok) {
        writeJson(res, 400, { ok: false, error: parsed.error });
        return;
      }
      const body = parsed.value;
      const name = typeof body.action === 'string' ? body.action : '';
      const jobId = typeof body.jobId === 'string' ? body.jobId : '';
      if (!ACTIONS.has(name)) {
        writeJson(res, 400, { ok: false, error: 'unknown-action' });
        return;
      }
      if (jobId === '' && !['validate', 'create'].includes(name)) {
        writeJson(res, 400, { ok: false, error: 'jobId-is-required' });
        return;
      }
      try {
        if (['validate', 'create', 'update', 'delete'].includes(name)) {
          const result = name === 'validate' ? service.validate(body.job) : name === 'create' ? service.create(body.job) : name === 'update' ? service.update(jobId, body.patch) : service.delete(jobId);
          writeJson(res, result.ok ? 200 : result.error === 'unknown-job' ? 404 : ['duplicate-job-id', 'job-running', 'managed-notification-worker'].includes(result.error ?? '') ? 409 : 400, result);
          return;
        }
        if (name === 'run') {
          const result = service.trigger(jobId);
          if (!result.ok) {
            writeJson(res, result.error === 'unknown-job' ? 404 : 409, { ok: false, error: result.error });
            return;
          }
          writeJson(res, 200, { ok: true, started: result.started === true });
          return;
        }
        const enabled = name === 'enable';
        const result = service.setEnabled(jobId, enabled);
        if (!result.ok) {
          writeJson(res, result.error === 'unknown-job' ? 404 : 500, { ok: false, error: result.error });
          return;
        }
        writeJson(res, 200, { ok: true, enabled: result.enabled === true });
      } catch (error) {
        writeJson(res, 500, { ok: false, error: safeError(error) });
      }
    },
  };

  return [state, action];
}
