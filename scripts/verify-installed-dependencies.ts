#!/usr/bin/env node
// Resolve from real installed root AND embedded board, never a test resolver.
import {readFileSync,realpathSync,existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import {dirname,join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import semver from 'semver';
const root=realpathSync(resolve(process.argv[2]));
const hash=p=>createHash('sha256').update(readFileSync(p)).digest('hex');
const read=p=>JSON.parse(readFileSync(p,'utf8'));
const edges=[],visited=new Set();
function manifestOf(entry,name){let dir=dirname(entry);while(dir!==dirname(dir)){const p=join(dir,'package.json');if(existsSync(p)&&read(p).name===name)return p;dir=dirname(dir);}throw Error(`manifest absent for ${name}`);}
function visit(path){path=realpathSync(path);if(visited.has(path))return;visited.add(path);const pkg=read(path),req=createRequire(path);
 for(const kind of ['dependencies','peerDependencies','optionalDependencies'])for(const [name,range] of Object.entries(pkg[kind]??{})){
  const optional=kind==='optionalDependencies'||pkg.peerDependenciesMeta?.[name]?.optional===true;
  const row={from:path,kind,name,range,optional};edges.push(row);
  try{const entry=req.resolve(name);const manifest=manifestOf(entry,name),dep=read(manifest);Object.assign(row,{entry:realpathSync(entry),manifest,version:dep.version,sha256:hash(entry),satisfies:semver.satisfies(dep.version,range)});visit(manifest);}catch(e){row.error=e.code??e.message;row.satisfies=false;}
 }
}
visit(join(root,'package.json'));visit(join(root,'vendor/task-board/package.json'));
const pkg=read(join(root,'package.json')),vendor=read(join(root,'vendor/task-board/package.json'));
const ownerRangeCoversVendor=semver.subset(pkg.dependencies['@deepseek-ai/schemastery'],vendor.dependencies['@deepseek-ai/schemastery']);
const imports=[...readFileSync(join(root,'vendor/task-board/lib/index.js'),'utf8').matchAll(/^import .*? from ["']([^"']+)["']/gm)].map(m=>m[1]).filter(n=>!n.startsWith('node:'));
const externalImportsDeclared=imports.every(n=>(vendor.dependencies?.[n]||vendor.peerDependencies?.[n])&&(pkg.dependencies?.[n]||pkg.peerDependencies?.[n]));
const failures=edges.filter(r=>!r.optional&&!r.satisfies);
const report={root,version:pkg.version,rootManifestSha256:hash(join(root,'package.json')),vendorManifestSha256:hash(join(root,'vendor/task-board/package.json')),upstreamManifestSha256:existsSync(join(root,'vendor/task-board/upstream-package.json'))?hash(join(root,'vendor/task-board/upstream-package.json')):null,ownerRangeCoversVendor,externalImports:imports,externalImportsDeclared,manifestCount:visited.size,edges,failures,passed:ownerRangeCoversVendor&&externalImportsDeclared&&failures.length===0};
console.log(JSON.stringify(report,null,2));if(!report.passed)process.exitCode=1;
