import type { Sfx } from '../audio/sfx';
import { BOT_NAMES } from '../game/botNames';
import { fmtTime, type Hud } from '../game/hud';
import { tr } from '../i18n';
import type { Input } from '../input/input';
import { OnlineMatch } from '../net/onlineMatch';
import { PLAYER_COLORS, PlayerStrip } from '../net/playerHeads';
import { paintStandings } from '../net/standings';
import type { GameRenderer } from '../render/renderer';
import type { Film, FilmAgent } from './film';
import { damageAt, rowsAt, starAt } from './reel';
import { ShareButton, loadFilm } from './share';

export interface TheaterDeps {
  renderer: GameRenderer;
  input: Input;
  sfx: Sfx;
  hud: Hud;
  show(id: string, on: boolean): void;
  /** Comincia un film: il gioco smette di gestire la partita. */
  enter(): void;
  menu(): void;
  /** Chi ha aperto un link vuole giocare. */
  play(): void;
  showFps(): boolean;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const SPEEDS = [1, 2, 4];

export const agentName = (a: FilmAgent): string => a.bot !== undefined ? BOT_NAMES[a.bot % BOT_NAMES.length] : a.name || tr('Player', 'Giocatore');

/** Da quanto lontano si guarda (m), e per quanto si resta su chi ha appena eliminato qualcuno (s). */
const NEAR = 9;
const LINGER = 1.5;

/** La sala: mostra i film delle partite finite, aperti da un link o dai risultati di una stanza. */
export class Theater {
  private film: Film | null = null;
  private match: OnlineMatch | null = null;
  private paused = false;
  private dragging = false;
  private speed = 1;
  /** Il finale è partito: avanti e indietro non si va più. */
  private closing = false;
  private shown = -1;
  private downs: number[] = [];
  /** Dove si torna alla fine; `null` se si è arrivati da un link. */
  private back: (() => void) | null = null;
  private readonly strip = new PlayerStrip($('players'));
  private readonly bar = $<HTMLInputElement>('film-seek');
  private readonly share = new ShareButton($<HTMLButtonElement>('film-share'));

  constructor(private readonly d: TheaterDeps) {
    this.bar.addEventListener('input', () => {
      this.dragging = true;
      this.paintTime(Number(this.bar.value));
    });
    this.bar.addEventListener('change', () => {
      this.dragging = false;
      this.seek(Number(this.bar.value));
      // Le frecce della tastiera servono a muovere la vista.
      this.bar.blur();
    });
    this.click('film-speed', () => this.setSpeed(SPEEDS[(SPEEDS.indexOf(this.speed) + 1) % SPEEDS.length]));
    this.click('film-start', () => this.begin());
    this.click('film-leave', () => this.d.menu());
    this.click('film-again', () => this.begin());
    this.click('film-back', () => this.leave());
    this.click('film-play', () => this.d.play());
  }

  private click(id: string, fn: () => void): void {
    $(id).addEventListener('click', () => {
      this.d.sfx.unlock();
      this.d.sfx.ui();
      fn();
    });
  }

  /** C'è un film da disegnare? */
  get active(): boolean {
    return this.match !== null;
  }

  /** `?v=…`: qualcuno ha mandato una partita. Non parte da sola: senza un tocco il telefono non fa sentire niente. */
  openFromLink(): void {
    const id = (new URLSearchParams(location.search).get('v') ?? '').toUpperCase();
    if (!/^[A-Z0-9]{10}$/.test(id)) return;
    this.d.show('menu', false);
    this.d.show('film-intro', true);
    void this.fetch(id);
  }

  private async fetch(id: string): Promise<void> {
    const text = $('film-text');
    const start = $<HTMLButtonElement>('film-start');
    start.disabled = true;
    text.textContent = tr('Loading the match…', 'Carico la partita…');
    let film: Film | null;
    try {
      film = await loadFilm(id);
    } catch {
      text.textContent = tr("Can't load the match. Check your connection and open the link again.", 'Non riesco a caricare la partita. Controlla la rete e riapri il link.');
      return;
    }
    if (!film) {
      text.textContent = tr('This match is no longer available.', 'Questa partita non è più disponibile.');
      return;
    }
    this.load(film, async () => id, null);
    const n = film.agents.length;
    text.textContent = tr(
      `${n} agents hidden among ${film.count} sheep. Who will be the last one standing?`,
      `${n} agenti nascosti tra ${film.count} pecore. Chi resterà l'ultimo?`,
    );
    start.disabled = false;
  }

  /** `back`: dove tornare alla fine. */
  watch(film: Film, getId: () => Promise<string>, back: () => void): void {
    this.load(film, getId, back);
    this.begin();
  }

