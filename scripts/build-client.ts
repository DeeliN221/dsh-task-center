#!/usr/bin/env node
/**
 * Build the single client asset `client/index.js`.
 *
 * One file, one IIFE, four `window.__ModuleLoader__.load()` registrations:
 *   - `dsh-session-links-navigation` (deep links, required by the panel module)
 *   - `dsh-task-center`              (this plugin's panel)
 *   - `@linxin666/dsh-client-ui-task-board` (absorbed board, vendored verbatim)
 *   - `dsh-scheduled-mark`           (scheduled-session calendar mark)
 *
 * The panel sources are TypeScript. Each one is compiled first with the
 * TypeScript compiler and the project options in `tsconfig.client-build.json`,
 * then inlined: this script concatenates the emitted modules in dependency
 * order after removing their relative `import`s and their `export` keywords, so
 * the shared helpers live in the IIFE scope exactly as the previous bundler saw
 * them. The vendored board asset is appended byte for byte because it is
 * already a finished `load()` call and must not be rewritten. The scheduled-mark
 * module used to be appended to the asset by hand; it is a normal source now so
 * a rebuild keeps it.
 *
 * Deterministic by construction: output is a pure function of the inputs, so
 * `--check` regenerates and compares byte for byte.
 *
 * Usage: node scripts/build-client.ts [--check]
 */
import {readFileSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {buildVendorAssets} from './build-vendor.ts';

const ROOT = new URL('../', import.meta.url);
const SOURCES = ['client/src/translations.ts', 'client/src/panel-poll.ts', 'client/src/client.ts'];
const APPENDED = 'client/src/scheduled-mark.ts';
const VENDOR = 'vendor/task-board/lib/client.js';
const OUTPUT = 'client/index.js';

const ts = createRequire(import.meta.url)('typescript') as typeof import('typescript');

const RELATIVE_IMPORT = /^\s*import\s+(?:[\w*{},\s$]+?\s+from\s+)?['"]\.\/[^'"]+['"];?\s*$/;
const SIDE_EFFECT_IMPORT = /^\s*import\s+['"]\.\/[^'"]+['"];?\s*$/;
const EXPORT_DECLARATION = /^(\s*)export\s+(?=(?:async\s+)?(?:const|let|var|function|class)\b)/;
const LEFTOVER_MODULE_SYNTAX = /^\s*(?:import|export)\b/;

/** The client project's compiler options, as the editor and `tsc -p` read them. */
function clientCompilerOptions(): import('typescript').CompilerOptions {
  const configPath = fileURLToPath(new URL('tsconfig.client-build.json', ROOT));
  const loaded = ts.readConfigFile(configPath, ts.sys.readFile);
  if (loaded.error) throw new Error(`build-client: ${ts.flattenDiagnosticMessageText(loaded.error.messageText, '\n')}`);
  const parsed = ts.parseJsonConfigFileContent(loaded.config, ts.sys, fileURLToPath(ROOT));
  const failure = parsed.errors.find(error => error.category === ts.DiagnosticCategory.Error);
  if (failure) throw new Error(`build-client: tsconfig.client-build.json: ${ts.flattenDiagnosticMessageText(failure.messageText, '\n')}`);
  return parsed.options;
}

let cachedOptions: import('typescript').CompilerOptions | undefined;

function compilerOptions(): import('typescript').CompilerOptions {
  cachedOptions ??= clientCompilerOptions();
  return cachedOptions;
}

function read(relative: string): string {
  return readFileSync(new URL(relative, ROOT), 'utf8').replace(/\r\n/g, '\n');
}

/**
 * Compile one TypeScript client source to JavaScript. `transpileModule` emits a
 * single file without resolving imports, which is all this build needs: the
 * only imports these sources carry are relative, and they are inlined away.
 */
function compile(relative: string): string {
  const result = ts.transpileModule(read(relative), {
    // The project sets rootDir/outDir; an absolute file name keeps it inside.
    fileName: fileURLToPath(new URL(relative, ROOT)),
    compilerOptions: {...compilerOptions(), noEmit: false, declaration: false, declarationMap: false, sourceMap: false},
    reportDiagnostics: true,
  });
  const failure = result.diagnostics?.find(diagnostic => diagnostic.category === ts.DiagnosticCategory.Error);
  if (failure) throw new Error(`build-client: ${relative}: ${ts.flattenDiagnosticMessageText(failure.messageText, '\n')}`);
  return result.outputText.replace(/\r\n/g, '\n');
}

/**
 * Inline one relative-imported ES module into shared script scope. Only the two
 * forms these sources use are accepted; anything else fails loudly instead of
 * silently producing a broken asset.
 */
function inlineModule(relative: string, text: string): string {
  const lines = text.split('\n');
  const kept: string[] = [];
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

export function buildClientAsset(): string {
  const body = ['(() => {'];
  for (const relative of SOURCES) {
    body.push(`  // ${relative}`, '', inlineModule(relative, compile(relative)), '');
  }
  body.push(`  // ${VENDOR}`, '', read(VENDOR).replace(/\s+$/, ''), '', '})();', '');
  // The appended module is a plain script (no imports/exports), so it gets its
  // own scope: any prologue the compiler adds stays inside this function
  // instead of becoming inert text in the middle of the asset.
  body.push(`// ${APPENDED}`, '', '(() => {', '', inlineModule(APPENDED, compile(APPENDED)), '', '})();', '');
  return body.join('\n');
}

async function main(argv: readonly string[]): Promise<number> {
  const check = argv.includes('--check');
  await buildVendorAssets({check});
  const generated = buildClientAsset();
  const target = fileURLToPath(new URL(OUTPUT, ROOT));
  if (check) {
    let current: string;
    try {
      current = readFileSync(target, 'utf8');
    } catch (error) {
      console.error(`build-client: ${OUTPUT} is missing (${(error as {code?: string}).code ?? (error as Error).message})`);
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
    console.error('build-client: run node scripts/build-client.ts and commit the result');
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
