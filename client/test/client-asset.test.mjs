import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildClientAsset} from '../../scripts/build-client.mjs';
import {checkAsset,EXPECTED_IDS} from '../../scripts/check-client-asset.mjs';

const source=readFileSync(new URL('../index.js',import.meta.url),'utf8');

test('the committed asset is exactly what the build script generates',()=>{
  assert.equal(buildClientAsset(),source);
  const loads=[...source.matchAll(/__ModuleLoader__\.load\(/g)];
  assert.equal(loads.length,3);
});

test('one asset registers exactly three distinct modules, board mountable',()=>{
  const report=checkAsset(source);
  assert.deepEqual(report.problems,[]);
  assert.deepEqual(report.order,EXPECTED_IDS);
  assert.deepEqual(report.duplicates,[]);
  const {materialized}=report;
  assert.deepEqual(materialized.keys,['apply','bindSettingsForm','inject','servedEntryId']);
  assert.deepEqual(materialized.requires,['@deepseek-ai/dsh-client-store','react','react/jsx-runtime']);
});

test('the asset check refuses duplicates, a missing id, and an unloadable asset',()=>{
  const duplicate=checkAsset(`${source}\nwindow.__ModuleLoader__.load({id:'dsh-task-center',factory:()=>({})});`);
  assert.equal(duplicate.ok,false);
  assert.ok(duplicate.problems.some(problem=>/registered more than once/.test(problem)),duplicate.problems.join(';'));
  const truncated=checkAsset(source.replace(/\}\)\(\);\s*$/,''));
  assert.equal(truncated.ok,false);
  assert.ok(truncated.problems.some(problem=>/did not evaluate/.test(problem)),truncated.problems.join(';'));
});
