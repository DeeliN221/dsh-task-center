const WAIT_FIELDS = ['modelWaitMs', 'toolWaitMs', 'externalWaitMs'];
const UNKNOWN_FIELDS = [...WAIT_FIELDS, 'firstArtifactAt', 'reworkCount', 'checkpoint'];
const MAX_DURATION_MS = 7 * 24 * 60 * 60 * 1000;

/** One content part of a native message; only text is ever read. */
interface ContentPart {
  type?: unknown;
  text?: unknown;
}

/** The native event payload fields this module reads; anything else stays opaque. */
interface EventData {
  message?: {content?: ContentPart[]};
  content?: ContentPart[];
  source?: {rpcId?: unknown};
  artifact?: {ref?: unknown; path?: unknown};
  artifacts?: unknown[];
  durationMs?: unknown;
  elapsedMs?: unknown;
  waitMs?: unknown;
  [key: string]: unknown;
}

/**
 * A native session event, or the projection record that wraps one.
 *
 * The envelope is a Host-owned shape this module only samples, so unknown
 * fields are kept opaque and every read narrows the field it needs.
 */
export interface EfficiencyEvent {
  event?: EfficiencyEvent;
  seq?: unknown;
  time?: unknown;
  type?: unknown;
  data?: EventData;
  [key: string]: unknown;
}

/** A half-open wait window, in event-time milliseconds. */
export type TimeInterval = [number, number];

/** The three wait classes a reader can rely on; null means "not observed". */
export interface WaitBuckets {
  modelWaitMs: number | null;
  toolWaitMs: number | null;
  externalWaitMs: number | null;
}

/** A validated resumable checkpoint; cursors only ever move forward. */
export interface Checkpoint {
  cursor: number;
  stage: string;
  summary: string;
  artifacts: string[];
  startedAt: string | null;
  nextAt: string | null;
  continuationSummary: string | null;
}

/** Allowlisted native counters, per projection family. */
export interface NativeMetrics {
  subagentTiming?: Record<string, number>;
  tokenUsage?: Record<string, number>;
  sessionStats?: Record<string, number>;
}

/** The projection clock: `unknown` whenever the sample cannot be trusted. */
export interface NativeMetricProjection {
  metrics: NativeMetrics;
  source: 'native-session-projection';
  observedAt: string | null;
  freshness: 'observed' | 'unknown';
}

/** Caller-supplied evidence for one efficiency read. */
export interface ExecutionEfficiencyOptions {
  reworkObserved?: unknown;
  reworkCount?: unknown;
  checkpoint?: unknown;
  projection?: unknown;
  observedAt?: unknown;
  now?: number;
}

/** The minimal, redacted execution contract this module returns. */
export interface ExecutionEfficiency {
  version: number;
  waits: WaitBuckets;
  firstArtifactAt: string | null;
  reworkCount: number | null;
  checkpoint: Checkpoint | null;
  unknown: string[];
  metrics: NativeMetrics;
  metricsSource: 'native-session-projection';
  metricsObservedAt: string | null;
  metricsFreshness: 'observed' | 'unknown';
  eventRange: {firstSeq: number; lastSeq: number} | null;
}

/** An event whose seq and time are usable for ordering. */
type SequencedEvent = EfficiencyEvent & {seq: number};

const copy = (value: object): object => structuredClone(value);
const finiteTime = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) ? value : Date.parse(value as string);
const eventOf = (record: EfficiencyEvent | null | undefined): EfficiencyEvent => (record?.event || record) as EfficiencyEvent;
const eventTime = (event: EfficiencyEvent | undefined): number => finiteTime(event?.time);
const typeOf = (event: EfficiencyEvent | undefined): string => String(event?.type || '').toLowerCase();
const has = (value: unknown, key: string): boolean => Boolean(value) && Object.hasOwn(value as object, key)
  && (value as Record<string, unknown>)[key] !== null && (value as Record<string, unknown>)[key] !== undefined;
