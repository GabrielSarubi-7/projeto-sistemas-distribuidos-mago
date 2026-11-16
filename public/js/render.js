import { state } from './state.js';
const $ = id => document.getElementById(id);
const labels = { fogo: 'Fogo', planta: 'Planta', agua: 'Água' };
const symbols = { fogo: '♨', planta: '❧', agua: '≈' };
let messageTimer;
export function message(text) {
  clearTimeout(messageTimer); $('message').textContent = text; $('message').hidden = false;
  messageTimer = setTimeout(() => { $('message').hidden = true; }, 6500);
}
export function renderTimer() {
  const r = state.room;
  const remaining = r?.phase === 'choosing' ? Math.max(0, Math.ceil((r.deadline - Date.now() - state.offset) / 1000)) : null;
  $('timer').textContent = remaining === null ? '✦' : remaining;
  $('timer').classList.toggle('urgent', remaining !== null && remaining <= 3);
}
export function render() {
  const r = state.room;
  $('connection').textContent = state.connected ? 'Conectado • WebSocket' : 'Reconectando…';
  $('connection').classList.toggle('online', state.connected);
  $('create').disabled = $('join').disabled = !state.connected || state.busy;
  $('lobby').hidden = !!r; $('arena').hidden = !r;
  if (!r) return;
  $('code').textContent = r.code;
  $('role').textContent = r.role < 0 ? 'Espectador' : `Jogador ${r.role + 1}`;
  $('spectators').textContent = `${r.spectators} espectador${r.spectators === 1 ? '' : 'es'}`;
  $('round').textContent = r.roundId || '—';
  $('score').textContent = r.score.join(' : ');
  $('session-score').textContent = `PARTIDAS NA SESSÃO • J1 ${r.wins[0]} : ${r.wins[1]} J2`;
  $('version').textContent = `Estado v${r.version}`;
  $('latency').textContent = state.latency === null ? 'Sincronizando relógio…' : `Latência ${state.latency} ms`;
  const choosing = r.phase === 'choosing';
  const confirmed = r.role >= 0 && r.confirmed[r.role];
  let title = 'Aguardando oponente', subtitle = 'Compartilhe o código da sala para começar.';
  if (r.phase === 'cancelled') { title = 'Oponente desconectado'; subtitle = r.notice; }
  if (choosing) {
    title = r.role < 0 ? 'O duelo está acontecendo' : confirmed ? 'Feitiço confirmado' : 'Qual será sua próxima magia?';
    subtitle = confirmed ? 'Agora é com o adversário. Seu elemento continua em segredo.' : 'Você tem 10 segundos. Cada escolha é definitiva.';
  }
  if (r.result) {
    const w = r.result.winner;
    title = w === null ? 'A rodada empatou' : `Jogador ${w + 1} venceu a rodada`;
    subtitle = w === null ? 'O empate não conta para a melhor de cinco. Prepare outro feitiço.' : r.result.reason === 'timeout' ? 'O adversário não escolheu dentro do prazo.' : `${labels[r.result.choices[w]]} vence ${labels[r.result.choices[1 - w]]}.`;
  }
  if (r.phase === 'finished') {
    title = r.role < 0 ? `Jogador ${r.winner + 1} venceu o duelo!` : r.winner === r.role ? 'Vitória! A arena é sua.' : 'Derrota. A magia terá revanche.';
    subtitle = 'Três rodadas conquistadas. Os dois jogadores precisam aceitar para jogar novamente.';
  }
  $('phase-label').textContent = ({ waiting: 'PREPARANDO A ARENA', cancelled: 'DUELO INTERROMPIDO', choosing: 'ESCOLHAS SECRETAS', reveal: 'FEITIÇOS REVELADOS', finished: 'DUELO CONCLUÍDO' })[r.phase];
  $('status').textContent = title; $('subtitle').textContent = subtitle;
  for (let i = 0; i < 2; i++) {
    $(`you-${i}`).hidden = r.role !== i;
    $(`player-${i}`).classList.toggle('absent', !r.players[i]);
    $(`player-${i}`).classList.toggle('winner', r.result?.winner === i);
    $(`ready-${i}`).textContent = !r.players[i] ? 'Aguardando jogador…' : r.result ? 'Feitiço revelado' : r.confirmed[i] ? '✓ Escolha confirmada' : choosing ? 'Preparando feitiço…' : 'Pronto para o duelo';
    const e = r.result?.choices[i];
    $(`spell-${i}`).textContent = r.result ? e ? `${symbols[e]} ${labels[e]}` : '⌛ Sem escolha' : r.confirmed[i] ? '◆ Em segredo' : '✦';
    $(`spell-${i}`).className = `revealed-spell ${r.result ? 'revealed' : ''} ${e || ''}`;
    $(`score-${i}`).replaceChildren(...[0, 1, 2].map(n => { const dot = document.createElement('span'); dot.className = n < r.score[i] ? 'filled' : ''; return dot; }));
    $(`score-${i}`).setAttribute('aria-label', `${r.score[i]} de 3 vitórias em rodadas`);
  }
  document.querySelectorAll('[data-element]').forEach(button => {
    button.disabled = !choosing || r.role < 0 || confirmed || state.busy || !state.connected;
    button.classList.toggle('selected', button.dataset.element === state.selected && choosing);
  });
  $('choice-title').textContent = r.role < 0 ? 'Você está assistindo' : confirmed ? 'Escolha enviada' : 'Escolha seu feitiço';
  $('choice-help').textContent = r.role < 0 ? 'As magias aparecem para todos na revelação.' : confirmed ? 'Aguarde a revelação dos dois elementos.' : 'Sua escolha fica em segredo até a revelação.';
  if (r.result) {
    $('choice-title').textContent = r.phase === 'finished' ? 'Partida encerrada' : 'Rodada encerrada';
    $('choice-help').textContent = r.phase === 'finished' ? 'Pronto para outro duelo?' : 'A próxima rodada começa em instantes.';
  }
  $('rematch').hidden = r.phase !== 'finished' || r.role < 0;
  $('rematch').disabled = state.busy || r.rematch[r.role] || !state.connected;
  $('rematch').textContent = r.rematch[r.role] ? 'Revanche aceita ✓' : 'Aceitar revanche ↻';
  $('rematch-note').hidden = r.phase !== 'finished';
  $('rematch-note').textContent = `${r.rematch.filter(Boolean).length}/2 jogadores aceitaram a revanche.`;
  renderTimer();
}
