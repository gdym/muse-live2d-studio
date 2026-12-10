import assert from 'node:assert/strict';
import test from 'node:test';
import { PRESENCE_TTL_MS, touchPresence } from '../server/presenceCore.ts';

test('presence counts a live session and drops an expired one', () => {
  const sessions = new Map([
    ['stale-session', 1_000],
    ['kept-session1', 50_000],
  ]);
  const count = touchPresence(sessions, 'fresh-session', 50_000);
  assert.equal(count, 2);
  assert.equal(sessions.has('stale-session'), false);
  assert.equal(PRESENCE_TTL_MS, 45_000);
});

test('presence ignores ids that are not a session token', () => {
  const sessions = new Map();
  assert.equal(touchPresence(sessions, 'no', 1), 0);
  assert.equal(touchPresence(sessions, '', 1), 0);
});
