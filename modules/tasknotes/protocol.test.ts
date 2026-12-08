import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {isPathInside, parseNote, readBoolean, readList, serializeValue, setKeys} from './protocol.mjs';

const NOTE_CRLF = [
  '---',
  'status: todo',
  'priority: A',
  'scheduled: 2026-12-05T19:00',
  'contexts:',
  '  - home',
  'reminders:',
  '  - id: rem_1',
  '    type: relative',
  'tags:',
  '- task',
  '- dsh',
  '---',
  '',
  '示例任务，记得带拍子。',
  '',
].join('\r\n');

test('parses CRLF frontmatter with unindented TaskNotes lists', () => {
  const parsed = parseNote(NOTE_CRLF);
  assert.equal(parsed.hasFrontmatter, true);
  assert.equal(parsed.eol, '\r\n');
  assert.equal(parsed.data.status, 'todo');
  assert.deepEqual(readList(parsed.data, 'tags'), ['task', 'dsh']);
  assert.equal(parsed.body, '\r\n示例任务，记得带拍子。\r\n');
});

test('reads the dsh checkbox and ignores quoted strings', () => {
  const parsed = parseNote(['---', 'dsh: true', 'dshCard: "abc"', 'tags:', '- task', '---', 'body'].join('\n'));
  assert.equal(readBoolean(parsed.data, 'dsh'), true);
  assert.equal(readBoolean(parsed.data, 'other'), false);
});

test('writes only the bridge keys and keeps every other byte', () => {
  const patched = setKeys(NOTE_CRLF, {dshCard: 'card-1', dshState: 'todo', dshUpdated: '2026-12-05T02:00:00.000Z'});
  assert.equal(patched.changed, true);
  const lines = patched.text.split('\r\n');
  assert.deepEqual(lines.slice(0, 12), [
    '---', 'status: todo', 'priority: A', 'scheduled: 2026-12-05T19:00', 'contexts:', '  - home',
    'reminders:', '  - id: rem_1', '    type: relative', 'tags:', '- task', '- dsh',
  ]);
  assert.deepEqual(lines.slice(12, 15), ['dshCard: card-1', 'dshState: todo', 'dshUpdated: "2026-12-05T02:00:00.000Z"']);
  assert.equal(lines.slice(15).join('\r\n'), ['---', '', '示例任务，记得带拍子。', ''].join('\r\n'));
  assert.equal(patched.text.includes('\n\n'), false, 'CRLF stays CRLF');
});

test('a second identical write reports no change', () => {
  const first = setKeys(NOTE_CRLF, {dshState: 'done'});
  const second = setKeys(first.text, {dshState: 'done'});
  assert.equal(second.changed, false);
  assert.equal(second.text, first.text);
});

test('missing keys are appended inside the block, in order', () => {
  const patched = setKeys(NOTE_CRLF, {dshCard: 'c1', dshSession: 'session-1'});
  const lines = patched.text.split('\r\n');
  const close = lines.indexOf('---', 1);
  assert.equal(lines[close - 2], 'dshCard: c1');
  assert.equal(lines[close - 1], 'dshSession: session-1');
});

test('notes without frontmatter are refused instead of invented', () => {
  assert.throws(() => setKeys('just text\n', {dshCard: 'x'}), /no frontmatter/);
});

test('timestamps are written quoted, plain ids stay plain', () => {
  assert.equal(serializeValue('2026-12-05T10:00:00.000Z'), '"2026-12-05T10:00:00.000Z"');
  assert.equal(serializeValue('a1b2c3d4-aaaa-bbbb-cccc-1234567890ab'), 'a1b2c3d4-aaaa-bbbb-cccc-1234567890ab');
  assert.equal(serializeValue(true), 'true');
});

test('path safety accepts children and rejects siblings', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tasknotes-path-'));
  await writeFile(join(root, 'inside.md'), '---\ndsh: true\n---\n');
  const outside = join(await mkdtemp(join(tmpdir(), 'tasknotes-outside-')), 'x.md');
  await writeFile(outside, 'x');
  assert.equal(isPathInside(root, join(root, 'inside.md')), true);
  assert.equal(isPathInside(root, outside), false);
});
