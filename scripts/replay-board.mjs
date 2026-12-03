#!/usr/bin/env node
/**
 * Read-only task-board replay and regression verification script.
 *
 * Usage:
 *   node scripts/replay-board.mjs --fixture test/fixtures/task-board-sample.json
 *   node scripts/replay-board.mjs --board /data/dsh/task-board
 *   node scripts/replay-board.mjs --board /data/dsh/task-board --expected baseline.json
 */
import { readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { argv, exit } from 'node:process';

const KNOWN_STATUSES = ['backlog', 'todo', 'running', 'done', 'failed'];
const KNOWN_RESULTS = ['succeeded', 'failed', 'cancelled', 'open'];

/**
 * Parse CLI arguments without external dependencies.
 * @param {string[]} args
 */
function parseArgs(args) {
  const opts = { json: false, help: false };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--fixture' && i + 1 < args.length) {
      opts.fixture = args[++i];
    } else if (arg === '--board' && i + 1 < args.length) {
      opts.board = args[++i];
    } else if (arg === '--expected' && i + 1 < args.length) {
      opts.expected = args[++i];
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }
  return opts;
}

/**
 * Read and parse a JSON file strictly via read-only syscall.
 * @param {string} filePath
 */
function readJsonReadOnly(filePath) {
  const raw = readFileSync(filePath, 'utf8');
  return JSON.parse(raw);
}

/**
 * Resolve a board target (directory containing ledger-v2.json or direct JSON file).
 * @param {string} targetPath
 */
function resolveBoardFile(targetPath) {
  const abs = resolve(targetPath);
  const st = statSync(abs);
  if (st.isDirectory()) {
    return join(abs, 'ledger-v2.json');
  }
  if (st.isFile()) {
    return abs;
  }
  throw new Error(`Board path is neither a file nor a directory: ${abs}`);
}

/**
 * Extract task list and ledger metadata from a parsed ledger or array.
 * @param {unknown} doc
 */
function extractLedger(doc) {
  if (Array.isArray(doc)) {
    return { tasks: doc, meta: {} };
  }
  if (doc && typeof doc === 'object' && Array.isArray(doc.tasks)) {
    return {
      tasks: doc.tasks,
      meta: {
        schemaVersion: doc.schemaVersion ?? null,
        revision: doc.revision ?? null,
        timeZone: doc.scheduler?.timeZone ?? null,
      },
    };
  }
  throw new Error('Invalid ledger format: expected an object with a tasks array');
}

/**
 * Compute deterministic regression statistics from a task array.
 * @param {unknown[]} tasks
 */
function computeStats(tasks) {
  const byStatus = Object.fromEntries(KNOWN_STATUSES.map((s) => [s, 0]));
  const executionsByResult = Object.fromEntries(KNOWN_RESULTS.map((r) => [r, 0]));
  const idSet = new Set();
  for (const task of tasks) {
    if (task && typeof task === 'object' && typeof task.id === 'string' && task.id !== '') {
      idSet.add(task.id);
    }
  }

  let scheduledTasks = 0;
  let enabledSchedules = 0;
  let subtaskPairs = 0;
  let totalExecutions = 0;

  for (const task of tasks) {
    if (!task || typeof task !== 'object') {
      throw new Error('Invalid task entry: expected object');
    }
    const status = typeof task.status === 'string'
      ? task.status
      : (typeof task.column === 'string' ? task.column : 'unknown');
    byStatus[status] = (byStatus[status] ?? 0) + 1;

    if (task.schedule && typeof task.schedule === 'object') {
      scheduledTasks += 1;
      if (task.schedule.enabled === true && task.archivedAt === undefined) {
        enabledSchedules += 1;
      }
    }

    if (typeof task.parentId === 'string' && task.parentId !== '' && idSet.has(task.parentId)) {
      subtaskPairs += 1;
    }

    const executions = Array.isArray(task.executions) ? task.executions : [];
    for (const exec of executions) {
      totalExecutions += 1;
      const key = exec && typeof exec === 'object' && typeof exec.result === 'string'
        ? exec.result
        : 'open';
      executionsByResult[key] = (executionsByResult[key] ?? 0) + 1;
    }
  }

  return {
    totalTasks: tasks.length,
    byStatus,
    scheduledTasks,
    enabledSchedules,
    subtaskPairs,
    totalExecutions,
    executionsByResult,
  };
}

/**
 * Flatten stats into comparable rows, including only keys defined in expected when comparing.
 * @param {Record<string, unknown>} actual
 * @param {Record<string, unknown> | null} expected
 */
