import type { Sfx } from '../audio/sfx';
import type { Hud } from '../game/hud';
import { pointsLabel } from '../game/texts';
import { tr } from '../i18n';
import type { Input } from '../input/input';
import type { GameRenderer } from '../render/renderer';
import { compareTally, points } from '../sim/score';
import type { EndReason } from '../sim/types';
import { RoomClient, createRoom, roomsAvailable } from './client';
import { Countdown } from './countdown';
import { OnlineMatch } from './onlineMatch';
import { PLAYER_COLORS, PlayerStrip, sheepHead } from './playerHeads';
import { CODE_RE, NET, cleanName, type EndAgent, type ErrorCode, type RoomInfo, type ServerMessage } from './protocol';
import { drawQr } from './qr';

export interface OnlineDeps {
  renderer: GameRenderer;
  input: Input;
  sfx: Sfx;
  hud: Hud;
  show(id: string, on: boolean): void;
  /** Inizia la partita online: il gioco smette di gestire la partita locale. */
  enter(): void;
  showFps(): boolean;
  /** Torna al menu principale. */
  exit(): void;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const NAME_KEY = 'sheep-agents-name';

const ERRORS: Record<ErrorCode, string> = {
  full: tr(`The room is full (${NET.maxPlayers} players max).`, `La stanza è piena (massimo ${NET.maxPlayers}).`),
  missing: tr('This room no longer exists. Ask for a new link or create one.', 'Questa stanza non esiste più. Chiedi un nuovo link o creane una.'),
  replaced: tr('You opened the room in another tab.', 'Hai aperto la stanza in un’altra scheda.'),
  name: tr('Enter your name to join.', 'Scrivi il tuo nome per entrare.'),
  bad: tr('Connection refused.', 'Collegamento rifiutato.'),
};

const REASONS: Partial<Record<EndReason, string>> = {
  'last-standing': tr('Last agent left in the pasture.', 'Ultimo agente rimasto nel pascolo.'),
  'timeout-points': tr(
    'Final showdown over: most points wins or, if tied, most agents eliminated.',
    'Scontro finale scaduto: vince chi ha più punti o, se pari, più agenti eliminati.',
  ),
  'timeout-draw': tr('Final showdown over: tied for first.', 'Scontro finale scaduto: parità in testa.'),
  'all-dead': tr('No agents left.', 'Non è rimasto nessun agente.'),
};

function load(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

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
  private menuOpen = false;
  private qrFor = '';
  private endTimer: ReturnType<typeof setTimeout> | undefined;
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
    this.click('results-again', () => this.client?.send({ t: 'start' }));
    this.click('results-room', () => {
      d.show('results', false);
      this.paintRoom();
    });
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

  /** Il nome scritto, oppure null dopo averlo chiesto: senza nome non si entra. */
  private name(): string | null {
    const input = $<HTMLInputElement>('mp-name');
    const n = cleanName(input.value);
    if (!n) {
      this.error(ERRORS.name);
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
    } catch {
      this.error(tr("Can't create the room. Try again shortly.", 'Non riesco a creare la stanza. Riprova tra poco.'));
    } finally {
      this.busy = false;
    }
  }

  private join(raw: string): void {
    const code = raw.trim().toUpperCase();
    if (!CODE_RE.test(code)) this.error(tr('The code has 5 characters, without O, 0, I, 1 or L.', 'Il codice ha 5 caratteri, senza O, 0, I, 1 e L.'));
    else this.connect(code);
  }

  private connect(code: string): void {
    const name = this.name();
    if (!name) return;
    (document.activeElement as HTMLElement | null)?.blur();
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

  private message(m: ServerMessage): void {
    switch (m.t) {
      case 'room':
        this.roomChanged(m);
        break;
      case 'match':
        // Dopo una riconnessione si riprende la stessa partita.
        if (this.match && this.match.sheepId === m.sheep) {
          this.match.resend();
          this.match.syncDamage(m.damage ?? []);
        } else {
          const lostSheep = m.sheep === null && !!this.match?.playing;
          this.begin(m.sheep, m.count, m.duration, m.voices ?? 0, m.damage ?? []);
          if (lostSheep) this.match!.toast(tr("You were away too long: you're in the next match", 'Sei stato via troppo: giochi la prossima'), 4);
        }
        if (this.match) this.match.finalEnd = m.finalEnd ?? null;
        break;
      case 'ev':
        this.match?.queue(m.time, m.e);
        break;
      case 'agents':
        if (this.match) this.match.agents = new Map(m.agents.map((a) => [a.sheep, PLAYER_COLORS[a.color % PLAYER_COLORS.length]]));
        break;
      case 'end':
        this.ended(m.reason, m.agents);
        break;
      case 'error': {
        this.client = null;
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
    if (!before || before.code !== r.code) {
      history.replaceState(null, '', `${location.pathname}?r=${r.code}`);
      this.d.show('multi', false);
      this.d.show('menu', false);
    }
    // Partita finita mentre ero scollegato: il server non rimanda i risultati.
    if (r.phase !== 'playing' && this.match && !this.endTimer) this.stopMatch();
    if (r.phase === 'countdown') {
      this.stopMatch();
      this.d.show('results', false);
      this.countdown.show(r.countdown, this.isHost);
    } else if (r.phase === 'lobby') this.countdown.hide();
    // Con «playing» resta visibile fino al messaggio «match»: niente lampo della stanza.
    if (this.match && r.phase === 'playing') {
      this.syncStrip(r);
      if (before?.phase === 'playing') this.announce(before, r);
    }
    this.paintRoom();
  }

  private syncStrip(r: RoomInfo): void {
    this.strip.sync(r.players.filter((p) => !p.waiting).map((p) => ({
      id: p.id, name: p.name, color: p.color, me: p.id === r.you, out: p.out, away: !p.online && !p.out, points: p.points,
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
    this.d.show('lobby', !this.match && !resultsOpen);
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
      li.append(sheepHead(p.color), name);
      const notes = [p.host ? 'host' : '', p.id === r.you ? tr('you', 'tu') : '', p.online ? '' : tr('offline', 'scollegato')].filter(Boolean);
      if (notes.length) {
        const small = document.createElement('small');
        small.textContent = ` (${notes.join(', ')})`;
        name.append(small);
      }
      li.classList.toggle('off', !p.online);
      li.classList.toggle('me', p.id === r.you);
      return li;
    }));
    // Un posto libero invita a far entrare qualcun altro.
    if (r.players.length < NET.maxPlayers) {
      const free = document.createElement('li');
      free.className = 'free';
      free.textContent = `${tr('Free spots', 'Posti liberi')}: ${NET.maxPlayers - r.players.length}`;
      $('lobby-players').append(free);
    }
    const host = r.players.find((p) => p.host);
    const enough = online >= NET.minPlayers;
    const counting = r.phase === 'countdown';
    $('lobby-status').textContent = counting
      ? tr(`Starting in ${r.countdown}…`, `Si parte tra ${r.countdown}…`)
      : !enough
        ? tr('You need at least one friend.', 'Manca almeno un amico.')
        : this.isHost
          ? tr(`${online} agents in the flock: just you, no bots.`, `${online} agenti nel gregge: solo voi, niente bot.`)
          : tr(`Waiting for ${host?.name ?? 'the host'} to press Start.`, `In attesa che ${host?.name ?? 'l’host'} prema Start.`);
    const start = $<HTMLButtonElement>('lobby-start');
    start.textContent = counting ? tr('Cancel', 'Annulla') : 'Start';
    start.disabled = !counting && !enough;
    this.d.show('lobby-start', this.isHost);
    $('lobby-leave').parentElement!.classList.toggle('guest', !this.isHost);
    const again = $<HTMLButtonElement>('results-again');
    again.disabled = !enough;
    this.d.show('results-again', this.isHost);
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
    // Senza un clic recente il browser può rifiutare: allora lo si chiede sullo schermo.
    input.capture();
    this.menuOpen = false;
    this.match = new OnlineMatch(sheep, count, voices, damage, duration, renderer, input, sfx, hud, (c) => this.client?.send(c));
    this.strip.clear();
    if (this.room) this.syncStrip(this.room);
    this.match.showFps = this.d.showFps();
    for (const id of ['menu', 'multi', 'lobby', 'results', 'online-menu']) show(id, false);
    show('hud', true);
    show('buttons', sheep !== null);
    show('spectator', sheep === null);
    sfx.unlock();
    sfx.startAmbient();
    this.countdown.go();
  }

  frame(dt: number): void {
    this.match?.frame(dt, !this.menuOpen);
  }

  /** Il tasto pausa: online la partita non si ferma. */
  openMenu(): void {
    if (!this.match || this.menuOpen) return;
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
    clearTimeout(this.endTimer);
    this.endTimer = undefined;
    if (!this.match) return;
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

  private ended(reason: EndReason, agents: EndAgent[]): void {
    const me = agents.find((a) => a.you);
    const winner = agents.find((a) => a.winner);
    const title = $('results-title');
    title.textContent = me?.winner ? tr('Victory!', 'Vittoria!') : winner ? tr(`${winner.name} wins`, `Vince ${winner.name}`) : tr('Draw', 'Pareggio');
    title.className = me?.winner ? 'win' : '';
    $('results-reason').textContent = REASONS[reason] ?? '';
    const sorted = [...agents].sort((a, b) => Number(b.winner) - Number(a.winner) || compareTally(a, b) || Number(b.alive) - Number(a.alive));
    $('results-agents').replaceChildren(...sorted.map((a) => {
      const li = document.createElement('li');
      const who = document.createElement('span');
      who.className = 'who';
      const name = document.createElement('span');
      name.textContent = a.you ? `${a.name} (${tr('you', 'tu')})` : a.name;
      who.append(sheepHead(a.color, !a.alive), name);
      const what = document.createElement('span');
      const parts = [pointsLabel(points(a))];
      if (a.kills) parts.push(a.kills === 1 ? tr('1 agent', '1 agente') : tr(`${a.kills} agents`, `${a.kills} agenti`));
      if (a.innocent) parts.push(tr(`${a.innocent} real sheep`, a.innocent === 1 ? '1 pecora vera' : `${a.innocent} pecore vere`));
      parts.push(a.left ? tr('left', 'uscito') : a.alive ? tr('alive', 'vivo') : tr('eliminated', 'eliminato'));
      what.textContent = parts.join(' · ');
      li.append(who, what);
      li.classList.toggle('me', a.you);
      return li;
    }));
    // Lascia vedere l'ultimo colpo prima dei risultati.
    this.d.input.enabled = false;
    clearTimeout(this.endTimer);
    this.endTimer = setTimeout(() => {
      this.stopMatch();
      this.d.show('results', true);
      this.paintRoom();
    }, 1800);
  }

  /** L'app torna in primo piano. */
  wake(): void {
    this.client?.check();
  }
}
