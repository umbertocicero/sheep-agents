# Come si lancia Sheep Agents

## 1. Da iPhone (nessuna installazione)

1. Apri in **Safari**: **https://sheep-agents.ucicero.workers.dev** (da soli e online). Su https://umbertocicero.github.io/sheep-agents/ si gioca solo da soli.
2. Ruota il telefono in **orizzontale**.
3. Consigliato: *Condividi → Aggiungi alla schermata Home*. Aperto dall'icona il gioco va a tutto schermo, senza barre di Safari.
4. Se non senti l'audio controlla l'interruttore silenzioso dell'iPhone (Web Audio lo rispetta).

Ogni push sul branch `main` ripubblica automaticamente entrambi i siti (vedi §4 e §6): basta ricaricare la pagina.

Opzioni utili nell'URL:

| URL | Effetto |
|---|---|
| `…/?debug` | mostra in alto il pulsante «Debug», che apre il pannello |

Il seed della partita si legge e si imposta nel pannello debug (vuoto = casuale), così una partita si può rigiocare identica.

## 2. In locale (sviluppo da PC)

Requisiti: **Node.js 22.19+** e npm.

```bash
npm install          # dipendenze
npm run dev          # server di sviluppo con hot reload → http://localhost:5173
```

`npm run dev` usa `--host`: dallo stesso Wi‑Fi puoi aprire sull'iPhone l'indirizzo `http://<IP-del-PC>:5173` mostrato nel terminale.

## 3. Comandi disponibili

| Comando | Cosa fa |
|---|---|
| `npm run dev` | server di sviluppo |
| `npm test` | test automatici (Vitest): ritardi di reazione, colpi, penalità, condizioni di vittoria, determinismo, calca al fienile |
| `npm run test:copertura` | gli stessi test, e quanto codice provano (in `coverage/`) |
| `npm run lint` | errori comuni e regole del progetto (`.oxlintrc.json`) |
| `npm run typecheck` | controllo dei tipi TypeScript |
| `npm run build` | typecheck + build di produzione in `dist/` |
| `npm run preview` | serve la build di `dist/` → http://localhost:4173 |
| `npm run online` | build e server locale delle stanze → http://localhost:8787 |
| `npm run simula -- 100` | partite simulate, per misurare il bilanciamento (`-- --aiuto` per le opzioni) |

## 4. Pubblicazione su GitHub Pages

Il workflow [`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml) a ogni push su `main`:

1. installa le dipendenze (`npm ci`),
2. esegue i test (`npm test`) — se falliscono non pubblica,
3. compila (`npm run build`),
4. pubblica `dist/` su GitHub Pages.

**Configurazione una tantum** (se il sito non risponde dopo il primo push): su GitHub apri il repository → *Settings* → *Pages* → *Build and deployment* → *Source*: **GitHub Actions**. Poi rilancia il workflow da *Actions → Deploy su GitHub Pages → Run workflow*. Con un account gratuito il repository deve essere pubblico.

Lo stato dei deploy è visibile nella scheda *Actions* del repository.

**Gli altri automatismi** (cartella `.github/`)

| File | Quando | Cosa fa |
|---|---|---|
| `workflows/verifica.yml` | a ogni pull request | lint, tipi, test con copertura, build, pacchetto Cloudflare, prove sui Durable Object e nel browser. Senza il suo `verifica` verde non si unisce a `main` |
| `workflows/anteprima.yml` | a ogni pull request che tocca il server | prova le stanze sull'anteprima vera su Cloudflare. Non è obbligatorio |
| `workflows/rete.yml` | il lunedì notte | 200 partite online simulate con reti cattive e partenze sempre nuove |
| `dependabot.yml` | il lunedì mattina | apre le pull request per aggiornare Three.js, Jolt, Vite, TypeScript, gli altri strumenti e le azioni di GitHub |

Cloudflare pubblica da sé `main` a ogni unione (§6), senza passare da GitHub Actions.

## 5. Bilanciamento e debug

- Tutti i parametri (velocità, tempi di reazione, durata del panico, penalità, soglie dei bot per difficoltà, telecamera) sono in **`src/config.ts`**.
- Pannello debug nascosto in partita: **tocca 3 volte il timer** (oppure `` ` `` / F2 da tastiera). Funzioni: forza ciascun evento di panico, mostra gli agenti (blu = tu, rosso = bot), mostra fps, sospetto di ogni bot verso di te.
- Se il telefono fatica, *Impostazioni → Grafica leggera*. È spenta all'inizio e il gioco non la accende mai da solo.

## 6. Multigiocatore su Cloudflare

Su GitHub Pages funziona solo il giocatore singolo: le stanze hanno bisogno di un server. Cloudflare ospita insieme sito e stanze, anche con repository privato.

1. Crea un account su **dash.cloudflare.com** (piano Free).
2. *Workers & Pages → Create → Import a repository* e scegli `sheep-agents`.
3. Comando di build: `npm run build`. Comando di deploy: `npx wrangler deploy`.
4. A fine pubblicazione apri l'indirizzo `https://sheep-agents.<nome>.workers.dev`.

Da lì in poi ogni push su `main` ripubblica da solo anche Cloudflare.

Ogni PR ha un'anteprima giocabile, con stanze separate da quelle vere: l'indirizzo, pubblico, è nel commento di Cloudflare sulla PR. Gli errori del server si leggono in Cloudflare: `sheep-agents` → *Observability*.

Il resto della configurazione è in `wrangler.jsonc`. In locale: `npm run online` → http://localhost:8787

**Come funziona**

- Una stanza = un Durable Object. La partita gira sul server a 30 Hz, i telefoni inviano solo comandi.
- Gli agenti sono solo le persone collegate, a meno che l'host accenda «Riempi con bot» nella stanza (all'inizio è spenta): allora i posti liberi, fino a 8, vanno a bot di livello Normale.
- «Partita pubblica» porta nella stanza pubblica più piena, o ne apre una: parte da sola dopo 25 secondi, con i bot nei posti liberi. Le stanze con il codice restano private.
- I client non ricevono mai ruoli, seed o l'abbinamento nome-pecora prima della fine.
- L'host scollegato resta host per 2 minuti (il tempo di mandare il link), poi il ruolo passa.
- In partita chi non dà segni di vita per 3 secondi lampeggia nell'elenco dei giocatori, e la sua pecora si muove come una vera. Ha 30 secondi per tornare e riprenderla; poi esce dalla partita e la sua pecora torna una pecora vera. In tutta la partita può restare scollegato al massimo 2 minuti in totale.
- Una stanza inattiva si cancella dopo circa 30 minuti.
- Dopo 30 codici sbagliati, o 20 stanze create, in 10 minuti dallo stesso indirizzo di rete bisogna aspettare. I limiti sono in `server/guard.ts`.

**Pannello di controllo**

Su `https://sheep-agents.<nome>.workers.dev/panel` si vede chi è collegato, com'è andata ogni partita e quali mosse si usano. È chiuso finché non si imposta la chiave: Cloudflare → `sheep-agents` → *Settings → Variables and Secrets* → segreto `PANEL_KEY`, una frase lunga a caso. Le anteprime delle PR non hanno la chiave, quindi lì resta chiuso. Con «Apri simulazioni…» gli stessi grafici mostrano un file di partite simulate.

**Prove automatiche:** `npm i --no-save playwright && npx playwright install chromium`, poi `npm run build && npm run prove -- online rete`. Su GitHub le esegue il workflow *Verifica*.
