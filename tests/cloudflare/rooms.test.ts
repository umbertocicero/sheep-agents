import { abortAllDurableObjects, evictDurableObject, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NET } from '../../src/net/protocol';
import { Phone, ask, codeFrom, room, sleep, until } from './phone';

const newRoom = (): Promise<string> => codeFrom(ask('/api/rooms'));
const crash = async (...phones: Phone[]): Promise<void> => {
  await abortAllDurableObjects();
  await until('i collegamenti cadono', () => phones.every((p) => p.closed));
};
/** Sposta solo l'orologio: i timer continuano a girare davvero. */
const skip = (seconds: number): void => {
  const now = Date.now() + seconds * 1000;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
};
afterEach(() => vi.useRealTimers());

/** Due persone in partita. */
async function playing(): Promise<{ code: string; a: Phone; b: Phone }> {
  const code = await newRoom();
  const a = await Phone.join(code, 'Anna');
  const b = await Phone.join(code, 'Bruno');
  await until('Anna vede Bruno', () => a.names.length === 2);
  a.send({ t: 'start' });
  await until('la partita comincia', () => a.snapshots > 0 && b.snapshots > 0);
  return { code, a, b };
}

describe('riavvio', () => {
  it('la stanza torna com’era: persone, host, colori e scelte', async () => {
    const code = await newRoom();
    const a = await Phone.join(code, 'Anna');
    const b = await Phone.join(code, 'Bruno');
    a.send({ t: 'fill', on: true });
    await until('la scelta arriva', () => b.room.fill);
    const who = (p: Phone): unknown => p.room.players.map(({ id, name, color, host }) => ({ id, name, color, host }));
    const before = who(a);
    await crash(a, b);

    // Torna per primo chi non è host: il ruolo non passa a lui.
    const b2 = await Phone.join(code, 'Bruno', b.token);
    const a2 = await Phone.join(code, 'Anna', a.token);
    expect(who(a2)).toEqual(before);
    expect([a2.room.you, b2.room.you]).toEqual([a.room.you, b.room.you]);
    expect([a2.token, b2.token]).toEqual([a.token, b.token]);
    expect(a2.room.fill).toBe(true);
  });

  it('a partita in corso si torna nella stanza, e si può ricominciare', async () => {
    const { code, a, b } = await playing();
    await crash(a, b);
    const a2 = await Phone.join(code, 'Anna', a.token);
    const b2 = await Phone.join(code, 'Bruno', b.token);
    expect(b2.room.phase).toBe('lobby');
    await until('Anna vede Bruno', () => a2.room.players.every((p) => p.online));
    a2.send({ t: 'start' });
    await until('una partita nuova', () => a2.snapshots > 0 && b2.snapshots > 0);
  });

  it('una stanza appena creata, ancora vuota, resta', async () => {
    const code = await newRoom();
    await crash();
    expect((await Phone.join(code, 'Anna')).names).toEqual(['Anna']);
  });

  it('chi era stato tolto resta fuori', async () => {
    const code = await newRoom();
    const a = await Phone.join(code, 'Anna');
    const b = await Phone.join(code, 'Bruno');
    a.send({ t: 'kick', id: b.room.you });
    await until('Bruno è fuori', () => b.closed);
    await crash(a);
    const back = await Phone.open(code);
    back.send({ t: 'hello', name: 'Bruno', token: b.token });
    expect((await until('la risposta', () => back.last('error'))).code).toBe('kicked');
  });
});

describe('memoria svuotata dopo una pausa', () => {
  it('chi torna in una stanza rimasta vuota ritrova il suo posto', async () => {
    const code = await newRoom();
    const a = await Phone.join(code, 'Anna');
    const b = await Phone.join(code, 'Bruno');
    for (const p of [a, b]) p.close();
    await sleep(100);
    await evictDurableObject(room(code));
    const b2 = await Phone.join(code, 'Bruno', b.token);
    expect(b2.room.you).toBe(b.room.you);
    expect(b2.room.players.map((p) => [p.name, p.online])).toEqual([['Anna', false], ['Bruno', true]]);
  });

  it('più sonni di fila non perdono niente', async () => {
    const code = await newRoom();
    let token: string | undefined;
    for (let i = 0; i < 3; i++) {
      const a = await Phone.join(code, 'Anna', token);
      expect(a.names).toEqual(['Anna']);
      token = a.token;
      a.close();
      await sleep(100);
      await evictDurableObject(room(code));
    }
  });
});

