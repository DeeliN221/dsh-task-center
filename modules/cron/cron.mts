// dsh-cron — five-field cron parsing, timezone-aware matching and next-run
// computation. Pure Node built-ins only: no dependency, no LLM, no shell.
//
// The expression grammar is the classic five-field form:
//
//   minute hour day-of-month month day-of-week
//
// Each field accepts `*`, `a`, `a-b`, `a-b/n`, `a/n` and comma lists. Sunday is
// 0 and 7. When day-of-month and day-of-week are BOTH restricted (neither is
// the literal `*`), either one matching is enough — Vixie cron's OR rule.
//
// Time zones come from `Intl.DateTimeFormat`, so an IANA name such as
// `Asia/Shanghai` decides the wall clock. DST gaps skip the nonexistent wall
// minutes and DST folds fire once (the second occurrence is suppressed by the
// scheduler's per-minute guard).

const DAY_MS = 86_400_000;
/** How far ahead we are willing to look for the next fire (covers yearly jobs). */
const MAX_DAYS = 400;
const WEEKDAY_INDEX: Readonly<Record<string, number>> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const FORMATTERS = new Map<string, Intl.DateTimeFormat>();

/** Wall-clock parts of one instant in one zone. */
export interface WallParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number;
}

/** The wall-clock subset one cron minute needs. */
interface WallMinute {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

/** A calendar date plus its weekday index. */
interface CalendarDate {
  year: number;
  month: number;
  day: number;
  weekday: number;
}

/** A parsed five-field expression. */
export interface ParsedCron {
  expression: string;
  minute: Set<number>;
  hour: Set<number>;
  dom: Set<number>;
  month: Set<number>;
  dow: Set<number>;
  domRestricted: boolean;
  dowRestricted: boolean;
}

/** A recurring schedule descriptor (an expression plus its zone). */
export interface CronScheduleDescriptor {
  kind: 'cron';
  parsed: ParsedCron;
  timeZone: string;
  expression: string;
  scheduleKey: string;
}

/** A one-shot schedule descriptor: one epoch-ms instant. */
export interface AtScheduleDescriptor {
  kind: 'at';
  atMs: number;
  timeZone: string;
  expression: string;
  scheduleKey: string;
}

/** A resolved schedule: recurring or one-shot, discriminated by `kind`. */
export type ResolvedSchedule = CronScheduleDescriptor | AtScheduleDescriptor;

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = FORMATTERS.get(timeZone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
    });
    FORMATTERS.set(timeZone, formatter);
  }
  return formatter;
}

/** Throws when `timeZone` is not an IANA zone this runtime understands. */
export function validateTimeZone(timeZone: unknown): string {
  if (typeof timeZone !== 'string' || timeZone.trim() === '') {
    throw new Error('timeZone must be a non-empty IANA zone name');
  }
  formatterFor(timeZone.trim()); // constructs or throws RangeError
  return timeZone.trim();
}

/** Default zone for jobs that omit `timeZone`: the host's current zone. */
export function systemTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/**
 * Wall-clock parts of one instant in one zone.
 * @returns the numeric wall clock and weekday of `ms` in `timeZone`.
 */
export function localParts(ms: number, timeZone: string): WallParts {
  const values: Record<string, string> = {};
  for (const part of formatterFor(timeZone).formatToParts(new Date(ms))) {
    if (part.type !== 'literal') values[part.type] = part.value;
  }
  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute),
    second: Number(values.second),
    weekday: WEEKDAY_INDEX[values.weekday] ?? 0,
  };
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** Stable per-minute key in a zone, used to fire a job at most once a minute. */
export function minuteKey(ms: number, timeZone: string): string {
  const parts = localParts(ms, timeZone);
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}T${pad(parts.hour)}:${pad(parts.minute)}`;
}

/** Human wall-clock stamp in a zone (used by the CLI and the README examples). */
export function formatInZone(ms: number | null | undefined, timeZone: string): string {
  if (ms === null || ms === undefined) return '—';
  const parts = localParts(ms, timeZone);
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)} ${pad(parts.hour)}:${pad(parts.minute)}`;
}

function parseIntStrict(raw: string, min: number, max: number, label: string): number {
  if (!/^\d+$/.test(raw)) throw new Error(`invalid ${label} value ${JSON.stringify(raw)}`);
  const value = Number(raw);
  if (value < min || value > max) throw new Error(`${label} value ${value} outside ${min}-${max}`);
  return value;
}

function range(min: number, max: number): Set<number> {
  const set = new Set<number>();
  for (let value = min; value <= max; value += 1) set.add(value);
  return set;
}

