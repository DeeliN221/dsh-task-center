/**
 * Pure, value-free prompt hygiene for dispatched text.
 *
 * Follow-ups and remote prompts travel through tool output, task records and
 * state files, so an accidentally pasted credential would be persisted and
 * echoed back. This module only ever returns *positions and kinds*: no finding,
 * error message or redacted marker carries the matched value.
 *
 * Three classes are guarded:
 *  - `env-secret`     a value already loaded in the environment under a
 *                     secret-looking name (the value is never surfaced);
 *  - `placeholder`    an unresolved `{{NAME}}` template slot;
 *  - `bearer-token`   a `Bearer <token>` header or a long opaque token.
 */

/** One matched span: positions and kind only, never the matched value. */
export interface SensitiveFinding {
  kind: string;
  start: number;
  end: number;
  length: number;
  source?: string;
}

/** A credential-shaped value together with the name it was found under. */
export interface SecretCandidate {
  name?: string;
  value: string;
}

/** Inputs to the scanner: the environment (test seam) and caller-supplied secrets. */
export interface SensitiveScanOptions {
  env?: Record<string, string | undefined>;
  secrets?: Array<{name?: string; value?: unknown}>;
}

/** Scanner result: the findings and the text with every kept span replaced. */
export interface SensitiveScan {
  clean: boolean;
  findings: SensitiveFinding[];
  redacted: string;
}

/** Dispatch verdict: `blocked` refuses the send, `redacted` masks loaded secrets. */
export interface DispatchSanitization {
  redacted: string;
  findings: SensitiveFinding[];
  blocked: boolean;
  redactions: number;
}

/** Names whose values are treated as credentials. */
export const SECRET_ENV_NAME = /(?:^|_)(?:SECRET|SECRETS|TOKEN|PASSWORD|PASSWD|APIKEY|API_KEY|PRIVATE_KEY|CREDENTIAL|CREDENTIALS|COOKIE|AUTH)(?:_|$)/i;
const NON_SECRET_VALUE = /^(?:true|false|yes|no|on|off|debug|info|warn|error|test|null|undefined|default|enabled|disabled|none|auto)$/i;
const PLACEHOLDER = /\{\{\s*([A-Za-z0-9_.:-]{1,64})\s*\}\}/g;
const BEARER_HEADER = /\bBearer\s+([A-Za-z0-9._~+/=-]{8,})/gi;
const BARE_TOKEN = /(?<![A-Za-z0-9._~+/=-])[A-Za-z0-9._~+=-]{32,}(?![A-Za-z0-9._~+/=-])/g;
const MAX_SECRETS = 400;
const MAX_HITS_PER_VALUE = 32;

const isSecretValue = (value: unknown): value is string => typeof value === 'string' && value.trim().length >= 8 && !NON_SECRET_VALUE.test(value.trim());
/** `String#matchAll` always sets the offset; the lib type keeps it optional. */
const matchOffset = (match: RegExpMatchArray): number => match.index as number;

/** Environment entries that look like loaded credentials, longest value first. */
export function secretEnvValues(env: Record<string, string | undefined> = process.env): SecretCandidate[] {
  const found: Array<{name: string; value: string}> = [];
  for (const [name, value] of Object.entries(env || {})) {
    if (!SECRET_ENV_NAME.test(name) || !isSecretValue(value)) continue;
    found.push({name, value});
  }
  return found.sort((a, b) => b.value.length - a.value.length).slice(0, MAX_SECRETS);
}

function occurrences(text: string, value: string, kind: string, source?: string): SensitiveFinding[] {
  const hits: SensitiveFinding[] = [];
  let from = 0;
  while (hits.length < MAX_HITS_PER_VALUE) {
    const index = text.indexOf(value, from);
    if (index < 0) break;
    hits.push({kind, start: index, end: index + value.length, length: value.length, ...(source ? {source} : {})});
    from = index + value.length;
  }
  return hits;
}

