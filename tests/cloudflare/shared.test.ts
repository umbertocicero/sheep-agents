import { abortAllDurableObjects, evictDurableObject, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LIMITS } from '../../server/guard';
import type { Env, Stub } from '../../server/worker';
import { NET } from '../../src/net/protocol';
import { Phone, ask, codeFrom, guard, matchmaker, sleep, until } from './phone';

const find = (ip = '10.0.0.1', over?: Partial<Env>): Promise<string> => codeFrom(ask('/api/public', { ip, over }));
/** Tra una prova e l'altra nessuna stanza pubblica deve restare in elenco. */
afterEach(async () => {
  vi.useRealTimers();
  await abortAllDurableObjects();
});

describe('ricerche simultanee', () => {
  it('due richieste insieme finiscono nella stessa stanza', async () => {
    const [x, y] = await Promise.all([find('10.0.1.1'), find('10.0.1.2')]);
    expect(x).toBe(y);
    const [a, b] = await Promise.all([Phone.join(x, 'Anna'), Phone.join(y, 'Bruno')]);
    await until('si vedono', () => a.names.length === 2 && b.names.length === 2);
  });

  it('chi non ci sta riceve un’altra stanza, e nessuna ne promette troppi', async () => {
    const codes = await Promise.all(Array.from({ length: NET.maxPlayers * 2 + 1 }, (_, i) => find(`10.0.2.${i}`)));
    const count = new Map<string, number>();
    for (const c of codes) count.set(c, (count.get(c) ?? 0) + 1);
    expect([...count.values()].sort()).toEqual([1, NET.maxPlayers, NET.maxPlayers]);
  });

  it('due stanze private create insieme hanno codici diversi', async () => {
    const codes = await Promise.all(Array.from({ length: 10 }, () => codeFrom(ask('/api/rooms', { ip: '10.0.3.1' }))));
    expect(new Set(codes).size).toBe(10);
  });
});

describe('memoria svuotata', () => {
  it('l’elenco delle partite pubbliche si ricostruisce da solo', async () => {
    const code = await find('10.0.4.1');
    const a = await Phone.join(code, 'Anna');
    await evictDurableObject(matchmaker());
    // Le stanze si ripresentano ogni 4 secondi.
    await sleep(5500);
    expect(await find('10.0.4.2')).toBe(code);
    a.close();
  });

  it('una stanza in attesa non tiene sveglio nessun altro', async () => {
    const a = await Phone.join(await find('10.0.4.3'), 'Anna');
    await sleep(300);
    // Con una richiesta ancora aperta un oggetto resta in memoria, e svuotarlo farebbe aspettare 30 secondi.
    const rest = Promise.all([matchmaker(), env.STATS.get(env.STATS.idFromName('all'))].map((o) => evictDurableObject(o))).then(() => 'a riposo');
    expect(await Promise.race([rest, sleep(5000).then(() => 'ancora sveglio')])).toBe('a riposo');
    a.close();
  });

  it('una pausa non azzera i codici sbagliati, nemmeno un guasto', async () => {
    const ip = '10.0.5.1';
    const wrong = async (): Promise<string> => {
      const p = await Phone.open('AAAAA', { ip });
      return (await until('la risposta', () => p.last('error'))).code;
    };
    for (let i = 0; i < LIMITS.miss.max; i++) {
      if (i === 10) await evictDurableObject(guard(ip));
      if (i === 20) await abortAllDurableObjects();
      expect(await wrong()).toBe('missing');
    }
    expect(await wrong()).toBe('slow');
    await evictDurableObject(guard(ip));
    expect(await wrong()).toBe('slow');
  });

  it('l’allarme cancella i tentativi solo quando non contano più, anche dopo un riavvio', async () => {
    const ip = '10.0.6.1';
    await codeFrom(ask('/api/rooms', { ip }));
    const size = (): Promise<number> => runInDurableObject(guard(ip), async (_, s) => (await s.storage.list()).size);
    await abortAllDurableObjects();
    expect(await runDurableObjectAlarm(guard(ip))).toBe(true);
    expect(await size()).toBeGreaterThan(0);
    const later = Date.now() + LIMITS.miss.every + 1000;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(later);
    expect(await runDurableObjectAlarm(guard(ip))).toBe(true);
    expect(await size()).toBe(0);
    expect(await runDurableObjectAlarm(guard(ip))).toBe(false);
  });
});

describe('Guard che non risponde per un momento', () => {
  const reset = async (): Promise<Response> => {
    throw new Error('Durable Object reset because its code was updated.');
  };
  /** Le prime `times` richieste agli oggetti Guard falliscono come quando Cloudflare li riavvia; `only` sceglie quali, `fail` come. */
  const broken = (times: number, only: (path: string) => boolean = () => true, fail = reset): { over: Partial<Env>; failed: () => number } => {
    let n = 0;
    const get = (id: unknown): Stub => {
      const real = env.GUARDS.get(id);
      return {
        fetch: async (req, init) => {
          const path = typeof req === 'string' ? req : req.url;
          if (n < times && only(path)) {
            n++;
            return fail();
          }
          return real.fetch(req, init);
        },
      };
    };
    return { over: { GUARDS: { idFromName: (name) => env.GUARDS.idFromName(name), get } }, failed: () => n };
  };

  it.each([
    ['cade', reset],
    ['risponde con un errore', async () => new Response('', { status: 503 })],
    ['tace', () => new Promise<Response>(() => undefined)],
  ])('%s: si creano stanze e si entra lo stesso', async (_, fail) => {
    const { over, failed } = broken(Infinity, undefined, fail);
    const code = await codeFrom(ask('/api/rooms', { ip: '10.0.7.1', over }));
    const a = await Phone.join(code, 'Anna', undefined, { ip: '10.0.7.1', over });
    const b = await Phone.join(code, 'Bruno', undefined, { ip: '10.0.7.2', over });
    expect(b.names).toEqual(['Anna', 'Bruno']);
    expect(failed()).toBeGreaterThan(2);
    a.close();
  });

  it('quando torna, i limiti valgono di nuovo con i conti di prima', async () => {
    const ip = '10.0.8.1';
    const create = (over?: Partial<Env>): Promise<number> => ask('/api/rooms', { ip, over }).then((r) => r.status);
    for (let i = 0; i < LIMITS.create.max - 1; i++) expect(await create()).toBe(200);
    expect(await create(broken(1).over)).toBe(200);
    await abortAllDurableObjects();
    const after = [await create(), await create(), await create()];
    expect(after.at(-1)).toBe(429);
  });

  it('chi cerca una partita pubblica la trova anche se l’elenco cade proprio allora', async () => {
    const { over, failed } = broken(1, (p) => p.includes('matches'));
    const code = await find('10.0.9.1', over);
    expect(failed()).toBe(1);
    expect((await Phone.join(code, 'Anna')).names).toEqual(['Anna']);
  });

  it('se l’elenco resta giù lo si dice, senza un errore del server', async () => {
    const r = await ask('/api/public', { ip: '10.0.9.2', over: broken(Infinity, (p) => p.includes('matches')).over });
    expect(r.status).toBe(503);
  });
});
