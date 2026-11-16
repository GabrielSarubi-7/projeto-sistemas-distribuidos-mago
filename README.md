# Duelo dos Feiticeiros

Jogo multiplayer de batalha mágica para o projeto de Sistemas Distribuídos. Dois jogadores escolhem elementos em segredo, o servidor resolve as rodadas e todos os participantes da sala veem a mesma revelação. O terceiro participante entra como espectador.

## Executar

Pré-requisito: Node.js 20 ou superior com npm. Na pasta deste arquivo:

```sh
npm ci
npm start
```

Abra **http://localhost:3000**. Para executar os testes:

```sh
npm test
```

`npm run dev` reinicia o servidor ao editar arquivos do backend. Recarregue o navegador após alterações no frontend. Reiniciar o servidor apaga salas e placares.

O arquivo `package-lock.json` fixa as versões instaladas. A instalação inicial requer acesso ao registro npm; depois disso, o jogo funciona na rede local sem imagens, fontes, CDNs ou serviços externos.

Para mudar a porta no PowerShell:

```powershell
$env:PORT = '3001'
npm start
```

## Acesso na rede local

1. Execute o servidor em um computador conectado à mesma rede do segundo dispositivo.
2. O terminal mostra os endereços IPv4 disponíveis. Escolha o da interface Wi-Fi/Ethernet usada pela rede do laboratório, não o de VPN ou adaptador virtual. Confira com `ipconfig` se necessário.
3. No celular ou segundo computador, abra `http://IP_DO_SERVIDOR:3000`. `localhost` no celular aponta para o próprio celular.
4. Crie uma sala e compartilhe seu código de seis caracteres. O segundo participante entra pelo mesmo código.
5. Se não conectar, confira a porta, o IP, o perfil de rede e eventual isolamento de clientes no roteador. Pode ser necessário autorizar o Node.js ou a porta TCP 3000 nas regras de entrada do firewall, apenas para a rede privada do laboratório, conforme orientação do responsável.

O servidor escuta em `0.0.0.0`. O projeto **não altera o firewall**. Não é necessário encaminhar portas no roteador. A demonstração em dois dispositivos físicos ainda precisa ser feita pelo grupo.

## Regras

| Elemento | Vence | Perde para |
| --- | --- | --- |
| Fogo | Planta | Água |
| Planta | Água | Fogo |
| Água | Fogo | Planta |

- Cada rodada tem 10 segundos, definidos pelo servidor.
- A primeira escolha válida é definitiva. O adversário vê apenas “escolha confirmada”.
- As escolhas são reveladas quando os dois confirmam ou quando o prazo termina.
- Uma única escolha no prazo vence por ausência da outra. Nenhuma escolha ou elementos iguais resulta em empate.
- Empates não pontuam: vence quem conquistar três rodadas. Portanto, podem ocorrer mais de cinco rodadas contando empates.
- A revelação permanece por 2,6 segundos antes da próxima rodada.
- A revanche depende do aceite dos dois jogadores. O placar de rodadas é zerado, mas as partidas vencidas são preservadas.
- O placar da sessão pertence aos lugares **Jogador 1 e Jogador 2 da sala**, não a identidades autenticadas. Um substituto herda o lugar, inclusive o placar histórico desse lado.
- Desconexão ou saída de um jogador cancela a partida sem conceder vitória. A vaga fica livre; a chegada de outro jogador inicia uma nova partida. Espectadores existentes não são promovidos automaticamente; podem sair e entrar novamente.
- Salas vazias são removidas. Recarregar a página é uma desconexão: não há retomada automática de papel ou partida.

## Estrutura

