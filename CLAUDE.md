# Sheep Agents

Gioco 3D nel browser (TypeScript, Three.js, Vite): agenti segreti travestiti da pecore in un gregge di 50. Si gioca da soli contro bot o in stanze online da 2 a 8 persone. Gratis, senza login. Titolo provvisorio.

**Rispondi in italiano.** I testi del gioco sono in inglese e in italiano; commenti, commit e documenti sono in italiano; i nomi nel codice in inglese.

## Comandi

- `npm ci` · `npm run dev` · `npm test` · `npm run build` (include il controllo dei tipi)
- `npm run online`: build e server locale delle stanze su http://localhost:8787
- `node scripts/prova-online.mjs`: tre browser nella stessa stanza (richiede `playwright`)
- `node scripts/prova-mouse.mjs`: mira e sparo da PC con l'aggancio del mouse concesso, rifiutato, senza risposta o tolto subito
- `npm run simula -- 100`: gioca 100 partite per ogni livello e tipo di giocatore, in parallelo, e misura vittorie, sopravvivenza e falsi positivi, anche per carattere dei bot (`-- --aiuto` per le opzioni; `npm run bilancia` è lo stesso comando). Le statistiche finiscono in `simulazioni.json`
- `npm run simula -- --semi 30 --livello medium`: rigioca le stesse partenze con bot diversi e trova i seed e le situazioni che favoriscono qualcuno; i sospetti li rigioca da capo prima di chiamarli sbilanciati
- `npm run simula -- --registra 1000`: registra una partita simulata da guardare nel gioco. `-- --rigioca file.json`: rigioca una partita registrata, anche dal gioco, e racconta chi ha sparato a chi e quando

Prima di un commit: `npm test && npm run build`.

## Struttura