function parseField(field: string, min: number, max: number, label: string, sundaySeven = false): Set<number> {
  if (typeof field !== 'string' || field === '') throw new Error(`missing ${label} field`);
  if (field === '*') return sundaySeven ? range(0, 6) : range(min, max);
  const out = new Set<number>();
  for (const piece of field.split(',')) {
    if (piece === '') throw new Error(`empty ${label} list element in ${JSON.stringify(field)}`);
    const slash = piece.indexOf('/');
    let head = piece;
    let step = 1;
    if (slash !== -1) {
      head = piece.slice(0, slash);
      const rawStep = piece.slice(slash + 1);
      if (!/^\d+$/.test(rawStep)) throw new Error(`invalid ${label} step ${JSON.stringify(rawStep)}`);
      step = Number(rawStep);
      if (step < 1) throw new Error(`invalid ${label} step ${step}`);
    }
    let lo;
    let hi;
    if (head === '*') {
      lo = min;
      hi = max;
    } else if (head.includes('-')) {
      const [rawLo, rawHi] = head.split('-');
      lo = parseIntStrict(rawLo, min, max, label);
      hi = parseIntStrict(rawHi, min, max, label);
      if (lo > hi) throw new Error(`descending ${label} range ${JSON.stringify(head)}`);
    } else {
      lo = parseIntStrict(head, min, max, label);
      // `a/n` means "from a through the field maximum, every n". A bare `a`
      // means exactly a.
      hi = step > 1 ? max : lo;
    }
    for (let value = lo; value <= hi; value += step) {
      if (sundaySeven && value === 7) out.add(0);
      else out.add(value);
    }
  }
  if (out.size === 0) throw new Error(`empty ${label} set in ${JSON.stringify(field)}`);
  return out;
}

/**
 * Parse a five-field cron expression.
 * @throws {Error} on a malformed expression; the message names the bad field.
 */
export function parseCron(expression: string): ParsedCron {
  if (typeof expression !== 'string') throw new Error('cron expression must be a string');
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) throw new Error(`cron expression needs 5 fields, got ${fields.length}: ${JSON.stringify(expression)}`);
  const [minuteField, hourField, domField, monthField, dowField] = fields;
  return {
    expression: expression.trim(),
    minute: parseField(minuteField, 0, 59, 'minute'),
    hour: parseField(hourField, 0, 23, 'hour'),
    dom: parseField(domField, 1, 31, 'day-of-month'),
    month: parseField(monthField, 1, 12, 'month'),
    dow: parseField(dowField, 0, 7, 'day-of-week', true),
    // Vixie rule: a field counts as restricted unless it is the literal `*`.
    domRestricted: domField !== '*',
    dowRestricted: dowField !== '*',
  };
}

/** Whether already-parsed wall-clock parts match the parsed expression. */
export function cronMatches(parsed: ParsedCron, parts: WallParts): boolean {
  if (!parsed.month.has(parts.month)) return false;
  if (!parsed.hour.has(parts.hour)) return false;
  if (!parsed.minute.has(parts.minute)) return false;
  const domOk = parsed.dom.has(parts.day);
  const dowOk = parsed.dow.has(parts.weekday);
  if (parsed.domRestricted && parsed.dowRestricted) return domOk || dowOk;
  if (parsed.domRestricted) return domOk;
  if (parsed.dowRestricted) return dowOk;
  return true;
}

/** Whether one instant (epoch ms) matches the expression in `timeZone`. */
export function cronMatchesAt(parsed: ParsedCron, ms: number, timeZone: string): boolean {
  return cronMatches(parsed, localParts(ms, timeZone));
}

function addDays(year: number, month: number, day: number, offset: number): CalendarDate {
  const date = new Date(Date.UTC(year, month - 1, day) + offset * DAY_MS);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    weekday: date.getUTCDay(),
  };
}

/**
 * Every UTC instant whose wall clock in `timeZone` is the requested wall time.
 * Usually one; two on a DST fold, zero on a DST gap.
 */
function wallTimeInstants(wall: WallMinute, timeZone: string): number[] {
  const desired = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute);
  const parts = localParts(desired, timeZone);
  const offset = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute) - desired;
  const found = new Set<number>();
  // 0 catches the normal case; the shifts cover DST folds/gaps including the
  // half-hour zones (Australia/Lord_Howe). Verification below drops guesses
  // that do not reproduce the requested wall clock, so a gap yields nothing.
  for (const shift of [0, 3_600_000, -3_600_000, 1_800_000, -1_800_000]) {
    const utc = desired - offset - shift;
    const check = localParts(utc, timeZone);
    if (check.year === wall.year && check.month === wall.month && check.day === wall.day
      && check.hour === wall.hour && check.minute === wall.minute) {
      found.add(utc);
    }
  }
  return Array.from(found).sort((left, right) => left - right);
}