```text
server/
  index.js       Inicialização, endereços e encerramento
  app.js         HTTP, Socket.IO, validação e logs
  rooms.js       Salas, papéis, fases, prazos e estados públicos
  rules.js       Resolução pura das combinações
public/
  index.html     Lobby e arena acessíveis
  styles.css     Layout responsivo e personagens em CSS
  theme.css      Tema local
  js/
    network.js   Transporte e sincronização do relógio
    state.js     Estado local e controle de versões
    render.js    Renderização e feedback visual
    main.js      Intenções do usuário e coordenação
test/
  rooms.test.js        Regras e ciclo de vida com relógio controlado
  integration.test.js HTTP e clientes Socket.IO reais
docs/
  DEMONSTRACAO.md      Roteiro manual e inspeção de tráfego
  RELATORIO_TESTES.md  Evidências e limitações da validação
  USO_DE_IA.md         Declaração para revisão do grupo
```

## Arquitetura

```mermaid
flowchart LR
  J1[Navegador Jogador 1] <-->|Socket.IO sobre WebSocket| S[Node.js servidor autoritativo]
  J2[Navegador Jogador 2] <-->|Socket.IO sobre WebSocket| S
  E[Navegador Espectador] <-->|Somente ações permitidas| S
  S --> A[Sala A em memória]
  S --> B[Sala B em memória]
```

O cliente envia intenções; não escolhe vencedor, pontuação ou prazos. O servidor faz toda validação. Cada conexão é vinculada a uma única sala e todas as publicações são direcionadas aos IDs dos membros dessa sala. Não existe broadcast global de partidas.

O Node.js executa os handlers síncronos de jogo sequencialmente, sem `await` entre validação e mutação. Isso faz da primeira escolha válida recebida a vencedora de uma disputa por confirmação. Esse modelo pressupõe **um processo de servidor**; não se deve distribuir estas salas em múltiplos workers sem coordenação adicional.

A versão cresce a cada publicação. O cliente ignora versões antigas da mesma sala. Cada partida recebe um UUID novo; o número da rodada cresce inclusive nos empates. A validação de `matchId`, `roundId` e fase rejeita ações antigas.

Cada sala tem no máximo um temporizador ativo. Cancelamento, fim de rodada e nova partida limpam o temporizador. A função agendada também verifica identidade da sala, partida, rodada e fase antes de alterar qualquer estado. A checagem do prazo no handler de escolha rejeita jogadas vencidas mesmo se o callback de timeout atrasar no event loop.

O estado público é construído por uma lista explícita de campos. Durante `choosing`, `result` é `null` e **nenhum elemento escolhido é transmitido em estados**, nem ao próprio autor; apenas `confirmed`. A confirmação da própria escolha usa o botão selecionado localmente. Depois da resolução, `result.choices` revela ambos os valores no mesmo evento de estado. As telas podem receber esse evento com pequenos atrasos de rede; “simultâneo” significa uma única decisão e publicação lógica no servidor.

### Máquina de estados

```mermaid
stateDiagram-v2
  [*] --> waiting: primeiro jogador
  waiting --> choosing: segundo jogador
  choosing --> reveal: rodada resolvida sem campeão
  reveal --> choosing: intervalo de 2,6 s
  choosing --> finished: jogador alcança 3 vitórias
  finished --> choosing: ambos aceitam revanche
  choosing --> cancelled: jogador sai
  reveal --> cancelled: jogador sai
  finished --> cancelled: jogador sai
  waiting --> cancelled: jogador sai e restam espectadores
  cancelled --> choosing: dois jogadores novamente
  cancelled --> [*]: sala vazia
```

Qualquer sala vazia é removida, independentemente da fase. A partida começa automaticamente quando os dois lugares são ocupados.

## Protocolo de mensagens

Socket.IO usa seu próprio envelope sobre WebSocket; o nome do evento identifica o tipo da mensagem. Isso não é um servidor WebSocket JSON puro. Cliente e servidor habilitam apenas o transporte `websocket`, sem fallback para polling.

Todos os eventos cliente → servidor recebem **exatamente um objeto**, sem campos extras, e um callback opcional de confirmação. IDs de partida devem ter formato UUID e rodadas devem ser inteiros positivos. O remetente e sua sala são derivados da conexão, nunca de um ID de jogador enviado pelo cliente.

