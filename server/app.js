import express from 'express';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import { fileURLToPath } from 'node:url';
import { Rooms, GameError } from './rooms.js';

const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const exact = (v, keys) => object(v) && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const uuid = v => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);
const validators = {
  'room:create': v => exact(v, []),
  'room:join': v => exact(v, ['code']) && typeof v.code === 'string' && /^[0-9A-F]{6}$/.test(v.code),
  'room:leave': v => exact(v, []),
  'game:choose': v => exact(v, ['matchId', 'roundId', 'element']) && uuid(v.matchId) && Number.isSafeInteger(v.roundId) && v.roundId > 0 && typeof v.element === 'string' && v.element.length <= 12,
  'game:rematch': v => exact(v, ['matchId']) && uuid(v.matchId),
  'clock:sync': v => exact(v, [])
};

export function createGameServer({ logger = (event, data) => console.log(JSON.stringify({ at: new Date().toISOString(), event, ...data })), roomOptions = {} } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('Content-Security-Policy', "default-src 'self'; connect-src 'self' ws: wss:; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'");
    res.setHeader('X-Content-Type-Options', 'nosniff'); next();
  });
  app.get('/health', (req, res) => res.json({ ok: true }));
  app.use(express.static(fileURLToPath(new URL('../public', import.meta.url))));
  const http = createServer(app);
  const io = new Server(http, { transports: ['websocket'], maxHttpBufferSize: 8192, pingInterval: 5000, pingTimeout: 5000 });
  const rooms = new Rooms({ ...roomOptions, emit: (id, state) => io.to(id).emit('room:state', state), log: logger });
  io.on('connection', socket => {
    logger('connection', { id: socket.id });
    let windowStart = Date.now(), count = 0;
    socket.onAny((event, ...args) => {
      const ack = typeof args.at(-1) === 'function' ? args.pop() : null;
      try {
        if (Date.now() - windowStart >= 1000) { windowStart = Date.now(); count = 0; }
        if (++count > 30) throw new GameError('RATE_LIMIT', 'Muitas ações. Aguarde um instante.');
        if (!Object.hasOwn(validators, event) || args.length !== 1 || !validators[event](args[0])) throw new GameError('INVALID_MESSAGE', 'Mensagem inválida.');
        const payload = args[0];
        let data = {};
        switch (event) {
          case 'room:create': data = rooms.create(socket.id); break;
          case 'room:join': data = rooms.join(socket.id, payload.code); break;
          case 'room:leave': rooms.leave(socket.id); break;
          case 'game:choose': rooms.choose(socket.id, payload); break;
          case 'game:rematch': rooms.acceptRematch(socket.id, payload); break;
          case 'clock:sync': data = { serverNow: Date.now() }; break;
        }
        if (event !== 'clock:sync') logger('action_accepted', { id: socket.id, event });
        ack?.({ ok: true, ...data });
      } catch (error) {
        const response = { ok: false, code: error instanceof GameError ? error.code : 'INTERNAL_ERROR', message: error instanceof GameError ? error.message : 'Não foi possível executar a ação.' };
        logger('action_rejected', { id: socket.id, event, code: response.code });
        if (!(error instanceof GameError)) logger('internal_error', { message: error.message });
        if (ack) ack(response); else socket.emit('action:error', response);
      }
    });
    socket.on('disconnect', reason => { rooms.leave(socket.id); logger('disconnect', { id: socket.id, reason }); });
  });
  return { app, http, io, rooms, close: () => new Promise(resolve => { rooms.close(); io.close(resolve); }) };
}