const positiveDuration = (start: number, end: number): number | null =>
  Number.isFinite(start) && Number.isFinite(end) && end >= start && end - start <= MAX_DURATION_MS ? end - start : null;
const textParts = (event: EfficiencyEvent | undefined): string => (event?.data?.message?.content || event?.data?.content || [])
  .filter((part): part is ContentPart & {text: string} => part?.type === 'text' && typeof part.text === 'string')
  .map(part => part.text).join('\n');
const durationFromData = (data: EventData | undefined, start: number, end: number): number | null => {
  for (const key of ['durationMs', 'elapsedMs', 'waitMs'] as const) {
    const value = data?.[key];
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_DURATION_MS) return value;
  }
  return positiveDuration(start, end);
};
const TOOL_START = new Set(['tool/start', 'tool/call', 'tool/invoke']);
const TOOL_END = new Set(['tool/end', 'tool/result', 'tool/return']);
const EXTERNAL_START = new Set(['external/start', 'external/wait-start', 'approval/start', 'wait/start', 'input-required']);
const EXTERNAL_END = new Set(['external/end', 'external/wait-end', 'external/resume', 'approval/end', 'approval/resolved', 'wait/end']);
const isArtifact = (event: EfficiencyEvent): boolean => {
  const type = typeOf(event), data = event?.data || {};
  return type === 'artifact/created' || type === 'artifact/accepted' || type === 'artifact/produced'
    || Boolean(data.artifact?.ref || data.artifact?.path || data.artifacts?.length);
};
const isSequenced = (event: EfficiencyEvent): event is SequencedEvent => typeof event.seq === 'number' && Number.isSafeInteger(event.seq);

/** Return only the exact request window; no older turn or later queued turn is included. */
export function selectRequestEvents(records: EfficiencyEvent[] = [], requestId: string, afterSeq = -1): EfficiencyEvent[] {
  const events = records.map(eventOf).filter(isSequenced).filter(event => event.seq > afterSeq && Number.isFinite(eventTime(event)))
    .sort((a, b) => a.seq - b.seq);
  const start = events.findIndex(event => typeOf(event) === 'user/message' && event.data?.source?.rpcId === requestId);
  if (start < 0) return [];
  const selected: EfficiencyEvent[] = [];
  let ended = false;
  for (let index = start; index < events.length; index++) {
    const event = events[index];
    if (ended) break;
    selected.push(event);
    if (typeOf(event) === 'turn/end') ended = true;
  }
  return selected;
}

function subtractIntervals(base: TimeInterval[], blockers: TimeInterval[]): TimeInterval[] {
  let remaining = base.map(([start, end]) => [start, end] as TimeInterval);
  for (const [blockStart, blockEnd] of blockers) {
    remaining = remaining.flatMap(([start, end]) => blockEnd <= start || blockStart >= end ? [[start, end] as TimeInterval] : [
      ...(blockStart > start ? [[start, Math.min(blockStart, end)] as TimeInterval] : []),
      ...(blockEnd < end ? [[Math.max(blockEnd, start), end] as TimeInterval] : []),
    ]);
  }
  return remaining;
}
function intervalTotal(intervals: TimeInterval[]): number { return intervals.reduce((sum, [start, end]) => sum + (end - start), 0); }
function pairIntervals(events: EfficiencyEvent[], starts: Set<string>, ends: Set<string>, durationKey: 'durationMs' | 'elapsedMs' | 'waitMs' | null = null): {intervals: TimeInterval[]; incomplete: boolean} {
  const open: Array<{time: number; data: EventData}> = [], intervals: TimeInterval[] = []; let unpairedEnd = false;
  for (const event of events) {
    const type = typeOf(event), time = eventTime(event), data = event.data || {};
    if (starts.has(type)) open.push({time, data});
    if (ends.has(type)) {
      const item = open.pop();
      if (!item) { if (type !== 'user/message') unpairedEnd = true; continue; }
      const duration = durationKey ? durationFromData(data, item.time, time) : positiveDuration(item.time, time);
      if (duration === null) { unpairedEnd = true; continue; }
      intervals.push([item.time, item.time + duration]);
    }
  }
  return {intervals, incomplete: unpairedEnd || open.length > 0};
}

