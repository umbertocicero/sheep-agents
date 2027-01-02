# API interne

I contratti tra le parti del gioco. Non è una libreria pubblica: possono cambiare da una versione all'altra, e **in caso di dubbio vale il codice** indicato in ogni sezione. Per la visione d'insieme: [ARCHITETTURA.md](./ARCHITETTURA.md).

- [Simulation](#simulation)
- [GameMode](#gamemode)
- [Command](#command)
- [SimEvent](#simevent)
- [BotView](#botview)
- [SimView](#simview)
- [Protocollo della stanza](#protocollo-della-stanza)
- [Room](#room)

Convenzioni: distanze in metri, tempi in secondi, angoli in radianti. Il piano del prato è `x`/`z`, l'altezza è `y`. Con yaw 0 si guarda verso `+z`, e la direzione è `(sin yaw, cos yaw)`. L'`id` di una pecora è la sua posizione in `sim.sheep`.

## Simulation

`src/sim/simulation.ts`

```ts
const cfg = cloneConfig();
const mode = new ClassicMode(cfg.sim.matchDuration, cfg.flock.botAgents);
const sim = new Simulation({ seed: 42, config: cfg, mode });

while (!sim.result) {
  const events = sim.step([{ ...emptyCommand(sim.playerId), moveX: 1 }]);
}
```

Qui i bot restano fermi: i loro comandi li crea chi chiama, come mostra [BotView](#botview).

| Opzione | Significato |
|---|---|
| `seed` | Stesso seed e stessi comandi danno la stessa partita. |
| `mode` | La modalità di gioco. Un oggetto nuovo per ogni partita, perché può avere uno stato. |
| `config` | Parametri; se manca è una copia di `CONFIG`. |
| `scheduledEvents` | `false` toglie gli spaventi casuali (utile nei test). |
| `historySeconds` | Quante posizioni passate ricordare per compensare la latenza. |

| Membro | A cosa serve |
|---|---|
| `step(commands)` | Avanza di un tick e restituisce gli eventi. Un agente senza comando resta fermo. Dopo la fine non fa più nulla. |
| `time`, `tick`, `dt` | Tempo di gioco. |
| `sheep`, `agentIds`, `aliveAgents()` | Stato completo, **ruoli compresi**: non deve uscire dal server. |
| `toPublic(s)` | Lo stato osservabile di una pecora (`PublicSheep`), senza ruolo. |
| `botView(id)` | Ciò che quel bot percepisce. |
| `result` | `MatchResult`, o `null` finché si gioca. |
| `rng` | L'unica fonte di caso da usare nelle regole. |
| `makeAgent(id, role)` | Trasforma una pecora in agente: la usano le modalità. |
| `releaseAgent(id)`, `autopilot(id, on)` | Online: chi abbandona, chi è scollegato per un po'. |
| `triggerPanic(…)`, `strike(s)`, `emit(e)` | Spavento, fulmine o masso, evento: per modalità e regole. |

## GameMode

`src/sim/modes/gameMode.ts`

Una modalità decide chi sono gli agenti e quando finisce la partita.

```ts
interface GameMode {
  readonly id: string;
  readonly name: string;
  /** Secondi mostrati dal timer. Che cosa succede allo scadere lo decide la modalità. */
  readonly duration: number;
  assignRoles(sim: Simulation): void;
  evaluate(sim: Simulation): MatchResult | null;
}
```

- `assignRoles` viene chiamata una volta, alla fine del costruttore di `Simulation`, quando il gregge esiste già. Chiama `sim.makeAgent(id, 'player' | 'bot')` per ogni agente.
- `evaluate` viene chiamata dopo ogni tick: `null` per continuare, un `MatchResult` per finire. Può anche agire sulla partita, come fa `Storm` a tempo scaduto.

`MatchResult` contiene `winnerId` (o `null`), `draw`, `reason` (`'last-standing'` o `'all-dead'`) ed `endedAt`.

| Modalità | Agenti |
|---|---|
| `ClassicMode(duration, bots)` | Una persona e `bots` bot. |
| `OnlineMode(duration, humans, bots)` | Le persone collegate, più i bot se l'host li vuole. Dopo `assignRoles` gli id sono in `humanIds` e `botIds`; `sim.playerId` vale -1. |

Tutte e due finiscono con `lastAgentResult`: vince l'ultimo agente vivo.

### Aggiungere una modalità

Per esempio, vince chi elimina per primo due agenti, altrimenti l'ultimo vivo:

```ts
export class FirstToTwoMode implements GameMode {
  readonly id = 'first-to-two';
  readonly name = 'Primo a due';
  private readonly storm = new Storm();

  constructor(readonly duration: number, private readonly bots: number) {}

  assignRoles(sim: Simulation): void {
    const ids = sim.rng.shuffle(sim.sheep.map((s) => s.id));
    sim.makeAgent(ids[0], 'player');
    for (let i = 1; i <= this.bots; i++) sim.makeAgent(ids[i], 'bot');
  }

  evaluate(sim: Simulation): MatchResult | null {
    const first = sim.aliveAgents().find((s) => s.agent!.kills >= 2);
    if (first) return { winnerId: first.id, draw: false, reason: 'last-standing', endedAt: sim.time };
    return lastAgentResult(sim, this.duration, this.storm);
  }
}
```

Poi:

1. usala dove nasce la partita: `src/game/match.ts` da soli, `begin` in `server/room.ts` online (qui servono anche `humanIds` e `botIds`);
2. se serve un motivo di fine nuovo, aggiungilo a `EndReason` in `src/sim/types.ts`, a `parseMatchStats` in `src/sim/matchStats.ts` e a `OUTCOMES` in `src/panel/panel.ts`;
3. scrivi i test, con un seed fisso: `tests/rules.test.ts` è un buon modello.

Le regole devono restare deterministiche: il caso viene da `sim.rng`, mai da `Math.random`.

## Command

`src/sim/types.ts`

Ciò che un agente vuole fare in un tick. Lo producono chi gioca, i bot, i replay e il server, a partire dai messaggi. `emptyCommand(id, lookYaw)` ne crea uno vuoto.

| Campo | Tipo | Significato |
|---|---|---|
| `id` | numero | La pecora che esegue. |
| `moveX`, `moveZ` | 0..1 in modulo | Direzione nel mondo. |
| `run`, `graze`, `aim` | tenuto | Correre, brucare, mirare: veri finché durano. |
| `bleat`, `jump`, `dance` | fronte | Belare, saltare, ballare. |
| `grab` | fronte | Prende la pecora a un passo o, se ne porta già una, la lancia dove guarda. |
| `shear` | fronte | Comincia a tosare; prosegue da sé finché si resta fermi. |
| `struggle` | fronte | Un tocco per liberarsi quando si è in braccio. |
| `fire` | fronte | Spara. Ha effetto solo con la pistola già estratta. |
| `lookYaw`, `lookPitch` | radianti | Dove guarda la testa, in assoluto. Pitch positivo verso l'alto. |
| `aimYaw`, `aimSlope?` | radianti, m/m | Direzione del colpo e di quanto sale per ogni metro. |
| `aimFrom?` | `{x, y, z}` | Da dove parte la linea del mirino. Senza, il colpo parte dalla zampa: così fanno i bot. |
| `rewind?` | secondi | Online: di quanto era nel passato ciò che vedeva chi spara. Lo calcola il server. |

«Fronte» significa vero **solo nel tick in cui si preme**. Un comando è una richiesta: la simulazione la ignora se in quel momento non è possibile (per esempio saltare mentre si mira).

### Aggiungere un'azione

1. `Command` ed `emptyCommand` in `src/sim/types.ts`, e l'effetto in `updateAgent` in `src/sim/simulation.ts`.
2. L'ingresso in `src/input/input.ts` e `playerCommand` in `src/game/match.ts`.
3. I replay: `FLAGS` in `src/sim/tape.ts`, sempre **in coda**, o le registrazioni vecchie cambiano significato.
4. Online: un bit nuovo in `FLAG` (`src/net/protocol.ts`), l'invio in `transmit` (`src/net/onlineMatch.ts`), la lettura in `command` e `toCommand` (`server/room.ts`). In `command` va alzato anche il massimo di `f`, ora 1023.
5. Se cambia il movimento: `src/net/predict.ts`.
6. Se solo gli agenti la sanno fare, li tradisce: aggiungi l'indizio ai bot (`src/bots/`) e all'etichetta (`src/game/suspicion.ts`).

## SimEvent

`src/sim/types.ts`

Ciò che è appena successo, per suoni, effetti e messaggi. Ogni evento ha un `type`; gli stessi viaggiano online dentro `ev`.

| Gruppo | `type` |
|---|---|
| Spaventi | `panic` |
| Movimento e voce | `bleat`, `jump`, `land` |
| Prendere, lanciare, lupi | `grab`, `throw`, `thud`, `wolves` |
| Tosare | `shear`, `alarm`, `shorn` |
| Pistola | `draw`, `shot`, `damage`, `dogDown`, `penalty` |
| Tempo scaduto | `storm`, `lightning`, `rock`, `impact`, `final` |
| Esiti | `eliminated`, `end` |

Online `end` non viaggia, perché c'è il messaggio `end`, e `penalty` arriva solo a chi l'ha presa. Tutti gli altri arrivano a **tutti**: un evento nuovo non deve rivelare un ruolo che non si vede già a schermo.

## BotView

`src/sim/types.ts`, creata da `sim.botView(id)`

L'unica cosa che un bot riceve. Se un'informazione manca qui, il bot non deve saperla.

| Campo | Contenuto |
|---|---|
| `now` | Tempo di gioco. |
| `self` | La propria pecora, l'estrazione della pistola (`aimT`) e chi lo sta tosando, se se n'è accorto (`shearedBy`, o -1). |
| `visible` | Le pecore nel campo visivo e non coperte, come `PublicSheep`. |
| `heard` | Gli spaventi sentiti nel tick precedente, da dove e se deboli. |
| `snips` | Dove sente tosare. |
| `onlyAgents` | Le pecore vere sono finite. |

```ts
const ids = sim.agentIds.filter((id) => id !== sim.playerId);
const bots = createBots(ids, cfg.bots.difficulty.medium, seed, cfg, sim.world);

// A ogni tick, solo per i bot vivi:
const commands = bots.filter((b) => sim.sheep[b.id].alive).map((b) => b.think(sim.botView(b.id), sim.dt));
sim.step(commands);
```

## SimView

`src/render/sheepRenderer.ts`

Ciò che serve alla grafica. La realizzano `Simulation` (da soli) e `NetWorld` (online).

| Campo | Contenuto |
|---|---|
| `time`, `cfg` | Tempo di gioco e parametri. |
| `sheep` | `SheepView[]`: posizione, testa, salto, lana e così via. |
| `dog?` | Il cane. |
| `isRevealed(s)` | Si vedono occhiali e pistola? |

`px`, `pz`, `pyaw`, `pjump`… sono i valori a inizio tick: il renderer interpola tra quelli e gli attuali con `alpha` (0..1). `NetWorld` interpola già da sé, quindi li tiene uguali.

Chi disegna non deve usare `role` per decidere l'aspetto di una pecora: online vale sempre `'normal'`.

## Protocollo della stanza

`src/net/protocol.ts`

Un WebSocket per persona. I messaggi sono JSON con il tipo in `t`, tranne le istantanee, che sono binarie. Il flusso è in [ARCHITETTURA.md](./ARCHITETTURA.md#il-protocollo-online).

### Dal client al server

| `t` | Campi | Chi e quando |
|---|---|---|
| `hello` | `name`, `token?`, `stats?`, `rank?` | Sempre per primo, entro 10 secondi. Con il `token` si riprende il proprio posto. Il nome può tornare con un numero, se è già preso; a partita in corso resta quello di prima. `stats: true` acconsente alle statistiche anonime: partono solo se tutte le persone della partita lo hanno detto. `rank` è il segreto di chi partecipa alle classifiche: resta sul server. |
| `rank` | `rank` (o `null`) | Entra nelle classifiche, o ne esce, mentre è nella stanza. |
| `start` | | L'host, in lobby. |
| `cancel` | | L'host, durante il conto alla rovescia. |
| `fill` | `on` | L'host, in lobby: bot nei posti liberi. |
| `kick` | `id` | L'host: toglie dalla stanza una persona che non sta giocando. Non può rientrare. |
| `skip` | | L'host, quando nessuna persona gioca più: finire in fretta. |
| `cmd` | vedi sotto | Chi ha una pecora in partita. |
| `ping` | | Ogni 2 secondi. |
| `leave` | | Uscire e liberare il posto. |

In una stanza pubblica (`open`) nessuno è host: `start`, `cancel`, `fill` e `kick` non fanno nulla, e `skip` vale da chiunque.

Un messaggio fuori posto viene ignorato, senza risposta.

#### `cmd`

È un `Command` compatto. Parte quando cambia qualcosa, al massimo 10 volte al secondo per i movimenti continui e subito per le azioni; altrimenti una volta al secondo. Il server continua a usare l'ultimo ricevuto.

| Campo | In `Command` | Significato |
|---|---|---|
| `s` | | Tick locale, da cui il server ricava `ack`. |
| `x`, `z` | `moveX`, `moveZ` | Direzione. |
| `f` | tutti i pulsanti | Somma dei bit in `FLAG`. |
| `y`, `p` | `lookYaw`, `lookPitch` | Sguardo. |
| `a`, `h` | `aimYaw`, `aimSlope` | Direzione del colpo. |
| `o?` | `aimFrom` | `[x, y, z]`. |
| `r` | `rewind` | Istante di gioco che si sta vedendo. |

| `FLAG` | Bit | | `FLAG` | Bit |
|---|---:|---|---|---:|
| `run` | 1 | | `jump` | 32 |
| `graze` | 2 | | `dance` | 64 |
| `aim` | 4 | | `grab` | 128 |
| `bleat` | 8 | | `struggle` | 256 |
| `fire` | 16 | | `shear` | 512 |

### Dal server al client

| `t` | Campi | Quando |
|---|---|---|
| `joined` | `token` | Dopo `hello`. Il token è segreto e vale per quella stanza. |
| `room` | `code`, `phase`, `you`, `players`, `open`, `countdown`, `fill`, `rush` | A ogni cambiamento della stanza, per intero. |
| `match` | `sheep`, `count`, `duration`, `voices?`, `damage?` | All'inizio, e a chi entra o torna a partita in corso. `sheep` è `null` per chi guarda. |
| `ev` | `time`, `e` | Eventi di un tick (`SimEvent[]`). |
| `agents` | `agents` (`sheep`, `color`) | Solo a chi è stato eliminato. |
| `end` | `reason`, `draw`, `agents`, `rushed?`, `film?` | Fine: qui si scopre chi era chi (`EndAgent[]`). Con `film` la partita si può rivedere e condividere. |
| `error` | `code` | Vedi sotto. Poi il collegamento si chiude. |
| `pong` | | Risposta a `ping`. |

Ogni giocatore in `players` (`RoomPlayer`) ha `id`, `name`, `color` (0..7), `online`, `host`, `waiting` (gioca la prossima), `out` (eliminato), `loot` (colori di chi ha eliminato) e, se è un bot, `bot`, il numero del nome da mostrare.

`voices` è un numero casuale, estraneo al seed, da cui tutti ricavano gli stessi belati e lo stesso meteo.

| `error` | Significato | Chiusura |
|---|---|---:|
| `name` | Nome vuoto o illeggibile | 4000 |
| `rude` | Nome volgare in una stanza pubblica | 4000 |
| `kicked` | L'host ha tolto questa persona dalla stanza | 4000 |
| `idle` | Nella stanza nessuno faceva niente da mezz'ora (`NET.lobbyIdle`): si può rientrare | 4003 |
| `full` | Stanza piena | 4000 |
| `replaced` | Stesso posto aperto altrove | 4001 |
| `missing` | La stanza non esiste | 4004 |
| `slow` | Troppi tentativi dallo stesso indirizzo di rete | 4004 |
| `over` | Stanza pubblica con la partita già cominciata o finita | 4000 |
| `bad` | Previsto dal tipo, oggi il server non lo manda | |

Senza un messaggio di errore: 1000 dopo `leave`, 4002 per troppi messaggi o troppi collegamenti in attesa, 4003 per silenzio, per mancato `hello` o per essere stati via troppo in una partita.

### Istantanea binaria

Una ogni 2 tick. `encodeSnapshot` scrive la parte comune una volta sola, `personalize` aggiunge i dati di chi riceve, `decodeSnapshot` legge. Sono `16 + 16 × pecore + 8` byte: 824 con 50 pecore. I numeri su più byte sono *little-endian*.

**Testata, 16 byte**

| Byte | Tipo | Contenuto |
|---:|---|---|
| 0 | u8 | Versione del formato (ora 7) |
| 1 | u8 | Agenti vivi |
| 2 | u8 | A tempo scaduto: 1 fulmini, 2 vulcano. Prima 0 |
| 3 | u8 | Numero di pecore |
| 4 | f32 | Tempo di gioco |
| 8 | i32 | `ack`: tick locale corrispondente, o -1. *Personale* |
| 12 | u8 | `freed` × 255: quanto manca a liberarsi. *Personale* |
| 13 | | 3 byte liberi |

**Ogni pecora, 16 byte**, in ordine di `id`

| Byte | Tipo | Contenuto |
|---:|---|---|
| 0, 2 | i16 | `x`, `z` × 100 |
| 4 | i16 | `yaw` × 10000 |
| 6, 7 | i8 | `headYaw`, `headPitch` × 50 |
| 8 | u8 | Bit: 1 bruca, 2 bela, 4 viva, 8 `revealed`, 16 `deadAgent`, 32 `scorched`, 64 `unmasked` |
| 9 | u8 | Estrazione della pistola × 255 |
| 10 | u8 | `jump` × 127 |
| 11 | u8 | `dance` × 255 |
| 12 | u8 | `toss` × 85 |
| 13 | u8 | `carrying` + 1 |
| 14 | u8 | `shear` × 127 |
| 15 | u8 | `shearing` + 1 |

**Il cane, 8 byte**, in coda: `x` e `z` × 100 (i16), `yaw` × 10000 (i16), un byte di bit (1 vivo, 2 abbaia, 4 falso allarme) e uno libero.

Se cambi il formato alza `VERSION`: un client vecchio rifiuta le istantanee che non conosce, invece di leggerle male.

### HTTP

| Richiesta | Risposta |
|---|---|
| `GET /api/health` | `{ "ok": true, "rooms": true }` |
| `POST /api/public` | `{ "code": "ABCDE" }`: una stanza pubblica con un posto, o una nuova. 403 da un altro sito, 429 per troppe ricerche |
| `POST /api/rooms` | `{ "code": "ABCDE" }`. 403 da un altro sito, 429 per troppe stanze create |
| `GET /api/rooms/<codice>/ws` | Apre il WebSocket; 403 da un altro sito |
| `POST /api/rooms/<codice>/film` | Conserva l'ultima partita della stanza e risponde `{ "id": "…" }`; 404 se non ce n'è |
| `POST /api/films` | Conserva una partita da soli (film compresso, al massimo 1,5 MB) e risponde `{ "id": "…" }`. 400 se non si legge, 429 se sono troppe, 503 se non c'è posto |
| `GET /api/films/<id>` | Il film compresso con gzip (formato in `src/film/film.ts`); 404 se non c'è più |
| `GET /v/<id>` | Il link da condividere: porta a `/?v=<id>` |
| `GET /r/<codice>` | Porta a `/?r=<codice>`, il link dell'invito |
| `POST /api/stats/live`, `POST /api/stats/match` | Presenze e partite da soli, in forma anonima e solo con il consenso di chi gioca. 429 per troppe partite |
| `GET /api/stats/panel`, `GET /api/stats/now` | Dati del pannello, con la chiave |
| `POST /api/stats/hide` | Nasconde o rimette un nome in classifica, con la chiave del pannello: `{ "n": 1, "hidden": true }` |
| `POST /api/ranks` | Classifiche (`Rankings`). Nel corpo, se c'è, il segreto di chi guarda: serve a trovare la sua riga. 403 da un altro sito, 429 per troppe richieste |
| `POST /api/ranks/leave` | Cancella dalle classifiche chi ha il segreto nel corpo |

## Room

`server/room.ts`

La stanza, senza rete né Cloudflare: riceve messaggi e ora corrente (in millisecondi), risponde tramite `Conn`.

```ts
interface Conn {
  send(data: string | ArrayBuffer): void;
  close(code: number, reason: string): void;
}

const room = new Room('ABCDE', { random32, token }, Date.now());
room.attach(conn, Date.now());
room.receive(conn, '{"t":"hello","name":"Anna"}', Date.now());
room.update(Date.now());
```

| Membro | A cosa serve |
|---|---|
| `attach(conn, now, from?)` | Un collegamento appena aperto, che deve ancora presentarsi. `from` è la rete da cui arriva: serve a non far rientrare chi è stato tolto. |
| `receive(conn, raw, now)` | Un messaggio arrivato, ancora da controllare. |
| `detach(conn, now)` | Il collegamento si è chiuso. Il posto resta. |
| `update(now)` | Fa scorrere tempo, scadenze e partita. Il Worker la chiama ogni 33 ms in partita e ogni secondo in lobby. |
| `save()` | Il minimo da conservare (`SavedRoom`), da ripassare al costruttore. |
| `busy`, `people`, `expired(now)` | Serve il ciclo veloce? Quante persone ci sono? Si può cancellare? |

`RoomDeps` fornisce ciò che la stanza non deve procurarsi da sola: `random32()` e `token()`, che devono essere imprevedibili, più `changed()` (c'è qualcosa da salvare) ed `ended(stats, ranks)` (partita finita, con i risultati per le classifiche), facoltative.

Poiché l'ora arriva da fuori, un test può far passare minuti in un istante: vedi `Phone` e `Bed` in `tests/room.test.ts`.
