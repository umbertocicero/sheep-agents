# 🐑 Sheep Agents *(titolo provvisorio)*

**Spie sotto la lana.** Prototipo di gioco 3D in terza persona di *stealth* e *deduzione sociale*: sei un agente segreto travestito da pecora, nascosto in un gregge di 50 animali insieme ad altri 5 agenti (bot). Confonditi, sopravvivi al panico e smaschera gli altri prima che smascherino te.

## ▶️ Gioca subito

| Link | Da solo contro i bot | Online con gli amici (2–8) |
|---|---|---|
| **[sheep-agents.ucicero.workers.dev](https://sheep-agents.ucicero.workers.dev)** (Cloudflare) | ✅ | ✅ |
| [umbertocicero.github.io/sheep-agents](https://umbertocicero.github.io/sheep-agents/) (GitHub Pages) | ✅ | ❌ |

Gratis e senza registrazione. Su iPhone apri il link in Safari e tieni il telefono in orizzontale. Nelle stanze online si entra con un QR o un link, e gli agenti sono solo le persone collegate: niente bot.

> È un prototipo. Per pubblicare una tua copia con le stanze online: [AVVIO.md](./AVVIO.md), §6.

---

## Come si gioca

- **Mimetizzati.** Le pecore vere brucano, camminano, si fermano, si guardano intorno, belano e bevono. Fai lo stesso.
- **Copriti.** Balle, cataste, trattori e tronchi coprono dalla vista e fermano i colpi, finché qualcuno non li fa a pezzi: 2 o 3 colpi e il riparo non c'è più. Gli alberi perdono prima la cima, poi cadono. Si rompono anche staccionate e cancelli, ma dal recinto non esce nessuno.
- **Imita il panico.** Ogni 20–40 secondi succede qualcosa e il gregge reagisce (con 0,2–0,9 s di ritardo). Il gioco **non** ti muove da solo:

  | Suono | Reazione del gregge |
  |---|---|
  | 🐕 Abbaio fuori campo | si compatta |
  | ⛈️ Tuono | corre verso il fienile (calca davanti al portone!) |
  | 🪣 Secchio che cade | si blocca 1 s, poi scappa dal rumore |
  | 🚪 Cancello che sbatte | scappa dal lato opposto |
  | 💥 Sparo | fuga caotica dal punto dello sparo |

  Circa il 5% delle pecore è "tonta" e reagisce tardi o per niente: chi sbaglia è sospetto, ma mai con certezza.
- **Mira e spara.** *Mira* fa spuntare occhiali da sole e pistola dalla lana (0,6 s): da quel momento sei **visibile**. I colpi sono infiniti, ma chi spara resta rivelato 3 s; colpire una pecora vera costa altri 5 s allo scoperto.
- **Se vieni eliminato** finisci a zampe all'aria e resti nel pascolo, ma la partita continua: la guardi con una telecamera libera (joystick per spostarti, trascina per girare, pizzica per lo zoom). Solo tu vedi una freccia sopra gli agenti rimasti, che online ha il colore del giocatore. Da soli puoi anche andare subito ai risultati.
- **Fulmini (solo online).** Allo scadere dei 4 minuti la partita non finisce: ogni 8 secondi un'ondata di fulmini abbatte 5 pecore vere, mai gli agenti, che restano sempre più scoperti. Al posto del tempo vedi quante pecore vere rimangono. Quando finiscono, gli agenti hanno 30 secondi per lo scontro finale.
- **Vittoria.** Vince l'ultimo agente vivo; a tempo scaduto (online: alla fine dello scontro finale), tra i vivi, chi ha più punti: **+3** per ogni agente eliminato, **−1** per ogni pecora vera colpita. A pari punti conta chi ha eliminato più agenti; se sono pari anche quelli è pareggio. A fine partita vedi cosa ti ha tradito.

### Comandi

| Touch (iPhone) | Tastiera e mouse |
|---|---|
| Joystick a sinistra (appare dove appoggi il pollice) | WASD / frecce |
| Trascina a destra per guardare · pizzica per lo zoom | Mouse (click per catturare il puntatore) · rotella |
| **CORRI** · **SALTA** · **BRUCA** · **BELA** · **BALLA** | Shift · Spazio · G · E · B |
| **MIRA** · **SPARA** (tieni e trascina per correggere, spara al rilascio) | R o tasto destro · F o click sinistro |
| ❚❚ pausa | Esc / P |
| ⛶ schermo intero (su iPhone: istruzioni per la schermata Home) | ⛶ nel menu o in pausa |

Il colpo segue il mirino anche in alto e in basso: sull'erba si ferma lì, sopra una staccionata esce dal prato. Il mirino diventa rosso solo se il colpo prenderà davvero la pecora che stai guardando. Se è sbarrato, il colpo si fermerebbe prima: su un'altra pecora o su un oggetto vicino.

Pannello debug nascosto: **tocca 3 volte il timer** (oppure tasto `` ` `` / F2, oppure aggiungi `?debug` all'URL). Permette di forzare gli eventi, mostrare gli agenti e gli fps.

---

## Caratteristiche tecniche

- **TypeScript + Three.js + Vite**. Da solo è un sito statico; le stanze online girano su Cloudflare (Workers + Durable Objects).
- **Simulazione separata dal rendering**, a passo fisso 30 Hz, con **seed riproducibile** (impostabile da *Impostazioni*).
- **Giocatore e bot inviano gli stessi `Command`** alla simulazione: la stessa simulazione gira sul telefono (da soli) e sul server (online).
- **Bot senza informazioni privilegiate**: ricevono solo ciò che vedono (campo visivo, ostacoli) e sentono; accumulano sospetto da indizi osservabili (reazioni tardive, corse a gregge calmo, sguardo fisso, isolamento, camminate innaturali) e commettono errori umani. Tre difficoltà.
- **Gregge fisico**: coesione/allineamento/separazione + vincoli di posizione; le pecore si spingono, si accalcano davanti al fienile e trascinano chi è in mezzo, con un meccanismo anti-blocco.
- **Prestazioni**: 50 pecore in 7 `InstancedMesh` (≈7 draw call), scenario statico fuso in un'unica mesh, qualità adattiva automatica se gli fps calano.
- **Modalità di gioco dietro un'interfaccia** (`GameMode`), tutti i **parametri di bilanciamento in un solo file** (`src/config.ts`).

```
src/
├─ config.ts            ← tutti i parametri di bilanciamento
├─ sim/                 ← simulazione pura (nessuna dipendenza da Three.js)
│  ├─ simulation.ts     ← tick 30 Hz, fisica del gregge, panico, sparo
│  ├─ behavior.ts       ← comportamento calmo e risposte al panico
│  ├─ world.ts          ← pascolo, recinto, ostacoli
│  ├─ modes/            ← interfaccia GameMode + modalità "Ultimo agente"
│  └─ types.ts, rng.ts, math.ts
├─ bots/botBrain.ts     ← percezione, sospetto, errori umani, decisione di sparo
├─ game/                ← partita (loop, eventi, HUD) e coach degli errori
├─ render/              ← Three.js: ambiente, pecore istanziate, effetti, telecamera
├─ net/                 ← online: protocollo, stanza, interpolazione, previsione, QR
├─ input/input.ts       ← touch, tastiera, mouse
└─ audio/sfx.ts         ← suoni procedurali Web Audio e belati registrati (bleats.ts)
server/                 ← stanze: room.ts (logica pura) e worker.ts (Cloudflare)
scripts/                ← prova con più browser, misura del bilanciamento
tests/                  ← Vitest: regole, calca al fienile, stanze e rete
```

Istruzioni per avviare, testare e pubblicare: vedi **[AVVIO.md](./AVVIO.md)**.

---

## Licenze

| Elemento | Origine | Licenza |
|---|---|---|
| Codice del gioco | questo repository | MIT |
| Modelli 3D (pecore, fienile, trattore, alberi, montagne…) | generati via codice (procedurali) | MIT (originali) |
| Belati (`src/assets/belati/`) | registrazioni di pecore vere: [Sheyvan](https://freesound.org/people/Sheyvan/sounds/471162/) (1), [Garuda1982](https://freesound.org/people/Garuda1982/sounds/428103/) (2 e 5), [Yuval](https://freesound.org/people/Yuval/sounds/210511/) (3 e 4), ritagliate e convertite | CC0 |
| Altri suoni (abbaio, tuono, secchio, cancello, sparo, ambiente) | sintetizzati in tempo reale con Web Audio | MIT (originali) |
| Icona (`public/*.png`) | generata con IA (GPT Image tramite ElevenLabs) su descrizione originale | secondo i termini del servizio, non CC0 |
| Figure del tutorial 1 e 2 (`src/assets/tutorial/`) | generate con IA (GPT Image tramite ElevenLabs) su descrizione originale | secondo i termini del servizio, non CC0 |
| Figure del tutorial 3-7 (`src/assets/tutorial/`) | modelli del gioco in posa, `node scripts/tutorial/crea.mjs` | MIT (originali) |
| [Three.js](https://github.com/mrdoob/three.js) | dipendenza runtime | MIT |
| Vite, TypeScript, Vitest | solo sviluppo | MIT / Apache-2.0 |

Nessun altro asset di terze parti, nessun font esterno. Nomi, grafica e interfaccia sono originali.

## Fuori ambito (per ora)

Cane e contadino come personaggi attivi, missioni, "ruba la bandiera", account, negozio. Il gioco sarà gratuito; altre modalità arriveranno in futuro tramite l'interfaccia `GameMode`.
