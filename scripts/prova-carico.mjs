// Prove di carico: molte persone insieme sul server vero delle stanze, acceso in locale. Senza browser né grafica.
// Uso: npm run prove -- carico                  (tutte)
//      npm run prove -- "carico=cerca,replay"   (solo queste)
// Mai contro il sito vero o un'anteprima: dividono lo stesso account gratuito, e finiti i limiti del giorno si ferma il gioco di tutti.
// Il server locale è un solo processo con tutte le stanze; su Cloudflare ognuna ha il suo. I tempi si confrontano tra loro, non con quelli veri.
import { Phone, address, ask, fullRooms, network, pace, play, sleep, spread, times, until } from './carico/attrezzi.mjs';
import { LIMITS, NET, makeFilm } from './carico/gioco.mjs';

const base = process.argv[2] ?? 'http://localhost:8787';
if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(base).hostname)) {
  console.error('Le prove di carico si fanno solo su un server locale: il sito vero finirebbe i suoi limiti gratuiti.');
  process.exit(2);
}
const errors = [];
const check = (ok, what) => {
  console.log(`${ok ? 'ok ' : 'NO '} ${what}`);
  if (!ok) errors.push(what);
};
const note = (what) => console.log(`    ${what}`);
const count = (list, f) => list.reduce((n, x) => n + (f(x) ? 1 : 0), 0);
const within = (ms, limit) => [...ms].sort((a, b) => a - b)[Math.floor(ms.length * 0.95)] < limit;
/** Il server tiene il passo: le partite vanno a tempo vero e tutti ricevono 15 istantanee al secondo. */
function checkPace(list, people) {
  const p = pace(list);
  note(`partita più lenta al ${Math.round(p.speed * 100)}% del tempo vero, mai meno di ${p.rate.toFixed(1)} istantanee al secondo`);
  check(p.heard === people && p.speed > 0.9 && p.rate > 12, `le partite scorrono per tutti e ${people}`);
}
// La chiave la dà `prove.mjs` al server che accende.
const panel = async (what) => (await ask(base, `/api/stats/${what}`, { method: 'GET', headers: { authorization: 'Bearer prova' } })).json();

