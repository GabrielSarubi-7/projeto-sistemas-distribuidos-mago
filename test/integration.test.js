import test from 'node:test';
import assert from 'node:assert/strict';
import { io as connect } from 'socket.io-client';
import { createGameServer } from '../server/app.js';

async function setup(t) {
  const server = createGameServer({ logger: () => { }, roomOptions: { revealMs: 20 } });
  await new Promise(resolve => server.http.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.http.address().port}`;
  const clients = [];
  t.after(async () => { clients.forEach(s => s.disconnect()); await server.close(); });
  async function client() {
    const socket = connect(url, { transports: ['websocket'], forceNew: true, reconnection: false });
    clients.push(socket); socket.states = [];
    socket.on('room:state', state => { socket.state = state; socket.states.push(state); });
    await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); });
    return socket;
  }
  return { server, url, client };
}
const send = (s, event, payload = {}) => s.timeout(2000).emitWithAck(event, payload);
async function waitFor(check) {
  const end = Date.now() + 2000;
  while (!check()) { if (Date.now() > end) throw new Error('Timed out waiting for state'); await new Promise(r => setTimeout(r, 5)); }
}
test('real WebSocket clients play complete match, retain secrecy, rematch and survive disconnect', async t => {
  const { server, url, client } = await setup(t);
  assert.equal((await fetch(`${url}/health`)).status, 200);
  assert.match(await (await fetch(url)).text(), /Duelo dos Feiticeiros/);
  const a = await client(), b = await client(), spectator = await client();
  const created = await send(a, 'room:create');
  assert.equal(created.ok, true); await send(b, 'room:join', { code: created.code }); await send(spectator, 'room:join', { code: created.code });
  await waitFor(() => a.state?.phase === 'choosing');
  assert.equal(a.io.engine.transport.name, 'websocket'); assert.equal(spectator.state.role, -1);
  const oldMatch = a.state.matchId;
  for (let i = 1; i <= 3; i++) {
    await waitFor(() => a.state?.phase === 'choosing' && a.state.roundId === i);
    const payload = { matchId: oldMatch, roundId: i, element: 'fogo' };
    assert.equal((await send(a, 'game:choose', payload)).ok, true);
    await waitFor(() => spectator.state.confirmed[0]);
    assert.equal(spectator.state.result, null); assert.equal(JSON.stringify(spectator.state).includes('fogo'), false);
    assert.equal((await send(spectator, 'game:choose', payload)).code, 'SPECTATOR');
    assert.equal((await send(b, 'game:choose', { ...payload, element: 'planta' })).ok, true);
  }
  await waitFor(() => a.state.phase === 'finished'); assert.deepEqual(a.state.wins, [1, 0]);
  await send(a, 'game:rematch', { matchId: oldMatch }); await send(b, 'game:rematch', { matchId: oldMatch });
  await waitFor(() => a.state.matchId !== oldMatch);
  assert.equal((await send(a, 'game:choose', { matchId: oldMatch, roundId: 1, element: 'fogo' })).code, 'STALE_ACTION');
  b.disconnect(); await waitFor(() => a.state.phase === 'cancelled');
  assert.deepEqual(a.state.wins, [1, 0]); assert.equal(server.rooms.rooms.get(created.code).timer, null);
  await send(a, 'room:leave'); await send(spectator, 'room:leave'); assert.equal(server.rooms.rooms.size, 0);
});
test('malformed, unknown, extra-field and missing messages rejected; server continues serving', async t => {
  const { url, client } = await setup(t); const a = await client();
  for (const [event, payload] of [['room:create', null], ['room:join', []], ['room:join', { code: 42 }], ['room:join', { code: 'FFFFFF', extra: 1 }], ['game:choose', { element: 'fogo' }], ['unknown', {}], ['toString', {}]]) {
    assert.equal((await send(a, event, payload)).code, 'INVALID_MESSAGE');
  }
  assert.equal((await a.timeout(2000).emitWithAck('room:create')).code, 'INVALID_MESSAGE');
  assert.equal((await send(a, 'room:create')).ok, true);
  assert.equal((await fetch(`${url}/health`)).status, 200);
});
test('two simultaneous rooms do not broadcast to one another', async t => {
  const { client } = await setup(t);
  const a = await client(), b = await client(), c = await client(), d = await client();
  const one = await send(a, 'room:create'), two = await send(c, 'room:create');
  await send(b, 'room:join', { code: one.code }); await send(d, 'room:join', { code: two.code });
  await waitFor(() => a.state.phase === 'choosing' && c.state.phase === 'choosing');
  const secondVersion = c.state.version;
  await send(a, 'game:choose', { matchId: a.state.matchId, roundId: 1, element: 'agua' });
  await send(b, 'game:choose', { matchId: b.state.matchId, roundId: 1, element: 'fogo' });
  assert.equal(c.state.version, secondVersion); assert.deepEqual(c.state.confirmed, [false, false]);
  assert.ok(c.states.every(s => s.code === two.code));
});

test('invalid Socket.IO frame disconnects offender without stopping the server', async t => {
  const { url, client } = await setup(t);
  const raw = new WebSocket(`${url.replace('http:', 'ws:')}/socket.io/?EIO=4&transport=websocket`);
  t.after(() => raw.close());
  await new Promise((resolve, reject) => {
    raw.addEventListener('message', resolve, { once: true });
    raw.addEventListener('error', reject, { once: true });
  });
  const closed = new Promise(resolve => raw.addEventListener('close', resolve, { once: true }));
  raw.send('42[not-valid-json');
  await closed;
  const healthy = await client();
  assert.equal((await send(healthy, 'room:create')).ok, true);
  assert.equal((await fetch(`${url}/health`)).status, 200);
});