/**
 * Minimal, redacted execution contract. It consumes native event envelopes and
 * official projection snapshots supplied by the caller. Missing evidence stays
 * unknown; logs and free-form assistant text are never used as proof.
 */
export function executionEfficiency(records: EfficiencyEvent[] = [], options: ExecutionEfficiencyOptions = {}): ExecutionEfficiency {
  const events = records.map(eventOf).filter(isSequenced).filter(event => Number.isFinite(eventTime(event))).sort((a, b) => a.seq - b.seq);
  const unknown = new Set<string>(UNKNOWN_FIELDS), waits: WaitBuckets = {modelWaitMs: null, toolWaitMs: null, externalWaitMs: null};
  const modelIntervals: TimeInterval[] = []; let modelStart: number | null = null, modelObserved = false, firstArtifactAt: string | null = null;
  for (const event of events) {
    const type = typeOf(event), time = eventTime(event);
    if (type === 'user/message' || type === 'turn/start') {
      if (modelStart === null) modelStart = time;
    }
    if (type === 'assistant/message' && modelStart !== null) {
      const duration = positiveDuration(modelStart, time);
      if (duration === null) modelStart = null;
      else { modelIntervals.push([modelStart, time]); modelObserved = true; modelStart = time; }
    }
    if (type === 'turn/end') modelStart = null;
    if (firstArtifactAt === null && isArtifact(event)) firstArtifactAt = new Date(time).toISOString();
  }
  const tool = pairIntervals(events, TOOL_START, TOOL_END, 'durationMs');
  const external = pairIntervals(events, new Set(['external/wait-start', 'external/start', 'approval/start', 'wait/start', 'input-required']), new Set(['external/wait-end', 'external/end', 'external/resume', 'approval/end', 'approval/resolved', 'wait/end', 'user/message']), 'durationMs');
  const blockers = [...tool.intervals, ...external.intervals].sort((a, b) => a[0] - b[0]);
  const modelKnown = modelObserved && modelStart === null;
  if (modelKnown) { waits.modelWaitMs = intervalTotal(subtractIntervals(modelIntervals, blockers)); unknown.delete('modelWaitMs'); }
  if (tool.intervals.length > 0 && !tool.incomplete) { waits.toolWaitMs = intervalTotal(tool.intervals); unknown.delete('toolWaitMs'); }
  if (external.intervals.length > 0 && !external.incomplete) { waits.externalWaitMs = intervalTotal(external.intervals); unknown.delete('externalWaitMs'); }
  if (firstArtifactAt !== null) unknown.delete('firstArtifactAt');
  const reworkCount = options.reworkObserved === true && Number.isSafeInteger(options.reworkCount) && (options.reworkCount as number) >= 0 ? options.reworkCount as number : null;
  if (reworkCount !== null) unknown.delete('reworkCount');
  const checkpoint = normalizeCheckpoint(options.checkpoint);
  if (checkpoint) unknown.delete('checkpoint');
  const projection = normalizeNativeMetrics(options.projection, options.observedAt, options.now);
  return {version: 1, waits, firstArtifactAt, reworkCount, checkpoint, unknown: [...unknown], metrics: projection.metrics,
    metricsSource: projection.source, metricsObservedAt: projection.observedAt, metricsFreshness: projection.freshness,
    eventRange: events.length ? {firstSeq: events[0].seq, lastSeq: (events.at(-1) as SequencedEvent).seq} : null};
}

