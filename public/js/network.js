// All game traffic uses WebSocket. No polling fallback.
const socket = window.io({ transports: ['websocket'], reconnection: true });
export const on = (event, callback) => socket.on(event, callback);
export function send(event, data = {}) {
  return new Promise((resolve, reject) => {
    if (!socket.connected) return reject(new Error('Sem conexão com o servidor.'));
    socket.timeout(5000).emit(event, data, (error, response) => {
      if (error) reject(new Error('O servidor não confirmou a ação. Confira o estado da sala antes de tentar novamente.'));
      else if (!response?.ok) reject(new Error(response?.message || 'Ação rejeitada.'));
      else resolve(response);
    });
  });
}
export async function synchronize() {
  const start = Date.now();
  const reply = await send('clock:sync');
  const end = Date.now();
  return { offset: reply.serverNow - (start + end) / 2, latency: end - start };
}
