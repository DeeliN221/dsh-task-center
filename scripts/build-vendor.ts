#!/usr/bin/env node
/** Rebuild the embedded board from reviewed sources, never patch its assets.
 * Build tools: rolldown 1.2.19 and TypeScript 6.0.3 (the client bundle was removed in 0.3.0).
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

const DECLARATION_SOURCES = ['core/controller', 'host-routes', 'core/remote-transport'];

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
  const versions = {rolldown: '1.2.19', typescript: '6.0.3'};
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
  {
    const bundle = await rolldown({
      cwd: vendor,
      input: 'src/index.ts',
      // Host-side modules stay outside the vendored bundle: they are emitted by
      // this plugin's own build and are imported from the same files the host
      // half uses, so both sides share one implementation.
      external: id => id.startsWith('node:') || HOST_MODULE.test(id) || (!id.startsWith('.') && !id.startsWith('/')),
    });
    try {
      const {output} = await bundle.generate({
        format: 'es',
        file: 'lib/index.js',
        // No source maps: they are build debug output, not a shipped asset.
        sourcemap: false,
        minify: {compress: true, mangle: false, codegen: false},
        exports: 'named',
      });
      for (const artifact of output) {
        const target = resolve(vendor, 'lib', artifact.fileName);
        const content = artifact.type === 'chunk' ? artifact.code : artifact.source;
        if (check) {
          if (!Buffer.from(readFileSync(target)).equals(Buffer.from(content))) {
            throw new Error(`build-vendor: ${relative(vendor, target)} is stale; run build-vendor`);
          }
        } else writeFileSync(target, content);
        count++;
      }
    } finally {await bundle.close();}
  }
  for (const {target, content} of declarationArtifacts(tools('typescript'))) {
    if (check) {
      if (!existsSync(target) || readFileSync(target, 'utf8') !== content) {
        throw new Error(`build-vendor: ${relative(vendor, target)} is stale; run build-vendor`);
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
