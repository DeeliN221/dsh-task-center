// dsh-cron — request trust fence.
//
// Two layers, in this order:
//
//  1. The host's own `connection` service. When it is mounted, its
//     WebServer supplies its admitted Peer; only a live owner
//     Peer is accepted, matching core owner-only HTTP routes. Older Hosts use
//     `requestRejection(req)` for the
//     Web GUI: `undefined` means the request carries the deployment's
//     authenticated browser session, `401`/`403` mean it does not. This works
//     for the public https origin, a tunnel and a direct loopback client alike.
//
//  2. A fallback for hosts without that service: the repository-wide loopback
//     fence (loopback socket + loopback Host + no forwarding headers + browser
//     same-origin markers + Origin/Host equality). This is a port of the shared
//     `dsh-web-shared/host/loopback` module and the guard shape used by
//     @linxin666/dsh-client-ui-task-board's host-routes.ts; it is not a weaker
//     ad-hoc check. A bare local curl therefore still fails unless it presents a
//     browser marker or the deployment's `dsh-auth-*` cookie.
//
// Cross-site requests are refused in every case, read-only GET included.

/** The request surface this fence reads: node's IncomingMessage satisfies it. */
export interface FencedRequest {
  headers: Record<string, string | string[] | undefined>;
  socket?: {remoteAddress?: string | null} | null;
}

/** The host `connection` service this fence consults (shape stays opaque). */
interface ConnectionSurface {
  admit?: unknown;
  requestRejection?: unknown;
}

/** The Peer the host WebServer admitted for the request, as far as this fence reads it. */
interface AdmittedPeer {
  principal?: {kind?: unknown} | null;
  signal?: {aborted?: boolean} | null;
}

/** Outcome of the fence; `allowed:false` always carries the status the route writes. */
export interface AuthVerdict {
  allowed: boolean;
  status: number;
  reason: string;
}

/** A parsed `Host` authority, canonicalized for the equality checks. */
interface ParsedAuthority {
  url: URL;
  canonical: string;
  hostname: string;
  host: string;
}

