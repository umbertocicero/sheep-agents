---
name: risorse-gioco
description: Usare per creare o cercare suoni, musica, voci, immagini, texture o modelli per Sheep Agents, con ElevenLabs, Poly Haven, GIMP o Gemini.
---

# Risorse per Sheep Agents

Oggi l'unico materiale esterno sono i belati, cinque registrazioni CC0 in `src/assets/belati/`: gli altri suoni nascono in `src/audio/sfx.ts` e i modelli in `src/render/`. Parti sempre da lì. Aggiungi un file solo se Umberto lo chiede o se il codice non può dare un risultato accettabile.

## Quale strumento

Usa solo gli strumenti presenti nella sessione. Se ne manca uno, dillo: non chiedere chiavi in chat e non scriverle nel repository.

- **ElevenLabs** (effetti, musica, voci): il primo da considerare per belati, abbaio, tuono, passi, vento e musica. Leggi prima `creative_plan_game_assets`. Ogni generazione consuma crediti: non ripetere mai una chiamata per riprovare e segui le istruzioni del connettore per sapere quando è pronta. Alcuni connettori non offrono musica e immagini.
- **Gemini** (immagini): bozzetti, icone, immagini di riferimento.
- **GIMP** (ritocco): richiede GIMP 3.2 aperto sul computer, con Tools > MCP > Start MCP Server.
- **Poly Haven e ambientCG** (texture, HDRI e modelli CC0): di rado, perché sono fotorealistici e qui lo stile è un altro. Vanno semplificati e ricolorati.

## Stile

- Cartone animato, forme semplici, colori pieni per vertice (`flatMat` e `softMat` in `src/render/geometry.ts`). Niente fotorealismo.
- Personaggi, nomi e suoni originali: non imitare altri giochi.
- I testi visibili nel gioco sono in italiano.

## Regole tecniche

- Si gioca soprattutto da iPhone, via rete: file piccoli e pochi. Audio in MP3 o M4A, mono per i suoni posizionati; immagini in WebP o PNG.
- Metti i file in `src/assets/` e importali dal codice, così Vite corregge i percorsi. Un indirizzo che inizia con `/` si rompe su GitHub Pages.
- Riproduci l'audio dentro `Sfx`: lo sblocco su iOS, il volume, la distanza e la pausa sono già lì. Il gioco deve funzionare anche se un file non si carica: tieni il suono procedurale come riserva.
- Suoni e modelli non devono distinguere un agente travestito da una pecora vera: stesso belato, stesso volume, stesse varianti. Il salto è l'unica eccezione voluta.

## Licenze

Prima di aggiungere un file controlla che la licenza permetta di distribuirlo in un gioco pubblico. Poi aggiungi origine, autore e licenza alla tabella "Licenze" di `README.md` e correggi la frase "Nessun altro asset di terze parti".

## Alla fine

Esegui `npm test && npm run build`, guarda o ascolta il risultato nel gioco e riferisci il peso dei file aggiunti e, se noti, i crediti spesi.