describe('allarme', () => {
  const alarm = (code: string): Promise<number | null> => runInDurableObject(room(code), async (_, s) => s.storage.getAlarm());

  it('con qualcuno in attesa non tocca la stanza e si rimette in programma', async () => {
    const code = await newRoom();
    const a = await Phone.join(code, 'Anna');
    skip(NET.roomIdle + 60);
    expect(await runDurableObjectAlarm(room(code))).toBe(true);
    expect(await alarm(code)).toBeGreaterThan(Date.now());
    a.send({ t: 'ping' });
    await until('la stanza risponde', () => a.last('pong'));
    expect(a.closed).toBe(false);
  });

  it('durante una partita la partita va avanti', async () => {
    const { code, a, b } = await playing();
    expect(await runDurableObjectAlarm(room(code))).toBe(true);
    const seen = [a.snapshots, b.snapshots];
    await until('altri fotogrammi', () => a.snapshots > seen[0] + 10 && b.snapshots > seen[1] + 10);
    expect(a.room.phase).toBe('playing');
    expect(await alarm(code)).toBeGreaterThan(Date.now());
  });

  it('dopo un riavvio, prima che qualcuno si ricolleghi, non cancella una stanza in uso da molto', async () => {
    const code = await newRoom();
    const a = await Phone.join(code, 'Anna');
    // Si gioca da più di mezz'ora: nessuno entra né esce, ma i telefoni si fanno sentire.
    for (let min = 0; min < 40; min += 5) {
      skip(300);
      a.send({ t: 'ping' });
      await sleep(30);
    }
    await crash(a);
    expect(await runDurableObjectAlarm(room(code))).toBe(true);
    expect((await Phone.join(code, 'Anna', a.token)).room.you).toBe(a.room.you);
  });

  it('abbandonata da mezz’ora, anche dopo un riavvio, la stanza sparisce del tutto', async () => {
    const code = await newRoom();
    const a = await Phone.join(code, 'Anna');
    a.close();
    await sleep(100);
    await crash();
    skip(NET.roomIdle + 60);
    expect(await runDurableObjectAlarm(room(code))).toBe(true);
    const left = await runInDurableObject(room(code), async (_, s) => [(await s.storage.list()).size, await s.storage.getAlarm()]);
    expect(left).toEqual([0, null]);
    const late = await Phone.open(code);
    expect((await until('la risposta', () => late.last('error'))).code).toBe('missing');
  });
});

describe('rientro durante il ripristino', () => {
  it('tutti insieme, mentre la stanza si rilegge: ognuno riprende il suo posto', async () => {
    const code = await newRoom();
    const names = ['Anna', 'Bruno', 'Carla', 'Dario', 'Elena', 'Fabio', 'Gaia', 'Ugo'];
    const before: Phone[] = [];
    for (const n of names) before.push(await Phone.join(code, n));
    await crash(...before);
    const after = await Promise.all(before.map((p, i) => Phone.join(code, names[i], p.token)));
    expect(after.map((p) => p.room.you)).toEqual(before.map((p) => p.room.you));
    await until('ci sono tutti', () => after.every((p) => p.room.players.length === 8 && p.room.players.every((x) => x.online)));
  });

  it('due collegamenti con lo stesso segreto: ne resta uno, in un posto solo', async () => {
    const code = await newRoom();
    const a = await Phone.join(code, 'Anna');
    await crash(a);
    const two = await Promise.all([Phone.join(code, 'Anna', a.token), Phone.join(code, 'Anna', a.token)]);
    const old = await until('uno dei due esce', () => two.find((p) => p.closed));
    expect(old.last('error')?.code).toBe('replaced');
    const kept = two.find((p) => p !== old)!;
    expect(kept.names).toEqual(['Anna']);
    kept.send({ t: 'ping' });
    await until('quello rimasto funziona', () => kept.last('pong'));
  });

  it('un secondo guasto subito dopo il rientro non fa perdere il posto', async () => {
    const code = await newRoom();
    let a = await Phone.join(code, 'Anna');
    const you = a.room.you;
    for (let i = 0; i < 3; i++) {
      await crash(a);
      a = await Phone.join(code, 'Anna', a.token);
      expect(a.room.you).toBe(you);
    }
    expect(a.names).toEqual(['Anna']);
  });
});