const TESTS = {
  /** 100 persone cercano una partita nello stesso istante. */
  async cerca() {
    const people = 100;
    const found = await Promise.all(times(people, (i) => play(base, `Persona ${i}`)));
    const list = found.flatMap((f) => f.p ?? []);
    check(list.length === people, `tutti e ${people} entrano in una stanza (${list.length})`);
    note(spread(found.map((f) => f.ms)));
    check(within(found.map((f) => f.ms), 5000), 'e quasi tutti in meno di 5 s');
    note(`al primo tentativo ${count(found, (f) => f.tries === 0)}`);
    await sleep(500);
    const rooms = Map.groupBy(list, (p) => p.code);
    const least = Math.ceil(people / NET.maxPlayers);
    check(rooms.size === least, `riempiono ${least} stanze, senza spargersi (${rooms.size})`);
    check([...rooms.values()].every((r) => r.length > 1 && r.length <= NET.maxPlayers), 'nessuno aspetta da solo');
    check([...rooms.values()].every((r) => new Set(r.map((p) => p.room?.you)).size === r.length), 'ognuno ha il suo posto');
    check(await until(() => list.every((p) => p.sheep != null), NET.publicWait + 10), 'tutte le partite cominciano');
    for (const p of list) p.snaps = [];
    await sleep(6000);
    checkPace(list, people);
    note(`risposta del server in partita: ${spread(list.flatMap((p) => p.pongs))}`);
    for (const p of list) p.leave();
  },

  /** Ondate di persone che trovano una stanza pubblica e spariscono, in tutti i modi possibili. */
  async abbandonate() {
    const net = await network(base);
    const seen = new Set();
    for (let wave = 0; wave < 5; wave++) {
      const codes = await Promise.all(times(60, async (i) => {
        const ip = address();
        const r = await ask(net.base, '/api/public', { ip });
        if (r.status !== 200) return null;
        const { code } = r.json();
        // Un terzo non arriva mai, un terzo si collega e non si presenta, un terzo entra.
        if (i % 3) await new Phone(net.base, code, `Ombra ${i}`, { ip }).join({ hello: i % 3 === 2 });
        return code;
      }));
      for (const c of codes) seen.add(c);
      net.cut();
      await sleep(200);
      net.restore();
    }
    check(!seen.has(null), `300 ricerche, tutte con una stanza (${seen.size} stanze abbandonate)`);
    check(await until(async () => (await panel('now')).lobby === 0, 10), 'per il server nelle stanze abbandonate non c\'è più nessuno');

    // Chi cerca subito dopo non deve finire ad aspettare con i fantasmi.
    const pair = await Promise.all(['Anna', 'Bruno'].map((n) => play(net.base, n)));
    note(`due persone vere, subito dopo: ${spread(pair.map((f) => f.ms))}`);
    check(pair.every((f) => f.p) && pair[0].p.code === pair[1].p.code, 'due persone vere subito dopo si trovano');
    await sleep(300);
    check(pair[0].p?.room?.players.length === 2, 'e nella stanza ci sono solo loro');
    for (const f of pair) f.p?.leave();

    // Piene e con la partita cominciata: dopo `matchGrace` il server le finisce da solo, in fretta.
    const { list, ok } = await fullRooms(net.base, 6);
    check(ok, '6 stanze piene cominciano la partita');
    const before = (await panel('panel?days=1')).matches.length;
    net.cut();
    for (const p of list) p.forget();
    net.restore();
    const other = await fullRooms(net.base, 1);
    check(other.ok, 'intanto un\'altra stanza comincia');
    await sleep((NET.matchGrace - 8) * 1000);
    for (const p of other.list) p.snaps = [];
    check(await until(async () => (await panel('panel?days=1')).matches.length >= before + 6, 30), 'le 6 partite abbandonate finiscono da sole');
    const p = pace(other.list);
    note(`l'altra partita, mentre finiscono: ${Math.round(p.speed * 100)}% del tempo vero`);
    check(other.list.every((x) => x.ws && x.sheep != null), 'e chi gioca nell\'altra resta in partita');
    for (const x of other.list) x.leave();
    check(await until(async () => (await panel('now')).rooms === 0, 15), 'alla fine non resta nessuna stanza occupata');
    net.close();
  },

  /** Un film che diventa virale, mentre molti condividono il loro. */
  async replay() {
    const film = await makeFilm(150);
    note(`film di ${film.seconds} s, ${Math.round(film.packed.length / 1000)} KB`);
    const same = (r) => r.status === 200 && r.data.length === film.packed.length && r.data.every((b, i) => b === film.packed[i]);
    const shared = await Promise.all(times(60, () => ask(base, '/api/films', { body: film.packed })));
    check(shared.every((r) => r.status === 200), `60 persone condividono insieme (${count(shared, (r) => r.status === 200)})`);
    note(spread(shared.map((r) => r.ms)));
    const ids = shared.flatMap((r) => (r.status === 200 ? r.json().id : []));
    check(new Set(ids).size === 60, 'ognuna ha il suo link');
    const viral = await Promise.all(times(500, () => ask(base, `/api/films/${ids[0]}`, { method: 'GET' })));
    check(viral.every(same), `500 persone aprono lo stesso link, e il film arriva intero (${count(viral, same)})`);
    note(spread(viral.map((r) => r.ms)));
    check(within(viral.map((r) => r.ms), 5000), 'quasi tutti in meno di 5 s');
    const [mixed, more] = await Promise.all([
      Promise.all(times(300, (i) => ask(base, `/api/films/${ids[i % ids.length]}`, { method: 'GET' }))),
      Promise.all(times(30, () => ask(base, '/api/films', { body: film.packed }))),
    ]);
    check(mixed.every(same) && more.every((r) => r.status === 200), 'link diversi si aprono mentre altri condividono');
    note(`apertura: ${spread(mixed.map((r) => r.ms))}`);

    // Finita la partita, tutta la stanza tocca «Condividi».
    const { list, ok } = await fullRooms(base, 1);
    for (const p of list.slice(1)) p.leave();
    check(ok && await until(() => list[0].end, 20), 'finisce una partita online');
    const keep = await Promise.all(times(40, () => ask(base, `/api/rooms/${list[0].code}/film`)));
    check(keep.every((r) => r.status === 200) && new Set(keep.map((r) => r.json().id)).size === 1, 'chi la condivide nello stesso istante riceve un link solo, lo stesso');
    list[0].leave();
  },

  /** La rete cade a tutti insieme, e torna a tutti insieme. */
  async riconnessioni() {
    const net = await network(base);
    const school = address();
    const { list, ok } = await fullRooms(net.base, 12);
    const people = 12 * NET.maxPlayers;
    check(ok && list.length === people, `${people} persone in 12 partite`);
    const sheep = list.map((p) => p.sheep);
    const tokens = list.map((p) => p.token);
    const fall = async (what, seconds) => {
      net.cut();
      await sleep(seconds * 1000);
      net.restore();
      const back = await Promise.all(list.map((p) => p.rejoin(NET.matchGrace - seconds - 5)));
      check(back.every((b) => b.ok), `${what}: rientrano tutti (${count(back, (b) => b.ok)})`);
      note(`${spread(back.map((b) => b.ms))}; al primo tentativo ${count(back, (b) => b.tries === 1)}`);
      await sleep(500);
      check(list.every((p, i) => p.token === tokens[i] && p.sheep === sheep[i]), 'ognuno con la sua pecora');
      check(list.every((p) => p.room.players.every((x) => x.online)), 'e nessuno risulta ancora scollegato');
      for (const p of list) p.snaps = [];
      await sleep(3000);
      checkPace(list, people);
    };
    await fall('ognuno dalla sua rete, 5 s senza segnale', 5);
    // Dietro un operatore mobile o il Wi-Fi di una scuola l'indirizzo è uno solo: i rientri insieme non sono codici provati a caso.
    for (const p of list) p.ip = school;
    await fall(`tutti dalla stessa rete, oltre i ${LIMITS.miss.max} tentativi`, 5);
    for (const p of list) p.leave();
    net.close();
  },

  /** Molte partite finiscono insieme, mentre molti guardano le classifiche. */
  async classifiche() {
    const key = (n) => `${Date.now().toString(16)}${n.toString(16)}`.padStart(24, '0');
    const matches = 40;
    const before = (await panel('panel?days=1')).matches.length;
    const rooms = await Promise.all(times(matches, async (i) => {
      const code = (await ask(base, '/api/rooms')).json().code;
      const pair = times(2, (j) => new Phone(base, code, `G${i}-${j}`, { rank: key(i * 2 + j) }));
      for (const p of pair) await p.join();
      return pair;
    }));
    const list = rooms.flat();
    check(list.every((p) => p.token), `${list.length} persone in ${matches} stanze con il codice`);
    for (const [host] of rooms) host.send({ t: 'start' });
    check(await until(() => list.every((p) => p.snaps.length > 0), 20), 'cominciano tutte');

    const reads = [];
    let ending = true;
    const readers = times(30, async () => {
      const ip = address();
      // Il limite è per indirizzo: ognuno guarda, torna indietro e riguarda.
      for (let n = 0; ending && n < LIMITS.ranks.max; n++) {
        reads.push(await ask(base, '/api/ranks', { ip, body: list[n % list.length].rank }));
        await sleep(50);
      }
    });
    await sleep(500);
    for (const [, loser] of rooms) loser.leave();
    check(await until(() => rooms.every(([w]) => w.end), 15), 'finiscono tutte insieme');
    check(rooms.every(([w]) => w.end?.agents.find((a) => a.you)?.winner), 'e vince chi è rimasto');
    await sleep(1500);
    ending = false;
    await Promise.all(readers);
    check(reads.length > 100 && reads.every((r) => r.status === 200), `${reads.length} letture intanto, tutte riuscite`);
    note(spread(reads.map((r) => r.ms)));
    check(within(reads.map((r) => r.ms), 2000), 'quasi tutte in meno di 2 s');
    const torn = reads.filter((r) => Object.values(r.json()).some((b) => b.wins.top.some((x, i, all) => x.wins > x.played || (i > 0 && all[i - 1].wins < x.wins))));
    check(!torn.length, 'sempre in ordine e con conti che tornano');

    const mine = await Promise.all(list.map(async (p) => {
      const { always } = (await ask(base, '/api/ranks', { body: p.rank })).json();
      return always.wins.me;
    }));
    const good = count(times(matches, (i) => [mine[i * 2], mine[i * 2 + 1]]), ([won, lost]) => won?.wins === 1 && won.played === 1 && lost === null);
    check(good === matches, `nessun risultato perso o contato due volte (${good} partite su ${matches})`);
    check(await until(async () => (await panel('panel?days=1')).matches.length === before + matches, 5), 'e le statistiche le hanno tutte');
    for (const [w] of rooms) w.leave();
  },
};

const wanted = process.argv[3]?.split(',') ?? Object.keys(TESTS);
const unknown = wanted.filter((w) => !TESTS[w]);
if (unknown.length) {
  console.error(`Prova di carico sconosciuta: ${unknown.join(', ')}. Ci sono: ${Object.keys(TESTS).join(', ')}`);
  process.exit(2);
}
for (const name of wanted) {
  console.log(`\n${name}`);
  const from = Date.now();
  try {
    await TESTS[name]();
  } catch (e) {
    check(false, `${name}: ${e.stack ?? e}`);
  }
  note(`${Math.round((Date.now() - from) / 1000)} s`);
}
if (errors.length) console.error(`\nProblemi:\n${errors.join('\n')}`);
else console.log('\nTutto a posto.');
process.exit(errors.length ? 1 : 0);
