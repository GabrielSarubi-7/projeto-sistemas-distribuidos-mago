import test from 'node:test';
import assert from 'node:assert/strict';
import { Rooms } from '../server/rooms.js';
import { resolveRound } from '../server/rules.js';

function fixture() {
  let now = 1000, next = 0;
  const timers = new Map(), sent = [];
  const rooms = new Rooms({
    now: () => now, setTimer: (fn, ms) => { timers.set(++next, { fn, ms }); return next; },
    clearTimer: id => timers.delete(id), emit: (id, state) => sent.push({ id, state })
  });
  const { code } = rooms.create('a'); rooms.join('b', code);
  const r = rooms.get('a');
  return {
    rooms, r, timers, sent, time: value => { now = value; },
    choice: (id, element, override = {}) => rooms.choose(id, { matchId: r.matchId, roundId: r.roundId, element, ...override }),
    tick: () => { const [id, timer] = timers.entries().next().value; timers.delete(id); now += timer.ms; timer.fn(); }
  };
}
const error = code => e => e.code === code;

test('all nine combinations and all timeout combinations', () => {
  const expected = [[null, 0, 1], [1, null, 0], [0, 1, null]];
  const elements = ['fogo', 'planta', 'agua'];
  elements.forEach((a, i) => elements.forEach((b, j) => assert.equal(resolveRound(a, b), expected[i][j])));
  for (const e of elements) { assert.equal(resolveRound(e, null), 0); assert.equal(resolveRound(null, e), 1); }
  assert.equal(resolveRound(null, null), null);
});
test('secret elements are absent from every recipient state before reveal', () => {
  const f = fixture(); f.rooms.join('s', f.r.code); f.sent.length = 0;
  f.choice('a', 'fogo');
  assert.equal(f.sent.length, 3);
  for (const { state } of f.sent) {
    assert.deepEqual(state.confirmed, [true, false]); assert.equal(state.result, null);
    assert.equal(JSON.stringify(state).includes('fogo'), false);
    assert.equal(Object.hasOwn(state, 'choices'), false);
  }
  f.choice('b', 'planta');
  assert.deepEqual(f.rooms.snapshot(f.r, 's').result.choices, ['fogo', 'planta']);
});
test('duplicate, spectator and invalid element choices rejected without mutation', () => {
  const f = fixture(); f.rooms.join('s', f.r.code);
  assert.throws(() => f.choice('a', 'raio'), error('INVALID_ELEMENT'));
  assert.throws(() => f.choice('s', 'agua'), error('SPECTATOR'));
  f.choice('a', 'fogo');
  assert.throws(() => f.choice('a', 'agua'), error('DUPLICATE'));
  assert.deepEqual(f.r.choices, ['fogo', null]);
});
test('ties do not count; three won rounds finish and credit a single match', () => {
  const f = fixture();
  f.choice('a', 'agua'); f.choice('b', 'agua');
  assert.deepEqual(f.r.score, [0, 0]); f.tick();
  for (let i = 0; i < 3; i++) {
    f.choice('a', 'fogo'); f.choice('b', 'planta');
    if (i < 2) f.tick();
  }
  assert.equal(f.r.phase, 'finished'); assert.deepEqual(f.r.score, [3, 0]); assert.deepEqual(f.r.wins, [1, 0]);
  f.rooms.finishRound(f.r); assert.deepEqual(f.r.wins, [1, 0]); assert.equal(f.timers.size, 0);
});
test('timeout with one choice wins; neither choice draws', () => {
  const f = fixture(); f.tick();
  assert.equal(f.r.result.winner, null); assert.deepEqual(f.r.score, [0, 0]); f.tick();
  f.choice('b', 'agua'); f.tick();
  assert.equal(f.r.result.winner, 1); assert.deepEqual(f.r.score, [0, 1]);
});
test('deadline boundary resolves once even before timer callback, then stale callback cannot affect next round', () => {
  const f = fixture(); const oldCallback = [...f.timers.values()][0].fn;
  f.choice('a', 'fogo'); f.time(f.r.deadline);
  assert.throws(() => f.choice('b', 'agua'), error('DEADLINE'));
  assert.deepEqual(f.r.score, [1, 0]); oldCallback(); assert.deepEqual(f.r.score, [1, 0]);
  f.tick(); oldCallback(); assert.equal(f.r.phase, 'choosing'); assert.equal(f.r.roundId, 2);
});
test('rooms remain independent and versions increase on each published change', () => {
  const f = fixture(); const { code } = f.rooms.create('c'); f.rooms.join('d', code);
  const other = f.rooms.get('c'), version = other.version, ownVersion = f.r.version;
  f.sent.length = 0; f.choice('a', 'planta');
  assert.equal(other.version, version); assert.deepEqual(other.choices, [null, null]);
  assert.ok(f.r.version > ownVersion); assert.ok(f.sent.every(x => ['a', 'b'].includes(x.id)));
});
test('disconnect cancels match, frees seat, erases secrets and timers, never awards victory', () => {
  const f = fixture(); const old = [...f.timers.values()][0].fn;
  f.choice('a', 'agua'); f.rooms.leave('a');
  assert.equal(f.r.phase, 'cancelled'); assert.equal(f.timers.size, 0); assert.equal(f.r.players[0], null);
  assert.deepEqual(f.r.choices, [null, null]); assert.deepEqual(f.r.wins, [0, 0]);
  f.rooms.join('replacement', f.r.code); const match = f.r.matchId;
  old(); assert.equal(f.r.phase, 'choosing'); assert.equal(f.r.matchId, match); assert.deepEqual(f.r.score, [0, 0]);
  f.rooms.leave('replacement'); f.rooms.leave('b');
  assert.equal(f.rooms.rooms.size, 0); assert.equal(f.rooms.memberships.size, 0); assert.equal(f.timers.size, 0);
});
test('spectator departure does not interrupt game or reassign existing spectators', () => {
  const f = fixture(); f.rooms.join('s', f.r.code); f.rooms.leave('s'); assert.equal(f.r.phase, 'choosing');
  f.rooms.join('s', f.r.code); f.rooms.leave('a');
  assert.equal(f.rooms.snapshot(f.r, 's').role, -1);
});
test('rematch needs both players, preserves session wins and rejects old actions/timers', () => {
  const f = fixture(); const oldCallback = [...f.timers.values()][0].fn;
  const oldMatch = f.r.matchId;
  for (let i = 0; i < 3; i++) { f.choice('a', 'fogo'); f.choice('b', 'planta'); if (i < 2) f.tick(); }
  f.rooms.join('s', f.r.code);
  assert.throws(() => f.rooms.acceptRematch('s', { matchId: oldMatch }), error('SPECTATOR'));
  f.rooms.acceptRematch('a', { matchId: oldMatch }); assert.equal(f.r.phase, 'finished');
  assert.throws(() => f.rooms.acceptRematch('a', { matchId: oldMatch }), error('DUPLICATE'));
  f.rooms.acceptRematch('b', { matchId: oldMatch });
  assert.notEqual(f.r.matchId, oldMatch); assert.equal(f.r.roundId, 1); assert.deepEqual(f.r.score, [0, 0]);
  assert.deepEqual(f.r.wins, [1, 0]); oldCallback(); assert.equal(f.r.phase, 'choosing');
  assert.throws(() => f.choice('a', 'fogo', { matchId: oldMatch }), error('STALE_ACTION'));
  assert.throws(() => f.rooms.acceptRematch('a', { matchId: oldMatch }), error('STALE_ACTION'));
});
test('late round messages and actions outside phase rejected', () => {
  const f = fixture();
  assert.throws(() => f.rooms.acceptRematch('a', { matchId: f.r.matchId }), error('WRONG_PHASE'));
  f.choice('a', 'fogo'); f.choice('b', 'agua');
  assert.throws(() => f.choice('a', 'fogo'), error('WRONG_PHASE')); f.tick();
  assert.throws(() => f.choice('a', 'fogo', { roundId: 1 }), error('STALE_ACTION'));
});