  private load(film: Film, getId: () => Promise<string>, back: (() => void) | null): void {
    this.film = film;
    this.back = back;
    this.downs = film.events.flatMap(({ time, e }) => (e.type === 'eliminated' && e.wasAgent ? [time] : []));
    this.share.offer(getId);
  }

  private begin(): void {
    const { film, d } = this;
    if (!film) return;
    d.enter();
    for (const id of ['menu', 'film-intro', 'film-end', 'results', 'lobby', 'end', 'pausemenu']) d.show(id, false);
    this.setSpeed(1);
    this.paused = this.dragging = false;
    d.input.reset();
    d.input.enabled = true;
    d.input.watch(true);
    this.bar.min = String(film.times[0]);
    this.bar.max = String(film.times[film.times.length - 1]);
    d.hud.spectator.classList.add('film');
    d.show('hud', true);
    this.seek(0);
    d.sfx.unlock();
    d.sfx.startAmbient();
  }

  private seek(time: number): void {
    const { film, d } = this;
    if (!film || this.closing) return;
    const before = this.match;
    before?.stop();
    const { renderer, input, sfx, hud } = d;
    this.match = new OnlineMatch(null, film.count, film.voices, damageAt(film, time), film.duration, renderer, input, sfx, hud, () => undefined, { film, from: time });
    this.match.open(starAt(film, time - LINGER), NEAR, before);
    this.match.agents = new Map(film.agents.filter((a) => !a.left).map((a) => [a.sheep, PLAYER_COLORS[a.color % PLAYER_COLORS.length]]));
    this.match.showFps = d.showFps();
    for (const { time: t, e } of film.events) if (t > time) this.match.queue(t, [e]);
    this.strip.clear();
    this.shown = -1;
    this.syncStrip(time);
  }

  private syncStrip(time: number): void {
    const n = this.downs.filter((t) => t <= time).length;
    if (n === this.shown) return;
    this.shown = n;
    this.strip.sync(rowsAt(this.film!, time).map(({ agent, out, loot }) => ({ id: agent.sheep, name: agentName(agent), color: agent.color, me: false, out, away: false, loot })));
  }

  private setSpeed(n: number): void {
    this.speed = n;
    $('film-speed').textContent = `${n}×`;
  }

  private paintTime(time: number): void {
    const { min, max } = this.bar;
    this.bar.style.setProperty('--fill', String((time - Number(min)) / (Number(max) - Number(min))));
    const text = fmtTime(time);
    if ($('film-time').textContent !== text) $('film-time').textContent = text;
  }

  frame(dt: number): void {
    const { film, match } = this;
    if (!film || !match) return;
    match.frame(dt, !this.paused, this.paused || this.dragging, this.speed);
    if (this.closing) return;
    if (!this.dragging) {
      this.bar.value = String(match.time);
      this.paintTime(match.time);
    }
    this.syncStrip(match.time);
    match.follow(starAt(film, match.time - LINGER));
    if (match.time < film.times[film.times.length - 1]) return;
    this.closing = true;
    const winner = film.agents.find((a) => a.winner);
    match.end(winner ? { id: winner.sheep, name: agentName(winner), you: false } : null, () => {
      if (this.match === match) this.finish();
    });
  }

  /** Salta alla fine. */
  skip(): void {
    if (this.match && !this.paused) this.finish();
  }

  private finish(): void {
    const film = this.film!;
    this.stop();
    const winner = film.agents.find((a) => a.winner);
    $('film-title').textContent = winner ? tr(`${agentName(winner)} wins`, `Vince ${agentName(winner)}`) : tr('Draw', 'Pareggio');
    paintStandings($('film-agents'), film.agents.map((a) => ({ ...a, name: agentName(a), you: false })));
    $('film-back').textContent = this.back ? tr('Back to the room', 'Torna alla stanza') : 'Menu';
    this.d.show('film-play', !this.back);
    this.d.show('hud', false);
    this.d.show('film-end', true);
  }

  pause(): void {
    if (!this.match || this.closing || this.paused) return;
    this.paused = true;
    this.d.input.enabled = false;
    this.d.input.reset();
    this.d.show('pausemenu', true);
  }

  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    this.d.input.enabled = true;
    this.d.sfx.resume();
    this.d.show('pausemenu', false);
  }

  togglePause(): void {
    if (this.paused) this.resume();
    else this.pause();
  }

  /** Da dove si era partiti: la stanza, o il menu. */
  leave(): void {
    const { back } = this;
    this.stop();
    if (back) back();
    else this.d.menu();
  }

  /** Smette di mostrare il film, che resta pronto da rivedere. */
  stop(): void {
    this.closing = this.paused = false;
    if (!this.match) return;
    this.match.stop();
    this.match = null;
    this.strip.clear();
    this.d.hud.spectator.classList.remove('film');
    this.d.input.enabled = false;
    this.d.input.reset();
    this.d.sfx.stopAmbient();
  }
}
