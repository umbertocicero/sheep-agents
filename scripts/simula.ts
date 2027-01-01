// Gioca centinaia di partite senza schermo e ne misura l'andamento: npm run simula -- --aiuto
import { execSync, fork, type ChildProcess } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { CONFIG, type Difficulty } from '../src/config';
import { seedReports, situations, spread } from '../src/lab/fairness';
import { addTally, newTally, type LossTally } from '../src/lab/identityProbe';
import { PLAYER_STYLES, type LabSetup, type PlayerStyle } from '../src/lab/labMatch';
import { runMatch, type LabStats } from '../src/lab/run';
import { LINK_NAMES, runNetMatch, type LinkName, type NetStats } from '../src/lab/netMatch';
import { netProblems, summarizeNet } from '../src/lab/netSummary';
import { recordMatch, tellTape } from '../src/lab/story';
import { parseTape } from '../src/sim/tape';
import { share, summarize, type AgentSummary, type BatchSummary, type Share } from '../src/lab/summary';
import { Rng } from '../src/sim/rng';
import { World } from '../src/sim/world';

const HELP = `npm run simula -- [partite] [opzioni]

  partite              quante per ogni combinazione di livello e giocatore (100)
  --livello L          easy, medium, hard o più d'uno separati da virgola (tutti)
  --giocatore G        bot, imita, fermo o più d'uno separati da virgola (tutti)
                         bot: un bot come gli altri; imita: si confonde e non spara; fermo: bruca e basta
  --da N               primo seed (1000)
  --processi N         partite in parallelo (uno in meno dei processori)
  --semi N             bilanciamento per seed: N partenze, ognuna rigiocata tante volte con bot diversi,
                       per trovare quelle che favoriscono qualcuno. Vale per un livello solo (medium)
  --volte N            quante volte si rigioca ogni partenza (12)
  --online N           N partite in stanze online vere, con telefoni finti dai collegamenti diversi (wifi, mobile,
                       lento, treno): chi è svantaggiato, colpi a segno, cadute e rientri, cose che non devono succedere
  --registra SEED      registra una partita simulata in partita-SEED.json: si apre nel gioco dal pannello di debug (?debug).
                       Con --semebot, --livello e --giocatore si sceglie quale (medium, bot)
  --semebot N          carattere dei bot, dal campo \`botSeed\` delle statistiche (uguale al seed)
  --rigioca F          rigioca una partita registrata, anche salvata dal gioco, e racconta cosa succede
  --file F             dove salvare le statistiche, nel formato di MatchStats (simulazioni.json)
`;

const DIFFICULTIES: Difficulty[] = ['easy', 'medium', 'hard'];

function fail(message: string): never {
  console.error(`${message}\n\n${HELP}`);
  process.exit(1);
}

function choices<T extends string>(raw: string | undefined, all: readonly T[], what: string): readonly T[] {
  if (!raw) return all;
  const list = raw.split(',') as T[];
  for (const x of list) if (!all.includes(x)) fail(`${what} sconosciuto: ${x}`);
  return list;
}

function count(raw: string | undefined, fallback: number, what: string, min = 1): number {
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min) fail(`${what}: serve un numero intero da ${min} in su`);
  return n;
}

