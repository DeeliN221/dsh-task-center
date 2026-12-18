#!/usr/bin/env node
/**
 * Bundle readiness verifier for `dsh-task-center` 0.2.x (task-board absorbed).
 *
 * Usage:
 *   node scripts/verify-bundle.mjs
 *   node scripts/verify-bundle.mjs --root <tree> [--json] [--quiet]
 *
 * Every check prints one PASS/FAIL line; the process exits 1 as soon as any
 * check fails, so it can gate install and packaging directly.
 *
 * Contract (`MERGE-SPEC.md`, `docs/standard-bundle.md`):
 *   - package.json is the merged standard-bundle manifest;
 *   - `cordis.patch.yml` holds one `insert` row, `id: dsh-task-center`, and
 *     never mentions `ui-task-board`;
 *   - the host entry mounts `lib/vendor-board.mjs` and provides `taskBoard`
 *     exactly once;
 *   - shipped code holds no `/data/dsh` literal outside tests and comments;
 *   - `locale/zh.json` and `locale/en.json` carry the same key set;
 *   - the vendored board keeps its entry point and license.
 *
 * The script is read-only and dependency-free: node builtins only, no network.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { argv, exit } from 'node:process';

const PACKAGE_NAME = 'dsh-task-center';
const REQUIRED_EXPORTS = ['.', './package.json', './client', './icon', './locale/*.json', './dispatch'];
const REQUIRED_FILES = ['lib', 'modules', 'client', 'vendor', 'locale', 'scripts', 'cordis.patch.yml'];
/**
 * The browser half carries one feature only: session deep-link navigation. These
 * are the module ids, routes and assets of the panel, the vendored board client,
 * the status surface and the row-ledger mark that 0.3.0 removed; their return is
 * a regression, not a feature.
 */
const CLIENT_FORBIDDEN = [
  '@linxin666/dsh-client-ui-task-board',
  'dsh-scheduled-mark',
  'session-links-status',
  '/plugins/dsh-task-center/panel',
  '/plugins/dsh-scheduled-mark/ids',
];
/** Every file the client directory may contain; anything else is an unshipped asset. */
const CLIENT_ASSETS = ['index.js'];
const FORBIDDEN_ROOT = '/data/dsh';
const SCAN_DIRS = ['lib', 'modules'];
const SCAN_EXTS = ['.mjs', '.js'];
const SKIP_DIR_NAMES = new Set(['node_modules', 'test', 'test-support', 'vendor']);
const DEFAULT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** @param {string[]} args */
function parseArgs(args) {
  const opts = { root: DEFAULT_ROOT, json: false, quiet: false, help: false };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--quiet') {
      opts.quiet = true;
    } else if (arg === '--root' && i + 1 < args.length) {
      opts.root = resolve(args[i += 1]);
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`);
    }
  }
  return opts;
}

function printUsage() {
  console.log([
    'Usage:',
    '  node scripts/verify-bundle.mjs [--root <tree>] [--json] [--quiet]',
    '',
    '  --root <tree>  package root to verify (default: repository root)',
    '  --json         emit a machine-readable report instead of the PASS/FAIL list',
    '  --quiet        print only FAIL lines and the summary',
  ].join('\n'));
}

/** @param {string} filePath */
function isFile(filePath) {
  try {
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

/** @param {string} dirPath */
function isDirectory(dirPath) {
  try {
    return statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

/** @param {string} filePath */
function readText(filePath) {
  return readFileSync(filePath, 'utf8');
}

/** @param {string} filePath */
function readJson(filePath) {
  return JSON.parse(readText(filePath));
}

/** @param {string} text @param {RegExp} re */
function countMatches(text, re) {
  const global = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
  return [...text.matchAll(global)].length;
}

/** @param {string} spec @returns {string[]} */
function normalizeEntry(spec) {
  let value = String(spec).trim().replace(/^\.\//, '').replace(/\/+$/, '');
  if (value.endsWith('/**')) value = value.slice(0, -3);
  return value === '' ? [] : [value];
}

/**
 * Blank out comments while keeping the source length and line numbers intact,
 * so a `/data/dsh` literal inside a comment can be told apart from real code.
 * Strings and template literals are preserved: a hardcoded root inside a string
 * is still a violation.
 * @param {string} source
 */
function blankComments(source) {
  const out = source.split('');
  const length = source.length;
  /** @type {Array<{mode: 'code'|'single'|'double'|'template', depth?: number, interp?: boolean}>} */
  const stack = [{ mode: 'code' }];
  const blank = (from, to) => {
    for (let k = from; k < to && k < length; k += 1) {
      if (out[k] !== '\n') out[k] = ' ';
    }
  };

  let i = 0;
  while (i < length) {
    const top = stack[stack.length - 1];
    const ch = source[i];
    const next = source[i + 1];

    if (top.mode === 'code') {
      if (ch === '/' && next === '/') {
        const start = i;
        i += 2;
        while (i < length && source[i] !== '\n') i += 1;
        blank(start, i);
        continue;
      }
      if (ch === '/' && next === '*') {
        const start = i;
        i += 2;
        while (i < length && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
        i = Math.min(length, i + 2);
        blank(start, i);
        continue;
      }
      if (ch === "'") { stack.push({ mode: 'single' }); i += 1; continue; }
      if (ch === '"') { stack.push({ mode: 'double' }); i += 1; continue; }
      if (ch === '`') { stack.push({ mode: 'template' }); i += 1; continue; }
      if (top.interp) {
        if (ch === '{') { top.depth = (top.depth ?? 0) + 1; i += 1; continue; }
        if (ch === '}') {
          if ((top.depth ?? 0) === 0) { stack.pop(); i += 1; continue; }
          top.depth = (top.depth ?? 0) - 1;
          i += 1;
          continue;
        }
      }
      i += 1;
      continue;
    }

    if (top.mode === 'single' || top.mode === 'double') {
      if (ch === '\\') { i += 2; continue; }
      if ((top.mode === 'single' && ch === "'") || (top.mode === 'double' && ch === '"')) {
        stack.pop();
        i += 1;
        continue;
      }
      i += 1;
      continue;
    }

    // template literal
    if (ch === '\\') { i += 2; continue; }
    if (ch === '`') { stack.pop(); i += 1; continue; }
    if (ch === '$' && next === '{') { stack.push({ mode: 'code', depth: 0, interp: true }); i += 2; continue; }
    i += 1;
  }
  return out.join('');
}

