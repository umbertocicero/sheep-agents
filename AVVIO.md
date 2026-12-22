# Come si lancia Sheep Agents

## 1. Da iPhone (nessuna installazione)

1. Apri in **Safari**: **https://umbertocicero.github.io/sheep-agents/**
2. Ruota il telefono in **orizzontale**.
3. Consigliato: *Condividi → Aggiungi alla schermata Home*. Aperto dall'icona il gioco va a tutto schermo, senza barre di Safari.
4. Se non senti l'audio controlla l'interruttore silenzioso dell'iPhone (Web Audio lo rispetta).

Ogni push sul branch `main` ripubblica automaticamente il sito (vedi §4): basta ricaricare la pagina.

Opzioni utili nell'URL:

| URL | Effetto |
|---|---|
| `…/sheep-agents/?debug` | apre subito il pannello debug |

Il seed della partita si imposta da *Impostazioni → Seed* (vuoto = casuale); a fine partita viene mostrato il seed usato, così una partita si può rigiocare identica.

## 2. In locale (sviluppo da PC)

Requisiti: **Node.js 20+** (testato con 22) e npm.

```bash
npm install          # dipendenze
npm run dev          # server di sviluppo con hot reload → http://localhost:5173
```

`npm run dev` usa `--host`: dallo stesso Wi‑Fi puoi aprire sull'iPhone l'indirizzo `http://<IP-del-PC>:5173` mostrato nel terminale.

## 3. Comandi disponibili

| Comando | Cosa fa |
|---|---|
| `npm run dev` | server di sviluppo |
| `npm test` | test automatici (Vitest): ritardi di reazione, colpi, penalità, condizioni di vittoria, determinismo, calca al cancello |
| `npm run typecheck` | controllo dei tipi TypeScript |
| `npm run build` | typecheck + build di produzione in `dist/` |
| `npm run preview` | serve la build di `dist/` → http://localhost:4173 |

## 4. Pubblicazione su GitHub Pages

Il workflow [`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml) a ogni push su `main`:

1. installa le dipendenze (`npm ci`),
2. esegue i test (`npm test`) — se falliscono non pubblica,
3. compila (`npm run build`),
4. pubblica `dist/` su GitHub Pages.

**Configurazione una tantum** (se il sito non risponde dopo il primo push): su GitHub apri il repository → *Settings* → *Pages* → *Build and deployment* → *Source*: **GitHub Actions**. Poi rilancia il workflow da *Actions → Deploy su GitHub Pages → Run workflow*. Con un account gratuito il repository deve essere pubblico.

Lo stato dei deploy è visibile nella scheda *Actions* del repository.

## 5. Bilanciamento e debug

- Tutti i parametri (velocità, tempi di reazione, durata del panico, colpi, penalità, soglie dei bot per difficoltà, telecamera) sono in **`src/config.ts`**.
- Pannello debug nascosto in partita: **tocca 3 volte il timer** (oppure `` ` `` / F2 da tastiera). Funzioni: forza ciascun evento di panico, mostra gli agenti (blu = tu, rosso = bot), mostra fps, sospetto di ogni bot verso di te.
- Se il telefono fatica, *Impostazioni → Grafica leggera*; il gioco la attiva da solo se gli fps medi scendono sotto 40.