/** IPv4 127/8 predicate. */
export function isIPv4Loopback(address: unknown): boolean {
  const parts = String(address).split('.');
  return parts.length === 4
    && parts[0] === '127'
    && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

/** Whether a socket remote address names the loopback range (127/8, ::1, IPv4-mapped). */
export function isLoopbackAddress(address: unknown): boolean {
  if (typeof address !== 'string' || address === '') return false;
  const normalized = address.toLowerCase();
  if (normalized === '::1') return true;
  if (normalized.startsWith('::ffff:')) return isIPv4Loopback(normalized.slice('::ffff:'.length));
  return isIPv4Loopback(normalized);
}

/** Whether a URL hostname names the loopback authority (localhost, [::1], 127/8). */
export function isLoopbackHostname(hostname: string): boolean {
  if (hostname === 'localhost' || hostname === '[::1]') return true;
  return isIPv4Loopback(hostname);
}

/** Whether a proxy stood between client and host: it stamps one of these. */
export function isProxiedRequest(req: FencedRequest): boolean {
  return req.headers['cf-connecting-ip'] !== undefined
    || req.headers['x-forwarded-for'] !== undefined;
}

function parseAuthority(host: unknown): ParsedAuthority | undefined {
  if (typeof host !== 'string' || host === '') return undefined;
  try {
    const url = new URL(`http://${host}`);
    if (url.username !== '' || url.password !== '' || url.pathname !== '/') return undefined;
    const rawPort = url.port === '' ? undefined : url.port;
    return {
      url,
      canonical: url.hostname.toLowerCase() + (rawPort === undefined ? '' : `:${rawPort}`),
      hostname: url.hostname.toLowerCase(),
      host: url.host.toLowerCase(),
    };
  } catch {
    return undefined;
  }
}

function carriesBrowserAuthCookie(header: unknown): boolean {
  if (typeof header !== 'string') return false;
  return header.split(';').some((segment) => segment.trim().startsWith('dsh-auth-'));
}

/** Browser signal: a first-party page, a first-party cookie, or a desktop shell. */
export function hasBrowserSameOriginMarker(req: FencedRequest): boolean {
  if (req.headers['sec-fetch-site'] === 'same-origin') return true;
  if (typeof req.headers.origin === 'string') return true;
  return carriesBrowserAuthCookie(req.headers.cookie);
}

function sameAuthority(req: FencedRequest, authority: ParsedAuthority): boolean {
  if (req.headers['sec-fetch-site'] === 'cross-site') return false;
  const origin = req.headers.origin;
  // Matches the shared loopback fence: a marker-less first-party client (the
  // desktop shell forwards without Origin) has already passed the browser
  // marker check above, so an absent Origin is admitted; a present one must
  // name the same authority.
  if (origin === undefined) return true;
  // A repeated Origin header is not a browser shape: the URL parser would throw
  // on the array, which is the same refusal as the parse failure below.
  if (typeof origin !== 'string') return false;
  try {
    return new URL(origin).host === authority.host;
  } catch {
    return false;
  }
}

/**
 * Fallback fence: a direct request that reached this machine's loopback
 * listener, addressed to a loopback authority, carrying browser same-origin
 * markers and an Origin equal to the Host.
 */
export function isLoopbackRequest(req: FencedRequest): boolean {
  if (!isLoopbackAddress(req.socket && req.socket.remoteAddress)) return false;
  if (isProxiedRequest(req)) return false;
  const authority = parseAuthority(req.headers.host);
  if (authority === undefined) return false;
  if (authority.canonical !== String(req.headers.host).toLowerCase()) return false;
  if (!isLoopbackHostname(authority.hostname)) return false;
  if (req.headers['sec-fetch-site'] === 'cross-site') return false;
  if (!hasBrowserSameOriginMarker(req)) return false;
  return sameAuthority(req, authority);
}

function connectionOf(getConnection: unknown): unknown {
  if (typeof getConnection !== 'function') return undefined;
  return getConnection();
}

/**
 * Decide one request.
 * @param req - the node request.
 * @param getConnection - returns the host's `connection` service (or undefined).
 * @param peer - the Peer the host WebServer admitted for this request, when it supplies one.
 * @returns the fence verdict the route writes.
 */
export function authorizeRequest(req: FencedRequest, getConnection: unknown, peer?: unknown): AuthVerdict {
  // Reject browser cross-site calls before consulting a host auth adapter.
  if (req.headers['sec-fetch-site'] === 'cross-site') return {allowed: false, status: 403, reason: 'cross-site'};
  if (req.headers.origin) {
    // A repeated Origin header cannot be parsed into one authority; refuse it
    // like the parse failure it produces below.
    if (typeof req.headers.origin !== 'string') return {allowed: false, status: 403, reason: 'bad-origin'};
    try {if (new URL(req.headers.origin).host !== req.headers.host) return {allowed: false, status: 403, reason: 'cross-origin'};}
    catch {return {allowed: false, status: 403, reason: 'bad-origin'};}
  }
  // The service object is opaque host surface: its members are read inside the
  // same try/catch guards the original code used for throwing getters.
  let connection: ConnectionSurface | null | undefined;
  try { connection = connectionOf(getConnection) as ConnectionSurface | null | undefined; }
  catch { return {allowed: false, status: 403, reason: 'connection-unavailable'}; }
  let admit: unknown;
  try { admit = connection?.admit; }
  catch { return {allowed: false, status: 403, reason: 'connection-unavailable'}; }
  if (admit !== undefined && typeof admit !== 'function') return {allowed: false, status: 403, reason: 'invalid-admission-interface'};
  if (typeof admit === 'function') {
    // WebServer already applied source policy and authentication. Reading the
    // server-supplied Peer avoids re-entering scoped authentication services.
    const admitted = peer as AdmittedPeer | null | undefined;
    try {
      if (admitted?.principal?.kind !== 'owner' || admitted?.signal?.aborted !== false) return {allowed: false, status: 403, reason: 'owner-required'};
      return {allowed: true, status: 200, reason: 'connection-session'};
    } catch { return {allowed: false, status: 403, reason: 'invalid-peer'}; }
  }
  let legacy: unknown;
  try { legacy = connection?.requestRejection; }
  catch { return {allowed: false, status: 403, reason: 'connection-unavailable'}; }
  if (typeof legacy === 'function') {
    let rejection: unknown;
    try {
      rejection = legacy.call(connection, req);
    } catch {
      return { allowed: false, status: 403, reason: 'connection-rejection-threw' };
    }
    if (rejection === undefined || rejection === null) return { allowed: true, status: 200, reason: 'connection-session' };
    const status = rejection === 401 ? 401 : 403;
    return { allowed: false, status, reason: 'connection-rejected' };
  }
  if (connection !== undefined && connection !== null) return {allowed: false, status: 403, reason: 'unsupported-connection'};
  if (isLoopbackRequest(req)) return { allowed: true, status: 200, reason: 'loopback-fence' };
  return { allowed: false, status: 403, reason: 'not-trusted' };
}