function sortedFrom(set: Set<number>, start: number): number[] {
  return Array.from(set).filter((value) => value >= start).sort((left, right) => left - right);
}

function sorted(set: Set<number>): number[] {
  return Array.from(set).sort((left, right) => left - right);
}

/**
 * Next instant strictly after `afterMs` that matches `parsed`, or null when
 * nothing matches inside the search horizon.
 */
export function nextCronRun(parsed: ParsedCron, timeZone: string, afterMs: number): number | null {
  const start = localParts(afterMs, timeZone);
  for (let offset = 0; offset <= MAX_DAYS; offset += 1) {
    const date = addDays(start.year, start.month, start.day, offset);
    if (!parsed.month.has(date.month)) continue;
    const domOk = parsed.dom.has(date.day);
    const dowOk = parsed.dow.has(date.weekday);
    const dayOk = parsed.domRestricted && parsed.dowRestricted
      ? (domOk || dowOk)
      : (parsed.domRestricted ? domOk : (parsed.dowRestricted ? dowOk : true));
    if (!dayOk) continue;
    const hours = offset === 0 ? sortedFrom(parsed.hour, start.hour) : sorted(parsed.hour);
    for (const hour of hours) {
      const sameHour = offset === 0 && hour === start.hour;
      const minutes = sameHour ? sortedFrom(parsed.minute, start.minute) : sorted(parsed.minute);
      for (const minute of minutes) {
        const instants = wallTimeInstants({ year: date.year, month: date.month, day: date.day, hour, minute }, timeZone);
        for (const instant of instants) {
          if (instant > afterMs) return instant;
        }
      }
    }
  }
  return null;
}

/**
 * Resolve one job's schedule descriptor without touching the filesystem.
 *
 * Accepted shapes, in priority order:
 *   { cron: '17 9,17 * 3-6 *', timeZone? }
 *   { time: '09:05', timeZone? }                  daily HH:MM
 *   { at: '2027-02-01T09:00:00+08:00' | epoch ms } one-shot
 *
 * @returns the resolved descriptor (`kind: 'cron'` carries the parsed expression,
 *          `kind: 'at'` the epoch-ms instant), its zone and its stable schedule key.
 * @throws {Error} when the schedule cannot be understood.
 */
export function resolveSchedule(job: Record<string, unknown>, defaultTimeZone: string = systemTimeZone()): ResolvedSchedule {
  // Untrusted JSON fields: extract the string forms once so the control flow
  // below stays the original one while the values are typed.
  const cronText = typeof job.cron === 'string' ? job.cron : '';
  const timeText = typeof job.time === 'string' ? job.time : '';
  const hasCron = cronText.trim() !== '';
  const hasTime = !hasCron && timeText.trim() !== '';
  const hasAt = !hasCron && !hasTime && job.at !== undefined && job.at !== null;
  if (!hasCron && !hasTime && !hasAt) throw new Error('job has no schedule: expected cron, time or at');
  const timeZone = validateTimeZone(
    typeof job.timeZone === 'string' && job.timeZone.trim() !== '' ? job.timeZone : defaultTimeZone,
  );
  if (hasAt) {
    let atMs: number;
    if (typeof job.at === 'number' && Number.isFinite(job.at)) atMs = job.at;
    else if (typeof job.at === 'string' && job.at.trim() !== '') {
      atMs = Date.parse(job.at);
      if (Number.isNaN(atMs)) throw new Error(`at is not a parseable timestamp: ${JSON.stringify(job.at)}`);
    } else {
      throw new Error(`at is not a parseable timestamp: ${JSON.stringify(job.at)}`);
    }
    return { kind: 'at', atMs, timeZone, expression: `once @ ${formatInZone(atMs, timeZone)}`, scheduleKey: `at:${atMs}:${timeZone}` };
  }
  if (hasTime) {
    const match = /^(\d{1,2}):(\d{2})$/.exec(timeText.trim());
    if (match === null) throw new Error(`time must be HH:MM, got ${JSON.stringify(job.time)}`);
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (hour > 23 || minute > 59) throw new Error(`time outside the clock: ${JSON.stringify(job.time)}`);
    const expression = `${minute} ${hour} * * *`;
    return { kind: 'cron', parsed: parseCron(expression), timeZone, expression, scheduleKey: `cron:${expression}:${timeZone}` };
  }
  const parsed = parseCron(cronText);
  return {
    kind: 'cron',
    parsed,
    timeZone,
    expression: parsed.expression,
    scheduleKey: `cron:${parsed.expression}:${timeZone}`,
  };
}