/**
 * Collect `*.mjs` / `*.js` files under the given directories, skipping tests,
 * `node_modules` and vendored trees.
 * @param {string} root @param {string[]} dirs @returns {string[]}
 */
function collectSourceFiles(root, dirs) {
  const files = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (SKIP_DIR_NAMES.has(entry.name)) continue;
        walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      if (!SCAN_EXTS.some((ext) => entry.name.endsWith(ext))) continue;
      if (/\.test\.(?:mjs|js)$/.test(entry.name)) continue;
      files.push(full);
    }
  };
  for (const dir of dirs) walk(join(root, dir));
  return files;
}

/**
 * Find hardcoded `/data/dsh` literals outside comments and tests.
 * @param {string} root
 */
function scanHardcodedRoots(root) {
  const violations = [];
  const commentOnly = [];
  for (const file of collectSourceFiles(root, SCAN_DIRS)) {
    const raw = readText(file);
    const scannable = blankComments(raw);
    const rawLines = raw.split('\n');
    const codeLines = scannable.split('\n');
    for (let index = 0; index < rawLines.length; index += 1) {
      const rawLine = rawLines[index];
      if (!rawLine.includes(FORBIDDEN_ROOT)) continue;
      const rel = relative(root, file).split(sep).join('/');
      const entry = { file: rel, line: index + 1, text: rawLine.trim().slice(0, 120) };
      if (codeLines[index].includes(FORBIDDEN_ROOT)) violations.push(entry);
      else commentOnly.push({ file: rel, line: index + 1 });
    }
  }
  return { violations, commentOnly };
}

/**
 * Extract the module ids of every `__ModuleLoader__.load({ id: '…' })` call.
 * @param {string} text
 */