- `src/sim/`: simulazione pura a 30 Hz, deterministica con seed. Mai importare Three.js, DOM o `Math.random` qui. Qui e in `src/bots/` si usa `import * as Math from './exactMath'`: seno, coseno e simili di `Math` cambiano nell'ultima cifra da un browser all'altro, e una partita registrata sull'iPhone non si rigiocherebbe uguale altrove. C'è un test.
- `src/bots/`: i bot ricevono solo `BotView`, cioè ciò che vedono e sentono. Mai dare loro i ruoli. Una pistola la notano solo a testa alta, davanti a sé, senza pecore in mezzo e dopo un attimo (`seesGun`, `CONFIG.bots.gun`): scegliere il momento per estrarla deve contare.
- `src/bots/shotPlan.ts`: dopo uno sparo altrui ogni bot sceglie, a punteggio e con il suo carattere, se mimetizzarsi nella fuga, indagare o rincorrere (`CONFIG.bots.shotPlan`). Niente modelli linguistici: tutto gira nel gioco. Se nessuno spara i bot abbassano la soglia e vanno a vedere da vicino i sospettati (`CONFIG.bots.hunt`); rimasti soli tornano nel gregge (`rejoin`); prima di `warmupMin`–`warmupMax` secondi (diversi per livello e per bot) non sparano, così un principiante ha tempo di imparare, ma chi spara per primo rompe la tregua (`endTruce`); non sparano con una pecora in mezzo.
- Caratteri dei bot (`CONFIG.bots.profiles`, assegnati da `createBots`): prudente, aggressivo, paranoico, investigatore, mimetico; uno per bot e per tutta la partita. Cambiano solo le decisioni: mira, vista e riflessi dipendono dal livello, scelta voluta.
- `src/render/`: disegna una `SimView`, fornita dalla simulazione locale o da `src/net/netWorld.ts`.
- `src/net/`: protocollo, collegamento, interpolazione, previsione del proprio movimento, schermate online.
- `src/net/playerHeads.ts`: testine, colori ed elenco degli agenti con i punti (`PlayerStrip`), lo stesso da soli e online; punti dorati a chi è in testa tra i vivi. Da soli i bot hanno un nome a caso (`BOT_NAMES` in `match.ts`). Online i punti arrivano nel messaggio `room`, senza dire quale pecora sia di chi. Il colore lo assegna il server, uno diverso per persona. In partita chi è scollegato lampeggia nell'elenco (scelta voluta); perché la pecora ferma non lo tradisca, intanto si muove come una vera (`autopilot` in `simulation.ts`).
- `src/net/countdown.ts`: conto alla rovescia online a tutto schermo, pensato per i bambini (numero enorme, colori da semaforo, «VIA!»).
- `server/room.ts`: logica delle stanze, senza Cloudflare e quindi testabile. `server/worker.ts` è solo l'involucro.
- `src/sim/world.ts`: mappa (oggetti, alberi), collisioni, `rayBlock` per vista e colpi, `avoid` per aggirare gli ostacoli. Chi cammina usa `steer`, che ricorda la direzione presa: con `avoid` da solo, tra due ostacoli, si resta fermi a dondolare. I modelli sono in `src/render/props.ts`.
- Oggetti distruttibili: `World.props` e `setHits` tengono i danni (colpi necessari in `CONFIG.breaking`), `src/render/breakables.ts` li mostra. Online arrivano come evento `damage`, e per intero a chi entra dopo. Il `World` del renderer è quello della partita (`resetMatch`).
- `src/render/tallGrass.ts`: erba alta fuori dal recinto. Il colore del prato è lo stesso dentro e fuori, scelta voluta.
- `src/input/device.ts`: PC o telefono (`device.pc`, classe `pc` su `body`). Su PC i pulsanti diventano una fila di tasti e il clic estrae, spara e rimette via (`quickFire` in `input.ts`); la telecamera sta sempre sulla spalla (`overShoulder` in `cameraRig.ts`), così estraendo la pistola il mirino resta sul punto puntato. C'è un test. L'aggancio del mouse è solo una comodità: il browser può rifiutarlo, quindi mira, clic e pulsanti devono funzionare anche senza (`freeLook`). Da eliminati e a partita finita il mouse torna libero (`watch`): la freccia si vede, i pulsanti si cliccano e la visuale gira solo trascinando. Sul telefono non si mostrano mai tasti.
- `src/sim/shot.ts`: traiettoria di un colpo in tre dimensioni (altezza e pendenza), con `World.shotHit` per gli oggetti. La usano sia lo sparo sia il mirino (`aimProbe`): se ne cambi uno, l'altro segue.
- `src/game/directionHint.ts`: lunetta gialla attorno al mirino che dice da che parte arriva uno sparo altrui; bianca per l'abbaio, pallida per un falso allarme. Il tuono non ne ha. La accendono `playShot` e `playPanic` in `hud.ts`, da soli e online.
- `src/game/flockArrow.ts`: segnale al bordo dello schermo verso il centro del gregge, solo quando si è lontani e non lo si vede. Usa le posizioni di tutte le pecore allo stesso modo e sparisce con meno di 10 altre vive: nel finale indicherebbe gli agenti. Il cerchio a terra sotto la propria pecora, e la freccetta quando un'altra la copre, stanno in `sheepRenderer.ts` (`self`): solo sullo schermo di chi gioca, mai nel protocollo.
- `src/game/suspicion.ts`: etichetta in basso che dice, mentre si gioca, cosa rende sospetti (`#tell`), da soli e online. Usa le soglie dei bot (`CONFIG.bots.cues`) e solo ciò che si vede a schermo: mai i ruoli né se qualcuno sospetta davvero. Tace con la pistola in pugno. Se cambi un indizio in `BotBrain.sense`, aggiorna anche questo: un test confronta i due.
- `src/audio/bleats.ts`: assegna a ogni pecora un belato registrato, fisso per la partita e indipendente dal ruolo. Online il server manda lo stesso numero casuale a tutti.
- `src/audio/music.ts`: colonna sonora, un tema calmo e uno teso che girano insieme e si danno il cambio. La tensione segue solo spari e fulmini, che tutti sentono: mai i ruoli o chi sta mirando. I brani si rifanno con `node scripts/musica/crea.mjs` (richiede `ffmpeg`). Il volume parte basso, scelta voluta.
- `src/sim/contagion.ts`: il panico si propaga. A uno spavento reagiscono da sole solo le pecore vicine (poche a caso per il tuono); le altre partono quando vedono correre una vicina, nella sua direzione (`spread` in `simulation.ts`, valori in `CONFIG.panic`), e dopo circa 2 secondi anche chi non ne vede. Ogni pecora segue il suo spavento (`panicEv`), che può non essere l'ultimo. Anche i bot aspettano l'onda: partire prima li tradirebbe. «In ritardo» si conta da quando il panico arriva lì (`LateWatch`), per bot, etichetta e resoconto. Vale anche la corsa degli agenti, ma solo a spavento in corso.
- `src/sim/dog.ts`: cane da pastore (`CONFIG.dog`), disegnato da `src/render/dogRenderer.ts`. Ogni abbaio (spavento `bark`) parte da lui, che intanto corre a ridosso del gregge come se lo radunasse (`herd`). Un colpo lo uccide (evento `dogDown`, `hitId` = `DOG_ID`), senza punti né penalità, e da lì nessuno abbaia più. Non sposta le pecore: `predict.ts` non lo conosce. Online viaggia in coda all'istantanea.
- `src/render/droppings.ts`: cacca a pallini colorati che poi svanisce. Dipende solo da numero della pecora e tempo di gioco, mai dal ruolo; online tutti vedono la stessa. Solo grafica.
- `src/sim/director.ts`: quando e come arrivano gli spaventi casuali (`CONFIG.panic.events`): uno solo, due ravvicinati, due sovrapposti, un falso allarme (`faint`), un falso allarme seguito da uno vero. Con due insieme ogni pecora ne segue uno (`panicEv`, `keepsFleeing`) e il gregge si divide. Il falso allarme si riconosce a orecchio (un «bau» solo, tuono lontano senza lampo, colpo sordo) e dal gregge, che si ferma subito.
- `src/sim/panicTrack.ts`: regole per giudicare chi reagisce male, le stesse per bot, etichetta e resoconto: con due spaventi insieme nessuna direzione è sbagliata, dopo un falso allarme chi continua a correre si tradisce prima.
- Abbeveratoio: ogni tanto una pecora vera va a bere (stato `drink` in `behavior.ts`), al massimo una per posto. Chiunque bruchi lì davanti beve, agenti compresi: lo decide `overWater` in `sheepRenderer.ts` dalla sola posizione. Chi beve da solo non è sospetto per `drinkGrace` secondi, poi sì: vale per i bot e per l'etichetta.
- `src/render/breeze.ts`, `water.ts`, `flyers.ts`: vento su erba, fiori e chiome, acqua increspata, farfalle e stormo. Solo grafica, quasi tutta negli shader per l'iPhone; niente dipende da ruoli o pecore, tranne i cerchi nell'acqua attorno a chi beve.
- `src/sim/storm.ts`: a tempo scaduto, da soli e online, fulmini a ondate sulle sole pecore vere, che scappano a cerchio dal punto colpito (spavento `bolt`) e da morte restano sporche di fumo (`scorched`), poi si va a oltranza, senza limite di tempo, finché resta un solo agente (`CONFIG.storm`). Nel finale i bot si cercano (`hunt` in `botBrain.ts`), o la partita non finirebbe. La regola di fine partita comune è in `src/sim/modes/lastAgent.ts`.
- `src/game/tutorial.ts`: tutorial a figure (carosello), una frase corta per figura: niente paragrafi. Scorre da solo ma si ferma sull'ultima figura e quando qualcuno sfoglia, scelta voluta: tornando all'inizio sembrava incompleto. La X torna al menu, «Salta» fa partire la partita. Le figure 2-4 e 6-8 e lo sfondo di «Ruota il telefono» (`ruota`) si rifanno con `node scripts/tutorial/crea.mjs` (richiede `playwright`).
- `src/i18n.ts`: inglese (predefinito) o italiano, secondo la lingua del browser; `?lang=en` o `?lang=it` la forza. Ogni testo nuovo va in entrambe: nel codice `tr('inglese', 'italiano')`; in `index.html` in inglese, con la traduzione in `PAGE_IT` (un test controlla). Nei testi del CSS si usa `:lang(it)`. Il server e `src/sim/` non contengono frasi da mostrare.
- `src/sim/score.ts`: punti e classifica, usati nell'elenco in partita e nella classifica finale. Non decidono chi vince: vince l'ultimo vivo.
- `src/sim/matchStats.ts`: statistiche di una partita (`MatchStats`), un solo formato per partite da soli, online e simulate. `MatchRecorder` osserva e non cambia nulla; `parseMatchStats` controlla i dati non fidati: un campo nuovo va aggiunto anche lì. Mai nomi o codici di stanza.
- Pannello di controllo (`panel.html`, `src/panel/`): solo in italiano, su `/panel` del sito Cloudflare, chiuso senza il segreto `PANEL_KEY`. Il gioco manda presenza e partite da soli (`src/net/telemetry.ts`), le stanze quelle online (`ended` in `room.ts`); l'archivio è `server/stats.ts`, un solo Durable Object. I conti stanno in `src/panel/summary.ts`, gli stessi per i file di partite simulate (un elenco di `MatchStats`). Niente nomi, IP o identificativi conservati: chi è collegato ha un numero a caso che cambia a ogni apertura. In locale la chiave va in `.dev.vars` (`PANEL_KEY=…`).
- `src/net/standings.ts`: classifica finale con la coppa a chi ha vinto, la stessa da soli e online. Sopra dice perché ha vinto (`winReason`): chi ha più punti può perdere, se è stato eliminato. I vivi stanno prima degli eliminati. «Cosa ti ha tradito» sta chiuso sotto un pulsante; niente tempo di sopravvivenza né colpi sparati, scelta voluta. Da eliminati, «Vai ai risultati» gioca in fretta il resto della partita (`skipping` in `match.ts`) per sapere chi vince.
- `src/game/finale.ts`: finale da film, da soli e online: ultimo colpo al rallentatore, poi il vincitore balla in mezzo al gregge; un tocco lo salta. Rivede ciò che `src/game/replay.ts` ha registrato nel client negli ultimi secondi: al server non chiede nulla. Va a tempo reale e ha una durata massima (`LONGEST`), così un telefono lento non ritarda i risultati. `frameUp` sceglie da dove inquadrare e nasconde le pecore in mezzo.
- `src/render/sunShadow.ts`: luce del tramonto e ombre lunghe, schiacciate a terra invece che calcolate con una shadow map, per l'iPhone. Un oggetto nuovo la vuole con `sunShadow`. Il renderer deve restare con `stencil: true`, o le ombre sovrapposte si scuriscono due volte.
- Partita ferma (pausa e risultati da soli): `still` in `render` e `renderWatch`. Pecore e cane fermano le zampe e fanno solo piccoli movimenti da fermi, scelta voluta: nella simulazione ferma le velocità restano quelle dell'ultimo istante. C'è un test.
- Peso dei colpi: `Renderer.shot` (rinculo, scintille, volo all'indietro di chi è colpito). È solo grafica: il rinculo si muove lungo la linea di mira e non deve spostare il mirino.
- `src/game/freshness.ts`: ricarica la pagina dal menu quando online c'è una versione nuova. Safari tiene aperte le schede per giorni. La versione è scritta nel menu: chiedila quando un difetto già corretto sembra tornare.
- `src/sim/tape.ts`: registrazione di una partita da soli (seed, comandi di chi gioca e un'impronta ogni 5 s). Si rivede con «Rivedi la partita» nei risultati, si salva in un file e si riapre dal pannello di debug (`?debug`). Vale per la stessa versione del gioco: se poi la partita prende un'altra strada un avviso lo dice. Una partita rivista non va nelle statistiche (`replaying`).
- `src/lab/`: partite simulate senza schermo, usate da `scripts/simula.ts`. `LabMatch` mette in campo gli stessi bot del gioco con lo stesso seed; `summary.ts` riassume, `fairness.ts` confronta i seed. Il formato è `MatchStats` (`src/sim/matchStats.ts`), lo stesso del pannello: non crearne un altro. Le percentuali hanno un intervallo: due misure con intervalli che si toccano possono essere uguali. Il gioco non importa mai questa cartella.
- `src/style.css`: aspetto dell'interfaccia, con i colori in `:root`. Lana bianca per le finestre, nero degli occhiali (`--glass`) per ciò che sta sopra la partita, giallo del marchio auricolare con il foro solo per il pulsante principale e il codice della stanza; rosso solo per sparo e pericolo. Niente contorni spessi né emoji come icone. Titoli in Bagel Fat One, testi in Figtree (`src/assets/font/`). Si vede una finestra alla volta: quella sotto si nasconde (`:has(.screen…)`).
- `src/game/menuScene.ts`: sfondo del menu, un agente fermo in primo piano davanti al gregge al pascolo.
- `src/config.ts`: tutti i parametri di bilanciamento.

## Regole da non rompere

- Il client non deve mai ricevere ruoli, seed o l'abbinamento nome-pecora prima della fine della partita. C'è un test. Due eccezioni: quando una persona viene eliminata, l'elenco dei giocatori la sbarra subito (`out`), senza dire quale pecora fosse; e chi è stato eliminato riceve il messaggio `agents` con le pecore degli agenti rimasti e il colore del giocatore. Mai a chi gioca ancora o a chi è arrivato tardi.
- Agenti mimetizzati e pecore vere devono essere indistinguibili a vista, testa compresa: lo sguardo del giocatore passa da `src/game/headLook.ts`. Eccezioni volute: salto e balletto (`src/sim/dance.ts`, passi in `src/render/dancePose.ts`) sono abilità dei soli agenti e li tradiscono.
- Il recinto si rompe solo alla vista: `resolveCircle` tiene tutte le pecore dentro comunque. C'è un test.
- Il client invia solo comandi; il server valida tutto. I nomi dei giocatori si mostrano con `textContent`.
- Se cambi il movimento in `simulation.ts`, aggiorna `src/net/predict.ts`: un test confronta i due. Il salto sta in `src/sim/jump.ts`, usato da entrambi.
- Il colpo di chi gioca segue la linea che passa per il mirino (`aimProbe` in `renderer.ts`, `aimFrom` nel comando), misurata da dove il mirino è disegnato (`locateSight`): prende la prima cosa che si vede lì sotto. Non farlo partire dalla zampa, più in basso della telecamera: si fermerebbe su ciò che il giocatore vede sotto il mirino. Solo i bot sparano dalla zampa. Nelle prove misura tutti i colpi, senza scartarne. Il canvas non va mai alto `100vh`: in Safari su iPhone include lo spazio sotto le barre e stira l'immagine. In Chromium questo errore non si vede.
- Si gioca soprattutto da iPhone in orizzontale: verifica le schermate a 844×390 e a 844×280 (Safari con le barre visibili).
- Chi è eliminato o arriva tardi guarda con `src/game/spectator.ts`: telecamera libera. Solo chi è stato eliminato vede le frecce sugli agenti rimasti (`marks` in `sheepRenderer.ts`), scelta voluta.
- Online gli agenti sono solo le persone collegate, mai bot. Chi abbandona non viene sostituito: la sua pecora torna una pecora vera.
- Stile e nomi originali: non imitare Pigeon Agents o altri giochi.

## Pubblicazione

- Ogni push su `main` pubblica su GitHub Pages (solo giocatore singolo). Lavora su un ramo e apri una PR.
- Il multigiocatore richiede Cloudflare: AVVIO.md, §6.

## Fuori ambito per ora

Pubblicità, pagamenti, account, chat, missioni, contadino attivo, ruba la bandiera.

## Prossimi passi

1. Bot: a "Normale" uccidono troppe pecore vere (obiettivo: meno di 1,5 a partita).
2. Chi resta immobile a brucare durante il panico deve diventare sospetto anche da lontano, senza essere una prova certa.