/** A bare token must mix letters and digits and must not be a plain hex digest (checksums stay readable). */
function isOpaqueToken(token: string): boolean {
  if (!/[A-Za-z]/.test(token) || !/[0-9]/.test(token)) return false;
  return !/^[0-9a-fA-F]+$/.test(token);
}

/** Narrows a caller-supplied secret entry to a usable candidate. */
const isSecretCandidate = (item: {name?: string | undefined; value?: unknown}): item is SecretCandidate => isSecretValue(item.value);

/**
 * Scan text for the guarded classes.
 * @param text - the text about to be persisted or dispatched.
 * @param options - the environment seam and any caller-supplied secrets.
 * @returns the findings, the clean flag and the masked text.
 */
export function scanSensitive(text: unknown, {env = process.env, secrets = []}: SensitiveScanOptions = {}): SensitiveScan {
  if (typeof text !== 'string' || !text) return {clean: true, findings: [], redacted: typeof text === 'string' ? text : ''};
  const supplied = (Array.isArray(secrets) ? secrets : [])
    .map(item => (typeof item?.name === 'string' ? {name: item.name, value: item?.value} : {value: item?.value}))
    .filter(isSecretCandidate);
  const candidates: SecretCandidate[] = [...secretEnvValues(env), ...supplied];
  const findings: SensitiveFinding[] = [];
  const seen = new Set<string>();
  for (const {name, value} of candidates) {
    if (seen.has(value)) continue;
    seen.add(value);
    findings.push(...occurrences(text, value, 'env-secret', name));
  }
  for (const match of text.matchAll(PLACEHOLDER)) {
    const start = matchOffset(match);
    findings.push({kind: 'placeholder', start, end: start + match[0].length, length: match[0].length});
  }
  for (const match of text.matchAll(BEARER_HEADER)) {
    const start = matchOffset(match) + match[0].length - match[1].length;
    findings.push({kind: 'bearer-token', start, end: matchOffset(match) + match[0].length, length: match[1].length});
  }
  for (const match of text.matchAll(BARE_TOKEN)) {
    const token = match[0];
    if (!isOpaqueToken(token)) continue;
    const start = matchOffset(match);
    findings.push({kind: 'bearer-token', start, end: start + token.length, length: token.length});
  }
  // Keep the first (longest at a given start) hit so overlapping classes never
  // produce nested replacements or duplicate findings.
  const ordered = findings.sort((a, b) => a.start - b.start || b.end - a.end);
  const kept: SensitiveFinding[] = [];
  for (const finding of ordered) if (!kept.length || finding.start >= kept[kept.length - 1].end) kept.push(finding);
  let redacted = text;
  for (const finding of [...kept].reverse()) redacted = redacted.slice(0, finding.start) + `[redacted:${finding.kind}]` + redacted.slice(finding.end);
  return {clean: kept.length === 0, findings: kept, redacted};
}

/** Positions and kinds only; safe to include in errors and state files. */
export function describeFindings(findings: SensitiveFinding[] = []): string {
  return findings.map(finding => `${finding.kind}@${finding.start}:${finding.length}`).join(', ') || 'none';
}

/**
 * Dispatch policy: an unresolved placeholder is refused (the sender must fix the
 * instruction), while loaded credentials and opaque tokens are masked in place.
 * @param text - the instruction about to be persisted and sent.
 * @param options - the environment seam and any caller-supplied secrets.
 * @returns the dispatch text, the findings and whether the send is refused.
 */
export function sanitizeForDispatch(text: string, options: SensitiveScanOptions = {}): DispatchSanitization {
  const scan = scanSensitive(text, options);
  if (scan.findings.some(finding => finding.kind === 'placeholder')) {
    return {redacted: text, findings: scan.findings, blocked: true, redactions: 0};
  }
  return {redacted: scan.redacted, findings: scan.findings, blocked: false, redactions: scan.findings.length};
}
