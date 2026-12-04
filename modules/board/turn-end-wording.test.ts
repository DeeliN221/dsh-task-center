// Wording of a recorded execution failure.
//
// A card settled by a failed turn used to record only "agent turn ended with an
// error", so the operator could not tell a missing working directory from
// expired credentials or a rejected request without opening the session log.
// The harness records the structured cause on the `turn/end` event; these cases
// pin that the record now carries its original message and code, and that every
// other reason keeps the wording the board already produced.
//
// Run with: node --test modules/board/turn-end-wording.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

import {failureWording} from '../../vendor/task-board/lib/index.js';

const PREFIX = 'agent turn ended with an error';
const OTHER_PREFIX = 'agent turn ended without completing: ';

test('records the original error message and code beside the historical prefix', () => {
  const wording = failureWording({
    reason: {
      kind: 'error',
      error: {
        code: 'WORKING_DIRECTORY_NOT_FOUND',
        message: 'session working directory /home/xbugs/dsh/zzl/workspace/nas does not exist',
      },
    },
  }, 'error');
  assert.equal(
    wording,
    PREFIX + ': session working directory /home/xbugs/dsh/zzl/workspace/nas does not exist (WORKING_DIRECTORY_NOT_FOUND)',
  );
});

test('keeps a code when the harness recorded no message', () => {
  assert.equal(failureWording({reason: {kind: 'error', error: {code: 'AUTH'}}}, 'error'), PREFIX + ': AUTH');
});

test('keeps the plain prefix when the payload carries no structured error', () => {
  assert.equal(failureWording({reason: {kind: 'error'}}, 'error'), PREFIX);
  assert.equal(failureWording({reason: {kind: 'error', error: null}}, 'error'), PREFIX);
  assert.equal(failureWording(undefined, 'error'), PREFIX);
});

test('keeps every other reason wording unchanged', () => {
  for (const reason of ['aborted', 'blocked', 'max-tokens', 'interrupted', 'unknown']) {
    assert.equal(failureWording({reason: {kind: reason}}, reason), OTHER_PREFIX + reason);
    assert.equal(
      failureWording({reason: {kind: reason, error: {code: 'AUTH', message: 'no token'}}}, reason),
      OTHER_PREFIX + reason + ': no token (AUTH)',
    );
  }
});
