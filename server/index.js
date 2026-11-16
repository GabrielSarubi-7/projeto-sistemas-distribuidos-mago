import { networkInterfaces } from 'node:os';
import { createGameServer } from './app.js';
const port = Number(process.env.PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT deve ser uma porta entre 1 e 65535.');
const server = createGameServer();
server.http.listen(port, '0.0.0.0', () => {
  console.log(`Duelo dos Feiticeiros: http://localhost:${port}`);
  for (const list of Object.values(networkInterfaces())) for (const address of list || []) {
    if (address.family === 'IPv4' && !address.internal) console.log(`Rede local: http://${address.address}:${port}`);
  }
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => { await server.close(); process.exit(0); });
