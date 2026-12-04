#!/usr/bin/env node
/**
 * Self-check for the single client asset `client/index.js`.
 *
 * Runs the asset in a bare `vm` context with a fake `window.__ModuleLoader__`,
 * exactly as the browser loader would, and asserts the merged packaging contract:
 *   - every expected module id is registered by this one file;
 *   - no id is registered twice (a duplicate registration means two competing
 *     factories for the same module id);
 *   - the absorbed board factory still evaluates to a plugin definition that
 *     carries `apply` and `inject`, i.e. requiring it yields something mountable.
 *
 * This is a packaging check, not a runtime check: it never mounts a plugin and
 * never touches a network, a DOM or a real React.
 *
 * Usage: node scripts/check-client-asset.mjs [--file client/index.js]
 */
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import vm from 'node:vm';

const ROOT = new URL('../', import.meta.url);
const DEFAULT_ASSET = 'client/index.js';

/** One module a client asset registers with the loader facade. */
interface LoadEntry {
  id: string;
  factory(require: (specifier: string) => unknown): unknown;
}

/** One evaluated asset: its registrations and the ids it registered twice. */
interface LoadedAsset {
  entries: Map<string, LoadEntry>;
  duplicates: string[];
  order: string[];
}

/** What one asset check observed, as both the CLI and the test suite read it. */
interface AssetReport {
  ok: boolean;
  filename: string;
  problems: string[];
  order: string[];
  materialized: {keys: string[]; requires: string[]} | null;
  duplicates?: string[];
}

/** Ids this asset must register: the deep-link helper, the panel, the boarded
 *  UI, and the scheduled-session mark whose host half this plugin also owns. */
export const EXPECTED_IDS: readonly string[] = [
  'dsh-session-links-navigation',
  'dsh-task-center',
  '@linxin666/dsh-client-ui-task-board',
  'dsh-scheduled-mark',
];

/** A require() that answers itself, so module top-level code evaluates without a runtime. */
function permissiveRequire(asked: Set<string>): (specifier: string) => unknown {
  return (spec: string) => {
    asked.add(spec);
    return new Proxy({}, {get: () => () => ({})});
  };
}

/** Evaluate the asset against a fake registration facade. */
export function loadAsset(source: string, {filename = DEFAULT_ASSET}: {filename?: string} = {}): LoadedAsset {
  const entries = new Map<string, LoadEntry>();
  const duplicates: string[] = [];
  const order: string[] = [];
  const load = (entry: LoadEntry) => {
    order.push(entry.id);
    if (entries.has(entry.id)) duplicates.push(entry.id);
    else entries.set(entry.id, entry);
  };
  const context = {window: {__ModuleLoader__: {load}}, console, setTimeout, clearTimeout, queueMicrotask};
  vm.runInNewContext(source, context, {filename});
  return {entries, duplicates, order};
}

/**
 * Check one asset source. Returns a plain report instead of throwing so both the
 * CLI and the test suite read the same facts.
 */
export function checkAsset(source: string, {filename = DEFAULT_ASSET}: {filename?: string} = {}): AssetReport {
  const problems: string[] = [];
  let loaded: LoadedAsset;
  try {
    loaded = loadAsset(source, {filename});
  } catch (error) {
    return {ok: false, filename, problems: [`asset did not evaluate: ${(error as {message?: string} | undefined)?.message ?? error}`], order: [], materialized: null};
  }
  const {entries, duplicates, order} = loaded;
  for (const id of duplicatedIds(order)) problems.push(`"${id}" is registered more than once`);
  for (const id of EXPECTED_IDS) if (!entries.has(id)) problems.push(`"${id}" is not registered`);
  for (const [id, entry] of entries) {
    if (typeof entry.factory !== 'function') problems.push(`"${id}" was registered without a factory function`);
  }
  const unexpected = [...entries.keys()].filter((id) => !EXPECTED_IDS.includes(id));
  if (unexpected.length > 0) problems.push(`unexpected extra registration: ${unexpected.join(', ')}`);

  let materialized: {keys: string[]; requires: string[]} | null = null;
  const board = entries.get('@linxin666/dsh-client-ui-task-board');
  if (board && typeof board.factory === 'function') {
    const asked = new Set<string>();
    try {
      const exports = board.factory(permissiveRequire(asked)) as {apply?: unknown; inject?: unknown} | undefined;
      const keys = Object.keys(exports ?? {}).sort();
      materialized = {keys, requires: [...asked].sort()};
      if (typeof exports?.apply !== 'function') problems.push('board factory did not export apply()');
      if (!Array.isArray(exports?.inject)) problems.push('board factory did not export an inject declaration');
    } catch (error) {
      problems.push(`board factory failed to evaluate: ${(error as {message?: string} | undefined)?.message ?? error}`);
    }
  }
  return {ok: problems.length === 0, filename, problems, order, materialized, duplicates};
}

function duplicatedIds(order: readonly string[]): string[] {
  const seen = new Set<string>();
  const duplicated = new Set<string>();
  for (const id of order) {
    if (seen.has(id)) duplicated.add(id);
    seen.add(id);
  }
  return [...duplicated];
}

function main(argv: readonly string[]): number {
  const index = argv.indexOf('--file');
  const relative = index === -1 ? DEFAULT_ASSET : argv[index + 1];
  if (!relative) {
    console.error('check-client-asset: --file needs a path');
    return 1;
  }
  let source;
  try {
    source = readFileSync(new URL(relative, ROOT), 'utf8');
  } catch (error) {
    const failure = error as {code?: string; message?: string};
    console.error(`check-client-asset: cannot read ${relative} (${failure.code ?? failure.message})`);
    return 1;
  }
  const report = checkAsset(source, {filename: relative});
  if (!report.ok) {
    for (const problem of report.problems) console.error(`check-client-asset: ${problem}`);
    return 1;
  }
  const {order, materialized} = report;
  console.log(`check-client-asset: ${relative} registers ${order.length} modules (${Buffer.byteLength(source)} bytes)`);
  for (const id of order) console.log(`  - ${id}`);
  if (materialized) {
    console.log(`  board exports: ${materialized.keys.join(', ')}`);
    console.log(`  board requires: ${materialized.requires.join(', ')}`);
  }
  console.log('check-client-asset: ok');
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
