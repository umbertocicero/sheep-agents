# Architettura

Come sono collegati simulazione, grafica e rete, e come funziona il gioco online. Per i tipi e i campi precisi: [API.md](./API.md). Per le scelte di ogni singolo file: [CLAUDE.md](../CLAUDE.md).

- [L'idea in breve](#lidea-in-breve)
- [Le parti e chi dipende da chi](#le-parti-e-chi-dipende-da-chi)
- [Una partita da soli](#una-partita-da-soli)
- [Una partita online](#una-partita-online)
- [Il protocollo online](#il-protocollo-online)
- [Server e pubblicazione](#server-e-pubblicazione)

## L'idea in breve

1. **Una sola simulazione.** Le regole stanno in `src/sim/`, a passo fisso di 30 tick al secondo. Da soli gira sul telefono, online sul server: è lo stesso codice.
2. **Entrano comandi, escono eventi.** Persone e bot mandano gli stessi [`Command`](./API.md#command). La simulazione aggiorna il suo stato e restituisce i [`SimEvent`](./API.md#simevent) di quel tick (uno sparo, un belato, un'eliminazione).
3. **La grafica guarda e basta.** Il renderer disegna una [`SimView`](./API.md#simview) e non sa se dietro c'è la simulazione o la rete.
4. **Stesso seed e stessi comandi, stessa partita.** Da qui vengono i replay, le partite simulate e i test.

## Le parti e chi dipende da chi

Una freccia significa «usa».

```mermaid
flowchart TD
  subgraph client["Nel browser"]
    input["src/input<br/>dita, tastiera, mouse"]
    game["src/game<br/>Match: partita da soli, HUD"]
    net["src/net<br/>OnlineMatch, NetWorld, RoomClient"]
    render["src/render<br/>Three.js"]
    audio["src/audio<br/>Web Audio"]
  end
  subgraph shared["Senza schermo: browser, server e test"]
    sim["src/sim<br/>regole, gregge, modalità"]
    bots["src/bots<br/>decisioni dei bot"]
    protocol["src/net/protocol.ts<br/>messaggi e istantanee"]
  end
  subgraph cloud["Sul server"]
    worker["server/worker.ts<br/>Cloudflare"]
    room["server/room.ts<br/>Room: logica della stanza"]
  end
  lab["src/lab<br/>partite simulate"]

  game --> input & render & audio & sim & bots
  net --> input & render & audio & sim & protocol
  render --> sim
  bots --> sim
  protocol --> sim
  worker --> room
  room --> sim & bots & protocol
  lab --> sim & bots & room
```

`src/sim/` non importa Three.js né il DOM: per questo può girare sul server e nei test. Il diagramma mostra i legami principali; tutte le parti leggono inoltre i parametri in `src/config.ts`.

## Una partita da soli

`Match` (`src/game/match.ts`) tiene insieme tutto. Lo schermo disegna al suo ritmo, la simulazione avanza sempre a 1/30 di secondo: a ogni fotogramma si eseguono zero, uno o più tick, e la grafica interpola tra gli ultimi due.

```mermaid
flowchart LR
  input["Input"] -->|"Command di chi gioca"| step
  view["botView(id)<br/>solo ciò che vede e sente"] --> think["bot.think()"]
  think -->|"Command dei bot"| step
  step["Simulation.step()<br/>un tick"] --> state["stato del pascolo"]
  step --> events["SimEvent[]"]
  state --> view
  state -->|"SimView + alpha"| render["GameRenderer"]
  events --> fx["suoni, effetti, messaggi"]
  step --> mode["GameMode.evaluate()"]
  mode -->|"MatchResult"| finish["finale e risultati"]
```

Dentro un tick `Simulation.step(commands)` fa, in ordine:

1. avanza il tempo e decide se arriva uno spavento casuale;
2. muove ogni pecora viva: quelle vere con il loro comportamento, gli agenti con il loro comando;
3. aggiorna tosature e lupi, poi risolve urti e ostacoli, infine il cane;
4. ricorda le posizioni per compensare la latenza (solo online);
5. chiede alla modalità se la partita è finita.

## Una partita online

Il **server è l'autorità**: fa girare la simulazione e i bot. Il telefono manda comandi, mostra ciò che riceve e anticipa soltanto il movimento della propria pecora.

```mermaid
flowchart TB
  subgraph phone["Telefono"]
    input["Input"] --> om["OnlineMatch"]
    om --> predict["predictStep()<br/>la propria pecora, subito"]
    nw["NetWorld<br/>interpola le istantanee"] -->|"SimView"| render["GameRenderer"]
    predict --> render
  end
  subgraph server["Server"]
    room["Room"] -->|"Command"| sim["Simulation<br/>30 tick/s"]
    sim --> snap["encodeSnapshot()<br/>15 al secondo"]
    sim --> ev["SimEvent"]
  end
  om -->|"cmd (JSON)"| room
  snap -->|"istantanea (binaria)"| nw
  ev -->|"ev (JSON)"| om
  nw -.->|"corregge"| predict
```

Quattro tecniche nascondono il ritardo della rete:

| Tecnica | Dove | Come |
|---|---|---|
| **Interpolazione** | `src/net/netWorld.ts` | Le altre pecore si vedono con un ritardo da 0,1 a 0,3 s, che segue l'irregolarità della rete. |
| **Previsione** | `src/net/predict.ts` | La propria pecora si muove subito, con le stesse regole di `Simulation`. |
| **Correzione** | `snapshot()` in `src/net/onlineMatch.ts` | `ack` dice a quale tick locale corrisponde l'istantanea. Il telefono confronta la posizione di allora e assorbe piano la differenza. |
| **Compensazione** | `rewind` in `src/sim/simulation.ts` | Un colpo si giudica sulle posizioni che chi spara vedeva, fino a 0,4 s prima. |

Gli eventi portano l'istante in cui sono avvenuti, e il telefono li mostra quando le istantanee arrivano a quel punto: così suono e immagine restano insieme.

### Che cosa il client non sa

Tutto il gioco sta nel non sapere chi è un agente. Prima della fine il server non manda mai ruoli, seed o l'abbinamento tra un nome e una pecora, neppure dove una persona potrebbe leggerli solo con gli strumenti del browser. Le eccezioni sono volute:

- `out` e `loot`, nell'elenco dei giocatori, dicono chi è stato eliminato e da chi, non quale pecora fosse;
- `agents` arriva soltanto a chi è già stato eliminato;
- un agente si mostra da sé quando estrae la pistola (`revealed`), resta senza lana (`unmasked`) o muore (`deadAgent`).

`deadline`, cioè fulmini o vulcano, viaggia solo a tempo scaduto. Un test in `tests/room.test.ts` controlla che i messaggi non tradiscano nulla.

## Il protocollo online

Messaggi, limiti e formato binario sono definiti in `src/net/protocol.ts`. L'elenco completo dei campi è in [API.md](./API.md#protocollo-della-stanza).

### Entrare in una stanza

1. `POST /api/rooms` crea la stanza e risponde `{ "code": "ABCDE" }`. Il codice ha 5 caratteri, senza quelli che si confondono (I, L, O, 0, 1).
2. Il telefono apre un WebSocket su `/api/rooms/ABCDE/ws`.
3. Il primo messaggio deve essere `hello`. La risposta `joined` contiene un `token` segreto: ripresentandolo dopo una caduta si riprende lo stesso posto e la stessa pecora.

```mermaid
sequenceDiagram
  participant A as Anna (host)
  participant S as Stanza
  participant B as Bruno
  A->>S: hello {name}
  S-->>A: joined {token}, room
  B->>S: hello {name}
  S-->>B: joined {token}, room
  S-->>A: room (c'è anche Bruno)
  A->>S: start
  S-->>A: room {phase: countdown}, ogni secondo
  S-->>B: room {phase: countdown}, ogni secondo
  Note over S: nasce la simulazione
  S-->>A: room {phase: playing}, match {sheep: 12}
  S-->>B: room {phase: playing}, match {sheep: 31}
  loop durante la partita
    A->>S: cmd (quando cambia qualcosa)
    S-->>A: istantanea binaria, 15 al secondo
    S-->>A: ev {time, e}
  end
  Note over S: Bruno viene eliminato
  S-->>B: agents (gli agenti rimasti)
  S-->>A: end {reason, draw, agents}
  S-->>B: end {reason, draw, agents}
  S-->>A: room {phase: lobby}
  S-->>B: room {phase: lobby}
```

### Le fasi di una stanza

```mermaid
stateDiagram-v2
  [*] --> lobby
  lobby --> countdown: start, dall'host
  countdown --> lobby: cancel, o non si è più abbastanza
  countdown --> playing: dopo 5 secondi
  playing --> lobby: resta al massimo un agente
```

Si parte con almeno 2 agenti e almeno una persona collegata. Gli agenti sono le persone; se l'host accende «Riempi con bot» (`fill`) i posti liberi, fino a 8, vanno ai bot per quella partita.

### Partite pubbliche

`POST /api/public` risponde con il codice di una stanza pubblica; da lì il telefono entra come in ogni altra.

- L'elenco è uno solo per tutto il gioco (`server/matchmaker.ts`) e sta in un `GuardObject` riservato, perché Cloudflare limita il numero di classi: sceglie la stanza più piena con un posto, e promette quel posto per 8 secondi a chi sta arrivando. Da quando apre il collegamento il posto lo tiene la stanza, che lo libera appena il collegamento cade o dopo 10 secondi senza presentazione. Se non ce n'è nessuna ne crea una. Cerca per una persona alla volta, così due che cercano insieme si trovano.
- L'elenco sta solo in memoria: le stanze che aspettano si ripresentano ogni pochi secondi. Quelle con il codice non lo fanno mai.
- Una stanza pubblica (`open`) non ha host. Parte da sola 25 secondi dopo il primo arrivo (`NET.publicWait`), o appena è piena, con i bot nei posti liberi.
- Dura una sola partita: da quando comincia non si entra più (`over`), ma chi la gioca può tornare. Dai risultati si cerca un'altra partita, e chi cerca insieme si ritrova.

### Cadute e ritorni

Il telefono manda `ping` ogni 2 secondi e riapre il collegamento se non riceve risposta. Il server conta da quando un telefono tace:

| Silenzio | Che cosa succede |
|---|---|
| 3 s, in partita | il nome lampeggia nell'elenco e la pecora si muove da sola come una vera |
| 30 s, in partita | si esce dalla partita e la pecora torna una pecora vera |
| 2 minuti in tutto, sommando ogni assenza di una partita | come sopra: andare e venire apposta sarebbe un travestimento perfetto |
| 45 s, fuori partita | si risulta scollegati |
| 2 minuti scollegato, per l'host | il ruolo passa a un'altra persona |
| 5 minuti scollegato | si perde il posto nella stanza |
| 30 minuti in attesa senza che nessuno entri, tocchi o giochi | si chiudono i collegamenti, ma si può rientrare |
| 30 minuti senza attività, tutta la stanza | la stanza si può cancellare |

### Difese del server

- Ogni collegamento ha una scorta di 90 messaggi, che si ricarica di 45 al secondo: dopo un vuoto di rete gli arretrati valgono tutti. A scorta finita i messaggi si ignorano; oltre 150 in eccesso il collegamento si chiude, e ricollegandosi la scorta non riparte da capo.
- Messaggi oltre 512 caratteri o non validi: ignorati, e ciascuno costa come 10.
- Chi si collega senza mandare `hello` viene chiuso dopo 10 secondi, e al massimo 16 alla volta possono farsi attendere.
- Ogni numero di un comando viene controllato e limitato. `start`, `cancel`, `fill`, `kick` e `skip` valgono solo dall'host; in una stanza pubblica solo `skip`, da chiunque, quando non gioca più nessuna persona.
- Velocità, pause tra i colpi e distanze le decide la simulazione. `server/aim.ts` controlla da dove e verso dove parte un colpo: non da oltre un ostacolo, né alle spalle guardando avanti. Un colpo onesto resta identico.
- I nomi vengono ripuliti, i doppioni prendono un numero («Anna 2») e a partita in corso non cambiano. I colori li assegna il server.
- Nelle partite pubbliche e nelle classifiche i nomi volgari non passano (`src/net/rudeNames.ts`): il gioco chiede un altro nome, il server rifiuta (`rude`) e la classifica non li mostra. Nelle stanze con il codice ognuno si chiama come vuole.
- L'host può togliere una persona che non sta giocando (`kick`). Non rientra con il suo token, che si conserva, né da capo dalla stessa rete, che resta solo in memoria finché nella stanza c'è qualcuno. Se sulla stessa rete c'è un altro della stanza, la rete resta aperta: nella stessa casa si terrebbero fuori gli amici.
- Il WebSocket si apre, e una stanza si crea, solo dalle pagine dello stesso sito.
- `server/guard.ts` limita ogni indirizzo di rete: 30 codici sbagliati e 20 stanze create ogni 10 minuti, 60 ricerche di partite pubbliche, 60 aperture delle classifiche, 60 partite da soli raccontate e 20 condivise ogni 10 minuti, 240 ingressi al minuto. Un rientro rifiutato per questo si riprova da solo: se la rete cade a molti dietro lo stesso indirizzo, tornano tutti insieme. Si conservano solo gli istanti dei tentativi, e per poco: nessun IP.
- Ogni ingresso conta subito come codice sbagliato e riceve uno scontrino; trovata la stanza, si toglie proprio quello. Se i conti non rispondono entro 3 secondi, o rispondono con un errore, decide `Limiter` con conti di emergenza in memoria: entrare e rientrare come sempre, creare stanze, cercare partite e mandare film molto meno (`EMERGENCY`).

## Server e pubblicazione

`server/worker.ts` è un involucro sottile attorno a Cloudflare; la logica sta in `server/room.ts`, che non conosce Cloudflare e si prova con telefoni finti. Il comportamento dei Durable Object veri si prova in `tests/cloudflare/`.

```mermaid
flowchart LR
  browser["Browser"] -->|"pagine"| assets["File statici (dist)"]
  browser -->|"/api/rooms e WebSocket"| worker["Worker"]
  browser -->|"/api/stats, /api/ranks"| worker
  worker --> guard["GuardObject<br/>uno per indirizzo di rete"]
  worker --> r1["RoomObject ABCDE"]
  worker --> r2["RoomObject FGHJK"]
  worker --> matches["GuardObject riservato<br/>partite pubbliche aperte"]
  r1 -->|"posti liberi"| matches
  worker --> stats["StatsObject<br/>statistiche e classifiche di tutto il gioco"]
  r1 -->|"partite finite e presenze"| stats
  r2 --> stats
```

Una stanza è un Durable Object. Tra una partita e l'altra conserva solo il minimo (`SavedRoom`: codice, host, giocatori), quindi se il server si riavvia durante una partita la stanza resta, ma quella partita si perde. Finché qualcuno è collegato salva ogni tanto che è in uso: dopo un riavvio l'allarme che toglie le stanze abbandonate può suonare prima che i telefoni si ricolleghino.

Quando un oggetto manda una notizia a un altro legge sempre la risposta (`notify`), anche se non serve: con una risposta in sospeso l'altro non va mai a riposo, e il tempo in memoria consuma i limiti gratuiti.

I film condivisi (`src/film/film.ts`, `server/films.ts`) stanno tutti in un Durable Object a parte, della classe `StatsObject` ma con il nome `films`: le classi disponibili nell'account sono finite. Un film contiene ciò che si è visto, 10 fotogrammi al secondo più gli eventi, non i comandi: così un link si apre anche con una versione nuova del gioco. Una partita di 4 minuti pesa circa 150 KB. In una stanza pubblica alla fine escono tutti e la memoria si svuota: lì il film resta nella stanza finché non viene cancellata. I film da soli arrivano da fuori e chiunque può inventarne: hanno uno spazio loro (`SOLO_SPACE`), così non cacciano quelli delle stanze, e a spazio finito si rifiutano invece di cacciare quelli guardati negli ultimi 7 giorni.

Su GitHub Pages c'è solo il sito statico: `/api/health` non risponde e il gioco propone soltanto la partita da soli. Come si pubblica: [AVVIO.md](../AVVIO.md).
