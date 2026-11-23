#!/usr/bin/env node
/**
 * Build the single client asset `client/index.js`.
 *
 * One file, one IIFE, three `window.__ModuleLoader__.load()` registrations:
 *   - `dsh-session-links-navigation` (deep links, required by the panel module)
 *   - `dsh-task-center`              (this plugin's panel)
 *   - `@linxin666/dsh-client-ui-task-board` (absorbed board, vendored verbatim)
 *
 * The plugin sources are plain ES modules; this script concatenates them in
 * dependency order after removing their relative `import`s and their `export`
 * keywords, so the shared helpers live in the IIFE scope exactly as the previous
 * bundler saw them. The vendored board asset is appended byte for byte because
 * it is already a finished `load()` call and must not be rewritten.
 *
 * Deterministic by construction: output is a pure function of the inputs, so
 * `--check` regenerates and compares byte for byte.
 *
 * Usage: node scripts/build-client.mjs [--check]
 */
import {readFileSync, writeFileSync} from 'node:fs';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {buildVendorAssets} from './build-vendor.mjs';

const ROOT = new URL('../', import.meta.url);
const SOURCES = ['client/src/translations.mjs', 'client/src/panel-poll.mjs', 'client/src/client.mjs'];
const VENDOR = 'vendor/task-board/lib/client.js';
const OUTPUT = 'client/index.js';

const RELATIVE_IMPORT = /^\s*import\s+(?:[\w*{},\s$]+?\s+from\s+)?['"]\.\/[^'"]+['"];?\s*$/;
const SIDE_EFFECT_IMPORT = /^\s*import\s+['"]\.\/[^'"]+['"];?\s*$/;
const EXPORT_DECLARATION = /^(\s*)export\s+(?=(?:async\s+)?(?:const|let|var|function|class)\b)/;
const LEFTOVER_MODULE_SYNTAX = /^\s*(?:import|export)\b/;

function read(relative) {
  return readFileSync(new URL(relative, ROOT), 'utf8').replace(/\r\n/g, '\n');
}

/**
 * Inline one relative-imported ES module into shared script scope. Only the two
 * forms these sources use are accepted; anything else fails loudly instead of
 * silently producing a broken asset.
 */
function inlineModule(relative, text) {
  const lines = text.split('\n');
  const kept = [];
  lines.forEach((line, index) => {
    if (RELATIVE_IMPORT.test(line) || SIDE_EFFECT_IMPORT.test(line)) return;
    const exported = EXPORT_DECLARATION.test(line);
    if (!exported && LEFTOVER_MODULE_SYNTAX.test(line)) {
      throw new Error(`${relative}:${index + 1}: unsupported module syntax after inlining: ${line.trim()}`);
    }
    kept.push(exported ? line.replace(EXPORT_DECLARATION, '$1') : line);
  });
  return kept.join('\n').replace(/^\n+/, '').replace(/\s+$/, '');
}

export function buildClientAsset() {
  const body = ['(() => {'];
  for (const relative of SOURCES) {
    body.push(`  // ${relative}`, '', inlineModule(relative, read(relative)), '');
  }
  body.push(`  // ${VENDOR}`, '', read(VENDOR).replace(/\s+$/, ''), '', '})();', '');
  return body.join('\n');
}

async function main(argv) {
  const check = argv.includes('--check');
  await buildVendorAssets({check});
  const generated = buildClientAsset();
  const target = fileURLToPath(new URL(OUTPUT, ROOT));
  if (check) {
    let current;
    try {
      current = readFileSync(target, 'utf8');
    } catch (error) {
      console.error(`build-client: ${OUTPUT} is missing (${error.code ?? error.message})`);
      return 1;
    }
    if (current === generated) {
      console.log(`build-client: ${OUTPUT} is up to date (${Buffer.byteLength(generated)} bytes)`);
      return 0;
    }
    const actual = current.split('\n');
    const expected = generated.split('\n');
    let line = 0;
    while (line < actual.length && line < expected.length && actual[line] === expected[line]) line++;
    console.error(`build-client: ${OUTPUT} is stale (${Buffer.byteLength(current)} bytes on disk, ${Buffer.byteLength(generated)} bytes generated)`);
    console.error(`build-client: first difference at line ${line + 1}:`);
    console.error(`  on disk:   ${JSON.stringify(actual[line] ?? '<end of file>')}`);
    console.error(`  generated: ${JSON.stringify(expected[line] ?? '<end of file>')}`);
    console.error('build-client: run node scripts/build-client.mjs and commit the result');
    return 1;
  }
  writeFileSync(target, generated);
  const loads = (generated.match(/__ModuleLoader__\.load\(/g) ?? []).length;
  console.log(`build-client: wrote ${OUTPUT} (${Buffer.byteLength(generated)} bytes, ${loads} load() calls)`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
