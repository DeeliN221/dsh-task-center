#!/usr/bin/env node
/**
 * Pack `dsh-task-center` and verify the tarball a fresh install would receive.
 *
 * Usage:
 *   node scripts/package-bundle.mjs
 *   node scripts/package-bundle.mjs [--root <tree>] [--out <dir>] [--json]
 *
 * Uses `npm pack --pack-destination <dir>` only: no dependency install, no
 * registry access. The resulting `.tgz` is then read back with the node builtin
 * zlib/gzip pair (no `tar` binary, no npm dependency) and checked for the files
 * a standard DSH bundle must ship, plus the absence of `node_modules` / `.git`.
 *
 * Prints the absolute tarball path and its sha256 so a deployment can be pinned
 * by hash. Exit 1 when packing fails or any archive check fails.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { argv, exit } from 'node:process';
import { gunzipSync } from 'node:zlib';

const PACKAGE_NAME = 'dsh-task-center';
const DEFAULT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REQUIRED_ENTRIES = [
  'package.json',
  'lib/index.mjs',
  'modules/dispatch/index.mjs',
  'modules/dispatch/protocol.mjs',
  'modules/dispatch/transport.mjs',
  'modules/dispatch/execution.mjs',
  'modules/dispatch/native.mjs',
  'modules/dispatch/coordinator.mjs',
  'modules/dispatch/ledger.mjs',
  'modules/dispatch/artifacts.mjs',
  'modules/dispatch/types.mjs',
  'client/index.js',
  'cordis.patch.yml',
  'icon.svg',
  'locale/zh.json',
  'vendor/task-board/lib/index.js',
];
const FORBIDDEN_SEGMENTS = ['node_modules', '.git'];

/** @param {string[]} args */
function parseArgs(args) {
  const opts = { root: DEFAULT_ROOT, out: join(tmpdir(), 'dsh-task-center-pack'), json: false, help: false };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--root' && i + 1 < args.length) {
      opts.root = resolve(args[i += 1]);
    } else if (arg === '--out' && i + 1 < args.length) {
      opts.out = resolve(args[i += 1]);
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }
  return opts;
}

function printUsage() {
  console.log([
    'Usage:',
    '  node scripts/package-bundle.mjs [--root <tree>] [--out <dir>] [--json]',
    '',
    '  --root <tree>  package root to pack (default: repository root)',
    '  --out <dir>    destination directory for the tarball (default: <tmp>/dsh-task-center-pack)',
    '  --json         emit a machine-readable report',
  ].join('\n'));
}

/** @param {Buffer} buffer @param {number} start @param {number} length */
function readCString(buffer, start, length) {
  const slice = buffer.subarray(start, start + length);
  const end = slice.indexOf(0);
  return (end === -1 ? slice : slice.subarray(0, end)).toString('utf8').replace(/\s+$/, '');
}

/** @param {Buffer} header */
function isUstar(header) {
  return readCString(header, 257, 6).startsWith('ustar');
}

/** @param {string} field */
function parseOctal(field) {
  const trimmed = field.replace(/\0+$/, '').trim();
  if (trimmed === '') return 0;
  const value = Number.parseInt(trimmed, 8);
  return Number.isFinite(value) ? value : 0;
}

/**
 * List tar entries from a gzipped tarball without shelling out to `tar`.
 * Handles ustar prefixes plus pax (`x`) and GNU long-name (`L`) overrides.
 * @param {string} filePath
 * @returns {Array<{path: string, size: number, type: string}>}
 */
function readTarGz(filePath) {
  const buffer = gunzipSync(readFileSync(filePath));
  const entries = [];
  let offset = 0;
  let pendingPath = null;
  while (offset + 512 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const size = parseOctal(readCString(header, 124, 12));
    const typeflag = String.fromCharCode(header[156] || 48);
    const dataStart = offset + 512;
    const dataEnd = Math.min(dataStart + size, buffer.length);
    const nextOffset = dataStart + Math.ceil(size / 512) * 512;

    if (typeflag === 'x' || typeflag === 'g' || typeflag === 'L') {
      const payload = buffer.subarray(dataStart, dataEnd).toString('utf8');
      if (typeflag === 'L') pendingPath = payload.replace(/\0+$/, '');
      else {
        const match = payload.match(/^\d+ path=([\s\S]*?)\n/m);
        if (match) pendingPath = match[1];
      }
      offset = nextOffset;
      continue;
    }

    const prefix = isUstar(header) ? readCString(header, 345, 155) : '';
    const rawName = readCString(header, 0, 100);
    const name = pendingPath ?? (prefix ? `${prefix}/${rawName}` : rawName);
    if (name !== '') entries.push({ path: name, size, type: typeflag === '\0' ? '0' : typeflag });
    pendingPath = null;
    offset = nextOffset;
  }
  return entries;
}