/** Repair a persisted checkpoint: an invalid or partial one is dropped, never guessed. */
export function normalizeCheckpoint(value: unknown): Checkpoint | null {
  if (!value || typeof value !== 'object') return null;
  const source = value as Record<string, unknown>;
  const startedAt = source.startedAt === null || source.startedAt === undefined ? null : source.startedAt;
  const nextAt = source.nextAt === null || source.nextAt === undefined ? null : source.nextAt;
  const validDate = (input: unknown): boolean => input === null || (typeof input === 'string' && Number.isFinite(Date.parse(input)));
  if (!Number.isSafeInteger(source.cursor) || (source.cursor as number) < 0 || typeof source.stage !== 'string' || !source.stage.trim()
    || typeof source.summary !== 'string' || !source.summary.trim() || !Array.isArray(source.artifacts) || source.artifacts.length > 64
    || source.artifacts.some(item => typeof item !== 'string' || !item.trim() || item.length > 500) || !validDate(startedAt) || !validDate(nextAt)
    || (startedAt && nextAt && Date.parse(nextAt as string) < Date.parse(startedAt as string))) return null;
  return {cursor: source.cursor as number, stage: (source.stage as string).trim().slice(0, 120), summary: (source.summary as string).trim().slice(0, 2000), artifacts: (source.artifacts as string[]).map(item => item.trim()),
    startedAt: startedAt as string | null, nextAt: nextAt as string | null, continuationSummary: typeof source.continuationSummary === 'string' ? source.continuationSummary.trim().slice(0, 2000) : null};
}

/** Checkpoint monotonicity: a caller may not move the cursor backwards. */
export function applyCheckpoint(previous: unknown, next: unknown): Checkpoint {
  const checkpoint = normalizeCheckpoint(next);
  if (!checkpoint || (previous && (!Number.isSafeInteger((previous as {cursor?: unknown}).cursor) || checkpoint.cursor < (previous as {cursor: number}).cursor))) throw new Error('Checkpoint must be valid and monotonic');
  return checkpoint;
}

function allowlistedMetrics(values: unknown, keys: string[]): Record<string, number> {
  const output: Record<string, number> = {};
  const source = values !== null && typeof values === 'object' ? values as Record<string, unknown> : undefined;
  for (const key of keys) {
    const value = source?.[key];
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_DURATION_MS * 1000) output[key] = value;
  }
  return output;
}
/** The projection values a session carries, or undefined when it carries none. */
function sessionValues(session: unknown): Record<string, unknown> | undefined {
  if (session === null || typeof session !== 'object') return undefined;
  const source = session as {projections?: {values?: unknown}; values?: unknown};
  const values = source.projections?.values || source.values;
  return values !== null && typeof values === 'object' ? values as Record<string, unknown> : undefined;
}
export function normalizeNativeMetrics(session: unknown, observedAt: unknown = null, now: number = Date.now(), staleAfterMs = 60000): NativeMetricProjection {
  const values = sessionValues(session), metrics: NativeMetrics = {};
  const timing = allowlistedMetrics(values?.subagentTiming, ['queuedMs', 'activeMs', 'modelMs', 'toolMs', 'externalMs', 'settledMs']);
  const tokens = allowlistedMetrics(values?.tokenUsage, ['input', 'output', 'total', 'cacheRead', 'cacheWrite']);
  const stats = allowlistedMetrics(values?.sessionStats, ['turns', 'toolCalls', 'retries', 'durationMs', 'completedTasks']);
  if (Object.keys(timing).length) metrics.subagentTiming = timing;
  if (Object.keys(tokens).length) metrics.tokenUsage = tokens;
  if (Object.keys(stats).length) metrics.sessionStats = stats;
  const timestamp = finiteTime(observedAt);
  const freshness = !Object.keys(metrics).length || !Number.isFinite(timestamp) || timestamp > now || now - timestamp > staleAfterMs ? 'unknown' : 'observed';
  return {metrics, source: 'native-session-projection', observedAt: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null, freshness};
}

export const EFFICIENCY_WAIT_FIELDS = WAIT_FIELDS;
export const EFFICIENCY_UNKNOWN_FIELDS = UNKNOWN_FIELDS;
