import test from 'node:test';
import assert from 'node:assert/strict';
import {panelSessions} from './panel-state.mjs';

/** A native `session/list` item, in the shape the Host actually serves. */
const item = (sessionId, extra = {}) => ({sessionId, updatedAt: '2026-11-15T12:00:00.000Z', cwd: '/data/workspace', ...extra});

test('panelSessions keeps ordinary top-level sessions', () => {
  const items = [item('session-a'), item('session-b', {running: true})];
  assert.deepEqual(panelSessions(items).map(row => row.sessionId), ['session-a', 'session-b']);
});

test('panelSessions drops subagent children at any depth', () => {
  const items = [
    item('session-parent'),
    item('child-1', {origin: 'subagent', parentSessionId: 'session-parent'}),
    item('child-2', {parentSessionId: 'child-1'}),
    item('child-3', {origin: 'subagent'}),
  ];
  assert.deepEqual(panelSessions(items).map(row => row.sessionId), ['session-parent']);
});

test('panelSessions drops the blank new-session placeholder', () => {
  assert.deepEqual(panelSessions([item('session-a'), item('session-blank', {blank: true})]).map(row => row.sessionId), ['session-a']);
});

test('panelSessions never guesses on unclassifiable input', () => {
  assert.deepEqual(panelSessions(undefined), []);
  assert.deepEqual(panelSessions([null, 'session-x', 42, item('session-a')]).map(row => row.sessionId), ['session-a']);
});