/** Versione del gioco, con un segno se ci sono modifiche non salvate. */
function gameVersion(): string {
  try {
    return execSync('git describe --always --dirty', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return 'sconosciuta';
  }
}

interface NetJob {
  seed: number;
  links: LinkName[];
}
type Job = LabSetup | NetJob;

/** Distribuisce le partite tra più processi. I risultati tornano nell'ordine chiesto, quanti che siano i processi. */
function playAll<T>(setups: Job[], workers: number, version: string): Promise<T[]> {
  const out: T[] = new Array(setups.length);
  let next = 0;
  let finished = 0;
  const started = Date.now();
  let shown = started;
  return new Promise((resolve, reject) => {
    const feed = (w: ChildProcess): void => {
      if (next < setups.length) {
        w.send({ index: next, setup: setups[next], version });
        next++;
      } else w.disconnect();
    };
    for (let i = 0; i < Math.min(workers, setups.length); i++) {
      const w = fork(fileURLToPath(import.meta.url), ['--operaio'], { execArgv: process.execArgv });
      w.on('message', ({ index, stats }: { index: number; stats: T }) => {
        out[index] = stats;
        finished++;
        if (Date.now() - shown > 15000) {
          shown = Date.now();
          const left = ((shown - started) / finished) * (setups.length - finished);
          console.error(`  ${finished} partite su ${setups.length}, mancano circa ${Math.ceil(left / 60000)} min`);
        }
        if (finished === setups.length) resolve(out);
        feed(w);
      });
      w.on('error', reject);
      w.on('exit', (code) => {
        if (code) reject(new Error(`un processo si è fermato con codice ${code}`));
      });
      feed(w);
    }
  });
}

const pct = (s: Share): string => `${Math.round(s.value * 100)}% (${Math.round(s.low * 100)}-${Math.round(s.high * 100)})`;
const n1 = (n: number): string => n.toFixed(1);

function row(name: string, a: AgentSummary): string {
  return [
    `  ${name.padEnd(14)}`, pct(a.wins).padEnd(13), pct(a.untilStorm).padEnd(13), `${Math.round(a.life)} s`.padEnd(7),
    n1(a.shots).padEnd(6), n1(a.kills).padEnd(7), n1(a.innocent).padEnd(11), pct(a.falseAlarms),
  ].join(' ');
}

function report(title: string, s: BatchSummary): void {
  console.log(`\n${title}: ${s.matches} partite, durata media ${Math.round(s.duration)} s, a tempo scaduto ${pct(s.storm)}`);
  console.log(`  primo sparo ${Math.round(s.firstShot)} s, primo eliminato ${Math.round(s.firstKill)} s, pecore vere uccise dagli agenti ${n1(s.innocent)} a partita`);
  if (s.draws) console.log(`  finite senza superstiti: ${s.draws}`);
  if (s.endless) console.log(`  ATTENZIONE, mai finite: ${s.endless}`);
  console.log('                 vince         vivo al tempo vita    spari  agenti  pecore vere falsi positivi');
  if (s.player) console.log(row('GIOCATORE', s.player));
  console.log(row('tutti i bot', s.bots));
  for (const [name, a] of Object.entries(s.profiles)) console.log(row(name, a));
}

/** Sospettati persi di vista: il bot li ritrova, li scambia per altre o non li riconosce più? */
function identityReport(all: LabStats[]): void {
  const bots = all.flatMap((m) => m.identity);
  const line = (name: string, list: LabStats['identity']): string => {
    const t = list.reduce((sum, b) => addTally(sum, b.tally), newTally());
    const ends = (l: LossTally): string => {
      const n = l.right + l.wrong + l.missed;
      const p = (k: number): string => `${Math.round((100 * k) / Math.max(1, n))}%`;
      return `${p(l.right)}/${p(l.wrong)}/${p(l.missed)} su ${n}, ${(l.time / Math.max(1, l.right)).toFixed(0)} s`.padEnd(29);
    };
    return `  ${name.padEnd(14)} ${pct(share(t.onRight, t.onRight + t.onWrong)).split(' ')[0].padEnd(8)} ${ends(t.alone)} ${ends(t.near)} ${ends(t.crowd)} ${ends(t.agents)}`;
  };
  console.log('\n  Sospettati persi di vista: ritrovati/scambiati per un\'altra/mancati, e tempo per ritrovarli');
  console.log('                 giusti   persi isolati                 con qualcuna vicino           persi nel gregge              di questi, agenti');
  console.log(line('tutti i bot', bots));
  for (const name of [...new Set(bots.map((b) => b.profile))].sort()) console.log(line(name, bots.filter((b) => b.profile === name)));
}

/** I seed peggiori del primo giro si rigiocano da capo: tra tanti, qualcuno sembra sbilanciato per caso. */
const RECHECK = 5;
const RECHECK_TIMES = 5;

async function seedTest(seeds: number, times: number, from: number, difficulty: Difficulty, play: (s: LabSetup[]) => Promise<LabStats[]>): Promise<LabStats[]> {
  const variants = (seed: number, first: number, n: number): LabSetup[] =>
    Array.from({ length: n }, (_, i) => ({ seed, botSeed: first + i, difficulty, player: 'bot' }));
  const all = await play(Array.from({ length: seeds }, (_, i) => from + i).flatMap((seed) => variants(seed, 0, times)));
  const reports = seedReports(all);
  const sides = all[0].agents.length;

  console.log(`\n${seeds} partenze rigiocate ${times} volte (${difficulty}). Se fossero tutte eque ogni agente vincerebbe il ${Math.round(100 / sides)}%.`);
  console.log(`Quanto conta la partenza: ${spread(reports).toFixed(2)} (1 = niente, è tutto caso)`);
  console.log('\nSituazione                 misura       vince         eliminato prima dei fulmini');
  for (const x of situations(all, new World(CONFIG).flockStart, CONFIG.sim.matchDuration)) {
    console.log(`  ${x.name.padEnd(24)} ${`${x.from.toFixed(1)}-${x.to.toFixed(1)} m`.padEnd(12)} ${pct(x.wins).padEnd(13)} ${pct(x.early)}`);
  }

  const worst = reports.slice(0, RECHECK);
  console.error(`Rigioco da capo i ${worst.length} seed più sbilanciati`);
  const again = await play(worst.flatMap((r) => variants(r.seed, times, times * RECHECK_TIMES)));
  console.log(`\nI più sbilanciati, rigiocati da capo altre ${times * RECHECK_TIMES} volte:`);
  console.log('  seed        vittorie di ogni agente   il migliore vince   sarebbe un caso');
  // Con più seed controllati insieme, uno sotto il 5% capita da sé: la soglia si divide per quanti sono.
  for (const r of seedReports(again)) {
    const verdict = r.chance < 0.05 / worst.length ? 'SBILANCIATO' : 'nella norma';
    console.log(`  ${String(r.seed).padEnd(11)} ${r.wins.join(' ').padEnd(25)} ${pct(r.bestShare).padEnd(19)} ${(r.chance * 100).toFixed(1)}% ${verdict}`);
  }
  return [...all, ...again];
}

function netReport(all: NetStats[]): void {
  console.log(`\n${all.length} partite online, ognuna con due telefoni per tipo di collegamento.`);
  console.log(`Tutti giocano con le stesse regole: se il collegamento non contasse ognuno vincerebbe il ${Math.round(100 / all[0].phones.length)}%.\n`);
  console.log('  collegamento vince         a segno       troppo tardi   vede in ritardo  scatti/min  il peggiore  cadute  pecora persa');
  for (const x of summarizeNet(all)) {
    console.log([
      `  ${x.link.padEnd(12)}`, pct(x.wins).padEnd(13), pct(x.onTarget).padEnd(13), pct(x.tooLate).padEnd(14), `${Math.round(x.lag * 1000)} ms`.padEnd(16),
      x.jumps.toFixed(2).padEnd(11), `${x.worst.toFixed(1)} m`.padEnd(12), String(x.drops).padEnd(7), x.lost,
    ].join(' '));
  }
  const problems = netProblems(all);
  console.log(problems.length ? '\nATTENZIONE, cose che non devono succedere:' : '\nNessun problema: tutte le partite finiscono, con un vincitore al massimo, e chi è collegato lo viene a sapere.');
  for (const { text, seeds } of problems) console.log(`  ${text}: ${seeds.length} volte (seed ${seeds.slice(0, 5).join(', ')})`);
  // Così anche la prova settimanale su GitHub se ne accorge.
  if (problems.length) process.exitCode = 1;
}

async function main(): Promise<void> {
  let args;
  try {
    args = parseArgs({
      allowPositionals: true,
      options: {
        livello: { type: 'string' }, giocatore: { type: 'string' }, da: { type: 'string' },
        processi: { type: 'string' }, semi: { type: 'string' }, volte: { type: 'string' },
        online: { type: 'string' }, registra: { type: 'string' }, semebot: { type: 'string' }, rigioca: { type: 'string' }, file: { type: 'string', default: 'simulazioni.json' }, aiuto: { type: 'boolean' },
      },
    });
  } catch (e) {
    fail((e as Error).message);
  }
  const { values, positionals } = args;
  if (values.aiuto) {
    console.log(HELP);
    return;
  }
  const games = count(positionals[0], 100, 'partite');
  const from = count(values.da, 1000, '--da', 0);
  const workers = count(values.processi, Math.max(1, availableParallelism() - 1), '--processi');
  const levels = choices(values.livello, DIFFICULTIES, 'livello');
  const players = choices<PlayerStyle>(values.giocatore, PLAYER_STYLES, 'giocatore');

  const version = gameVersion();
  if (values.rigioca !== undefined) {
    const tape = parseTape(readFileSync(values.rigioca, 'utf8'));
    if (!tape) fail('--rigioca: non è una partita registrata');
    const { lines, divergedAt, finished } = tellTape(tape);
    console.log(`Seed ${tape.seed}, livello ${tape.difficulty}, registrata con la versione ${tape.version ?? 'di sviluppo'}\n`);
    console.log(lines.join('\n'));
    if (divergedAt !== null) console.log(`\nATTENZIONE: dal secondo ${divergedAt.toFixed(0)}, o fino a 5 s prima, non è più la stessa partita. Il gioco è cambiato da quando è stata registrata.`);
    else console.log(`\nIdentica alla registrazione${finished ? '' : ', che si ferma qui'}.`);
    return;
  }
  if (values.registra !== undefined) {
    const seed = count(values.registra, 0, '--registra', 0);
    const setup: LabSetup = {
      seed, botSeed: count(values.semebot, seed, '--semebot', 0), difficulty: values.livello ? levels[0] : 'medium', player: values.giocatore ? players[0] : 'bot',
    };
    const file = `partita-${seed}.json`;
    writeFileSync(file, JSON.stringify(recordMatch(setup, version)));
    console.log(`Registrata in ${file}`);
    return;
  }
  if (values.online !== undefined) {
    const jobs = Array.from({ length: count(values.online, 200, '--online') }, (_, i): NetJob => ({
      // Mescolati: chi entra per primo non deve avere sempre lo stesso collegamento.
      seed: from + i, links: new Rng(from + i).shuffle([...LINK_NAMES, ...LINK_NAMES]),
    }));
    netReport(await playAll<NetStats>(jobs, workers, version));
    return;
  }
  if (values.semi !== undefined) {
    if (values.livello?.includes(',')) fail('--semi vale per un livello solo');
    const all = await seedTest(count(values.semi, 30, '--semi'), count(values.volte, 12, '--volte', 2), from, values.livello ? levels[0] : 'medium',
      (setups) => playAll<LabStats>(setups, workers, version));
    writeFileSync(values.file, JSON.stringify(all));
    console.log(`\nStatistiche di ogni partita in ${values.file}`);
    return;
  }
  const setups = players.flatMap((player) => levels.flatMap((difficulty) =>
    Array.from({ length: games }, (_, i): LabSetup => ({ seed: from + i, difficulty, player }))));
  console.log(`Versione ${version}, ${setups.length} partite`);
  const all = await playAll<LabStats>(setups, workers, version);
  writeFileSync(values.file, JSON.stringify(all));

  for (const player of players) {
    for (const level of levels) {
      const group = all.filter((m) => m.player === player && m.difficulty === level);
      report(`${level}, giocatore «${player}»`, summarize(group, CONFIG.sim.matchDuration));
      identityReport(group);
    }
  }
  console.log(`\nTra parentesi: dove sta il valore vero, 95 volte su 100. Falsi positivi: quante volte un bot punta la pistola su una pecora vera.`);
  console.log(`Giusti: quanto tempo il sospetto sta sulla pecora che l'ha destato, e non su una scambiata per lei.`);
  console.log(`Statistiche di ogni partita in ${values.file}`);
}

if (process.argv.includes('--operaio')) {
  process.on('message', ({ index, setup, version }: { index: number; setup: Job; version: string }) => {
    process.send!({ index, stats: 'links' in setup ? runNetMatch(setup.seed, setup.links) : runMatch(setup, version) });
  });
} else {
  await main();
}