| Evento | Direção | Objeto / retorno |
| --- | --- | --- |
| `room:create` | C → S | `{}`; ACK `{ok:true,code,role}` |
| `room:join` | C → S | `{code:"A3F901"}`; ACK `{ok:true,code,role}` |
| `room:leave` | C → S | `{}`; ACK `{ok:true}` |
| `game:choose` | C → S | `{matchId,roundId,element}`; elemento `fogo`, `planta` ou `agua`; ACK `{ok:true}` |
| `game:rematch` | C → S | `{matchId}`; ACK `{ok:true}` |
| `clock:sync` | C → S | `{}`; ACK `{ok:true,serverNow}` |
| `room:state` | S → C | Estado completo personalizado por papel, descrito abaixo |
| `action:error` | S → C | Erro quando a ação não inclui callback de ACK |

`role` é `0` para Jogador 1, `1` para Jogador 2 e `-1` para espectador. Códigos são seis caracteres hexadecimais maiúsculos. A interface converte a entrada para maiúsculas.

Exemplo de estado durante uma escolha (UUID ilustrativo):

```json
{
  "code": "A3F901", "version": 3, "serverNow": 1791230400000,
  "role": 1, "players": [true, true], "spectators": 1,
  "phase": "choosing", "matchId": "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
  "roundId": 1, "deadline": 1791230410000,
  "confirmed": [true, false], "score": [0, 0], "wins": [0, 0],
  "rematch": [false, false], "winner": null, "notice": null, "result": null
}
```

Na revelação, `deadline` vira `null` e `result` tem o formato:

```json
{"choices":["fogo","planta"],"winner":0,"reason":"elements"}
```

Uma escolha ausente é `null`. `reason` pode ser `elements` ou `timeout`. `result.winner` é `null` em empate. O campo `winner` no estado externo só identifica o campeão da **partida**, em `finished`.

Erros têm `{ok:false,code,message}`. Códigos: `INVALID_MESSAGE`, `INVALID_ELEMENT`, `NOT_IN_ROOM`, `ROOM_NOT_FOUND`, `ALREADY_IN_ROOM`, `SPECTATOR`, `STALE_ACTION`, `WRONG_PHASE`, `DUPLICATE`, `DEADLINE`, `RATE_LIMIT`, `CAPACITY` e `INTERNAL_ERROR`.

O cronômetro visual usa um deslocamento estimado via `clock:sync`, com metade do tempo de ida e volta, sincronizado a cada 10 segundos. A latência exibida é RTT aproximado, **não** uma medição de atualização entre dois dispositivos. Nenhuma decisão usa o relógio do cliente.

## Robustez e limites

- Heartbeat do Socket.IO: ping a cada 5 segundos e timeout de 5 segundos. Uma queda silenciosa pode levar aproximadamente 10 segundos para ser detectada; fechamento normal costuma ser imediato.
- Máximo de 8 KiB por mensagem, 30 ações por segundo por conexão, 500 salas e 32 participantes por sala. Excesso de tamanho ou frames inválidos pode encerrar a conexão ofensora; o servidor permanece disponível.
- Sem banco, login, persistência, IA adversária ou nuvem. Os códigos de sala são conveniência de acesso, não autenticação.
- Não há reconexão de sessão. O transporte tenta reconectar, mas o usuário volta ao lobby e entra novamente.
- Não foi executada demonstração em dois dispositivos físicos, medição LAN de ~200 ms, ensaio de carga ou teste de produção na internet.

## Entrega acadêmica

Consulte [o roteiro de demonstração](docs/DEMONSTRACAO.md), [o relatório de testes](docs/RELATORIO_TESTES.md) e [a declaração de IA](docs/USO_DE_IA.md).



Integrantes:

Gabriel Sarubi Motta Ferreira,

Rafael Felipe Santos Cursino da Cruz,

Gustavo Ribeiro Marques,

Nicolas Rossi
