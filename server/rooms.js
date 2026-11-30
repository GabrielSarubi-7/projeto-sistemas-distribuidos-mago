import { randomBytes, randomUUID } from 'node:crypto';
import { ELEMENTS, resolveRound } from './rules.js';

export class GameError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const fail = (code, message) => { throw new GameError(code, message); };

export class Rooms {
  constructor({ emit = () => { }, log = () => { }, now = Date.now,
    setTimer = setTimeout, clearTimer = clearTimeout, roundMs = 10000, revealMs = 2600,
    maxRooms = 500, maxMembers = 32 } = {}) {
    Object.assign(this, { emit, log, now, setTimer, clearTimer, roundMs, revealMs, maxRooms, maxMembers });
    this.rooms = new Map();
    this.memberships = new Map();
  }
  create(id) {
    if (this.memberships.has(id)) fail('ALREADY_IN_ROOM', 'Saia da sala atual primeiro.');
    if (this.rooms.size >= this.maxRooms) fail('CAPACITY', 'Limite de salas atingido.');
    let code;
    do { code = randomBytes(3).toString('hex').toUpperCase(); } while (this.rooms.has(code));
    const room = {
      code, version: 0, players: [null, null], members: new Set(), phase: 'waiting',
      matchId: null, roundId: 0, deadline: null, choices: [null, null], score: [0, 0],
      wins: [0, 0], rematch: [false, false], result: null, winner: null, timer: null, notice: null
    };
    this.rooms.set(code, room);
    return this.join(id, code);
  }
  join(id, code) {
    if (this.memberships.has(id)) fail('ALREADY_IN_ROOM', 'Saia da sala atual primeiro.');
    const r = this.rooms.get(code);
    if (!r) fail('ROOM_NOT_FOUND', 'Sala não encontrada. Confira o código.');
    if (r.members.size >= this.maxMembers) fail('CAPACITY', 'Esta sala está cheia.');
    const role = r.players.indexOf(null);
    if (role !== -1) r.players[role] = id;
    r.members.add(id);
    this.memberships.set(id, code);
    this.log('room_join', { code, id, role });
    if (r.players.every(Boolean) && ['waiting', 'cancelled'].includes(r.phase)) this.start(r);
    else this.publish(r);
    return { code, role };
  }
  get(id) {
    const r = this.rooms.get(this.memberships.get(id));
    if (!r) fail('NOT_IN_ROOM', 'Entre em uma sala primeiro.');
    return r;
  }
  stopTimer(r) {
    if (r.timer !== null) this.clearTimer(r.timer);
    r.timer = null;
  }
  schedule(r, delay, callback) {
    this.stopTimer(r);
    const match = r.matchId, round = r.roundId, phase = r.phase;
    r.timer = this.setTimer(() => {
      if (this.rooms.get(r.code) !== r || r.matchId !== match || r.roundId !== round || r.phase !== phase) return;
      r.timer = null;
      callback();
    }, delay);
  }
  start(r) {
    this.stopTimer(r);
    r.matchId = randomUUID();
    r.roundId = 0;
    r.score = [0, 0];
    r.rematch = [false, false];
    r.winner = null;
    r.notice = null;
    this.nextRound(r);
  }
  nextRound(r) {
    r.roundId++;
    r.phase = 'choosing';
    r.choices = [null, null];
    r.result = null;
    r.deadline = this.now() + this.roundMs;
    this.schedule(r, this.roundMs, () => this.finishRound(r));
    this.publish(r);
  }
  choose(id, { matchId, roundId, element }) {
    const r = this.get(id);
    const role = r.players.indexOf(id);
    if (role < 0) fail('SPECTATOR', 'Espectadores não podem escolher magias.');
    if (matchId !== r.matchId || roundId !== r.roundId) fail('STALE_ACTION', 'Esta ação pertence a outra partida ou rodada.');
    if (r.phase !== 'choosing') fail('WRONG_PHASE', 'A rodada não está recebendo escolhas.');
    // The wall-clock check closes the gap if the timer callback is delayed.
    if (this.now() >= r.deadline) {
      this.finishRound(r);
      fail('DEADLINE', 'O prazo desta rodada terminou.');
    }
    if (!ELEMENTS.includes(element)) fail('INVALID_ELEMENT', 'Magia inválida.');
    if (r.choices[role] !== null) fail('DUPLICATE', 'Sua escolha já foi confirmada.');
    r.choices[role] = element;
    this.log('choice_accepted', { code: r.code, role, roundId });
    if (r.choices.every(x => x !== null)) this.finishRound(r);
    else this.publish(r);
  }
  finishRound(r) {
    if (r.phase !== 'choosing') return;
    this.stopTimer(r);
    const winner = resolveRound(...r.choices);
    if (winner !== null) r.score[winner]++;
    r.result = { choices: [...r.choices], winner, reason: r.choices.includes(null) ? 'timeout' : 'elements' };
    r.deadline = null;
    if (winner !== null && r.score[winner] === 3) {
      r.phase = 'finished';
      r.winner = winner;
      r.wins[winner]++;
    } else {
      r.phase = 'reveal';
      this.schedule(r, this.revealMs, () => this.nextRound(r));
    }
    this.log('round_result', { code: r.code, matchId: r.matchId, roundId: r.roundId, ...r.result });
    this.publish(r);
  }
  acceptRematch(id, { matchId }) {
    const r = this.get(id), role = r.players.indexOf(id);
    if (role < 0) fail('SPECTATOR', 'Espectadores não podem pedir revanche.');
    if (matchId !== r.matchId) fail('STALE_ACTION', 'Esta ação pertence a outra partida.');
    if (r.phase !== 'finished') fail('WRONG_PHASE', 'A partida ainda não terminou.');
    if (r.rematch[role]) fail('DUPLICATE', 'Você já aceitou a revanche.');
    r.rematch[role] = true;
    if (r.rematch.every(Boolean)) this.start(r);
    else this.publish(r);
  }
  leave(id) {
    const code = this.memberships.get(id), r = this.rooms.get(code);
    if (!r) return;
    this.memberships.delete(id);
    r.members.delete(id);
    const role = r.players.indexOf(id);
    if (role >= 0) {
      r.players[role] = null;
      this.stopTimer(r);
      r.phase = 'cancelled';
      r.matchId = null;
      r.deadline = null;
      r.choices = [null, null];
      r.result = null;
      r.winner = null;
      r.rematch = [false, false];
      r.score = [0, 0];
      r.notice = `Jogador ${role + 1} desconectado. Partida cancelada sem atribuir vitória. Aguardando novo jogador.`;
    }
    this.log('room_leave', { code, id, role });
    if (!r.members.size) { this.stopTimer(r); this.rooms.delete(code); }
    else this.publish(r);
  }
  snapshot(r, id) {
    // Explicit allowlist: never serialize the internal room/choices object.
    return {
      code: r.code, version: r.version, serverNow: this.now(), role: r.players.indexOf(id),
      players: r.players.map(Boolean), spectators: r.members.size - r.players.filter(Boolean).length,
      phase: r.phase, matchId: r.matchId, roundId: r.roundId, deadline: r.deadline,
      confirmed: r.choices.map(x => x !== null), score: [...r.score], wins: [...r.wins],
      rematch: [...r.rematch], winner: r.winner, notice: r.notice,
      result: r.result ? { ...r.result, choices: [...r.result.choices] } : null
    };
  }
  publish(r) {
    r.version++;
    for (const id of r.members) this.emit(id, this.snapshot(r, id));
  }
  close() {
    for (const r of this.rooms.values()) this.stopTimer(r);
    this.rooms.clear(); this.memberships.clear();
  }
}
