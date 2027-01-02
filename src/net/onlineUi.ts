import type { Sfx } from '../audio/sfx';
import type { Hud } from '../game/hud';
import { BOT_NAMES } from '../game/botNames';
import { paintReview, revealOnOpen } from '../game/reviewView';
import { tr } from '../i18n';
import type { Input } from '../input/input';
import type { Film } from '../film/film';
import { ShareButton, keepRoomFilm, loadFilm } from '../film/share';
import type { GameRenderer } from '../render/renderer';
import { RoomClient, createRoom, findPublic, roomsAvailable } from './client';
import { Countdown } from './countdown';
import { OnlineMatch } from './onlineMatch';
import { PLAYER_COLORS, PlayerStrip, sheepHead } from './playerHeads';
import { CODE_RE, NET, botSeats, canStart, cleanName, type EndAgent, type ErrorCode, type RoomInfo, type RoomPlayer, type ServerMessage } from './protocol';
import { drawQr } from './qr';
import { joinRanks, rankKey, type RankScreen } from './rankings';
import { rudeName } from './rudeNames';
import { paintStandings } from './standings';

export interface OnlineDeps {
  renderer: GameRenderer;
  input: Input;
  sfx: Sfx;
  hud: Hud;
  ranks: RankScreen;
  show(id: string, on: boolean): void;
  /** È entrato in una stanza. */
  joined(): void;
  /** Inizia la partita online: il gioco smette di gestire la partita locale. */
  enter(): void;
  showFps(): boolean;
  /** Torna al menu principale. */
  exit(): void;
  /** Rivede una partita della stanza, e alla fine torna qui. */
  watch(film: Film, getId: () => Promise<string>, back: () => void): void;
  /** Si sta rivedendo una partita. */
  watching(): boolean;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const NAME_KEY = 'sheep-agents-name';

const ERRORS: Record<ErrorCode, string> = {
  full: tr(`The room is full (${NET.maxPlayers} players max).`, `La stanza è piena (massimo ${NET.maxPlayers}).`),
  missing: tr('This room no longer exists. Ask for a new link or create one.', 'Questa stanza non esiste più. Chiedi un nuovo link o creane una.'),
  replaced: tr('You opened the room in another tab.', 'Hai aperto la stanza in un’altra scheda.'),
  name: tr('Enter your name to join.', 'Scrivi il tuo nome per entrare.'),
  slow: tr('Too many attempts. Wait a few minutes and try again.', 'Troppi tentativi. Aspetta qualche minuto e riprova.'),
  over: tr('This public match is over. Look for another one.', 'Questa partita pubblica è finita. Cercane un’altra.'),
  rude: tr('Everyone can read this name: pick one without swear words.', 'Questo nome lo leggono anche gli altri: scegline uno senza parolacce.'),
  kicked: tr('The host removed you from this room.', 'L’host ti ha tolto da questa stanza.'),
  idle: tr('The room closed because nobody was playing. Open it again to come back.', 'La stanza si è chiusa perché nessuno stava giocando. Riaprila per tornare.'),
  bad: tr('Connection refused.', 'Collegamento rifiutato.'),
};

function load(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

/** I bot hanno il nome nella lingua di chi guarda. */
const nameBots = <T extends { name: string; bot?: number }>(list: readonly T[]): T[] =>
  list.map((p) => (p.bot === undefined ? p : { ...p, name: BOT_NAMES[p.bot % BOT_NAMES.length] }));

/** Schermate del multigiocatore: ingresso, stanza, risultati. */
export class OnlineUi {
  private client: RoomClient | null = null;
  private room: RoomInfo | null = null;
  private match: OnlineMatch | null = null;
  /** Codice arrivato dal link o dal QR. */
  private invited: string | null = null;
  private readonly strip = new PlayerStrip($('players'));
  private readonly countdown: Countdown;
  private busy = false;
  /** Quante volte si può ancora cercare: la partita pubblica trovata può riempirsi o partire mentre si entra. */
  private searches = 0;
  private menuOpen = false;
  private qrFor = '';
  /** Partita finita: prima dei risultati c'è il finale. */
  private ending = false;
  private readonly shareFilm = new ShareButton($<HTMLButtonElement>('results-share'));
  /** Chi l'host sta per togliere, in attesa di un secondo tocco, e da quando (ms). */
  private removing: { id: number; at: number } | null = null;
  private removeTimer: ReturnType<typeof setTimeout> | undefined;
  private shareTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly d: OnlineDeps) {
    this.countdown = new Countdown(d.sfx);
    $<HTMLInputElement>('mp-name').value = load();
    $('mp-name').addEventListener('input', () => this.error(''));
    this.click('open-multi', () => void this.open(null));
    this.click('close-multi', () => {
      this.clearLink();
      d.show('multi', false);
    });
    this.click('mp-public', () => void this.search());
    this.click('mp-create', () => void this.create());
    this.click('mp-join', () => this.join($<HTMLInputElement>('mp-code').value));
    this.click('mp-enter', () => this.join(this.invited ?? ''));
    $('mp-code').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') this.join($<HTMLInputElement>('mp-code').value);
    });
    this.click('lobby-start', () => this.client?.send({ t: this.room?.phase === 'countdown' ? 'cancel' : 'start' }));
    this.click('countdown-cancel', () => this.client?.send({ t: 'cancel' }));
    this.click('lobby-leave', () => this.leave());
    this.click('lobby-share', () => void this.share());
    $('lobby-fill').addEventListener('change', (e) => {
      d.sfx.unlock();
      d.sfx.ui();
      this.client?.send({ t: 'fill', on: (e.target as HTMLInputElement).checked });
    });
    this.click('results-again', () => {
      if (this.room?.open) this.searchAgain();
      else this.client?.send({ t: 'start' });
    });
    d.ranks.onChange = (rank) => this.client?.send({ t: 'rank', rank });
    this.click('results-ranks', () => void d.ranks.open(false));
    revealOnOpen($<HTMLDetailsElement>('results-review'));
    this.click('results-room', () => {
      if (this.room?.open) {
        this.leave();
        return;
      }
      d.show('results', false);
      this.paintRoom();
    });
    this.click('results-watch', () => void this.watchFilm());
    this.click('online-resume', () => this.closeMenu());
    this.click('online-leave', () => this.leave());
  }

  private click(id: string, fn: () => void): void {
    $(id).addEventListener('click', () => {
      this.d.sfx.unlock();
      this.d.sfx.ui();
      fn();
    });
  }

  /** C'è una partita online da disegnare? */
  get active(): boolean {
    return this.match !== null;
  }

  openFromLink(): void {
    const code = (new URLSearchParams(location.search).get('r') ?? '').toUpperCase();
    if (CODE_RE.test(code)) void this.open(code);
  }

  private async open(code: string | null): Promise<void> {
    this.invited = code;
    $('multi-title').textContent = code ? `${tr('Room', 'Stanza')} ${code}` : tr('Multiplayer', 'Multigiocatore');
    this.d.show('mp-choose', !code);
    this.d.show('mp-enter', !!code);
    // Chi c'è già ne esce dalla schermata delle classifiche, dove si vede che cosa perde.
    $<HTMLInputElement>('mp-rank').checked = false;
    this.d.show('mp-rank-row', !rankKey());
    this.error('');
    this.d.show('multi', true);
    const ok = await roomsAvailable();
    this.d.show('multi-soon', !ok);
    this.d.show('multi-form', ok);
  }

  private clearLink(): void {
    this.invited = null;
    if (new URLSearchParams(location.search).has('r')) history.replaceState(null, '', location.pathname);
  }

  private error(msg: string): void {
    $('mp-error').textContent = msg;
    $('mp-name').removeAttribute('aria-invalid');
  }

  /** Il nome scritto, oppure null dopo averlo chiesto: senza nome non si entra, e tra sconosciuti niente parolacce. */
  private name(open = false): string | null {
    const input = $<HTMLInputElement>('mp-name');
    const n = cleanName(input.value);
    const shown = open || $<HTMLInputElement>('mp-rank').checked || !!rankKey();
    if (!n || (shown && rudeName(n))) {
      this.error(n ? ERRORS.rude : ERRORS.name);
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      return null;
    }
    try {
      localStorage.setItem(NAME_KEY, n);
    } catch {
      /* non conservato */
    }
    return n;
  }

  private async create(): Promise<void> {
    if (this.busy || !this.name()) return;
    this.busy = true;
    this.error('');
    try {
      this.connect(await createRoom());
    } catch (e) {
      this.error((e as Error).message === 'slow' ? ERRORS.slow : tr("Can't create the room. Try again shortly.", 'Non riesco a creare la stanza. Riprova tra poco.'));
    } finally {
      this.busy = false;
    }
  }

  /** Una partita con chi c'è: non serve un codice. */
  private async search(tries = 3): Promise<void> {
    if (this.busy || !this.name(true)) return;
    this.busy = true;
    this.error('');
    const button = $<HTMLButtonElement>('mp-public');
    button.classList.add('searching');
    try {
      const code = await findPublic();
      // Nel frattempo si può essere tornati indietro.
      if ($('multi').classList.contains('hidden')) return;
      this.connect(code);
      this.searches = tries - 1;
    } catch (e) {
      this.error((e as Error).message === 'slow' ? ERRORS.slow : tr("Can't find a match. Try again shortly.", 'Non riesco a trovare una partita. Riprova tra poco.'));
    } finally {
      this.busy = false;
      button.classList.remove('searching');
    }
  }

  /** Dai risultati: chi cerca insieme si ritrova spesso nella stessa partita. */
  private searchAgain(): void {
    this.leave();
    void this.open(null);
    void this.search();
  }

  private join(raw: string): void {
    const code = raw.trim().toUpperCase();
    if (!CODE_RE.test(code)) this.error(tr('The code has 5 characters, without O, 0, I, 1 or L.', 'Il codice ha 5 caratteri, senza O, 0, I, 1 e L.'));
    else this.connect(code);
  }

  private connect(code: string): void {
    const name = this.name();
    if (!name) return;
    if ($<HTMLInputElement>('mp-rank').checked) joinRanks();
    (document.activeElement as HTMLElement | null)?.blur();
    this.searches = 0;
    this.client?.leave();
    this.client = new RoomClient(code, name, {
      message: (m) => this.message(m),
      snapshot: (s) => this.match?.snapshot(s),
      link: (up) => {
        this.d.show('link-lost', !up);
        if (up) this.match?.resend();
      },
    });
  }

  get inRoom(): boolean {
    return this.room !== null;
  }

  private message(m: ServerMessage): void {
    switch (m.t) {
      case 'room':
        this.roomChanged({ ...m, players: nameBots(m.players) });
        break;
      case 'match':
        // Dopo una riconnessione si riprende la stessa partita.
        if (this.match && this.match.sheepId === m.sheep) {
          this.match.resend();
          this.match.syncDamage(m.damage ?? []);
        } else {
          const lostSheep = m.sheep === null && !!this.match?.playing;
          this.begin(m.sheep, m.count, m.duration, m.voices ?? 0, m.damage ?? []);
          if (lostSheep) {
            this.match!.toast(this.room?.open
              ? tr('You were away too long: now you can only watch', 'Sei stato via troppo: ora puoi solo guardare')
              : tr("You were away too long: you're in the next match", 'Sei stato via troppo: giochi la prossima'), 4);
          }
        }
        break;
      case 'ev':
        this.match?.queue(m.time, m.e);
        break;
      case 'agents':
        if (this.match) this.match.agents = new Map(m.agents.map((a) => [a.sheep, PLAYER_COLORS[a.color % PLAYER_COLORS.length]]));
        break;
      case 'end':
        this.ended(nameBots(m.agents), !!m.rushed, !!m.film);
        if (this.room?.open) {
          // La stanza pubblica finisce qui: i risultati restano anche se il collegamento cade.
          this.client?.leave();
          this.client = null;
        }
        break;
      case 'error': {
        this.client = null;
        if (this.searches > 0 && !this.room && (m.code === 'full' || m.code === 'over' || m.code === 'missing')) {
          void this.search(this.searches);
          break;
        }
        this.room = null;
        this.countdown.hide();
        this.stopMatch();
        this.d.exit();
        void this.open(null).then(() => this.error(ERRORS[m.code]));
        this.clearLink();
        break;
      }
    }
  }

  // ------------------------------------------------------------ stanza

  private get isHost(): boolean {
    return !!this.room?.players.some((p) => p.host && p.id === this.room!.you);
  }

  private roomChanged(r: RoomInfo): void {
    const before = this.room;
    this.room = r;
    this.searches = 0;
    if (!before || before.code !== r.code) {
      this.d.joined();
      history.replaceState(null, '', `${location.pathname}?r=${r.code}`);
      this.d.show('multi', false);
      this.d.show('menu', false);
    }
    // Partita finita mentre ero scollegato: il server non rimanda i risultati.
    if (r.phase !== 'playing' && this.match && !this.ending) this.stopMatch();
    if (r.phase === 'countdown') {
      this.stopMatch();
      // Chi sta rivedendo la partita di prima non deve perdersi quella nuova.
      if (this.d.watching()) {
        this.d.exit();
        this.d.show('menu', false);
      }
      this.d.show('results', false);
      this.d.ranks.close();
      this.countdown.show(r.countdown, this.isHost);
    } else if (r.phase === 'lobby') this.countdown.hide();
    // Con «playing» resta visibile fino al messaggio «match»: niente lampo della stanza.
    if (this.match && r.phase === 'playing') {
      this.syncStrip(r);
      if (before?.phase === 'playing') this.announce(before, r);
      if (r.rush && !before?.rush) this.match.toast(tr('Here come the results…', 'Ecco i risultati…'), 30);
      this.d.show('spec-end', this.canSkip);
    }
    this.paintRoom();
  }

  /** Restano solo i bot e chi è host può saltare ai risultati per tutti. */
  private get canSkip(): boolean {
    const r = this.room;
    if (!r || r.phase !== 'playing' || r.rush || !(this.isHost || r.open)) return false;
    return r.players.some((p) => p.bot !== undefined) && r.players.every((p) => p.bot !== undefined || p.waiting || p.out);
  }

  get watchingFreely(): boolean {
    return !!this.match?.watchingFreely;
  }

  /** Salta ai risultati, se si può. */
  skip(): void {
    if (this.match && !this.ending && this.canSkip) this.client?.send({ t: 'skip' });
  }

  private syncStrip(r: RoomInfo): void {
    this.strip.sync(r.players.filter((p) => !p.waiting).map((p) => ({
      id: p.id, name: p.name, color: p.color, me: p.id === r.you, out: p.out, away: !p.online && !p.out, loot: p.loot,
    })));
  }

  /** Dice chi si scollega, chi torna e chi esce. */
  private announce(before: RoomInfo, now: RoomInfo): void {
    for (const old of before.players) {
      if (old.id === now.you || old.waiting || old.out) continue;
      const p = now.players.find((x) => x.id === old.id);
      if (!p || p.waiting) this.match!.toast(tr(`${old.name} left the match`, `${old.name} è uscito dalla partita`), 3);
      else if (p.out) continue;
      else if (old.online && !p.online) this.match!.toast(tr(`${p.name} went offline`, `${p.name} si è scollegato`), 3);
      else if (!old.online && p.online) this.match!.toast(tr(`${p.name} is back!`, `${p.name} è tornato!`), 2.2);
    }
  }

  private get link(): string {
    return `${location.origin}/r/${this.room?.code ?? ''}`;
  }

  private paintRoom(): void {
    const r = this.room;
    if (!r) return;
    const resultsOpen = !$('results').classList.contains('hidden');
    this.d.show('lobby', !this.match && !resultsOpen && !this.d.watching());
    $('lobby').querySelector('.card')!.classList.toggle('open', r.open);
    this.d.show('lobby-open', r.open);
    if (this.qrFor !== r.code) {
      this.qrFor = r.code;
      drawQr($<HTMLCanvasElement>('lobby-qr'), this.link);
    }
    $('lobby-code').textContent = r.code;
    const online = r.players.filter((p) => p.online).length;
    $('lobby-players').replaceChildren(...r.players.map((p) => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = p.name;
      const notes = this.removing?.id === p.id ? [tr('remove?', 'togliere?')] : [p.host ? 'host' : '', p.id === r.you ? tr('you', 'tu') : '', p.online ? '' : tr('offline', 'scollegato')].filter(Boolean);
      if (notes.length) {
        const small = document.createElement('small');
        small.textContent = notes.join(', ');
        name.append(small);
      }
      if (this.isHost && !r.open && p.id !== r.you) li.append(this.removeButton(p, name));
      else li.append(sheepHead(p.color), name);
      li.classList.toggle('off', !p.online);
      li.classList.toggle('me', p.id === r.you);
      return li;
    }));
    // Un posto libero invita a far entrare qualcun altro.
    const spots = NET.maxPlayers - r.players.length;
    if (spots > 0) {
      const free = document.createElement('li');
      free.className = 'free';
      free.textContent = r.fill
        ? tr(`${spots} for bots`, `${spots} ai bot`)
        : `${tr('Free spots', 'Posti liberi')}: ${spots}`;
      $('lobby-players').append(free);
    }
    const host = r.players.find((p) => p.host);
    const enough = canStart(online, r.players.length, r.fill);
    const bots = botSeats(r.players.length, r.fill);
    const counting = r.phase === 'countdown';
    $('lobby-status').textContent = counting
      ? tr(`Starting in ${r.countdown}…`, `Si parte tra ${r.countdown}…`)
      : r.open
        ? online > 1
          ? tr(`${online} players. Starting in ${r.countdown}…`, `${online} giocatori. Si parte tra ${r.countdown}…`)
          : tr(`Looking for other players… Starting in ${r.countdown}.`, `Cerco altri giocatori… Si parte tra ${r.countdown}.`)
      : !enough
        ? this.isHost
          ? tr('Invite a friend, or fill with bots.', 'Invita un amico, o riempi con i bot.')
          : tr('You need at least one friend.', 'Manca almeno un amico.')
        : this.isHost
          ? bots
            ? tr(`${online + bots} agents: ${online} human, ${bots} bots.`, `${online + bots} agenti: ${online} ${online === 1 ? 'persona' : 'persone'} e ${bots} bot.`)
            : tr(`${online} agents in the flock: just you, no bots.`, `${online} agenti nel gregge: solo voi, niente bot.`)
          : tr(`Waiting for ${host?.name ?? 'the host'} to press Start.`, `In attesa che ${host?.name ?? 'l’host'} prema Start.`);
    const start = $<HTMLButtonElement>('lobby-start');
    start.textContent = counting ? tr('Cancel', 'Annulla') : 'Start';
    start.disabled = !counting && !enough;
    this.d.show('lobby-start', this.isHost);
    const fill = $<HTMLInputElement>('lobby-fill');
    fill.checked = r.fill;
    fill.disabled = counting;
    this.d.show('lobby-bots', this.isHost);
    $('lobby-leave').parentElement!.classList.toggle('guest', !this.isHost);
    const again = $<HTMLButtonElement>('results-again');
    again.disabled = !enough && !r.open;
    again.textContent = r.open ? tr('Another match', 'Un’altra partita') : tr('Play again', 'Rigioca');
    $('results-room').textContent = r.open ? 'Menu' : tr('Back to the room', 'Torna alla stanza');
    this.d.show('results-again', this.isHost || r.open);
  }

  /** Chi è host tocca una persona per toglierla, e di nuovo per confermare: chi è tolto non può rientrare. */
  private removeButton(p: RoomPlayer, name: HTMLElement): HTMLButtonElement {
    const b = document.createElement('button');
    b.className = 'remove';
    b.dataset.id = String(p.id);
    const sure = this.removing?.id === p.id;
    b.classList.toggle('sure', sure);
    b.setAttribute('aria-label', sure ? tr(`Confirm: remove ${p.name}`, `Conferma: togli ${p.name}`) : tr(`Remove ${p.name} from the room`, `Togli ${p.name} dalla stanza`));
    b.append(sheepHead(p.color), name);
    b.addEventListener('click', () => {
      this.d.sfx.unlock();
      this.d.sfx.ui();
      const now = performance.now();
      if (this.removing?.id !== p.id) this.askRemove({ id: p.id, at: now });
      // Un doppio tocco per sbaglio non basta.
      else if (now - this.removing.at > 400) {
        this.client?.send({ t: 'kick', id: p.id });
        this.askRemove(null);
      }
    });
    return b;
  }

  private askRemove(who: { id: number; at: number } | null): void {
    clearTimeout(this.removeTimer);
    this.removing = who;
    if (who) this.removeTimer = setTimeout(() => this.askRemove(null), 4000);
    this.paintRoom();
    // Ridisegnando l'elenco chi usa la tastiera perderebbe il posto.
    if (who) $('lobby-players').querySelector<HTMLElement>(`[data-id="${who.id}"]`)?.focus({ preventScroll: true });
  }

  private async share(): Promise<void> {
    const url = this.link;
    const label = (t: string): void => {
      $('lobby-share').textContent = t;
      clearTimeout(this.shareTimer);
      this.shareTimer = setTimeout(() => ($('lobby-share').textContent = tr('Send the link', 'Invia il link')), 2000);
    };
    try {
      if (navigator.share) await navigator.share({ title: 'Sheep Agents', text: tr('Join the flock:', 'Entra nel gregge:'), url });
      else {
        await navigator.clipboard.writeText(url);
        label(tr('Link copied', 'Link copiato'));
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') label(tr('Read out the code', 'Detta il codice'));
    }
  }

  /** La stanza conserva la partita solo se qualcuno la chiede. */
  private readonly filmId = (): Promise<string> => keepRoomFilm(this.room?.code ?? '');

  private async watchFilm(): Promise<void> {
    const button = $<HTMLButtonElement>('results-watch');
    if (button.disabled) return;
    button.disabled = true;
    button.textContent = tr('One moment…', 'Un attimo…');
    const film = await this.filmId().then(loadFilm).catch(() => null);
    button.disabled = false;
    // Nel frattempo può essere cominciata un'altra partita, o si è usciti.
    const here = !$('results').classList.contains('hidden');
    button.textContent = film ? tr('Watch it again', 'Rivedi la partita') : tr('Try again', 'Riprova');
    if (!film || !here) return;
    this.d.watch(film, this.filmId, () => {
      this.d.exit();
      if (!this.room) return;
      this.d.show('menu', false);
      this.d.show('results', true);
      this.paintRoom();
    });
  }

  private leave(): void {
    this.client?.leave();
    this.client = null;
    this.room = null;
    this.countdown.hide();
    this.stopMatch();
    this.d.show('link-lost', false);
    this.clearLink();
    this.d.exit();
  }

  // ------------------------------------------------------------ partita

  private begin(sheep: number | null, count: number, duration: number, voices: number, damage: readonly number[]): void {
    this.stopMatch();
    const { renderer, input, sfx, hud, show } = this.d;
    this.d.enter();
    input.reset();
    input.enabled = true;
    // Chi arriva tardi guarda soltanto: il mouse gli resta libero.
    input.watch(sheep === null);
    input.capture();
    this.menuOpen = false;
    this.match = new OnlineMatch(sheep, count, voices, damage, duration, renderer, input, sfx, hud, (c) => this.client?.send(c));
    this.strip.clear();
    if (this.room) this.syncStrip(this.room);
    this.match.showFps = this.d.showFps();
    for (const id of ['menu', 'multi', 'lobby', 'results', 'ranks', 'online-menu']) show(id, false);
    show('hud', true);
    show('buttons', sheep !== null);
    show('spectator', sheep === null);
    show('spec-end', this.canSkip);
    sfx.unlock();
    sfx.startAmbient();
    this.countdown.go();
  }

  frame(dt: number): void {
    // Il server sta calcolando chi vince: l'immagine resta ferma fino ai risultati.
    if (!this.room?.rush) this.match?.frame(dt, !this.menuOpen);
  }

  /** Il tasto pausa: online la partita non si ferma. */
  openMenu(): void {
    if (!this.match || this.menuOpen || this.ending) return;
    this.menuOpen = true;
    this.d.input.enabled = false;
    this.d.input.reset();
    this.d.input.releasePointerLock();
    this.d.show('online-menu', true);
  }

  private closeMenu(): void {
    this.menuOpen = false;
    this.d.input.enabled = this.match !== null;
    if (this.match) this.d.input.capture();
    this.d.show('online-menu', false);
  }

  private stopMatch(): void {
    this.ending = false;
    if (!this.match) return;
    this.match.stop();
    this.match = null;
    this.strip.clear();
    this.d.input.enabled = false;
    this.d.input.reset();
    this.d.input.releasePointerLock();
    this.d.sfx.stopAmbient();
    this.d.exit();
    this.d.show('menu', this.room === null);
    this.d.show('buttons', true);
  }

  private ended(agents: EndAgent[], rushed: boolean, film: boolean): void {
    this.shareFilm.offer(film ? this.filmId : null);
    this.d.show('results-watch', film);
    $('results-watch').textContent = tr('Watch it again', 'Rivedi la partita');
    const me = agents.find((a) => a.you);
    const winner = agents.find((a) => a.winner);
    const title = $('results-title');
    title.textContent = me?.winner ? tr('You won!', 'Hai vinto!') : winner ? tr(`${winner.name} wins`, `Vince ${winner.name}`) : tr('Draw', 'Pareggio');
    title.className = me?.winner ? 'win' : '';
    paintStandings($('results-agents'), agents.map((a) => ({ ...a, name: a.you ? `${a.name} (${tr('you', 'tu')})` : a.bot !== undefined ? `${a.name} (bot)` : a.name })));
    this.d.input.watch(true);
    if (this.menuOpen) this.closeMenu();
    this.d.input.enabled = false;
    this.d.input.reset();
    const { match } = this;
    this.ending = true;
    const results = (): void => {
      // Nel frattempo può essere cominciata un'altra partita, o si è usciti.
      if (this.match !== match || !this.ending) return;
      const names = new Map(agents.map((a) => [a.sheep, a.name]));
      paintReview($<HTMLDetailsElement>('results-review'), match?.review?.finish({ won: !!me?.winner, names }) ?? null);
      this.stopMatch();
      this.d.show('results', true);
      $('results').querySelector('.scroll')!.scrollTop = 0;
      this.paintRoom();
    };
    if (match && !rushed) match.end(winner ? { id: winner.sheep, name: winner.name, you: winner.you } : null, results);
    else results();
  }

  /** L'app torna in primo piano. */
  wake(): void {
    this.client?.check();
  }
}