function extractLoaderIds(text) {
  const ids = [];
  const re = /__ModuleLoader__\.load\s*\(/g;
  for (const match of text.matchAll(re)) {
    const window = text.slice(match.index, match.index + 800);
    const idMatch = window.match(/\bid\s*:\s*(['"])([^'"]*)\1/);
    ids.push(idMatch ? idMatch[2] : null);
  }
  return ids;
}

/**
 * Extract the insert-row id of a bundle patch. Handles both the block form
 * (`- insert:` followed by a list) and the inline form.
 * @param {string} text
 */
function extractInsertId(text) {
  const lines = text.split('\n');
  const insertIndex = lines.findIndex((line) => /^\s*(?:-\s+)?insert\s*:/.test(line));
  if (insertIndex === -1) return null;
  const insertLine = lines[insertIndex];
  const inlineId = insertLine.match(/\bid\s*:\s*(['"]?)([^,'"\]}]+)\1/);
  if (inlineId) return inlineId[2].trim();
  const baseIndent = insertLine.match(/^\s*/)[0].length;
  for (let i = insertIndex + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trim() === '' || line.trim().startsWith('#')) continue;
    const indent = line.match(/^\s*/)[0].length;
    if (indent <= baseIndent) break;
    const idMatch = line.match(/^\s*-\s*id\s*:\s*(['"]?)([^'"#]+?)\1\s*(?:#.*)?$/);
    if (idMatch) return idMatch[2].trim();
  }
  return null;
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
  if (!isDirectory(root)) {
    console.error(`Error: not a directory: ${root}`);
    exit(2);
  }

  const pkgPath = join(root, 'package.json');
  const state = { pkg: null, pkgError: null, patch: null, patchError: null, host: null, hostError: null };
  try {
    state.pkg = readJson(pkgPath);
  } catch (error) {
    state.pkgError = isFile(pkgPath) ? `unparseable package.json: ${error.message}` : 'package.json missing';
  }

  const patchPath = join(root, 'cordis.patch.yml');
  try {
    state.patch = readText(patchPath);
  } catch {
    state.patchError = 'cordis.patch.yml missing';
  }

  const hostPath = join(root, 'lib', 'index.mjs');
  try {
    state.host = readText(hostPath);
  } catch {
    state.hostError = 'lib/index.mjs missing';
  }

  const requirePkg = () => {
    if (state.pkgError) throw new Error(state.pkgError);
    return state.pkg;
  };
  const requirePatch = () => {
    if (state.patchError) throw new Error(state.patchError);
    return state.patch;
  };
  const requireHost = () => {
    if (state.hostError) throw new Error(state.hostError);
    return state.host;
  };

  /** @type {Array<{group: string, id: string, fn: () => {ok: boolean, detail: string}}>} */
  const checks = [];
  const add = (group, id, fn) => checks.push({ group, id, fn });
  const notes = [];

  // ---- package.json -------------------------------------------------------
  add('package.json', 'pkg.name', () => {
    const pkg = requirePkg();
    return { ok: pkg.name === PACKAGE_NAME, detail: `name=${JSON.stringify(pkg.name ?? null)}` };
  });
  add('package.json', 'pkg.version', () => {
    const pkg = requirePkg();
    const version = String(pkg.version ?? '');
    const ok = /^0\.[234]\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version);
    return { ok, detail: ok ? `version=${version}` : `version=${JSON.stringify(pkg.version ?? null)} is not 0.2.x/0.3.x/0.4.x` };
  });
  add('package.json', 'pkg.private', () => {
    const pkg = requirePkg();
    return { ok: pkg.private === false, detail: `private=${JSON.stringify(pkg.private ?? null)} (must be false)` };
  });
  add('package.json', 'pkg.icon', () => {
    const pkg = requirePkg();
    const icon = typeof pkg.icon === 'string' ? pkg.icon.trim() : '';
    if (icon === '') return { ok: false, detail: 'icon missing' };
    const target = resolve(root, icon);
    return { ok: isFile(target), detail: `icon=${icon}${isFile(target) ? '' : ' (file not found)'}` };
  });
  add('package.json', 'pkg.exports', () => {
    const pkg = requirePkg();
    const exportsField = pkg.exports && typeof pkg.exports === 'object' ? pkg.exports : {};
    const keys = Object.keys(exportsField);
    const required = REQUIRED_EXPORTS;
    const missing = required.filter((key) => !keys.includes(key));
    return {
      ok: missing.length === 0,
      detail: missing.length === 0 ? `exports=${required.join(' ')}` : `missing exports: ${missing.join(', ')}`,
    };
  });
  add('package.json', 'pkg.files', () => {
    const pkg = requirePkg();
    const listed = Array.isArray(pkg.files) ? pkg.files.flatMap(normalizeEntry) : [];
    const missing = REQUIRED_FILES.filter((entry) => !listed.includes(entry));
    return {
      ok: missing.length === 0,
      detail: missing.length === 0 ? `files covers ${REQUIRED_FILES.join(' ')}` : `missing files entries: ${missing.join(', ')}`,
    };
  });
  add('package.json', 'pkg.engines.dsh', () => {
    const pkg = requirePkg();
    const range = typeof pkg.engines?.dsh === 'string' ? pkg.engines.dsh.trim() : '';
    if (range === '') return { ok: false, detail: 'engines.dsh missing' };
    const ok = range.startsWith('>=0.2.2-rc.1');
    return { ok, detail: ok ? `engines.dsh=${range}` : `engines.dsh=${range} does not start with >=0.2.2-rc.1` };
  });
  add('package.json', 'pkg.dsh.bundle.patch', () => {
    const pkg = requirePkg();
    const patch = typeof pkg.dsh?.bundle?.patch === 'string' ? pkg.dsh.bundle.patch.trim() : '';
    if (patch === '') return { ok: false, detail: 'dsh.bundle.patch missing' };
    const target = resolve(root, patch);
    return { ok: isFile(target), detail: `dsh.bundle.patch=${patch}${isFile(target) ? '' : ' (file not found)'}` };
  });
  add('package.json', 'pkg.dsh.manifestVersion', () => {
    const pkg = requirePkg();
    const value = pkg.dsh?.manifestVersion;
    return { ok: value === 1, detail: `dsh.manifestVersion=${JSON.stringify(value ?? null)} (expected 1)` };
  });

  // ---- cordis.patch.yml ---------------------------------------------------
  add('cordis.patch.yml', 'patch.single-insert', () => {
    const text = requirePatch();
    const count = text.split('\n').filter((line) => /^\s*(?:-\s+)?insert\s*:/.test(line)).length;
    return { ok: count === 1, detail: `insert rows=${count} (expected 1)` };
  });
  add('cordis.patch.yml', 'patch.insert-id', () => {
    const text = requirePatch();
    const id = extractInsertId(text);
    return { ok: id === PACKAGE_NAME, detail: `insert id=${JSON.stringify(id)} (expected ${PACKAGE_NAME})` };
  });
  add('cordis.patch.yml', 'patch.no-legacy-id', () => {
    const text = requirePatch();
    const count = countMatches(text, /ui-task-board/g);
    return { ok: count === 0, detail: `occurrences of ui-task-board=${count} (expected 0)` };
  });

  // ---- client -------------------------------------------------------------
  // 0.3.1 restores one browser behaviour — session deep links — so a client entry
  // exists again. The gate admits exactly that and keeps the panel, the vendored
  // board client and the session-row schedule mark that 0.3.0 removed from
  // riding back in on it.
  const clientDir = join(root, 'client');
  const clientBundle = join(clientDir, 'index.js');
  add('client', 'client.declared', () => {
    const pkg = requirePkg();
    const decl = pkg.dsh !== null && typeof pkg.dsh === 'object' ? pkg.dsh.client : undefined;
    const platform = decl !== null && typeof decl === 'object' && typeof decl.platform === 'string' ? decl.platform : '';
    const entry = pkg.exports !== null && typeof pkg.exports === 'object' ? pkg.exports['./client'] : undefined;
    const inject = decl !== null && typeof decl === 'object' && Array.isArray(decl.inject) ? decl.inject : [];
    const injectOk = inject.every((name) => typeof name === 'string' && /^@[a-z0-9-]+\/[a-z0-9._-]+$/.test(name));
    const bundled = typeof entry === 'string' && isFile(resolve(root, entry));
    const ok = platform === 'web' && bundled && injectOk;
    return {
      ok,
      detail: `platform=${JSON.stringify(platform === '' ? null : platform)} exports./client=${JSON.stringify(entry ?? null)}`
        + ` bundle=${bundled ? 'present' : 'missing'} inject=${inject.length} package name(s)`
        + ' (expected web + existing bundle + package names)',
    };
  });
  add('client', 'client.deep-link-module', () => {
    if (!isFile(clientBundle)) return { ok: false, detail: 'client/index.js missing' };
    const text = readText(clientBundle);
    // The boot graph asks a package's script for the package id; the module keeps its 0.2.x id.
    const packageRow = /__ModuleLoader__\.load\(\{\s*id:\s*'dsh-task-center'/.test(text);
    const moduleRow = /__ModuleLoader__\.load\(\{\s*id:\s*'dsh-session-links-navigation'/.test(text);
    const ok = packageRow && moduleRow;
    return {
      ok,
      detail: `${packageRow ? 'registers dsh-task-center' : 'does not register the package id'}; `
        + `${moduleRow ? 'registers dsh-session-links-navigation' : 'does not register the deep-link module'}`,
    };
  });
  add('client', 'client.no-removed-ui', () => {
    if (!isFile(clientBundle)) return { ok: false, detail: 'client/index.js missing' };
    const text = readText(clientBundle);
    const hits = CLIENT_FORBIDDEN.filter((token) => text.includes(token));
    return {
      ok: hits.length === 0,
      detail: hits.length === 0
        ? 'no panel / board / status / row-mark client assets'
        : `forbidden client assets present: ${hits.join(', ')}`,
    };
  });
  add('client', 'client.assets-scoped', () => {
    if (!isDirectory(clientDir)) return { ok: false, detail: 'client directory missing' };
    const entries = readdirSync(clientDir, { withFileTypes: true }).map((entry) => entry.name).sort();
    const extra = entries.filter((name) => !CLIENT_ASSETS.includes(name));
    return {
      ok: extra.length === 0,
      detail: extra.length === 0
        ? `client/ holds ${CLIENT_ASSETS.join(' ')}`
        : `client/ holds undeclared assets: ${extra.join(', ')}`,
    };
  });

  // ---- host ---------------------------------------------------------------
  add('host', 'host.entry-exists', () => {
    const host = requireHost();
    return { ok: true, detail: `lib/index.mjs ${host.length} bytes` };
  });
  add('host', 'host.mounts-vendor-board', () => {
    const host = requireHost();
    const referenced = /vendor-board(?:\.mjs)?['"]/.test(host);
    const wrapper = isFile(join(root, 'lib', 'vendor-board.mjs'));
    const ok = referenced && wrapper;
    const detail = [
      referenced ? 'lib/index.mjs references vendor-board' : 'lib/index.mjs does not reference vendor-board.mjs',
      wrapper ? 'lib/vendor-board.mjs present' : 'lib/vendor-board.mjs missing',
    ].join('; ');
    return { ok, detail };
  });
  // Two acceptable shapes: the plugin calls ctx.provide('taskBoard') itself, or
  // it mounts the vendored board host whose apply publishes that one service.
  // Either way lib/ must not publish it twice, and the adapter must be wired
  // from the entry file (a present but unmounted adapter publishes nothing).
  add('host', 'host.provides-taskboard-once', () => {
    const host = requireHost();
    const adapterPath = join(root, 'lib', 'vendor-board.mjs');
    const adapter = isFile(adapterPath) ? readText(adapterPath) : '';
    const adapterMounted = isFile(adapterPath) && /vendor-board(?:\.mjs)?['"]/.test(host);
    const adapterImportsBoard = /vendor[/\\]task-board[/\\]lib[/\\]index\.js/.test(adapter);
    const literal = (text) => countMatches(text, /provide\s*\(\s*(['"])taskBoard\1\s*[,)]/);
    const entryLiteral = literal(host);
    const libWide = collectSourceFiles(root, ['lib']).reduce((total, file) => total + literal(readText(file)), 0);
    if (adapterMounted && adapterImportsBoard) {
      const ok = libWide === 0;
      return {
        ok,
        detail: ok
          ? 'taskBoard published by the vendored board host mounted from lib/index.mjs (no literal provide in lib/)'
          : `literal provide('taskBoard') also present (lib-wide=${libWide}); the adapter must be the only publisher`,
      };
    }
    const ok = entryLiteral === 1 && libWide === 1;
    return {
      ok,
      detail: ok
        ? "provide('taskBoard') once"
        : `provide('taskBoard') in lib/index.mjs=${entryLiteral}, lib-wide=${libWide} (expected 1 each, or an adapter mounting vendor/task-board/lib/index.js)`,
    };
  });

  // ---- portability --------------------------------------------------------
  add('portability', 'code.no-hardcoded-dsh-home', () => {
    const { violations, commentOnly } = scanHardcodedRoots(root);
    if (commentOnly.length > 0) {
      notes.push(`comments only (allowed): ${commentOnly.map((n) => `${n.file}:${n.line}`).join(', ')}`);
    }
    if (violations.length === 0) return { ok: true, detail: `no ${FORBIDDEN_ROOT} literal in lib/ or modules/ code` };
    const shown = violations.slice(0, 6).map((v) => `${v.file}:${v.line}`).join(', ');
    const more = violations.length > 6 ? ` (+${violations.length - 6} more)` : '';
    return { ok: false, detail: `${violations.length} occurrence(s): ${shown}${more}` };
  });

  // ---- locale -------------------------------------------------------------
  add('locale', 'locale.key-parity', () => {
    const zhPath = join(root, 'locale', 'zh.json');
    const enPath = join(root, 'locale', 'en.json');
    if (!isFile(zhPath)) return { ok: false, detail: 'locale/zh.json missing' };
    if (!isFile(enPath)) return { ok: false, detail: 'locale/en.json missing' };
    const zh = Object.keys(readJson(zhPath)).sort();
    const en = Object.keys(readJson(enPath)).sort();
    const onlyZh = zh.filter((key) => !en.includes(key));
    const onlyEn = en.filter((key) => !zh.includes(key));
    if (onlyZh.length === 0 && onlyEn.length === 0) return { ok: true, detail: `zh=${zh.length} en=${en.length} key sets identical` };
    return {
      ok: false,
      detail: `zh=${zh.length} en=${en.length} only-zh=[${onlyZh.slice(0, 5).join(', ')}] only-en=[${onlyEn.slice(0, 5).join(', ')}]`,
    };
  });

  // ---- vendor -------------------------------------------------------------
  add('vendor', 'vendor.board-entry', () => {
    const entry = join(root, 'vendor', 'task-board', 'lib', 'index.js');
    if (!isFile(entry)) return { ok: false, detail: 'vendor/task-board/lib/index.js missing' };
    const text = readText(entry);
    const exported = /export\s*\{[^}]*\bapply\b[^}]*\}/.test(text)
      || /export\s+(?:async\s+)?function\s+apply\b/.test(text)
      || /export\s+(?:const|let|var)\s+apply\b/.test(text);
    return { ok: exported, detail: exported ? 'vendor entry exports apply' : 'vendor entry does not export apply' };
  });
  add('vendor', 'vendor.license', () => {
    const license = join(root, 'vendor', 'task-board', 'LICENSE');
    return { ok: isFile(license), detail: `vendor/task-board/LICENSE ${isFile(license) ? 'present' : 'missing'}` };
  });

  // ---- run ----------------------------------------------------------------
  /** @type {Array<{group: string, id: string, ok: boolean, detail: string}>} */
  const results = [];
  for (const check of checks) {
    let outcome;
    try {
      outcome = check.fn();
    } catch (error) {
      outcome = { ok: false, detail: `error: ${error.message}` };
    }
    results.push({ group: check.group, id: check.id, ok: outcome.ok === true, detail: outcome.detail });
  }

  const failed = results.filter((row) => !row.ok);
  const ok = failed.length === 0;

  if (opts.json) {
    console.log(JSON.stringify({
      root,
      ok,
      summary: { total: results.length, passed: results.length - failed.length, failed: failed.length },
      checks: results,
      notes,
    }, null, 2));
  } else {
    console.log('dsh-task-center bundle verification');
    console.log(`root: ${root}`);
    console.log('');
    let group = null;
    for (const row of results) {
      if (row.group !== group) {
        group = row.group;
        console.log(`[${group}]`);
      }
      if (opts.quiet && row.ok) continue;
      console.log(`  ${row.ok ? 'PASS' : 'FAIL'}  ${row.id.padEnd(30)}  ${row.detail}`);
    }
    for (const note of notes) console.log(`  NOTE  ${note}`);
    console.log('');
    console.log(`Summary: ${results.length} checks — ${results.length - failed.length} PASS, ${failed.length} FAIL`);
    if (!ok) {
      console.log('Result: FAIL');
      for (const row of failed) console.log(`  - ${row.id}: ${row.detail}`);
    } else {
      console.log('Result: PASS');
    }
  }

  if (!ok) exit(1);
}

main();