/** @param {string} entryPath */
function normalizeArchivePath(entryPath) {
  let value = entryPath.replace(/^\.\//, '');
  if (value.startsWith('package/')) value = value.slice('package/'.length);
  return value;
}

/** @param {string} filePath */
function sha256(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

/**
 * Run `npm pack` and return the produced tarball's absolute path.
 * @param {string} root @param {string} outDir
 */
function pack(root, outDir) {
  mkdirSync(outDir, { recursive: true });
  let stdout;
  try {
    stdout = execFileSync('npm', ['pack', '--pack-destination', outDir, '--json'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, npm_config_audit: 'false', npm_config_fund: 'false', npm_config_update_notifier: 'false' },
    });
  } catch (error) {
    const stderr = String(error.stderr || '').trim();
    throw new Error(`npm pack failed (${error.status ?? 'unknown'}): ${stderr || error.message}`);
  }

  let filename = null;
  try {
    const parsed = JSON.parse(stdout);
    const records = Array.isArray(parsed) ? parsed : [parsed];
    const match = records.find((record) => record && record.name === PACKAGE_NAME) ?? records[0];
    if (match && typeof match.filename === 'string') filename = match.filename;
  } catch {
    filename = null;
  }

  if (!filename) {
    const candidates = readdirSync(outDir)
      .filter((entry) => entry.endsWith('.tgz'))
      .map((entry) => join(outDir, entry))
      .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
    if (candidates.length === 0) throw new Error(`npm pack produced no tarball in ${outDir}`);
    return candidates[0];
  }
  const absolute = isAbsolute(filename) ? filename : join(outDir, filename);
  if (!existsSync(absolute)) throw new Error(`npm pack reported a missing tarball: ${absolute}`);
  return absolute;
}

function main() {
  let opts;
  try {
    opts = parseArgs(argv.slice(2));
  } catch (error) {
    console.error(`Error: ${error.message}`);
    printUsage();
    exit(2);
  }
  if (opts.help) {
    printUsage();
    return;
  }

  const root = opts.root;
  const pkgPath = join(root, 'package.json');
  if (!existsSync(pkgPath)) {
    console.error(`Error: package.json not found under ${root}`);
    exit(2);
  }

  let pkg;
  try {
    pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  } catch (error) {
    console.error(`Error: unparseable package.json: ${error.message}`);
    exit(2);
  }
  if (pkg.name !== PACKAGE_NAME) {
    console.error(`Error: ${pkgPath} declares name=${JSON.stringify(pkg.name)}, expected ${PACKAGE_NAME}`);
    exit(2);
  }

  let tarball;
  let entries;
  try {
    tarball = pack(root, opts.out);
    entries = readTarGz(tarball);
  } catch (error) {
    console.error(`Error: ${error.message}`);
    exit(1);
  }

  const files = new Map();
  for (const entry of entries) {
    const normalized = normalizeArchivePath(entry.path);
    if (!files.has(normalized)) files.set(normalized, entry);
  }

  const checks = REQUIRED_ENTRIES.map((required) => {
    const entry = files.get(required);
    if (!entry) return { id: required, ok: false, detail: 'missing from tarball' };
    if (entry.type !== '0') return { id: required, ok: false, detail: `present but type=${entry.type} (not a regular file)` };
    return { id: required, ok: true, detail: `${entry.size} bytes` };
  });

  const offenders = [];
  for (const entry of entries) {
    const segments = entry.path.replace(/^\.\//, '').split('/');
    const hit = segments.find((segment) => FORBIDDEN_SEGMENTS.includes(segment));
    if (hit) offenders.push({ path: entry.path, segment: hit });
  }
  checks.push({
    id: 'archive.no-node_modules-or-git',
    ok: offenders.length === 0,
    detail: offenders.length === 0
      ? 'no node_modules / .git entries'
      : `${offenders.length} forbidden entry(s): ${offenders.slice(0, 5).map((o) => o.path).join(', ')}`,
  });

  const failed = checks.filter((row) => !row.ok);
  const ok = failed.length === 0;
  const report = {
    root,
    tarball,
    sizeBytes: statSync(tarball).size,
    sha256: sha256(tarball),
    entryCount: entries.length,
    ok,
    checks,
  };

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log('dsh-task-center bundle package');
    console.log(`root: ${root}`);
    console.log(`tarball: ${report.tarball}`);
    console.log(`size: ${report.sizeBytes} bytes`);
    console.log(`sha256: ${report.sha256}`);
    console.log(`entries: ${report.entryCount}`);
    console.log('');
    for (const row of checks) {
      console.log(`  ${row.ok ? 'PASS' : 'FAIL'}  ${row.id.padEnd(36)}  ${row.detail}`);
    }
    console.log('');
    console.log('Install spec:');
    console.log(`  file:${report.tarball}`);
    console.log('');
    console.log(ok ? 'Result: PASS' : `Result: FAIL (${failed.length} check(s) failed)`);
  }

  if (!ok) exit(1);
}

main();