function buildRows(actual, expected) {
  const rows = [];
  const pushScalar = (label, aVal, eVal) => {
    const hasExpected = eVal !== undefined;
    const match = hasExpected ? aVal === eVal : null;
    rows.push({ label, actual: aVal, expected: hasExpected ? eVal : '-', match });
  };

  pushScalar('totalTasks', actual.totalTasks, expected?.totalTasks);
  const statusKeys = new Set([
    ...Object.keys(actual.byStatus || {}),
    ...Object.keys(expected?.byStatus || {}),
  ]);
  for (const key of statusKeys) {
    const eVal = expected?.byStatus ? (expected.byStatus[key] ?? 0) : undefined;
    pushScalar(`status.${key}`, actual.byStatus[key] ?? 0, eVal);
  }
  pushScalar('scheduledTasks', actual.scheduledTasks, expected?.scheduledTasks);
  pushScalar('enabledSchedules', actual.enabledSchedules, expected?.enabledSchedules);
  pushScalar('subtaskPairs', actual.subtaskPairs, expected?.subtaskPairs);
  pushScalar('totalExecutions', actual.totalExecutions, expected?.totalExecutions);

  const resultKeys = new Set([
    ...Object.keys(actual.executionsByResult || {}),
    ...Object.keys(expected?.executionsByResult || {}),
  ]);
  for (const key of resultKeys) {
    const eVal = expected?.executionsByResult ? (expected.executionsByResult[key] ?? 0) : undefined;
    pushScalar(`executions.${key}`, actual.executionsByResult[key] ?? 0, eVal);
  }
  return rows;
}

/**
 * Render an aligned ASCII table of statistics (and comparison if expected is present).
 * @param {Array<{label: string, actual: unknown, expected: unknown, match: boolean | null}>} rows
 * @param {boolean} hasExpected
 */
function formatTable(rows, hasExpected) {
  const headers = hasExpected
    ? ['Metric', 'Actual', 'Expected', 'Result']
    : ['Metric', 'Count'];
  const body = rows.map((row) => (hasExpected
    ? [row.label, String(row.actual), String(row.expected), row.match ? 'OK' : 'MISMATCH']
    : [row.label, String(row.actual)]));
  const all = [headers, ...body];
  const widths = headers.map((_, col) => Math.max(...all.map((r) => r[col].length)));
  const renderLine = (cols) => cols.map((c, idx) => c.padEnd(widths[idx])).join('  ');
  const sep = widths.map((w) => '-'.repeat(w)).join('  ');
  return [renderLine(headers), sep, ...body.map(renderLine)].join('\n');
}

function printUsage() {
  console.log([
    'Usage:',
    '  node scripts/replay-board.mjs --fixture <path> [--expected <path>] [--json]',
    '  node scripts/replay-board.mjs --board <dir-or-file> [--expected <path>] [--json]',
  ].join('\n'));
}

function main() {
  let opts;
  try {
    opts = parseArgs(argv.slice(2));
  } catch (error) {
    console.error(`Error: ${error.message}`);
    printUsage();
    exit(1);
  }

  if (opts.help) {
    printUsage();
    exit(0);
  }

  if ((opts.fixture && opts.board) || (!opts.fixture && !opts.board)) {
    console.error('Error: Specify exactly one of --fixture <path> or --board <path>');
    printUsage();
    exit(1);
  }

  try {
    const targetFile = opts.fixture
      ? resolve(opts.fixture)
      : resolveBoardFile(opts.board);
    const expectedFile = opts.expected
      ? resolve(opts.expected)
      : (opts.fixture ? join(dirname(targetFile), 'expected.json') : null);

    const ledgerDoc = readJsonReadOnly(targetFile);
    const { tasks, meta } = extractLedger(ledgerDoc);
    const stats = computeStats(tasks);
    const expected = expectedFile ? readJsonReadOnly(expectedFile) : null;

    if (opts.json) {
      console.log(JSON.stringify(stats, null, 2));
    } else {
      const modeLabel = opts.fixture ? 'FIXTURE' : 'BOARD (read-only)';
      console.log(`Source [${modeLabel}]: ${targetFile}`);
      if (meta.schemaVersion !== undefined || meta.revision !== undefined) {
        console.log(
          `Ledger: schemaVersion=${meta.schemaVersion ?? 'n/a'} revision=${meta.revision ?? 'n/a'} timeZone=${meta.timeZone ?? 'n/a'}`
        );
      }
      if (expectedFile) {
        console.log(`Expected: ${expectedFile}`);
      }
      console.log('');
      const rows = buildRows(stats, expected);
      console.log(formatTable(rows, expected !== null));
      if (expected !== null) {
        const mismatches = rows.filter((r) => r.match === false);
        console.log('');
        if (mismatches.length === 0) {
          console.log('Status: PASS (all metrics match expected.json)');
        } else {
          console.error(`Status: FAIL (${mismatches.length} mismatch(es))`);
          exit(1);
        }
      }
      return;
    }

    if (expected !== null) {
      const mismatches = buildRows(stats, expected).filter((r) => r.match === false);
      if (mismatches.length > 0) {
        exit(1);
      }
    }
  } catch (error) {
    console.error(`Error: ${error.message}`);
    exit(1);
  }
}

main();