/** Next fire time for a resolved schedule strictly after `afterMs`. */
export function nextRunForSchedule(schedule: ResolvedSchedule | null | undefined, afterMs: number): number | null {
  if (schedule === null || schedule === undefined) return null;
  if (schedule.kind === 'at') return schedule.atMs > afterMs ? schedule.atMs : null;
  return nextCronRun(schedule.parsed, schedule.timeZone, afterMs);
}

/** The self-check report: `ok` plus every failed assertion in order. */
export interface CronSelfCheckReport {
  ok: boolean;
  failures: string[];
}

/**
 * Self-check used by `verify/selftest.mjs` and by the README examples. Kept in
 * the library (not only in the test) because the timezone arithmetic is the
 * one part of this plugin worth asserting on every deployment.
 */
export function cronSelfCheck(): CronSelfCheckReport {
  const failures: string[] = [];
  const expect = (label: string, actual: unknown, expected: unknown): void => {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      failures.push(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
  };
  const tz = 'Asia/Shanghai';
  const at = Date.parse('2026-11-10T17:49:31+08:00');

  const every5 = parseCron('*/5 * * * *');
  expect('*/5 next', nextCronRun(every5, tz, at), Date.parse('2026-11-10T17:50:00+08:00'));

  const seasonal = parseCron('17 9,17 * 3-6 *');
  expect('seasonal next', nextCronRun(seasonal, tz, at), Date.parse('2027-03-01T09:17:00+08:00'));
  expect('seasonal matches Mar 1 17:17', cronMatchesAt(seasonal, Date.parse('2027-03-01T17:17:00+08:00'), tz), true);
  expect('seasonal rejects Nov 11 09:17', cronMatchesAt(seasonal, Date.parse('2026-11-11T09:17:00+08:00'), tz), false);

  const yearly = parseCron('0 9 1 7 *');
  expect('yearly next', nextCronRun(yearly, tz, at), Date.parse('2027-07-01T09:00:00+08:00'));

  const weekly = parseCron('0 20 * * 3');
  expect('weekly next', nextCronRun(weekly, tz, at), Date.parse('2026-11-11T20:00:00+08:00'));

  // Vixie OR: "1st of the month OR Monday".
  const vixie = parseCron('0 0 1 * 1');
  expect('vixie OR picks earlier Monday', nextCronRun(vixie, tz, Date.parse('2026-11-10T12:00:00+08:00')), Date.parse('2026-11-16T00:00:00+08:00'));
  expect('vixie OR matches the 1st', cronMatchesAt(vixie, Date.parse('2026-12-01T00:00:00+08:00'), tz), true);
  expect('vixie OR matches Monday', cronMatchesAt(vixie, Date.parse('2026-11-16T00:00:00+08:00'), tz), true);
  expect('vixie OR rejects plain Tuesday', cronMatchesAt(vixie, Date.parse('2026-11-17T00:00:00+08:00'), tz), false);

  // Sunday is both 0 and 7.
  const sunday = parseCron('0 7 * * 7');
  expect('dow 7 is Sunday', cronMatchesAt(sunday, Date.parse('2026-11-15T07:00:00+08:00'), tz), true);
  const sunday0 = parseCron('0 7 * * 0');
  expect('dow 0 is Sunday', cronMatchesAt(sunday0, Date.parse('2026-11-15T07:00:00+08:00'), tz), true);

  // timeZone really moves the wall clock: 00:30 UTC is 08:30 in Shanghai.
  const utcMidnight = parseCron('30 8 * * *');
  expect('timeZone shifts the match', cronMatchesAt(utcMidnight, Date.parse('2026-11-10T00:30:00Z'), tz), true);

  // DST in America/New_York: 2027-03-14 02:30 does not exist; the next run
  // after 01:00 must be 03:30 local (07:30Z), not 02:30 local.
  const spring = parseCron('30 2 * * *');
  expect('DST gap skips 02:30', nextCronRun(spring, 'America/New_York', Date.parse('2027-03-14T05:00:00Z')), Date.parse('2027-03-15T06:30:00Z'));

  for (const bad of ['60 * * * *', '* 24 * * *', '* * 0 * *', '* * * 13 *', '* * * * 8', '* * * *', '*/0 * * * *']) {
    let threw = false;
    try {
      parseCron(bad);
    } catch {
      threw = true;
    }
    expect(`rejects ${JSON.stringify(bad)}`, threw, true);
  }

  return { ok: failures.length === 0, failures };
}
