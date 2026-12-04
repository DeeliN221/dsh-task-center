#!/usr/bin/env node
/** Rebuild the embedded board from reviewed sources, never patch its assets.
 * Build-only tools: rolldown 1.2.19, lightningcss 1.33.0, marked 18.1.1, TypeScript 6.0.3.
 * DSH_BUILD_MODULE_ROOT may point at an isolated tool installation's node_modules.
 */
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {dirname, relative, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const vendor = fileURLToPath(new URL('../vendor/task-board/', import.meta.url));
const tools = createRequire(process.env.DSH_BUILD_MODULE_ROOT
  ? pathToFileURL(resolve(process.env.DSH_BUILD_MODULE_ROOT, '__build__.cjs'))
  : import.meta.url);

// Refresh only declarations whose transport implementation changed locally.
// Unrelated upstream declarations remain byte-identical.
const HOST_MODULE = /^\.\.\/\.\.\/\.\.\/(?:lib|modules)\/.*\.mjs$/;

const DECLARATION_SOURCES = ['client/host-api', 'core/controller', 'host-routes', 'core/remote-transport'];

function declarationArtifacts(ts) {
  const artifacts = [];
  for (const name of DECLARATION_SOURCES) {
    const source = resolve(vendor, 'src', `${name}.ts`);
    const target = resolve(vendor, 'lib/types', `${name}.d.ts`);
    const result = ts.transpileDeclaration(readFileSync(source, 'utf8'), {
      fileName: relative(vendor, source).replaceAll('\\', '/'),
      reportDiagnostics: true,
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        // No declaration maps: they only help inside the vendored sources,
        // which are already shipped, so they are build output, not an asset.
        declarationMap: false,
        newLine: ts.NewLineKind.LineFeed,
      },
    });
    // Isolated declaration emit checks explicit public types without resolving
    // the Host peer packages. Never publish output accompanied by diagnostics.
    if (result.diagnostics?.length) {
      const diagnostics = result.diagnostics.map(diagnostic => {
        const position = diagnostic.file && diagnostic.start !== undefined
          ? diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start) : undefined;
        const location = position ? `:${position.line + 1}:${position.character + 1}` : '';
        return `${relative(vendor, source)}${location} TS${diagnostic.code}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')}`;
      });
      throw new Error(`build-vendor: declaration emit failed\n${diagnostics.join('\n')}`);
    }
    if (!result.outputText) throw new Error(`build-vendor: missing declaration output for ${name}`);
    artifacts.push({target, content: result.outputText});
  }
  return artifacts;
}

export async function buildVendorAssets({check = false} = {}) {
  const {rolldown} = await import(pathToFileURL(tools.resolve('rolldown')).href);
  const {transform} = tools('lightningcss');
  const versions = {rolldown: '1.2.19', lightningcss: '1.33.0', marked: '18.1.1', typescript: '6.0.3'};
  for (const [name, expected] of Object.entries(versions)) {
    // Build tools need not export their manifests; walk from their entry.
    let directory = dirname(tools.resolve(name));
    while (!existsSync(resolve(directory, 'package.json'))) {
      const parent = dirname(directory);
      if (parent === directory) throw new Error(`build-vendor: no manifest for ${name}`);
      directory = parent;
    }
    const actual = JSON.parse(readFileSync(resolve(directory, 'package.json'), 'utf8')).version;
    if (actual !== expected) throw new Error(`build-vendor: ${name} ${expected} required (found ${actual})`);
  }
  let count = 0;
  for (const entry of ['index', 'client']) {
    const client = entry === 'client';
    const bundle = await rolldown({
      cwd: vendor,
      input: client ? 'src/client/index.ts' : 'src/index.ts',
      // Host-side modules stay outside the vendored bundle: they are emitted by
      // this plugin's own build and are imported from the same files the host
      // half uses, so both sides share one implementation.
      external: id => id.startsWith('node:') || HOST_MODULE.test(id)
        || (!id.startsWith('.') && !id.startsWith('/') && id !== 'marked' && id !== '\0task-board-marked'),
      transform: {jsx: {runtime: 'automatic'}},
      plugins: [{
        name: 'embedded-board-css',
        resolveId(id) {if (id === 'marked') return '\0task-board-marked';},
        load(id) {
          // A stable virtual id keeps the isolated tools' absolute path out of
          // generated code and source maps, regardless of where tools live.
          if (id === '\0task-board-marked') return {moduleType: 'js', code: readFileSync(tools.resolve('marked'), 'utf8')};
          if (!id.endsWith('.module.css')) return;
          const filename = relative(vendor, id).replaceAll('\\', '/');
          const result = transform({filename, code: Buffer.from(readFileSync(id)), cssModules: true, minify: true});
          const classes = Object.fromEntries(Object.entries(result.exports).sort(([a], [b]) => a.localeCompare(b, 'en')).map(([name, value]) => [name, value.name]));
          const tagId = `task-board:${filename}`;
          return {moduleType: 'js', code: `const css = ${JSON.stringify(result.code.toString())};
const tagId = ${JSON.stringify(tagId)};
if (typeof document !== 'undefined' && document.querySelector('style[data-plugin-css=' + JSON.stringify(tagId) + ']') === null) {
  const tag = document.createElement('style'); tag.setAttribute('data-plugin-css', tagId);
  tag.textContent = css; document.head.appendChild(tag);
}
export default ${JSON.stringify(classes)};`};
        },
      }],
    });
    try {
      const {output} = await bundle.generate({
        format: client ? 'cjs' : 'es',
        file: `lib/${entry}.js`,
        // No source maps: they are build debug output, not a shipped asset.
        sourcemap: false,
        minify: {compress: true, mangle: false, codegen: false},
        exports: 'named',
        ...(client ? {
          banner: 'window.__ModuleLoader__.load({id: "@linxin666/dsh-client-ui-task-board", factory: (require) => {\nvar module = {exports: {}}; var exports = module.exports;',
          footer: 'return module.exports;\n}});',
        } : {}),
      });
      for (const artifact of output) {
        const target = resolve(vendor, 'lib', artifact.fileName);
        const content = artifact.type === 'chunk' ? artifact.code : artifact.source;
        if (check) {
          if (!Buffer.from(readFileSync(target)).equals(Buffer.from(content))) {
            throw new Error(`build-vendor: ${relative(vendor, target)} is stale; run build-client`);
          }
        } else writeFileSync(target, content);
        count++;
      }
    } finally {await bundle.close();}
  }
  for (const {target, content} of declarationArtifacts(tools('typescript'))) {
    if (check) {
      if (!existsSync(target) || readFileSync(target, 'utf8') !== content) {
        throw new Error(`build-vendor: ${relative(vendor, target)} is stale; run build-client`);
      }
    } else {
      mkdirSync(dirname(target), {recursive: true});
      writeFileSync(target, content);
    }
    count++;
  }
  console.log(`build-vendor: ${check ? 'verified' : 'wrote'} ${count} source-built artifacts`);
  return count;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await buildVendorAssets({check: process.argv.includes('--check')});
}
