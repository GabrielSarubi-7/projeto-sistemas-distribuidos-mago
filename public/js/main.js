import { state, applyRoom, resetRoom } from './state.js';
import { on, send, synchronize } from './network.js';
import { render, renderTimer, message } from './render.js';
const $ = id => document.getElementById(id);
async function sync() {
  try { Object.assign(state, await synchronize()); render(); } catch { /* connection indicator covers transport failure */ }
}
on('connect', () => { state.connected = true; render(); sync(); });
on('disconnect', () => {
  state.connected = false;
  const previousCode = state.room?.code;
  resetRoom(); render();
  if (previousCode) { $('room-code').value = previousCode; message('Conexão perdida. A partida foi cancelada; entre novamente após reconectar.'); }
});
on('connect_error', () => { state.connected = false; render(); });
on('room:state', room => { if (applyRoom(room)) render(); });
on('action:error', response => message(response.message));
async function action(event, payload = {}, after = () => { }) {
  if (state.busy) return;
  state.busy = true; render();
  try { const result = await send(event, payload); after(result); }
  catch (error) { message(error.message); }
  finally { state.busy = false; render(); }
}
$('create').addEventListener('click', () => action('room:create'));
$('join-form').addEventListener('submit', e => { e.preventDefault(); action('room:join', { code: $('room-code').value.trim().toUpperCase() }); });
$('leave').addEventListener('click', () => action('room:leave', {}, resetRoom));
$('copy').addEventListener('click', async () => {
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(state.room.code);
    else {
      // LAN HTTP is not a secure context; retain a user-gesture copy fallback.
      const field = document.createElement('textarea');
      field.value = state.room.code; field.setAttribute('aria-label', 'Código para copiar');
      document.body.append(field); field.select();
      const copied = document.execCommand('copy'); field.remove();
      if (!copied) throw new Error('Cópia indisponível');
    }
    message('Código copiado! Envie para seu oponente.');
  }
  catch { message(`Código da sala: ${state.room.code}. Selecione e copie o código exibido no topo.`); }
});
function choose(element) {
  const r = state.room;
  if (!r || r.role < 0 || r.phase !== 'choosing' || r.confirmed[r.role] || state.busy) return;
  const match = r.matchId, round = r.roundId;
  action('game:choose', { matchId: match, roundId: round, element }, () => {
    if (state.room?.matchId === match && state.room?.roundId === round) state.selected = element;
  });
}
document.querySelectorAll('[data-element]').forEach(b => b.addEventListener('click', () => choose(b.dataset.element)));
document.addEventListener('keydown', e => {
  if (e.target instanceof HTMLInputElement || e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
  const element = { '1': 'fogo', '2': 'planta', '3': 'agua' }[e.key];
  if (element) choose(element);
});
$('rematch').addEventListener('click', () => action('game:rematch', { matchId: state.room.matchId }));
setInterval(renderTimer, 100);
setInterval(() => { if (state.connected) sync(); }, 10000);
render();
