# Contribuire a Sheep Agents

Grazie per l'interesse! Vanno bene segnalazioni, idee, correzioni e traduzioni. *Issues and pull requests in English are welcome too.*

Partecipando accetti il [codice di condotta](./CODE_OF_CONDUCT.md).

| Cerchi… | Leggi |
|---|---|
| come si avvia, si regola e si pubblica | [AVVIO.md](./AVVIO.md) |
| come sono collegati simulazione, grafica e rete | [docs/ARCHITETTURA.md](./docs/ARCHITETTURA.md) |
| `GameMode`, `Command`, messaggi della stanza | [docs/API.md](./docs/API.md) |
| le scelte di gioco già fatte, file per file, e il perché | [CLAUDE.md](./CLAUDE.md) |

`CLAUDE.md` nasce come guida per gli assistenti IA, ma è anche la raccolta più completa delle scelte volute: prima di «correggere» un comportamento strano, cercalo lì.

## Segnalare un difetto o proporre un'idea

Apri una [issue](https://github.com/umbertocicero/sheep-agents/issues/new/choose) e segui il modello. Per un difetto servono soprattutto il dispositivo, il browser e la versione scritta nel menu. Se è successo giocando da soli, nei risultati puoi salvare la partita in un file: allegalo, e con la stessa versione del gioco la partita si rigioca identica.

Per una funzione nuova o un cambio di regole apri prima una issue: il gioco ha scelte precise, ed è un peccato scrivere codice che poi non entra. Per correzioni piccole va bene direttamente la pull request.

Fuori ambito per ora: pubblicità, pagamenti, account, chat, missioni, contadino attivo, ruba la bandiera.

## Preparare l'ambiente

Serve Node.js 20 o successivo (su GitHub gira la 22).

```bash
npm ci
npm run dev       # da soli, http://localhost:5173
npm run online    # anche le stanze, http://localhost:8787
```

## Stile del codice

Non c'è un formattatore automatico: segui il file che stai modificando.

- TypeScript `strict`, rientri di 2 spazi, apici singoli, punto e virgola. Niente `any`.
- **Nomi nel codice in inglese; commenti, commit e documenti in italiano.** Se non scrivi in italiano va bene l'inglese.
- I commenti spiegano il perché, non ripetono il codice.
- I valori di bilanciamento stanno in `src/config.ts`, mai sparsi nel codice.
- Ogni testo mostrato a chi gioca esiste in inglese e in italiano: `tr('inglese', 'italiano')` nel codice; in `index.html` in inglese, con la traduzione in `PAGE_IT` (`src/i18n.ts`).
- Una dipendenza nuova va motivata: il gioco si scarica sul telefono.

### Regole da non rompere

1. **`src/sim/` è pura e deterministica**: niente Three.js, DOM, orologio o `Math.random`. Il caso viene da `sim.rng`. Chi usa `Math` in `src/sim/` e `src/bots/` importa `exactMath`, perché seno e coseno cambiano da un browser all'altro.
2. **Il client non riceve ruoli, seed o l'abbinamento nome-pecora** prima della fine, salvo le [eccezioni previste](./docs/ARCHITETTURA.md#che-cosa-il-client-non-sa).
3. **Agenti mimetizzati e pecore vere sono indistinguibili.** Grafica e suoni non dipendono mai dal ruolo. Salto, balletto, prendere e tosare tradiscono apposta.
4. **I bot ricevono solo `BotView`**, cioè ciò che vedono e sentono.
5. **Il server valida tutto**; il client manda solo comandi. I nomi dei giocatori si mostrano con `textContent`.
6. Se cambi il movimento in `src/sim/simulation.ts`, aggiorna anche `src/net/predict.ts`.
7. Nomi, grafica e interfaccia sono originali: non imitare altri giochi.

## Test

Prima di aprire una pull request:

```bash
npm run lint && npm test && npm run build
```

`npm run lint` (oxlint, `.oxlintrc.json`) trova gli errori comuni e fa rispettare alcune regole qui sopra, come la simulazione senza grafica né casualità vera. `npm run build` controlla anche i tipi. Per un solo file di test: `npx vitest run tests/room.test.ts`.

- I test stanno in `tests/` e usano Vitest. Una regola nuova o un difetto corretto portano con sé un test.
- I test della simulazione usano un seed fisso e, quando serve, `scheduledEvents: false` per togliere gli spaventi casuali.
- Le stanze si provano senza rete, con telefoni finti: vedi `tests/room.test.ts`.
- Ciò che dipende da Cloudflare (riavvii, memoria svuotata, allarmi, richieste simultanee, guasti di un oggetto) si prova in `tests/cloudflare/`, dentro il suo motore e con `wrangler.jsonc`: `npm run test:cloudflare`. `npm run cloudflare`, dopo `npm run build`, guarda le stanze da fuori: accende `wrangler dev`, lo uccide a metà partita e lo riaccende. Con l'indirizzo di un'anteprima fa la prova su Cloudflare, mai sul gioco vero.

Le prove nel browser si lanciano con `npm run prove -- <nome>` dopo `npm run build`: accende da sé il server delle stanze. Senza nome le esegue tutte. Su GitHub girano tutte a ogni pull request; da te bastano quelle che riguardano ciò che hai toccato:

| Hai cambiato | Prova |
|---|---|
| stanze o rete | `npm run prove -- online rete` |
| `server/worker.ts`, o ciò che una stanza conserva | `npm run test:cloudflare` e `npm run cloudflare` |
| server, limiti, archivi | `npm run prove -- carico`: 100 persone insieme, solo in locale e senza Playwright |
| bot o bilanciamento | `npm run simula -- 100`, prima e dopo |
| schermate | a mano a 844×390 e 844×280, cioè un iPhone in orizzontale con e senza le barre di Safari |
| mira e mouse | `npm run prove -- mouse` |
| comandi sul telefono | `npm run prove -- comandi` |
| menu e tocchi | `npm run prove -- tocchi scorrimento` |
| avvio e rotazione | `npm run prove -- rotazione` |
| partite riviste o condivise | `npm run prove -- film` |

Le prove nel browser richiedono Playwright: `npm i --no-save playwright && npx playwright install chromium`.

## Pull request

1. Parti da `main` aggiornato e lavora su un ramo (o su un fork).
2. Una pull request, un argomento. Più è piccola, prima entra.
3. Titolo in una frase che dice cosa cambia per chi gioca o per chi sviluppa, per esempio «Lancio più lungo, e oltre il recinto da 12 metri».
4. Compila il modello. Se cambia qualcosa a schermo, aggiungi un'immagine.
5. Aggiorna i documenti se cambiano comandi, protocollo o regole.
6. Il controllo `verifica` è obbligatorio: lint, tipi, test con copertura, build, pacchetto Cloudflare, prove sui Durable Object e nel browser. La copertura per cartella è nel riepilogo dell'esecuzione, le immagini delle prove tra i suoi file. Se una soglia di copertura scende (`vite.config.ts`), manca un test.

Le pull request si uniscono con *squash*. **Ogni unione a `main` pubblica subito il gioco**, quindi `main` deve sempre funzionare.

## Licenza dei contributi

Il codice è [MIT](./LICENSE), e contribuendo accetti che il tuo lo sia. Per suoni, immagini, modelli e caratteri indica sempre origine e licenza, e aggiungili alla tabella *Licenze* del [README](./README.md).
