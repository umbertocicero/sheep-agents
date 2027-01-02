/** Lingue del gioco: inglese, tranne per chi ha il browser in italiano. */
export type Lang = 'en' | 'it';

/** La prima lingua supportata tra quelle preferite; altrimenti inglese. */
export function pickLang(preferred: readonly string[]): Lang {
  for (const tag of preferred) {
    const base = tag.toLowerCase().split('-')[0];
    if (base === 'it' || base === 'en') return base;
  }
  return 'en';
}

function browserLang(): Lang {
  // Fuori dal browser (test) non c'è una pagina.
  if (typeof document === 'undefined') return 'en';
  // `?lang=it` o `?lang=en` per provare una lingua senza cambiare quella del telefono.
  const asked = new URLSearchParams(location.search).get('lang');
  // La pagina `/it` è già in italiano: resta così con qualsiasi browser.
  const page = document.documentElement.lang === 'it' ? 'it' : '';
  return pickLang([asked ?? '', page, ...(navigator.languages ?? [navigator.language])]);
}

export const LANG: Lang = browserLang();

/** Testo nella lingua di chi gioca. Le due versioni stanno insieme, così non se ne dimentica una. */
export function tr(en: string, it: string): string {
  return LANG === 'it' ? it : en;
}

/** Testi scritti in index.html, dove sono in inglese. Un test controlla che non ne manchi nessuno. */
export const PAGE_IT: Readonly<Record<string, string>> = {
  'Sheep Agents: free 3D spy game in your browser': 'Sheep Agents: gioco di spie 3D gratis nel browser',
  'You are a spy disguised as a sheep in a flock of 50. Blend in, find the other agents and strike first. Free, no login, solo or online with 2 to 8 players.': 'Sei una spia travestita da pecora in un gregge di 50. Mimetizzati, trova gli altri agenti e colpisci per primo. Gratis, senza login, da soli o online in 2-8.',
  "Spies in sheep's clothing. Find the other agents hidden in the flock: free, in your browser.": 'Spie travestite da pecore. Trova gli altri agenti nascosti nel gregge: gratis, nel browser.',
  'A flock of cartoon sheep, one of them wearing sunglasses': 'Un gregge di pecore da cartone animato, una con gli occhiali da sole',
  'Sheep Agents is a free 3D spy game that runs in your browser. Turn on JavaScript to play.': 'Sheep Agents è un gioco di spie 3D gratuito che gira nel browser. Attiva JavaScript per giocare.',
  'Pause': 'Pausa',
  'Tap to skip': 'Tocca per saltare',
  'Tap fast to break free!': 'Tocca veloce per liberarti!',
  'Click fast to break free!': 'Clicca veloce per liberarti!',
  'Agents and their kills': 'Agenti e chi hanno eliminato',
  'SHOOT': 'SPARA',
  'Click': 'Clic',
  'AIM': 'MIRA',
  'Right click': 'Tasto destro',
  'JUMP': 'SALTA',
  'Space': 'Spazio',
  'RUN': 'CORRI',
  'DANCE': 'BALLA',
  'GRAB': 'PRENDI',
  'SHEAR': 'TOSA',
  'BAA': 'BELA',
  'GRAZE': 'BRUCA',
  'More actions': 'Altre azioni',
  'FREE': 'LIBERATI',
  'You are watching': 'Stai guardando',
  'Move and look wherever you like': 'Muoviti e guarda dove vuoi',
  'Arrows point to the agents': 'Le frecce indicano gli agenti',
  'Go to results': 'Vai ai risultati',
  'Replay speed': 'Velocità della replica',
  'Watch it again': 'Rivedi la partita',
  'Moment of the match': 'Momento della partita',
  'A match to watch': 'Una partita da guardare',
  'Watch the match': 'Guarda la partita',
  'Play too': 'Gioca anche tu',
  'Shared matches': 'Partite condivise',
  ': whoever has the link can watch them, with the names used in the room. They are deleted after 90 days without views.': ': le guarda chi ha il link, con i nomi usati nella stanza. Si cancellano dopo 90 giorni senza visite.',
  'Save match': 'Salva la partita',
  'Watch a saved match': 'Rivedi una partita salvata',
  'Spies in sheep\'s clothing': 'Spie sotto la lana',
  'Single player': 'Giocatore singolo',
  'You against the bots': 'Tu contro i bot',
  'Multiplayer': 'Multigiocatore',
  'With friends or whoever is online': 'Con gli amici o con chi c\'è',
  'Public match': 'Partita pubblica',
  'With whoever is online, starts by itself': 'Con chi c\'è, parte da sola',
  'With friends': 'Con gli amici',
  'Easy': 'Facile',
  'Normal': 'Normale',
  'Hard': 'Difficile',
  'Settings': 'Impostazioni',
  'Licenses': 'Licenze',
  'walk ·': 'cammini ·',
  'look and aim ·': 'guardi e miri ·',
  'shoot ·': 'spari ·',
  'Wheel': 'Rotella',
  'Online rooms are not available on this site yet.': 'Le stanze online non sono ancora attive su questo sito.',
  'Your name': 'Il tuo nome',
  'What\'s your name?': 'Come ti chiami?',
  'Create a room': 'Crea una stanza',
  'Code': 'Codice',
  'Room code': 'Codice della stanza',
  'Join': 'Entra',
  'Join the room': 'Entra nella stanza',
  'Back': 'Indietro',
  'QR code to join the room': 'Codice QR per entrare nella stanza',
  'Scan the QR or use the code': 'Inquadra il QR o usa il codice',
  'Send the link': 'Invia il link',
  'Fill with bots': 'Riempi con bot',
  'Leave': 'Esci',
  'Cancel': 'Annulla',
  'Play again': 'Rigioca',
  'Back to the room': 'Torna alla stanza',
  'The match goes on': 'La partita continua',
  'There\'s no pause online: your sheep stays in the pasture.': 'Online non c\'è pausa: la tua pecora resta nel pascolo.',
  'Resume': 'Riprendi',
  'Leave the room': 'Esci dalla stanza',
  'Connection lost, retrying…': 'Collegamento perso, riprovo…',
  'Camera distance': 'Distanza telecamera',
  'Look sensitivity': 'Sensibilità sguardo',
  'Master volume': 'Volume generale',
  'Music volume': 'Volume musica',
  'Light graphics': 'Grafica leggera',
  'Match seed (empty = random)': 'Seed partita (vuoto = casuale)',
  'random': 'casuale',
  'Done': 'Fatto',
  '3D models': 'Modelli 3D',
  ': generated by code (procedural), original to this project — MIT.': ': generati via codice (procedurali), originali di questo progetto — MIT.',
  'Statistics': 'Statistiche',
  ': only if you say yes, we count matches and how they went to improve the game, with no names, cookies or personal data. You can change your mind in Settings.': ': solo se dici di sì, contiamo le partite e come sono andate per migliorare il gioco, senza nomi, cookie né dati personali. Puoi cambiare idea nelle impostazioni.',
  'Share anonymous statistics': 'Condividi statistiche anonime',
  'Help us balance the game? We would count your matches anonymously: no names, cookies or personal data.': 'Ci aiuti a bilanciare il gioco? Conteremmo le tue partite in forma anonima: niente nomi, cookie o dati personali.',
  'No thanks': 'No, grazie',
  'Yes, share': 'Sì, condividi',
  'Rankings': 'Classifiche',
  ': only if you choose to join, your name and online results are public. Leaving the rankings deletes them.': ': solo se scegli di partecipare, il tuo nome e i risultati online sono pubblici. Uscendo dalle classifiche si cancellano.',
  'Show me in the rankings': 'Mettimi in classifica',
  'Anyone can see your name and results': 'Tutti vedono il tuo nome e i risultati',
  'This week': 'Settimana',
  'All time': 'Sempre',
  'Wins': 'Vittorie',
  'Eliminations': 'Eliminazioni',
  'Win rate': '% vittorie',
  'Bleats': 'Belati',
  ': recordings of real sheep by Garuda1982, Yuval and Sheyvan (Freesound) — CC0.': ': registrazioni di pecore vere di Garuda1982, Yuval e Sheyvan (Freesound) — CC0.',
  'Barking': 'Abbaio',
  ': recording of a real dog by livvy0221 (Freesound) — CC0.': ': registrazione di un cane vero di livvy0221 (Freesound) — CC0.',
  'Soundtrack': 'Colonna sonora',
  ': composed and played by code, original to this project — MIT.': ': composta e suonata via codice, originale di questo progetto — MIT.',
  'Other sounds': 'Altri suoni',
  ': synthesized in real time with Web Audio (procedural), original — MIT.': ': sintetizzati in tempo reale con Web Audio (procedurali), originali — MIT.',
  '— MIT license, © three.js authors.': '— licenza MIT, © three.js authors.',
  '(development only) — MIT / Apache-2.0.': '(solo sviluppo) — MIT / Apache-2.0.',
  'Tutorial pictures': 'Figure del tutorial',
  ': the first two made with AI (GPT Image via ElevenLabs), the others with the game\'s own sheep.': ': le prime due generate con IA (GPT Image tramite ElevenLabs), le altre con le pecore del gioco.',
  'Fonts': 'Caratteri',
  ': Bagel Fat One by JAMO TYPEFACE and Figtree by Erik Kennedy — SIL Open Font License 1.1. Sheep Agents Wool: original to this project — MIT.': ': Bagel Fat One di JAMO TYPEFACE e Figtree di Erik Kennedy — SIL Open Font License 1.1. Sheep Agents Wool: originale di questo progetto — MIT.',
  'No other third-party assets.': 'Nessun altro asset di terze parti.',
  'Close': 'Chiudi',
  'Full screen': 'Schermo intero',
  'In this browser, play without bars from the Home Screen:': 'Su questo browser si gioca senza barre dalla schermata Home:',
  'Tap': 'Tocca',
  'Share': 'Condividi',
  '(or ••• first)': '(o prima •••)',
  'Choose': 'Scegli',
  'Add to Home Screen': 'Aggiungi alla schermata Home',
  'Open the game from the new icon': 'Apri il gioco dalla nuova icona',
  'Got it': 'Ho capito',
  'Next': 'Avanti',
  'Skip': 'Salta',
  'Skip practice': 'Salta la prova',
  'Controls in pictures': 'I comandi in figure',
  'You\'re ready!': 'Sei pronto!',
  'In a real match no arrow shows you the spies, and they are after you too. Last agent standing wins.': 'In partita nessuna freccia ti indica le spie, e anche loro cercano te. Vince l\'ultimo agente vivo.',
  'Play': 'Gioca',
  'Quit to menu': 'Esci al menu',
  'Best moves and mistakes': 'Azioni migliori ed errori',
  'Show agents': 'Mostra agenti',
  'Show FPS': 'Mostra FPS',
  'Bark': 'Abbaio',
  'Thunder': 'Tuono',
  "Time's up: lightning": 'Tempo scaduto: fulmini',
  "Time's up: volcano": 'Tempo scaduto: vulcano',
  'Gunshot': 'Sparo',
  'False alarm': 'Falso allarme',
  'Rotate your phone!': 'Ruota il telefono!',
};

/** Attributi di index.html che contengono testo da leggere. */
export const TEXT_ATTRS = ['aria-label', 'placeholder'];

/** Traduce la pagina e la mostra: fino ad allora il CSS la tiene nascosta, per non far lampeggiare l'inglese. */
export function translatePage(): void {
  const root = document.documentElement;
  root.lang = LANG;
  if (LANG === 'it') {
    const swap = (s: string): string => {
      const key = s.trim();
      return key in PAGE_IT ? s.replace(key, () => PAGE_IT[key]) : s;
    };
    document.title = swap(document.title);
    const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) texts.currentNode.nodeValue = swap(texts.currentNode.nodeValue!);
    for (const attr of TEXT_ATTRS) {
      for (const el of Array.from(document.querySelectorAll(`[${attr}]`))) el.setAttribute(attr, swap(el.getAttribute(attr)!));
    }
  }
  root.classList.add('ready');
}
