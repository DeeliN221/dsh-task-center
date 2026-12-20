import assert from 'node:assert/strict';
import { linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { advisorMaterial } from '../modules/dispatch/advisor-material.mjs';

function setup(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'advisor-material-')));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  return dir;
}
const signal = () => new AbortController().signal;

test('selects relevant material from the advisor directory and reads updates', async t => {
  const dir = setup(t);
  writeFileSync(join(dir, 'AGENTS.md'), 'advisor instructions');
  writeFileSync(join(dir, 'price.md'), '价格报价 100');
  writeFileSync(join(dir, 'irrelevant.md'), 'weather forecast');
  mkdirSync(join(dir, '资料', 'nested'), {recursive: true});
  writeFileSync(join(dir, '资料', 'nested', 'detail.txt'), '报价价格 200');
  mkdirSync(join(dir, 'other'));
  writeFileSync(join(dir, 'other', 'outside.md'), '价格报价 hidden outside');
  let result = await advisorMaterial(dir, '价格报价', signal());
  assert.match(result, /advisor instructions/);
  assert.match(result, /价格报价 100/);
  assert.match(result, /报价价格 200/);
  assert.doesNotMatch(result, /weather|hidden outside/);
  writeFileSync(join(dir, 'price.md'), '价格报价 300');
  result = await advisorMaterial(dir, '价格报价', signal());
  assert.match(result, /价格报价 300/);
  assert.doesNotMatch(result, /价格报价 100/);
});

test('rejects invalid required instructions, directory aliases and cancellation', async t => {
  const dir = setup(t);
  await assert.rejects(advisorMaterial(dir, 'price', signal()));
  writeFileSync(join(dir, 'AGENTS.md'), 'x'.repeat(65537));
  await assert.rejects(advisorMaterial(dir, 'price', signal()));
  writeFileSync(join(dir, 'AGENTS.md'), 'instructions');
  await assert.rejects(advisorMaterial(join(dir, '..', `${dir.split('/').pop()}`, '.' ) + '/', 'price', signal()));
  const alias = `${dir}-link`;
  symlinkSync(dir, alias);
  t.after(() => rmSync(alias, {force: true}));
  await assert.rejects(advisorMaterial(alias, 'price', signal()));
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(advisorMaterial(dir, 'price', controller.signal));
});

test('excludes links, private files and oversized optional documents', async t => {
  const dir = setup(t), other = setup(t);
  writeFileSync(join(dir, 'AGENTS.md'), 'instructions');
  writeFileSync(join(other, 'outside.md'), 'price external-secret');
  symlinkSync(join(other, 'outside.md'), join(dir, 'link.md'));
  linkSync(join(other, 'outside.md'), join(dir, 'hard.md'));
  symlinkSync(other, join(dir, 'materials'));
  writeFileSync(join(dir, '.hidden.md'), 'price hidden-value');
  writeFileSync(join(dir, 'private.md'), 'price private-value');
  writeFileSync(join(dir, 'large.md'), `price ${'x'.repeat(65536)}`);
  const result = await advisorMaterial(dir, 'price', signal());
  assert.equal(result, 'instructions');
});
