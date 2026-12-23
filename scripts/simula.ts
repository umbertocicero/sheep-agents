// Gioca centinaia di partite senza schermo e ne misura l'andamento: npm run simula -- --aiuto
import { execSync, fork, type ChildProcess } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { CONFIG, type Difficulty } from '../src/config';
import { PLAYER_STYLES, type LabSetup, type PlayerStyle } from '../src/lab/labMatch';
import { runMatch, type LabStats } from '../src/lab/run';
import { summarize, type AgentSummary, type BatchSummary, type Share } from '../src/lab/summary';

const HELP = `npm run simula -- [partite] [opzioni]

  partite              quante per ogni combinazione di livello e giocatore (100)
  --livello L          easy, medium, hard o più d'uno separati da virgola (tutti)
  --giocatore G        bot, imita, fermo o più d'uno separati da virgola (tutti)
                         bot: un bot come gli altri; imita: si confonde e non spara; fermo: bruca e basta
  --da N               primo seed (1000)
  --processi N         partite in parallelo (uno in meno dei processori)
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

/** Distribuisce le partite tra più processi. I risultati tornano nell'ordine chiesto, quanti che siano i processi. */
function playAll(setups: LabSetup[], workers: number, version: string): Promise<LabStats[]> {
  const out: LabStats[] = new Array(setups.length);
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
      w.on('message', ({ index, stats }: { index: number; stats: LabStats }) => {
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
  console.log(`\n${title}: ${s.matches} partite, durata media ${Math.round(s.duration)} s, ai fulmini ${pct(s.storm)}`);
  console.log(`  primo sparo ${Math.round(s.firstShot)} s, primo eliminato ${Math.round(s.firstKill)} s, pecore vere uccise dagli agenti ${n1(s.innocent)} a partita`);
  if (s.draws) console.log(`  finite senza superstiti: ${s.draws}`);
  if (s.endless) console.log(`  ATTENZIONE, mai finite: ${s.endless}`);
  console.log('                 vince         vivo al tempo vita    spari  agenti  pecore vere falsi positivi');
  if (s.player) console.log(row('GIOCATORE', s.player));
  console.log(row('tutti i bot', s.bots));
  for (const [name, a] of Object.entries(s.profiles)) console.log(row(name, a));
}

async function main(): Promise<void> {
  let args;
  try {
    args = parseArgs({
      allowPositionals: true,
      options: {
        livello: { type: 'string' }, giocatore: { type: 'string' }, da: { type: 'string' },
        processi: { type: 'string' }, file: { type: 'string', default: 'simulazioni.json' }, aiuto: { type: 'boolean' },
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

  const setups = players.flatMap((player) => levels.flatMap((difficulty) =>
    Array.from({ length: games }, (_, i): LabSetup => ({ seed: from + i, difficulty, player }))));
  const version = gameVersion();
  console.log(`Versione ${version}, ${setups.length} partite`);
  const all = await playAll(setups, workers, version);
  writeFileSync(values.file, JSON.stringify(all));

  for (const player of players) {
    for (const level of levels) {
      report(`${level}, giocatore «${player}»`, summarize(all.filter((m) => m.player === player && m.difficulty === level), CONFIG.sim.matchDuration));
    }
  }
  console.log(`\nTra parentesi: dove sta il valore vero, 95 volte su 100. Falsi positivi: quante volte un bot punta la pistola su una pecora vera.`);
  console.log(`Statistiche di ogni partita in ${values.file}`);
}

if (process.argv.includes('--operaio')) {
  process.on('message', ({ index, setup, version }: { index: number; setup: LabSetup; version: string }) => {
    process.send!({ index, stats: runMatch(setup, version) });
  });
} else {
  await main();
}
